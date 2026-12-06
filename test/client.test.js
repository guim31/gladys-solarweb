// -----------------------------------------------------------------------------
// The HTTP client: the two key headers, the error kinds the integration acts
// on (401, 403, 404, 429 with its delay, 5xx, network, timeout, not JSON),
// and never the key in a message.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_RATE_LIMIT_PAUSE_MS,
  SolarwebError,
  createClient,
  retryDelay,
} from '../src/solarweb/client.js';
import { KEY_ID, KEY_VALUE, createFakeSolarweb } from './helpers/fakeSolarweb.js';

const NOW = Date.parse('2026-06-21T08:00:00Z');

function clientFor(fake, overrides = {}) {
  return createClient({
    accessKeyId: KEY_ID,
    accessKeyValue: KEY_VALUE,
    baseUrl: 'https://swqapi.example.invalid/',
    fetch: fake?.fetch,
    now: () => NOW,
    ...overrides,
  });
}

async function failure(promise) {
  try {
    await promise;
  } catch (err) {
    assert.ok(err instanceof SolarwebError, `a SolarwebError, got ${err}`);
    return err;
  }
  assert.fail('expected a failure');
}

test('sends the AccessKeyId and AccessKeyValue headers and parses the JSON', async () => {
  let seen;
  const fake = createFakeSolarweb();
  const client = clientFor(fake, {
    fetch: async (url, init) => {
      seen = { url: String(url), init };
      return fake.fetch(url, init);
    },
  });
  const body = await client.get('/pvsystems', { offset: 0, limit: 1000, empty: '' });
  assert.equal(body.pvSystems.length, 2);
  assert.equal(seen.url, 'https://swqapi.example.invalid/pvsystems?offset=0&limit=1000');
  assert.equal(seen.init.headers.AccessKeyId, KEY_ID);
  assert.equal(seen.init.headers.AccessKeyValue, KEY_VALUE);
  assert.equal(seen.init.headers.Accept, 'application/json');
});

test('a wrong key is an auth error, and the key never appears in the message', async () => {
  const fake = createFakeSolarweb();
  const client = clientFor(fake, { accessKeyValue: 'wrong-secret-value' });
  const err = await failure(client.get('/pvsystems'));
  assert.equal(err.kind, 'auth');
  assert.equal(err.status, 401);
  assert.equal(err.apiCode, 1102);
  assert.equal(err.message, 'HTTP 401 (AccessKey not found.)');
  assert.doesNotMatch(err.message, /wrong-secret-value|FKIA/);
});

test('403, 404, 400 and 503 keep their kind and the API message', async () => {
  const fake = createFakeSolarweb({ systems: ['11111111-2222-3333-4444-555555555555'] });
  const client = clientFor(fake);
  assert.equal(
    (await failure(client.get('/pvsystems/66666666-7777-8888-9999-000000000000/flowdata'))).kind,
    'forbidden',
  );
  assert.equal(
    (await failure(client.get('/pvsystems/00000000-0000-0000-0000-000000000000/flowdata'))).kind,
    'not_found',
  );
  const bad = await failure(
    client.get('/pvsystems/11111111-2222-3333-4444-555555555555/aggrdata', {
      from: '21/06/2026',
      duration: 1,
    }),
  );
  assert.equal(bad.kind, 'http');
  assert.equal(bad.apiCode, 1005);
  assert.match(bad.message, /HTTP 400 \(Invalid date and time format\.\)/);
  fake.state.down = true;
  assert.equal((await failure(client.get('/pvsystems'))).kind, 'http');
});

test('429: the pause comes from x-rate-limit-reset, Retry-After, or 15 minutes', async () => {
  const fake = createFakeSolarweb();
  fake.state.rateLimited = true;
  fake.state.rateLimitReset = new Date(NOW + 7 * 60 * 1000).toISOString();
  const err = await failure(clientFor(fake).get('/pvsystems'));
  assert.equal(err.kind, 'rate_limit');
  assert.equal(err.retryAfterMs, 7 * 60 * 1000);

  assert.equal(retryDelay(new Headers({ 'retry-after': '120' }), NOW), 120000);
  assert.equal(
    retryDelay(new Headers({ 'retry-after': new Date(NOW + 60000).toUTCString() }), NOW),
    60000,
  );
  assert.equal(retryDelay(new Headers(), NOW), DEFAULT_RATE_LIMIT_PAUSE_MS);
  // A reset in the past, or absurdly far: bounded.
  assert.equal(
    retryDelay(new Headers({ 'x-rate-limit-reset': '2020-01-01T00:00:00Z' }), NOW),
    DEFAULT_RATE_LIMIT_PAUSE_MS,
  );
  assert.equal(retryDelay(new Headers({ 'retry-after': '999999' }), NOW), 2 * 60 * 60 * 1000);
});

test('network failure, timeout and a non-JSON answer', async () => {
  const refused = clientFor(null, {
    fetch: async () => {
      throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
    },
  });
  const net = await failure(refused.get('/pvsystems'));
  assert.equal(net.kind, 'network');
  assert.match(net.message, /ECONNREFUSED/);

  // The abort of AbortSignal.timeout(), as fetch rejects it (a real wait
  // would rely on an unref'd timer: Node 22 ends the test before it fires).
  const slow = clientFor(null, {
    fetch: async (url, init) => {
      assert.ok(init.signal instanceof AbortSignal, 'a timeout signal is passed');
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    },
  });
  assert.equal((await failure(slow.get('/pvsystems'))).kind, 'timeout');

  const html = clientFor(null, {
    fetch: async () => new Response('<html>maintenance</html>', { status: 200 }),
  });
  assert.equal((await failure(html.get('/pvsystems'))).kind, 'format');
});

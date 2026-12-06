// -----------------------------------------------------------------------------
// The life of the integration against the fake Solar.web API and the SDK's
// fake Gladys: its own refresh timer, the hourly energies and messages, only
// the added systems read, a bad key, HTTP 429, Solar.web down, the inventory
// kept in /data, the followed systems, quiet logs, the action.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from './helpers/world.js';
import { GEN24, SYMO, KEY_VALUE } from './helpers/fakeSolarweb.js';
import { createMemoryStore } from '../src/store.js';
import { HEARTBEAT_MS } from '../src/app.js';

const MIN = 60 * 1000;

const settle = async () => {
  for (let i = 0; i < 50; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
};

test('the devices: one per PV system, named after Solar.web, never polled by Gladys', async () => {
  const world = await createWorld();
  const devices = world.gladys.fake.discoveredDevices;
  assert.deepEqual(
    devices.map((device) => device.name),
    ['GEN24 house', 'Symo barn'],
  );
  for (const device of devices) {
    assert.equal(device.should_poll, false);
    assert.equal(device.poll_frequency, undefined);
  }
  assert.equal(world.state(GEN24, 'pv_power'), 1499);
  assert.equal(world.state(GEN24, 'grid_import_power'), 2538);
  assert.equal(world.state(SYMO, 'pv_power'), 2841);
  assert.equal(world.gladys.fake.connectionStatus.connected, true);
  await world.app.stop();
});

test('the states refresh on the container timer, at the configured interval', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const world = await createWorld({ timers: true, config: { poll_interval: '10' } });
  const flows = world.solarweb.count('flowdata');
  world.solarweb.setChannel(GEN24, 'PowerPV', 3200.4);
  world.clock.advance(9 * MIN);
  t.mock.timers.tick(9 * MIN);
  await settle();
  assert.equal(world.solarweb.count('flowdata'), flows, 'not before 10 minutes');
  world.clock.advance(MIN);
  t.mock.timers.tick(MIN);
  await settle();
  assert.equal(world.solarweb.count('flowdata'), flows + 2, 'both systems read');
  assert.equal(world.state(GEN24, 'pv_power'), 3200);
  await world.app.stop();
});

test('energies and messages are read once an hour, the flow at every cycle', async () => {
  const world = await createWorld({ config: { poll_interval: '5' } });
  const aggr = world.solarweb.count('aggrdata');
  const messages = world.solarweb.count('messages');
  for (let i = 0; i < 11; i += 1) {
    world.clock.advance(5 * MIN);
    await world.app.cycle();
  }
  assert.equal(world.solarweb.count('aggrdata'), aggr, 'not within the hour');
  assert.equal(world.solarweb.count('messages'), messages);
  world.clock.advance(5 * MIN);
  await world.app.cycle();
  assert.equal(world.solarweb.count('aggrdata'), aggr + 6, 'day, month, year for two systems');
  assert.equal(world.solarweb.count('messages'), messages + 2);
  await world.app.stop();
});

test('the energies follow the day of the system: a new day reads them at once', async () => {
  // 21:50 UTC = 23:50 in Berlin.
  const world = await createWorld({ systems: [GEN24] });
  world.clock.time = Date.parse('2026-06-21T21:50:00Z');
  await world.app.cycle();
  const day = world.solarweb.requests.filter((r) => r.kind === 'aggrdata').at(-3);
  assert.equal(day.query.get('from'), '2026-06-21');
  world.solarweb.state.energy[GEN24].day.EnergyProductionTotal = 0;
  world.clock.advance(15 * MIN); // 00:05 in Berlin
  await world.app.cycle();
  const next = world.solarweb.requests.filter((r) => r.kind === 'aggrdata').at(-3);
  assert.equal(next.query.get('from'), '2026-06-22');
  assert.equal(world.state(GEN24, 'production_today'), 0);
  await world.app.stop();
});

test('a PV system not added to Gladys is never read after the discovery', async () => {
  const world = await createWorld({ create: false });
  const before = world.solarweb.requests.length;
  world.clock.advance(60 * MIN);
  await world.app.cycle();
  assert.equal(world.solarweb.requests.length, before);
  assert.equal(world.gladys.fake.states.length, 0);
  await world.app.stop();
});

test('a device just added receives all its states at once, its system only being read', async () => {
  const world = await createWorld({ create: false });
  const [gen24] = world.gladys.fake.discoveredDevices;
  await world.gladys.fake.deviceCreated(gen24);
  assert.equal(world.solarweb.count('flowdata'), 1);
  assert.equal(world.state(GEN24, 'pv_power'), 1499);
  assert.equal(world.state(GEN24, 'production_today'), 28.069);
  assert.equal(world.state(GEN24, 'last_error'), "Aucun message d'erreur");
  assert.ok(world.gladys.fake.widgetRefreshes.includes('pv_system'));
  // Updated later: everything again, from the cache.
  const states = world.gladys.fake.states.length;
  await world.gladys.fake.deviceUpdated(gen24);
  assert.equal(world.solarweb.count('flowdata'), 1);
  assert.ok(world.gladys.fake.states.length > states);
  await world.app.stop();
});

test('values that do not change are published again after the heartbeat delay', async (t) => {
  // The SDK dates the published values with Date.now().
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const world = await createWorld({ systems: [SYMO] });
  const pv = `${world.device(SYMO).external_id}:pv_power`;
  const count = () =>
    world.gladys.fake.states.filter((s) => s.device_feature_external_id === pv).length;
  const first = count();
  world.clock.advance(5 * MIN);
  await world.app.cycle();
  assert.equal(count(), first, 'unchanged: not sent');
  world.clock.advance(HEARTBEAT_MS);
  t.mock.timers.tick(HEARTBEAT_MS);
  await world.app.cycle();
  assert.equal(count(), first + 1);
  await world.app.stop();
});

test('a normal cycle writes nothing at info level, and never the key', async () => {
  const world = await createWorld();
  const infos = world.logs.at('info').length;
  for (let i = 0; i < 13; i += 1) {
    world.clock.advance(5 * MIN);
    await world.app.cycle();
  }
  assert.equal(world.logs.at('info').length, infos);
  assert.ok(world.logs.lines.every((line) => !line.text.includes(KEY_VALUE)));
  await world.app.stop();
});

test('a wrong key: connection status in four languages, said once, back when fixed', async () => {
  const world = await createWorld({ config: { access_key_value: 'not-the-key' } });
  const status = world.gladys.fake.connectionStatus;
  assert.equal(status.connected, false);
  assert.match(status.message.fr, /HTTP 401/);
  assert.deepEqual(Object.keys(status.message).sort(), ['de', 'en', 'es', 'fr']);
  assert.equal(world.gladys.fake.discoveredDevices.length, 0);
  for (let i = 0; i < 3; i += 1) {
    world.clock.advance(5 * MIN);
    await world.app.cycle();
  }
  assert.equal(world.logs.at('warn').length, 1, 'one warning, not one per cycle');
  assert.ok(world.logs.lines.every((line) => !line.text.includes('not-the-key')));

  await world.gladys.fake.configUpdated({ ...world.gladys.config, access_key_value: KEY_VALUE });
  assert.equal(world.gladys.fake.connectionStatus.connected, true);
  assert.equal(world.gladys.fake.discoveredDevices.length, 2);
  await world.app.stop();
});

test('HTTP 429: every request pauses for the delay given, then everything resumes', async () => {
  const world = await createWorld();
  world.solarweb.state.rateLimited = true;
  world.solarweb.state.rateLimitReset = new Date(world.clock.now() + 20 * MIN).toISOString();
  world.clock.advance(5 * MIN);
  await world.app.cycle();
  const status = world.gladys.fake.connectionStatus;
  assert.equal(status.connected, false);
  assert.match(status.message.en, /429.*15 min/);
  const requests = world.solarweb.requests.length;

  world.clock.advance(10 * MIN);
  await world.app.cycle();
  assert.equal(world.solarweb.requests.length, requests, 'paused: no request at all');

  world.solarweb.state.rateLimited = false;
  world.solarweb.setChannel(GEN24, 'PowerPV', 900);
  world.clock.advance(10 * MIN);
  await world.app.cycle();
  assert.equal(world.gladys.fake.connectionStatus.connected, true);
  assert.equal(world.state(GEN24, 'pv_power'), 900);
  assert.equal(world.logs.at('warn').length, 1);
  assert.ok(world.logs.at('info').some((line) => /again/.test(line.text)));
  await world.app.stop();
});

test('Solar.web down: status, unreachable badges, one warning; back to normal after', async () => {
  const world = await createWorld();
  world.solarweb.state.down = true;
  for (let i = 0; i < 3; i += 1) {
    world.clock.advance(5 * MIN);
    await world.app.cycle();
  }
  assert.equal(world.gladys.fake.connectionStatus.connected, false);
  assert.match(world.gladys.fake.connectionStatus.message.fr, /Solar\.web ne répond pas/);
  const badges = world.gladys.fake.transports.slice(-2).map((entry) => entry.transport);
  assert.deepEqual(badges, ['unreachable', 'unreachable']);
  assert.equal(world.logs.at('warn').length, 1);

  world.solarweb.state.down = false;
  world.clock.advance(5 * MIN);
  await world.app.cycle();
  assert.equal(world.gladys.fake.connectionStatus.connected, true);
  assert.deepEqual(
    world.gladys.fake.transports.slice(-2).map((entry) => entry.transport),
    ['cloud', 'cloud'],
  );
  await world.app.stop();
});

test('a system offline in Solar.web gets the unreachable badge', async () => {
  const world = await createWorld();
  world.solarweb.setOnline(SYMO, false);
  world.clock.advance(5 * MIN);
  await world.app.cycle();
  const symo = world.gladys.fake.transports.filter(
    (entry) => entry.device_external_id === world.device(SYMO).external_id,
  );
  assert.equal(symo.at(-1).transport, 'unreachable');
  await world.app.stop();
});

test('the inventory kept in /data publishes the devices at start even if Solar.web is down', async () => {
  const store = createMemoryStore();
  const first = await createWorld({ store });
  await first.app.stop();
  const second = await createWorld({
    store,
    create: false,
    before: (solarweb) => {
      solarweb.state.down = true;
    },
  });
  assert.deepEqual(
    second.gladys.fake.discoveredDevices.map((device) => device.name),
    ['GEN24 house', 'Symo barn'],
  );
  // The /data file holds no key, only a hash of the key id.
  const saved = store.files.get('inventory');
  assert.doesNotMatch(saved, /FKIA|00000000-0000-4000/);
  await second.app.stop();

  // Another key: the kept inventory is not used.
  const third = await createWorld({
    store,
    create: false,
    config: { access_key_id: 'FKIA-ANOTHER-KEY' },
  });
  assert.equal(third.gladys.fake.discoveredDevices.length, 0);
  await third.app.stop();
});

test('followed systems: only the listed ids; unknown and invalid entries are said', async () => {
  const world = await createWorld({
    config: {
      pv_systems: `${SYMO.toUpperCase()}, 99999999-0000-0000-0000-000000000000 not-an-id`,
    },
  });
  assert.deepEqual(
    world.gladys.fake.discoveredDevices.map((device) => device.name),
    ['Symo barn'],
  );
  assert.ok(world.logs.at('info').some((line) => /not found for this key: 9999/.test(line.text)));
  assert.ok(world.logs.at('warn').some((line) => /not-an-id/.test(line.text)));
  assert.equal(world.gladys.fake.connectionStatus.connected, true);
  await world.app.stop();
});

test('no PV system for the key: disconnected status, connected again once one appears', async () => {
  const world = await createWorld({ systems: [] });
  assert.equal(world.gladys.fake.connectionStatus.connected, false);
  assert.match(world.gladys.fake.connectionStatus.message.fr, /aucune installation/);
  world.solarweb.state.systems = [GEN24];
  await world.gladys.fake.scanRequest();
  assert.equal(world.gladys.fake.connectionStatus.connected, true);
  assert.equal(world.gladys.fake.discoveredDevices.length, 1);
  await world.app.stop();
});

test('energies failing (HTTP 500): the flow is still published, nothing marked offline', async () => {
  const world = await createWorld({ systems: [GEN24] });
  world.solarweb.state.aggrDown = true;
  world.solarweb.setChannel(GEN24, 'PowerPV', 4100);
  world.clock.advance(60 * MIN);
  await world.app.cycle();
  assert.equal(world.state(GEN24, 'pv_power'), 4100);
  assert.equal(world.gladys.fake.connectionStatus.connected, true);
  assert.equal(world.gladys.fake.transports.at(-1).transport, 'cloud');
  assert.equal(world.logs.at('warn').length, 1);
  assert.match(world.logs.at('warn')[0].text, /energies not read/);
  await world.app.stop();
});

test('an empty power flow (every channel null) publishes no power, not 0', async () => {
  const world = await createWorld({ systems: [GEN24] });
  for (const channel of world.solarweb.state.flows[GEN24].data.channels) {
    channel.value = null;
  }
  const pv = `${world.device(GEN24).external_id}:pv_power`;
  const count = () =>
    world.gladys.fake.states.filter((s) => s.device_feature_external_id === pv).length;
  const before = count();
  world.clock.advance(5 * MIN);
  await world.app.cycle();
  assert.equal(count(), before);
  assert.equal(world.state(GEN24, 'pv_power'), 1499, 'the last real value stays');
  await world.app.stop();
});

test('messages: only errors are asked for, page by page', async () => {
  const world = await createWorld({ systems: [GEN24] });
  const request = world.solarweb.requests.find((r) => r.kind === 'messages');
  assert.equal(request.query.get('stateseverity'), 'error');
  assert.equal(request.query.get('offset'), '0');
  await world.app.stop();
});

test('a capability seen in the flow but missing from the devices list adds its features', async () => {
  const world = await createWorld({
    systems: [GEN24],
    before: (solarweb) => {
      solarweb.state.devices[GEN24] = { devices: [] };
    },
  });
  // The flow had a grid and a battery: the device has them.
  const keys = world.device(GEN24).features.map((f) => f.external_id.split(':').pop());
  assert.ok(keys.includes('grid_export_power'));
  assert.ok(keys.includes('battery_level'));
  await world.app.stop();
});

test('messages refused (guest access, HTTP 403): the rest works, said once', async () => {
  const world = await createWorld({
    systems: [GEN24],
    before: (solarweb) => {
      solarweb.state.messagesForbidden = true;
    },
  });
  assert.equal(world.state(GEN24, 'pv_power'), 1499);
  assert.equal(world.state(GEN24, 'last_error'), undefined);
  assert.equal(world.logs.at('warn').length, 1);
  assert.match(world.logs.at('warn')[0].text, /supervisor/);
  await world.app.stop();
});

test('without a key: waiting status, nothing read', async () => {
  const world = await createWorld({ config: { access_key_id: '' } });
  assert.equal(world.gladys.fake.connectionStatus.connected, false);
  assert.match(world.gladys.fake.connectionStatus.message.en, /AccessKeyId/);
  assert.equal(world.solarweb.requests.length, 0);
  await world.app.stop();
});

test('action "test the connection": success in green, every failure in red', async () => {
  const world = await createWorld();
  const ok = await world.gladys.fake.action('test_connection');
  assert.equal(ok.success, true);
  assert.match(ok.data.message.fr, /Installations suivies : 2 \(GEN24 house, Symo barn\)/);

  world.solarweb.state.keyValue = 'revoked';
  const auth = await world.gladys.fake.action('test_connection');
  assert.equal(auth.success, false);
  assert.match(auth.error.fr, /HTTP 401/);

  world.solarweb.state.keyValue = KEY_VALUE;
  world.solarweb.state.systems = [];
  const none = await world.gladys.fake.action('test_connection');
  assert.equal(none.success, false);
  assert.match(none.error.fr, /aucune installation/);

  world.solarweb.state.systems = [GEN24];
  world.solarweb.state.rateLimited = true;
  const limited = await world.gladys.fake.action('test_connection');
  assert.equal(limited.success, false);
  assert.match(limited.error.de, /HTTP 429/);

  // A new test during the pause answers without asking Solar.web.
  world.solarweb.state.rateLimited = false;
  const requests = world.solarweb.requests.length;
  const paused = await world.gladys.fake.action('test_connection');
  assert.equal(paused.success, false);
  assert.match(paused.error.en, /HTTP 429/);
  assert.equal(world.solarweb.requests.length, requests);

  world.clock.advance(3 * 60 * MIN);
  world.solarweb.state.down = true;
  const down = await world.gladys.fake.action('test_connection');
  assert.equal(down.success, false);
  assert.match(down.error.es, /Solar\.web no responde/);
  await world.app.stop();

  const empty = await createWorld({ config: { access_key_id: '' } });
  const missing = await empty.gladys.fake.action('test_connection');
  assert.equal(missing.success, false);
  assert.match(missing.error.fr, /AccessKeyId/);
  await empty.app.stop();
});

// -----------------------------------------------------------------------------
// The configuration form, normalized: the key trimmed, the followed systems
// parsed (GUIDs only), the interval and the threshold bounded.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CONFIG, isConfigured, normalizeConfig, parseSystemList } from '../src/config.js';

test('defaults: 5 minutes, 1500 W, French names, every system', () => {
  const config = normalizeConfig(DEFAULT_CONFIG);
  assert.equal(config.pollIntervalMs, 5 * 60 * 1000);
  assert.equal(config.exportThreshold, 1500);
  assert.equal(config.language, 'fr');
  assert.deepEqual(config.systemIds, []);
  assert.equal(isConfigured(config), false);
});

test('the key is trimmed; both halves are needed', () => {
  const config = normalizeConfig({ access_key_id: ' FKIA123 ', access_key_value: ' abc ' });
  assert.equal(config.accessKeyId, 'FKIA123');
  assert.equal(config.accessKeyValue, 'abc');
  assert.equal(isConfigured(config), true);
  assert.equal(isConfigured(normalizeConfig({ access_key_id: 'FKIA123' })), false);
});

test('followed systems: GUIDs separated by commas, spaces or lines, lowercased, once', () => {
  assert.deepEqual(
    parseSystemList(
      '11111111-2222-3333-4444-555555555555,\n66666666-7777-8888-9999-AAAAAAAAAAAA; 11111111-2222-3333-4444-555555555555 x',
    ),
    {
      ids: ['11111111-2222-3333-4444-555555555555', '66666666-7777-8888-9999-aaaaaaaaaaaa'],
      invalid: ['x'],
    },
  );
  assert.deepEqual(parseSystemList(undefined), { ids: [], invalid: [] });
});

test('out-of-range values fall back to the defaults', () => {
  const config = normalizeConfig({ poll_interval: '1', export_threshold: -5, language: 'it' });
  assert.equal(config.pollIntervalMs, 5 * 60 * 1000);
  assert.equal(config.exportThreshold, 1500);
  assert.equal(config.language, 'fr');
  assert.equal(normalizeConfig({ poll_interval: '60' }).pollIntervalMs, 60 * 60 * 1000);
  assert.equal(normalizeConfig({ export_threshold: 0 }).exportThreshold, 0);
});

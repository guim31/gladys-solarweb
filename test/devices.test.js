// -----------------------------------------------------------------------------
// The device of a PV system and its states: features by capability, stable
// external ids, positive values one per direction, nothing published for an
// unknown value, every feature carrying name/min/max/read_only/has_feedback.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { FEATURES, buildDevice, buildStates, errorText } from '../src/devices.js';
import { normalizeConfig } from '../src/config.js';

const gladys = createFakeGladys();
const config = normalizeConfig({ language: 'fr' });
const full = {
  id: '11111111-2222-3333-4444-555555555555',
  name: 'GEN24 house',
  timeZone: 'Europe/Berlin',
  hasMeter: true,
  hasBattery: true,
};
const bare = {
  ...full,
  id: '66666666-7777-8888-9999-000000000000',
  hasMeter: false,
  hasBattery: false,
};

const reading = (flow, extra = {}) => ({
  flow: {
    online: true,
    battMode: null,
    loggedAt: null,
    pv: null,
    grid: null,
    load: null,
    battery: null,
    output: null,
    soc: null,
    selfConsumption: null,
    selfSufficiency: null,
    ...flow,
  },
  flowAt: 0,
  energy: null,
  lastError: null,
  messagesCheckedAt: null,
  messagesDenied: false,
  ...extra,
});

const byKey = (states) =>
  Object.fromEntries(
    states.map((s) => [s.device_feature_external_id.split(':').pop(), s.state ?? s.text]),
  );

test('features follow what the system has; external ids are built from the pvSystemId', () => {
  const device = buildDevice(gladys, full, config);
  assert.equal(device.external_id, `ext:test-integration:system:${full.id}`);
  assert.equal(device.name, 'GEN24 house');
  assert.equal(device.features.length, Object.keys(FEATURES).length);
  for (const feature of device.features) {
    assert.ok(feature.external_id.startsWith(`${device.external_id}:`));
    for (const key of ['name', 'min', 'max', 'read_only', 'has_feedback']) {
      assert.notEqual(feature[key], undefined, `${feature.external_id}: ${key}`);
    }
    assert.equal(feature.read_only, true);
  }
  const keys = buildDevice(gladys, bare, config).features.map((f) =>
    f.external_id.split(':').pop(),
  );
  assert.deepEqual(keys, [
    'pv_power',
    'production_today',
    'production_month',
    'production_year',
    'last_error',
  ]);
  assert.equal(buildDevice(gladys, { ...bare, name: null }, config).name, 'Installation Solar.web');
});

test('flows: positive values, one feature per direction', () => {
  const importing = byKey(
    buildStates(
      gladys,
      full,
      reading({ pv: 1499.49, grid: 2538, load: -4037.49, battery: 0, soc: 8.63 }),
      config,
    ),
  );
  assert.equal(importing.pv_power, 1499);
  assert.equal(importing.home_power, 4037);
  assert.equal(importing.grid_import_power, 2538);
  assert.equal(importing.grid_export_power, 0);
  assert.equal(importing.battery_level, 8.6);

  const exporting = byKey(
    buildStates(
      gladys,
      full,
      reading({ pv: 5200, grid: -1800, load: -900, battery: -2500 }),
      config,
    ),
  );
  assert.equal(exporting.grid_import_power, 0);
  assert.equal(exporting.grid_export_power, 1800);
  assert.equal(exporting.battery_charge_power, 2500, 'negative PowerBattCharge: charging');
  assert.equal(exporting.battery_discharge_power, 0);

  const discharging = byKey(buildStates(gladys, full, reading({ battery: 1200 }), config));
  assert.equal(discharging.battery_discharge_power, 1200);
  assert.equal(discharging.battery_charge_power, 0);
});

test('unknown values are not published; PowerOutput is the production without meter', () => {
  const night = byKey(buildStates(gladys, full, reading({}), config));
  // Online, PowerPV null: nothing produced. Grid and battery unknown: nothing.
  assert.deepEqual(night, { pv_power: 0 });
  const offline = byKey(buildStates(gladys, full, reading({ online: false }), config));
  assert.deepEqual(offline, {});
  const symo = byKey(buildStates(gladys, bare, reading({ output: 2840.5 }), config));
  assert.equal(symo.pv_power, 2841);
});

test('energies in kWh, the last error message as text', () => {
  const states = byKey(
    buildStates(
      gladys,
      full,
      reading(null, {
        flow: null,
        energy: { day: 28069.4997, month: 612345.6, year: 4512345.6, selfConsumptionDay: 13221.2 },
        messagesCheckedAt: 1,
        lastError: { code: 509, text: 'No Feed In For 24 Hours', at: 1 },
      }),
      config,
    ),
  );
  assert.deepEqual(states, {
    production_today: 28.069,
    production_month: 612.35,
    production_year: 4512.3,
    self_consumption_today: 13.221,
    last_error: 'Code 509 · No Feed In For 24 Hours',
  });
  const none = byKey(
    buildStates(gladys, bare, reading(null, { flow: null, messagesCheckedAt: 1 }), config),
  );
  assert.deepEqual(none, { last_error: "Aucun message d'erreur" });
  // Messages refused: nothing said rather than a false "no error".
  const denied = byKey(
    buildStates(
      gladys,
      bare,
      reading(null, { flow: null, messagesCheckedAt: 1, messagesDenied: true }),
      config,
    ),
  );
  assert.deepEqual(denied, {});
  assert.equal(errorText({ code: null, text: 'Isolation Error' }, 'es'), 'Isolation Error');
  assert.equal(errorText({ code: 475, text: null }, 'es'), 'Código 475');
});

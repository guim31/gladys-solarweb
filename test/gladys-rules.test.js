// -----------------------------------------------------------------------------
// Conformity with the Gladys core, on every device discovered from realistic
// fixtures (the API documentation's examples): a GEN24 with Smart Meter and
// battery, a Symo without Smart Meter, a system whose capabilities only show
// in the power flow — in every feature-name language.
//
// The table (test/fixtures/gladys-feature-table.json) is extracted from the
// core code: a category/type couple missing there shows as "undefined" or
// without icon in Gladys, a poll frequency outside its list is a 400 on
// discovery, a feature without min/max is a 422 on "Add to Gladys".
// Do not loosen this test to make it pass: fix the integration.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createWorld } from './helpers/world.js';
import { GEN24, SYMO } from './helpers/fakeSolarweb.js';

const table = JSON.parse(
  await readFile(new URL('./fixtures/gladys-feature-table.json', import.meta.url), 'utf8'),
);

const scenarios = [
  { label: 'GEN24 and Symo', config: {} },
  {
    label: 'capabilities from the flow only',
    systems: [GEN24],
    before: (solarweb) => {
      solarweb.state.devices[GEN24] = { devices: [] };
    },
    config: {},
  },
  { label: 'Symo alone', systems: [SYMO], config: {} },
  ...['en', 'de', 'es'].map((language) => ({ label: `${language} names`, config: { language } })),
];

for (const scenario of scenarios) {
  test(`every discovered device follows the Gladys rules (${scenario.label})`, async () => {
    const { gladys, app } = await createWorld(scenario);
    try {
      const devices = gladys.fake.discoveredDevices;
      assert.ok(devices.length >= 1, 'at least one PV system');

      const deviceIds = new Set();
      for (const device of devices) {
        const where = device.name;
        assert.ok(!deviceIds.has(device.external_id), `${where}: duplicate device external_id`);
        deviceIds.add(device.external_id);

        // should_poll: true if and only if poll_frequency is provided, in ms.
        if (device.poll_frequency === undefined) {
          assert.notEqual(device.should_poll, true, `${where}: should_poll without poll_frequency`);
        } else {
          assert.equal(device.should_poll, true, `${where}: poll_frequency without should_poll`);
          assert.ok(
            table.poll_frequencies_ms.includes(device.poll_frequency),
            `${where}: poll_frequency ${device.poll_frequency} is not one of ${table.poll_frequencies_ms}`,
          );
        }

        assert.ok(device.features.length > 0, `${where}: no feature`);
        const externalIds = new Set();
        const names = new Set();
        for (const feature of device.features) {
          const at = `${where} / ${feature.name}`;
          const pair = table.pairs[`${feature.category}/${feature.type}`];
          assert.ok(
            pair,
            `${at}: ${feature.category}/${feature.type} is not a couple Gladys knows`,
          );
          assert.ok(
            pair.label_en && pair.label_fr && pair.icon,
            `${at}: couple without label or icon`,
          );

          assert.equal(typeof feature.min, 'number', `${at}: min must be a number`);
          assert.equal(typeof feature.max, 'number', `${at}: max must be a number`);
          assert.ok(
            Number.isFinite(feature.min) && Number.isFinite(feature.max),
            `${at}: finite min/max`,
          );
          assert.ok(feature.min <= feature.max, `${at}: min > max`);
          assert.equal(typeof feature.read_only, 'boolean', `${at}: read_only must be a boolean`);
          assert.equal(
            typeof feature.has_feedback,
            'boolean',
            `${at}: has_feedback must be a boolean`,
          );
          if (feature.unit !== undefined) {
            assert.ok(table.units.includes(feature.unit), `${at}: unknown unit ${feature.unit}`);
            const allowed = table.units_by_category[feature.category];
            if (allowed) {
              assert.ok(
                allowed.flat().includes(feature.unit),
                `${at}: unit ${feature.unit} unknown to the category ${feature.category}`,
              );
            }
          }

          assert.ok(!externalIds.has(feature.external_id), `${at}: duplicate external_id`);
          externalIds.add(feature.external_id);
          assert.ok(!names.has(feature.name), `${at}: duplicate feature name on the device`);
          names.add(feature.name);
        }
      }
      // Every published state targets a published feature, within its bounds.
      const features = new Map(
        devices.flatMap((device) => device.features.map((f) => [f.external_id, f])),
      );
      assert.ok(gladys.fake.states.length > 0, 'states published');
      for (const state of gladys.fake.states) {
        const target = features.get(state.device_feature_external_id);
        assert.ok(target, `${state.device_feature_external_id}: no such feature`);
        if (state.state !== undefined) {
          assert.ok(
            state.state >= target.min && state.state <= target.max,
            `${target.name}: ${state.state} outside ${target.min}..${target.max}`,
          );
        } else {
          assert.ok(state.text.trim().length > 0, `${target.name}: empty text`);
        }
      }
    } finally {
      await app.stop();
    }
  });
}

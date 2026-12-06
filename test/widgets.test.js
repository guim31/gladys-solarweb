// -----------------------------------------------------------------------------
// The "Solar.web" widget: valid for the core (validateWidgetContent), within
// its budget, bound to the features Gladys has, one system per instance, the
// optional blocks hidden by their settings, no request of its own once read.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';
import { createWorld } from './helpers/world.js';
import { GEN24, SYMO } from './helpers/fakeSolarweb.js';

async function content(world, settings = {}, language = 'fr') {
  const ack = await world.gladys.fake.widgetGet('pv_system', { settings, language });
  assert.equal(ack.success, true);
  const result = ack.data.content;
  assert.deepEqual(validateWidgetContent(result), [], 'valid for the core');
  assert.ok(result.components.length <= 8, 'within the budget');
  assert.ok(result.components.filter((c) => c.type === 'text').length <= 2);
  return result;
}

test('bound to the created features, with the chart and the status list', async () => {
  const world = await createWorld();
  const requests = world.solarweb.requests.length;
  const result = await content(world);
  const created = new Set(
    world.gladys.fake.discoveredDevices.flatMap((d) => d.features.map((f) => f.external_id)),
  );
  const tiles = result.components.filter((c) => c.type === 'value');
  assert.equal(tiles.length, 6);
  for (const tile of tiles) {
    assert.ok(created.has(tile.device_feature), `${tile.device_feature} exists`);
  }
  const chart = result.components.find((c) => c.type === 'chart');
  assert.equal(chart.device_features.length, 2);
  const status = result.components.find((c) => c.type === 'status');
  const labels = status.items.map((item) =>
    typeof item.label === 'string' ? item.label : item.label.en,
  );
  assert.deepEqual(labels, [
    'GEN24 house',
    'Self-consumption',
    'Self-sufficiency',
    'Battery',
    'This month',
    'This year',
    'Measured at',
  ]);
  assert.equal(status.items[0].value.fr, 'En ligne');
  assert.equal(status.items[1].value.fr, '100 %');
  assert.equal(status.items[4].value.fr, '612,3 kWh');
  // 08:12 UTC in Berlin.
  assert.equal(status.items.at(-1).value, '10:12');
  assert.equal(world.solarweb.requests.length, requests, 'no request to Solar.web');
  await world.app.stop();
});

test('one system per instance: the chosen one, the first by default, an unknown one said', async () => {
  const world = await createWorld();
  const symo = await content(world, { device: world.device(SYMO).external_id });
  assert.equal(symo.components.filter((c) => c.type === 'value').length, 2, 'solar and today');
  const first = await content(world, {});
  assert.equal(first.components.filter((c) => c.type === 'value').length, 6);
  const gone = await content(world, { device: 'ext:test-integration:system:other' });
  assert.equal(gone.components[0].type, 'text');
  assert.match(gone.components[0].text.fr, /plus suivie/);
  await world.app.stop();
});

test('the chart and the status list can be hidden', async () => {
  const world = await createWorld();
  const result = await content(world, { show_chart: false, show_status: false });
  assert.deepEqual([...new Set(result.components.map((c) => c.type))], ['value']);
  await world.app.stop();
});

test('nothing added to Gladys: a sentence, and no request to Solar.web', async () => {
  const world = await createWorld({ create: false });
  const requests = world.solarweb.requests.length;
  const result = await content(world);
  assert.match(result.components[0].text.fr, /onglet Découverte/);
  assert.equal(world.solarweb.requests.length, requests);
  await world.app.stop();
});

test('the status list shows the name given in Gladys', async () => {
  const world = await createWorld({ systems: [GEN24] });
  world.gladys.devices[0].name = 'Toit maison';
  const status = (await content(world)).components.find((c) => c.type === 'status');
  assert.equal(status.items[0].label, 'Toit maison');
  await world.app.stop();
});

test('not configured, nothing read: a sentence', async () => {
  const empty = await createWorld({ config: { access_key_id: '' } });
  const result = await content(empty);
  assert.match(result.components[0].text.fr, /clé d'accès/);
  await empty.app.stop();

  const down = await createWorld({
    store: undefined,
    before: (solarweb) => {
      solarweb.state.down = true;
    },
  });
  const none = await content(down);
  assert.match(none.components[0].text.en, /Solar\.web/);
  await down.app.stop();
});

test('the last error appears in the status list', async () => {
  const world = await createWorld({
    systems: [GEN24],
    before: (solarweb) =>
      solarweb.addMessage(GEN24, {
        stateCode: 475,
        logDateTime: '2026-06-21T07:00:00Z',
        text: 'Isolation Error',
      }),
  });
  const status = (await content(world)).components.find((c) => c.type === 'status');
  const item = status.items.find((i) => i.icon === 'alert-triangle');
  assert.equal(item.value.es, 'Código 475 · Isolation Error');
  await world.app.stop();
});

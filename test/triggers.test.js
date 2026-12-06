// -----------------------------------------------------------------------------
// The scene triggers, through the whole integration: a system going offline,
// a new error message, the export crossing the threshold — once per event,
// nothing replayed at start-up.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from './helpers/world.js';
import { GEN24, SYMO } from './helpers/fakeSolarweb.js';
import { exportHysteresis } from '../src/triggers.js';

const MIN = 60 * 1000;
const events = (world, key) => world.gladys.fake.sceneEvents.filter((event) => event.key === key);

async function next(world, minutes = 5) {
  world.clock.advance(minutes * MIN);
  await world.app.cycle();
}

test('system_offline: once when Solar.web loses the system, not at start-up', async () => {
  const world = await createWorld({
    before: (solarweb) => solarweb.setOnline(SYMO, false),
  });
  await next(world);
  assert.equal(events(world, 'system_offline').length, 0, 'offline from the start: no event');
  world.solarweb.setOnline(SYMO, true);
  await next(world);
  world.solarweb.setOnline(SYMO, false);
  await next(world);
  await next(world);
  const fired = events(world, 'system_offline');
  assert.equal(fired.length, 1);
  assert.deepEqual(fired[0].data, { device: world.device(SYMO).external_id, system: 'Symo barn' });
  await world.app.stop();
});

test('error_message: each new error once, the old ones and the events never', async () => {
  const world = await createWorld({
    systems: [GEN24],
    before: (solarweb) =>
      solarweb.addMessage(GEN24, {
        stateCode: 46,
        logDateTime: '2026-06-21T06:00:00Z',
        text: 'Communication error between inverter and battery',
      }),
  });
  assert.equal(events(world, 'error_message').length, 0, 'already there at start-up');
  assert.equal(
    world.state(GEN24, 'last_error'),
    'Code 46 · Communication error between inverter and battery',
  );
  world.solarweb.addMessage(GEN24, {
    stateCode: 509,
    logDateTime: '2026-06-21T08:30:00Z',
    text: 'No Feed In For 24 Hours',
  });
  world.solarweb.addMessage(GEN24, {
    stateType: 'Event',
    stateSeverity: 'Information',
    stateCode: 1,
    logDateTime: '2026-06-21T08:31:00Z',
    text: 'Startup',
  });
  // Same second as another error: both count.
  world.solarweb.addMessage(GEN24, {
    stateCode: 475,
    logDateTime: '2026-06-21T08:30:00Z',
    text: 'Isolation Error',
  });
  await next(world, 60);
  await next(world, 60);
  const fired = events(world, 'error_message');
  assert.equal(fired.length, 2);
  assert.deepEqual(
    fired.map((event) => event.data.code),
    [509, 475],
  );
  assert.deepEqual(fired[0].data, {
    device: world.device(GEN24).external_id,
    system: 'GEN24 house',
    code: 509,
    message: 'No Feed In For 24 Hours',
  });
  assert.equal(world.state(GEN24, 'last_error'), 'Code 475 · Isolation Error');
  await world.app.stop();
});

test('export_above_threshold: once above, again only after going back under', async () => {
  const world = await createWorld({ systems: [GEN24], config: { export_threshold: 1500 } });
  const setExport = (watts) => world.solarweb.setChannel(GEN24, 'PowerFeedIn', -watts);
  for (const watts of [1200, 1600, 1800, 1450, 1600]) {
    setExport(watts);
    await next(world);
  }
  assert.equal(events(world, 'export_above_threshold').length, 1, 'hysteresis of 150 W');
  setExport(1000);
  await next(world);
  setExport(2100.4);
  await next(world);
  const fired = events(world, 'export_above_threshold');
  assert.equal(fired.length, 2);
  assert.deepEqual(fired[1].data, {
    device: world.device(GEN24).external_id,
    system: 'GEN24 house',
    power: 2100,
  });
  assert.equal(exportHysteresis(500), 100);
  assert.equal(exportHysteresis(3000), 300);
  await world.app.stop();
});

test('export_above_threshold: already above at start-up does not fire; 0 disables it', async () => {
  const world = await createWorld({
    systems: [GEN24],
    before: (solarweb) => solarweb.setChannel(GEN24, 'PowerFeedIn', -3000),
  });
  await next(world);
  assert.equal(events(world, 'export_above_threshold').length, 0);
  await world.app.stop();

  const off = await createWorld({ systems: [GEN24], config: { export_threshold: 0 } });
  off.solarweb.setChannel(GEN24, 'PowerFeedIn', -3000);
  await next(off);
  assert.equal(events(off, 'export_above_threshold').length, 0);
  await off.app.stop();
});

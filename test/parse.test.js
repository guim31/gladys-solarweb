// -----------------------------------------------------------------------------
// The parsers, on the documentation's own example answers (fixtures): signs
// of the power flow, systems without Smart Meter, inactive devices, the two
// shapes of the messages answer, and null kept as null.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  isErrorMessage,
  parseAggregate,
  parseDevices,
  parseFlow,
  parseMessages,
  parseSystems,
} from '../src/solarweb/parse.js';
import { SolarwebError } from '../src/solarweb/client.js';

const fixture = async (name) =>
  JSON.parse(await readFile(new URL(`./fixtures/solarweb/${name}`, import.meta.url), 'utf8'));

test('pvsystems: id (lowercased), name, time zone, peak power', async () => {
  const systems = parseSystems(await fixture('pvsystems.json'));
  assert.deepEqual(systems[0], {
    id: '11111111-2222-3333-4444-555555555555',
    name: 'GEN24 house',
    timeZone: 'Europe/Berlin',
    peakPower: 1900,
  });
  assert.equal(parseSystems({ pvSystems: [{ pvSystemId: 'ABC', name: '' }] })[0].name, null);
  assert.equal(parseSystems({ pvSystems: [{ pvSystemId: 'ABC' }] })[0].id, 'abc');
  assert.deepEqual(parseSystems({ pvSystems: null }), []);
  assert.throws(() => parseSystems([]), SolarwebError);
});

test('devices: Smart Meter and battery found, inactive ones ignored', async () => {
  assert.deepEqual(parseDevices(await fixture('devices-gen24.json')), {
    hasMeter: true,
    hasBattery: true,
    batteryCapacity: 26670,
    inverters: 1,
  });
  // The Symo has an old, deactivated battery: not a battery.
  assert.deepEqual(parseDevices(await fixture('devices-symo.json')), {
    hasMeter: false,
    hasBattery: false,
    batteryCapacity: null,
    inverters: 1,
  });
});

test('flowdata (GEN24, Swagger example): the house imports what the panels do not give', async () => {
  const flow = parseFlow(await fixture('flowdata-gen24.json'));
  assert.equal(flow.online, true);
  assert.equal(flow.battMode, '4');
  assert.equal(flow.loggedAt, Date.parse('2026-05-20T08:12:13Z'));
  assert.equal(flow.pv, 1499.49);
  assert.equal(flow.grid, 2538, 'positive: from the grid');
  assert.equal(flow.load, -4037.49, 'negative: the house consumes');
  // PV + grid = load: the documented signs hold on the example.
  assert.ok(Math.abs(flow.pv + flow.grid + flow.load) < 1);
  assert.equal(flow.battery, 0);
  assert.equal(flow.output, null);
  assert.equal(Math.round(flow.soc * 100), 863);
  assert.equal(flow.selfConsumption, 100);
  assert.equal(flow.selfSufficiency, 37.14);
});

test('flowdata (manual example): export is negative, battery mode as a name', () => {
  const flow = parseFlow({
    pvSystemId: '04d81b82-7861-4e36-8e7f-41036ce711a4',
    status: { isOnline: true, battMode: 'Normal' },
    data: {
      logDateTime: '2019-06-18T14:01:57Z',
      channels: [
        { channelName: 'PowerFeedIn', channelType: 'Power', unit: 'W', value: -496.01 },
        { channelName: 'PowerLoad', channelType: 'Power', unit: 'W', value: -186.89 },
        { channelName: 'PowerBattCharge', channelType: 'Power', unit: 'W', value: -500 },
        { channelName: 'PowerPV', channelType: 'Power', unit: 'W', value: 1682.9 },
      ],
    },
  });
  assert.equal(flow.grid, -496.01);
  assert.equal(flow.battery, -500, 'negative: charging');
  assert.equal(flow.battMode, 'Normal');
  assert.equal(flow.soc, null, 'a channel absent is null');
});

test('flowdata without Smart Meter: PowerOutput only; an empty answer stays null', async () => {
  const flow = parseFlow(await fixture('flowdata-symo.json'));
  assert.equal(flow.pv, null);
  assert.equal(flow.output, 2840.5);
  assert.equal(flow.grid, null);
  // "Sometimes NULL values are returned" (manual): no data block at all.
  const empty = parseFlow({ pvSystemId: 'x', status: { isOnline: false } });
  assert.equal(empty.online, false);
  assert.equal(empty.pv, null);
  assert.throws(() => parseFlow({ pvSystemId: 'x' }), SolarwebError);
});

test('aggrdata: production with or without Smart Meter, an empty period', async () => {
  const day = parseAggregate(await fixture('aggrdata-gen24-day.json'));
  assert.equal(day.period, '2025-08-01');
  assert.equal(day.production, 28069.4997);
  assert.equal(day.selfConsumption, 13221.217);
  const noMeter = parseAggregate({
    pvSystemId: 'x',
    data: [
      {
        logDateTime: '2026',
        channels: [
          { channelName: 'EnergyProductionTotal', value: null },
          { channelName: 'EnergyOutput', value: 1234 },
        ],
      },
    ],
  });
  assert.equal(noMeter.production, 1234);
  assert.deepEqual(parseAggregate({ pvSystemId: 'x', data: [] }), {
    period: null,
    production: null,
    selfConsumption: null,
  });
});

test('messages: the Swagger object and the bare array of the manual', async () => {
  const [message] = parseMessages(await fixture('messages-swagger.json'));
  assert.deepEqual(message, {
    deviceId: '11111111-2222-3333-4444-555555555555',
    code: 46,
    severity: 'Error',
    type: 'NonLegacy',
    at: Date.parse('2026-03-13T12:02:06Z'),
    text: 'Communication error between inverter and battery',
  });
  assert.ok(isErrorMessage(message));
  const bare = parseMessages([
    { stateType: 'Error', stateCode: 509, logDateTime: '2019-01-08T09:32:00Z', text: 'No Feed In' },
    { stateType: 'Event', stateSeverity: 'Information', stateCode: 1, text: 'Startup' },
  ]);
  assert.equal(bare.length, 2);
  assert.deepEqual(bare.map(isErrorMessage), [true, false]);
  assert.deepEqual(parseMessages({ messages: null }), []);
});

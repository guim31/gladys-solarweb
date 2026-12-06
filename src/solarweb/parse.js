// -----------------------------------------------------------------------------
// The answers of the Solar.web Query API, turned into plain values.
//
// Sources: the API documentation (Solar.web Query API manual, "Flowdata",
// "Aggregated data", "System messages") and the Swagger of
// https://swqapi.solarweb.com. A value the API leaves null stays null: the
// documentation warns that the power flow sometimes comes back empty while
// Solar.web waits for the devices, and a missing value must never be
// published as 0.
//
// Signs of the power flow (manual, Flowdata): "Positive values are going to
// the inverter, negative values from the inverter to somewhere else", and
// "PowerBattCharge is negative when charging". So:
//   PowerFeedIn     > 0 import from the grid, < 0 export to the grid
//   PowerLoad       < 0 the house consuming
//   PowerBattCharge > 0 the battery discharging, < 0 charging
//   PowerPV         > 0 solar production
// PowerOutput replaces them all when the system has no Smart Meter.
// -----------------------------------------------------------------------------

import { SolarwebError } from './client.js';

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** A finite number, or null. */
export function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

/** A short text, or null. */
function toText(value, max = 200) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim().slice(0, max) : null;
}

/** A timestamp in ms, or null. */
function toTime(value) {
  if (typeof value !== 'string') return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** The channels of a data block, by name: `{ PowerPV: 1234, ... }`. */
export function channelMap(channels) {
  const map = {};
  for (const channel of Array.isArray(channels) ? channels : []) {
    if (isObject(channel) && typeof channel.channelName === 'string') {
      map[channel.channelName] = channel.value;
    }
  }
  return map;
}

/**
 * GET /pvsystems
 * @returns {{ id: string, name: string|null, timeZone: string|null, peakPower: number|null }[]}
 */
export function parseSystems(body) {
  if (!isObject(body) || (body.pvSystems !== null && !Array.isArray(body.pvSystems ?? []))) {
    throw new SolarwebError('unexpected answer to /pvsystems', { kind: 'format' });
  }
  return (body.pvSystems ?? [])
    .filter((system) => isObject(system) && typeof system.pvSystemId === 'string')
    .map((system) => ({
      id: system.pvSystemId.toLowerCase(),
      name: toText(system.name, 60),
      timeZone: toText(system.timeZone, 60),
      peakPower: toNumber(system.peakPower),
    }));
}

/**
 * GET /pvsystems/{id}/devices: what the system has (active devices only).
 * @returns {{ hasMeter: boolean, hasBattery: boolean, batteryCapacity: number|null, inverters: number }}
 */
export function parseDevices(body) {
  if (!isObject(body)) {
    throw new SolarwebError('unexpected answer to /devices', { kind: 'format' });
  }
  const devices = (Array.isArray(body.devices) ? body.devices : []).filter(
    (device) => isObject(device) && device.isActive !== false,
  );
  const ofType = (type) =>
    devices.filter((device) => String(device.deviceType ?? '').toLowerCase() === type);
  const batteries = ofType('battery');
  const capacities = batteries.map((battery) => toNumber(battery.capacity)).filter((c) => c > 0);
  return {
    hasMeter: ofType('smartmeter').length > 0,
    hasBattery: batteries.length > 0,
    batteryCapacity: capacities.length > 0 ? capacities.reduce((a, b) => a + b, 0) : null,
    inverters: ofType('inverter').length,
  };
}

/**
 * GET /pvsystems/{id}/flowdata
 * @returns {object} the flow, every power in W (signed as the API signs it)
 */
export function parseFlow(body) {
  if (!isObject(body) || !isObject(body.status)) {
    throw new SolarwebError('unexpected answer to /flowdata', { kind: 'format' });
  }
  const data = isObject(body.data) ? body.data : {};
  const ch = channelMap(data.channels);
  const battMode = body.status.battMode;
  const values = [
    'PowerPV',
    'PowerFeedIn',
    'PowerLoad',
    'PowerBattCharge',
    'PowerOutput',
    'BattSOC',
  ];
  return {
    // Every channel null: Solar.web did not get the data in time (manual).
    empty: values.every((name) => toNumber(ch[name]) === null),
    online: typeof body.status.isOnline === 'boolean' ? body.status.isOnline : null,
    // A name ("Normal") in the Swagger, a number in older answers.
    battMode:
      typeof battMode === 'string' && battMode !== ''
        ? battMode
        : Number.isFinite(battMode)
          ? String(battMode)
          : null,
    loggedAt: toTime(data.logDateTime),
    pv: toNumber(ch.PowerPV),
    grid: toNumber(ch.PowerFeedIn),
    load: toNumber(ch.PowerLoad),
    battery: toNumber(ch.PowerBattCharge),
    output: toNumber(ch.PowerOutput),
    soc: toNumber(ch.BattSOC),
    selfConsumption: toNumber(ch.RateSelfConsumption),
    selfSufficiency: toNumber(ch.RateSelfSufficiency),
  };
}

// Channels asked for: each one is a billed data point per period.
export const DAY_CHANNELS = ['EnergyProductionTotal', 'EnergyOutput', 'EnergySelfConsumption'];
export const PERIOD_CHANNELS = ['EnergyProductionTotal', 'EnergyOutput'];

/**
 * GET /pvsystems/{id}/aggrdata?from=<period>&duration=1: one period.
 * @returns {{ period: string|null, production: number|null, selfConsumption: number|null }} Wh
 */
export function parseAggregate(body) {
  if (!isObject(body) || (body.data !== null && !Array.isArray(body.data ?? []))) {
    throw new SolarwebError('unexpected answer to /aggrdata', { kind: 'format' });
  }
  const first = (body.data ?? []).find(isObject);
  if (!first) {
    return { period: null, production: null, selfConsumption: null };
  }
  const ch = channelMap(first.channels);
  return {
    period: typeof first.logDateTime === 'string' ? first.logDateTime : null,
    // EnergyProductionTotal needs a Smart Meter; EnergyOutput is the
    // production of a system without one.
    production: toNumber(ch.EnergyProductionTotal) ?? toNumber(ch.EnergyOutput),
    selfConsumption: toNumber(ch.EnergySelfConsumption),
  };
}

/**
 * GET /pvsystems/{id}/messages/{lang}: an object with `messages` (Swagger),
 * or a bare array (older manual examples).
 * @returns {{ deviceId: string|null, code: number|null, severity: string|null, type: string|null, at: number|null, text: string|null }[]}
 */
export function parseMessages(body) {
  const list = Array.isArray(body) ? body : isObject(body) ? body.messages : undefined;
  if (list === null || list === undefined) return [];
  if (!Array.isArray(list)) {
    throw new SolarwebError('unexpected answer to /messages', { kind: 'format' });
  }
  return list.filter(isObject).map((message) => ({
    deviceId: toText(message.deviceId, 60),
    code: Number.isInteger(message.stateCode) ? message.stateCode : null,
    severity: toText(message.stateSeverity, 20),
    type: toText(message.stateType, 20),
    at: toTime(message.logDateTime),
    text: toText(message.text, 200),
  }));
}

/** An error message (not an event nor an information). */
export function isErrorMessage(message) {
  return (
    String(message.severity ?? '').toLowerCase() === 'error' ||
    String(message.type ?? '').toLowerCase() === 'error'
  );
}

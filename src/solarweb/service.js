// -----------------------------------------------------------------------------
// What the integration knows about the PV systems of the key: the inventory
// (which systems, what each one has) and the latest readings of each.
//
// Inventory. `discover()` lists the systems of the key (/pvsystems), keeps
// the ones the user follows, and reads what each one has (/devices: a Smart
// Meter gives the grid and house flows, a battery its level and flows). What
// was seen once stays known: a battery missing from one answer must not make
// features disappear from the Discovery tab. The inventory is kept in /data,
// so the devices are published again after a restart even if Solar.web is
// down.
//
// Readings. Three paces, chosen for the data-point billing of the API:
//   - the power flow (/flowdata, one data point) at the configured interval;
//   - the energies of the day, month and year (/aggrdata, one data point per
//     channel and period) once an hour: Solar.web aggregates hourly;
//   - the error messages (/messages, one data point per message returned)
//     once an hour, only those since the previous check.
// -----------------------------------------------------------------------------

import { createHash } from 'node:crypto';
import {
  DAY_CHANNELS,
  PERIOD_CHANNELS,
  isErrorMessage,
  parseAggregate,
  parseDevices,
  parseFlow,
  parseMessages,
  parseSystems,
} from './parse.js';
import { SolarwebError } from './client.js';

export const ENERGY_PERIOD_MS = 60 * 60 * 1000;
export const MESSAGES_PERIOD_MS = 60 * 60 * 1000;
// The first message check looks this far back (no scene event for those).
export const MESSAGES_LOOKBACK_MS = 24 * 60 * 60 * 1000;
const MESSAGES_PAGE = 100;
const MESSAGES_MAX_PAGES = 5;
const STORE_KEY = 'inventory';

/** Not the key itself: enough to tell that the key changed. */
export function keyFingerprint(accessKeyId) {
  return createHash('sha256').update(accessKeyId).digest('hex').slice(0, 16);
}

/** Year, month and day of an instant in a time zone, as the API encodes them. */
export function localDate(ms, timeZone, fallbackTimeZone) {
  const format = (zone) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: zone || undefined,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(ms));
  let parts;
  try {
    parts = format(timeZone);
  } catch {
    // An unknown time zone name: the one of Gladys, then UTC, rather than a crash.
    try {
      parts = format(fallbackTimeZone);
    } catch {
      parts = format('UTC');
    }
  }
  const get = (type) => parts.find((part) => part.type === type).value;
  const year = get('year');
  const month = get('month');
  const day = get('day');
  return { year, month: `${year}-${month}`, day: `${year}-${month}-${day}` };
}

/** "2026-06-21T08:00:00Z": the API wants no milliseconds. */
const isoSeconds = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

/**
 * @param {object} options
 * @param {{ get: Function }} options.client
 * @param {{ read: Function, write: Function }} options.store
 * @param {string} options.fingerprint keyFingerprint() of the key in use
 * @param {() => number} [options.now]
 * @param {string} [options.defaultTimeZone] when a system gives none
 */
export function createSolarwebService({
  client,
  store,
  fingerprint,
  now = () => Date.now(),
  defaultTimeZone,
}) {
  let inventory = null;
  const readings = new Map(); // system id → reading

  function readingOf(id) {
    if (!readings.has(id)) {
      readings.set(id, {
        flow: null,
        flowAt: null,
        energy: null,
        energyAt: null,
        energyDay: null,
        lastError: null,
        seenErrors: new Set(),
        messagesCheckedAt: null,
        messagesDenied: false,
      });
    }
    return readings.get(id);
  }

  async function persist() {
    await store.write(STORE_KEY, inventory).catch(() => {});
  }

  /** A system's capabilities: the union of what was ever seen. */
  function mergeSystem(known, found) {
    if (!known) return found;
    return {
      ...found,
      name: found.name ?? known.name,
      timeZone: found.timeZone ?? known.timeZone,
      hasMeter: known.hasMeter || found.hasMeter,
      hasBattery: known.hasBattery || found.hasBattery,
      batteryCapacity: found.batteryCapacity ?? known.batteryCapacity,
    };
  }

  /** The flow shows what the devices list may have missed. */
  function learnFromFlow(system, flow) {
    const hasMeter = system.hasMeter || flow.grid !== null || flow.load !== null;
    const hasBattery = system.hasBattery || flow.soc !== null;
    if (hasMeter !== system.hasMeter || hasBattery !== system.hasBattery) {
      system.hasMeter = hasMeter;
      system.hasBattery = hasBattery;
      return true;
    }
    return false;
  }

  return {
    get inventory() {
      return inventory;
    },
    reading(id) {
      return readingOf(id);
    },

    /** The inventory kept in /data, when it belongs to the same key. */
    async load() {
      const saved = await store.read(STORE_KEY);
      if (saved?.fingerprint === fingerprint && Array.isArray(saved.systems)) {
        inventory = saved;
      }
      return inventory;
    },

    /**
     * List the systems of the key and what each one has.
     * @param {string[]} followed system ids; empty: every system of the key
     * @returns {Promise<{ inventory: object, changed: boolean, missing: string[], errors: object[] }>}
     * @throws SolarwebError when the list cannot be read
     */
    async discover(followed) {
      const listed = parseSystems(await client.get('/pvsystems', { offset: 0, limit: 1000 }));
      const chosen =
        followed.length > 0 ? listed.filter((system) => followed.includes(system.id)) : listed;
      const missing = followed.filter((id) => !listed.some((system) => system.id === id));
      const errors = [];
      const systems = [];
      for (const entry of chosen) {
        const known = inventory?.systems.find((system) => system.id === entry.id) ?? null;
        let caps = { hasMeter: false, hasBattery: false, batteryCapacity: null };
        try {
          caps = parseDevices(await client.get(`/pvsystems/${entry.id}/devices`));
        } catch (err) {
          if (err instanceof SolarwebError && ['auth', 'rate_limit'].includes(err.kind)) {
            throw err;
          }
          errors.push({ system: entry.id, err });
        }
        systems.push(
          mergeSystem(known, {
            id: entry.id,
            name: entry.name,
            timeZone: entry.timeZone,
            hasMeter: caps.hasMeter,
            hasBattery: caps.hasBattery,
            batteryCapacity: caps.batteryCapacity,
          }),
        );
      }
      const next = { fingerprint, systems };
      const changed = JSON.stringify(next) !== JSON.stringify(inventory);
      inventory = next;
      if (changed) await persist();
      return { inventory, changed, missing, errors };
    },

    /**
     * The power flow of one system.
     * @returns {Promise<{ flow: object, capabilitiesChanged: boolean }>}
     */
    async readFlow(system) {
      const flow = parseFlow(await client.get(`/pvsystems/${system.id}/flowdata`));
      const reading = readingOf(system.id);
      // An empty answer keeps the last real values (only the online state is new).
      reading.flow = flow.empty && reading.flow ? { ...reading.flow, online: flow.online } : flow;
      reading.flowAt = now();
      const capabilitiesChanged = learnFromFlow(system, flow);
      if (capabilitiesChanged) await persist();
      return { flow, capabilitiesChanged };
    },

    /** Whether the energies are due (hourly, or a new day in the system's zone). */
    energyDue(system) {
      const reading = readingOf(system.id);
      if (reading.energyAt === null) return true;
      const today = localDate(now(), system.timeZone ?? defaultTimeZone, defaultTimeZone).day;
      return today !== reading.energyDay || now() - reading.energyAt >= ENERGY_PERIOD_MS * 0.95;
    },

    /**
     * Production of the day, month and year, and self-consumption of the day,
     * in the system's own time zone.
     * @returns {Promise<{ day: number|null, month: number|null, year: number|null, selfConsumptionDay: number|null }>} Wh
     */
    async readEnergy(system) {
      const at = now();
      const date = localDate(at, system.timeZone ?? defaultTimeZone, defaultTimeZone);
      const path = `/pvsystems/${system.id}/aggrdata`;
      const day = parseAggregate(
        await client.get(path, { from: date.day, duration: 1, channel: DAY_CHANNELS.join(',') }),
      );
      const month = parseAggregate(
        await client.get(path, {
          from: date.month,
          duration: 1,
          channel: PERIOD_CHANNELS.join(','),
        }),
      );
      const year = parseAggregate(
        await client.get(path, {
          from: date.year,
          duration: 1,
          channel: PERIOD_CHANNELS.join(','),
        }),
      );
      const energy = {
        // No data yet for a period that just started: nothing produced.
        day: day.period === null ? 0 : day.production,
        month: month.period === null ? 0 : month.production,
        year: year.period === null ? 0 : year.production,
        selfConsumptionDay: day.period === null ? 0 : day.selfConsumption,
      };
      const reading = readingOf(system.id);
      reading.energy = energy;
      reading.energyAt = at;
      reading.energyDay = date.day;
      return energy;
    },

    messagesDue(system) {
      const reading = readingOf(system.id);
      if (reading.messagesDenied) {
        // Supervisor rights needed: asked again once a day only.
        return now() - reading.messagesCheckedAt >= 24 * 60 * 60 * 1000;
      }
      return (
        reading.messagesCheckedAt === null ||
        now() - reading.messagesCheckedAt >= MESSAGES_PERIOD_MS * 0.95
      );
    },

    /**
     * The error messages logged since the previous check (the last 24 hours
     * the first time), oldest first.
     * @param {string} language ISO 639-1 code of the texts
     * @returns {Promise<{ fresh: object[], first: boolean, denied: boolean }>}
     */
    async readMessages(system, language) {
      const reading = readingOf(system.id);
      const at = now();
      const first = reading.messagesCheckedAt === null || reading.messagesDenied;
      const from = first ? at - MESSAGES_LOOKBACK_MS : reading.messagesCheckedAt;
      let list = [];
      try {
        // Errors only, filtered by Solar.web: every message returned is billed.
        for (let page = 0; page < MESSAGES_MAX_PAGES; page += 1) {
          const batch = parseMessages(
            await client.get(`/pvsystems/${system.id}/messages/${language}`, {
              from: isoSeconds(from),
              stateseverity: 'error',
              offset: page * MESSAGES_PAGE,
              limit: MESSAGES_PAGE,
            }),
          );
          list = list.concat(batch);
          if (batch.length < MESSAGES_PAGE) break;
        }
      } catch (err) {
        if (err instanceof SolarwebError && err.kind === 'forbidden') {
          reading.messagesDenied = true;
          reading.messagesCheckedAt = at;
          return { fresh: [], first, denied: true };
        }
        throw err;
      }
      reading.messagesDenied = false;
      reading.messagesCheckedAt = at;
      const keyOf = (message) =>
        `${message.code}|${message.at}|${message.deviceId}|${message.text}`;
      const errors = list
        .filter(isErrorMessage)
        .sort((a, b) => (a.at ?? 0) - (b.at ?? 0))
        .filter((message) => !reading.seenErrors.has(keyOf(message)));
      for (const message of errors) reading.seenErrors.add(keyOf(message));
      // Bounded: the oldest keys go first (a Set keeps the insertion order).
      for (const key of reading.seenErrors) {
        if (reading.seenErrors.size <= 500) break;
        reading.seenErrors.delete(key);
      }
      if (errors.length > 0) {
        reading.lastError = errors[errors.length - 1];
      }
      return { fresh: errors, first, denied: false };
    },

    /** Another key or another list of systems: forget the readings. */
    reset() {
      readings.clear();
    },
  };
}

// -----------------------------------------------------------------------------
// One Gladys device per PV system followed, built from the inventory, and its
// states, built from the latest readings.
//
// The external id comes from the pvSystemId (a GUID Solar.web never changes).
// Feature keys and names are those of the local Fronius integration where
// they mean the same thing. A feature exists only when the system measures
// it: no Smart Meter, no house consumption nor grid exchange; no battery, no
// battery level nor flows.
//
// The API signs the flows; the device publishes positive values only, one
// feature per direction (see src/solarweb/parse.js for the signs).
//
// Refresh: every 5 minutes or more, beyond the core's polling list (60 s at
// most). The devices say `should_poll: false` and the container pushes the
// states from its own timer.
// -----------------------------------------------------------------------------

import {
  DEVICE_FEATURE_CATEGORIES as C,
  DEVICE_FEATURE_TYPES as T,
  DEVICE_FEATURE_UNITS as U,
} from '@gladysassistant/integration-sdk';
import { DEVICE_NAMES, ERROR_TEXTS, FEATURE_NAMES, pick } from './i18n.js';

export const SYSTEM_TYPE = 'system';

export const FEATURES = {
  pvPower: 'pv_power',
  homePower: 'home_power',
  gridImport: 'grid_import_power',
  gridExport: 'grid_export_power',
  batteryLevel: 'battery_level',
  batteryCharge: 'battery_charge_power',
  batteryDischarge: 'battery_discharge_power',
  productionToday: 'production_today',
  productionMonth: 'production_month',
  productionYear: 'production_year',
  selfConsumptionToday: 'self_consumption_today',
  lastError: 'last_error',
};

// Display bounds (the core never applies them to the values).
const KIND = {
  power: { unit: U.WATT, min: 0, max: 100000 },
  percent: { unit: U.PERCENT, min: 0, max: 100 },
  dayEnergy: { unit: U.KILOWATT_HOUR, min: 0, max: 10000 },
  monthEnergy: { unit: U.KILOWATT_HOUR, min: 0, max: 100000 },
  yearEnergy: { unit: U.KILOWATT_HOUR, min: 0, max: 1000000 },
  text: { min: 0, max: 0 },
};

const COUPLES = {
  productionPower: [C.ENERGY_PRODUCTION_SENSOR, T.ENERGY_PRODUCTION_SENSOR.POWER],
  productionToday: [C.ENERGY_PRODUCTION_SENSOR, T.ENERGY_PRODUCTION_SENSOR.DAILY_PRODUCTION],
  // A month or a year of production: no dedicated type in Gladys, and not an
  // index (it goes back to zero), so a plain energy value.
  energy: [C.ENERGY_SENSOR, T.ENERGY_SENSOR.ENERGY],
  homePower: [C.HOME_OUTPUT_SENSOR, T.HOME_OUTPUT_SENSOR.POWER],
  gridImportPower: [C.GRID_SENSOR, T.GRID_SENSOR.INPUT_POWER],
  gridExportPower: [C.GRID_SENSOR, T.GRID_SENSOR.OUTPUT_POWER],
  batteryLevel: [C.BATTERY_STORAGE, T.BATTERY_STORAGE.BATTERY_LEVEL],
  batteryCharge: [C.BATTERY_STORAGE, T.BATTERY_STORAGE.CHARGE_POWER],
  batteryDischarge: [C.BATTERY_STORAGE, T.BATTERY_STORAGE.DISCHARGE_POWER],
  text: [C.TEXT, T.TEXT.TEXT],
};

export const systemIds = (gladys, system) => gladys.externalIds(SYSTEM_TYPE, system.id);

function feature(ids, key, name, language, [category, type], kind) {
  return {
    name: pick(name, language),
    external_id: ids.feature(key),
    category,
    type,
    ...(kind.unit ? { unit: kind.unit } : {}),
    min: kind.min,
    max: kind.max,
    read_only: true,
    has_feedback: false,
    keep_history: kind !== KIND.text,
  };
}

/** The device of one PV system, ready for publishDiscoveredDevices. */
export function buildDevice(gladys, system, config) {
  const ids = systemIds(gladys, system);
  const { language } = config;
  const F = FEATURES;
  const N = FEATURE_NAMES;
  const f = (key, name, couple, kind) => feature(ids, key, name, language, couple, kind);
  const features = [f(F.pvPower, N.pvPower, COUPLES.productionPower, KIND.power)];
  if (system.hasMeter) {
    features.push(
      f(F.homePower, N.homePower, COUPLES.homePower, KIND.power),
      f(F.gridImport, N.gridImport, COUPLES.gridImportPower, KIND.power),
      f(F.gridExport, N.gridExport, COUPLES.gridExportPower, KIND.power),
    );
  }
  if (system.hasBattery) {
    features.push(
      f(F.batteryLevel, N.batteryLevel, COUPLES.batteryLevel, KIND.percent),
      f(F.batteryCharge, N.batteryCharge, COUPLES.batteryCharge, KIND.power),
      f(F.batteryDischarge, N.batteryDischarge, COUPLES.batteryDischarge, KIND.power),
    );
  }
  features.push(
    f(F.productionToday, N.productionToday, COUPLES.productionToday, KIND.dayEnergy),
    f(F.productionMonth, N.productionMonth, COUPLES.energy, KIND.monthEnergy),
    f(F.productionYear, N.productionYear, COUPLES.energy, KIND.yearEnergy),
  );
  if (system.hasMeter) {
    features.push(
      f(F.selfConsumptionToday, N.selfConsumptionToday, COUPLES.energy, KIND.dayEnergy),
    );
  }
  features.push(f(F.lastError, N.lastError, COUPLES.text, KIND.text));
  return {
    name: system.name ?? pick(DEVICE_NAMES.system, language),
    external_id: ids.device,
    // Refreshed by the container every 5 minutes or more (see the header).
    should_poll: false,
    features,
  };
}

export function buildDevices(gladys, inventory, config) {
  return (inventory?.systems ?? []).map((system) => buildDevice(gladys, system, config));
}

/** Round to a number of decimals (the values move less, fewer states are sent). */
export function round(value, digits) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function numericState(list, externalId, value, digits) {
  if (value !== null && value !== undefined && Number.isFinite(value)) {
    list.push({ device_feature_external_id: externalId, state: round(value, digits) });
  }
}

const positive = (value) => (value === null ? null : Math.max(value, 0));
const kwh = (wh) => (wh === null || wh === undefined ? null : wh / 1000);

/** The text of the last error message: "Code 509 · No feed in for 24 hours". */
export function errorText(message, language) {
  const code = message.code === null ? null : pick(ERROR_TEXTS.code(message.code), language);
  return [code, message.text].filter(Boolean).join(' · ').slice(0, 200);
}

/**
 * The states of one system's device, from its reading.
 * @param {object} reading see service.reading()
 * @param {{ language: string }} config
 */
export function buildStates(gladys, system, reading, config) {
  const ids = systemIds(gladys, system);
  const F = FEATURES;
  const states = [];
  const flow = reading.flow;
  // An empty answer says nothing about the powers: nothing published.
  if (flow && !flow.empty) {
    // PowerPV is null at night on some systems: nothing produced. Without a
    // Smart Meter the inverter output is the production.
    const pv = flow.pv ?? flow.output;
    if (pv !== null || flow.online === true) {
      numericState(states, ids.feature(F.pvPower), Math.max(pv ?? 0, 0), 0);
    }
    if (system.hasMeter) {
      numericState(
        states,
        ids.feature(F.homePower),
        flow.load === null ? null : Math.max(-flow.load, 0),
        0,
      );
      numericState(states, ids.feature(F.gridImport), positive(flow.grid), 0);
      numericState(
        states,
        ids.feature(F.gridExport),
        positive(flow.grid === null ? null : -flow.grid),
        0,
      );
    }
    if (system.hasBattery) {
      numericState(states, ids.feature(F.batteryLevel), flow.soc, 1);
      if (flow.battery !== null) {
        numericState(states, ids.feature(F.batteryCharge), positive(-flow.battery), 0);
        numericState(states, ids.feature(F.batteryDischarge), positive(flow.battery), 0);
      }
    }
  }
  const energy = reading.energy;
  if (energy) {
    numericState(states, ids.feature(F.productionToday), kwh(energy.day), 3);
    numericState(states, ids.feature(F.productionMonth), kwh(energy.month), 2);
    numericState(states, ids.feature(F.productionYear), kwh(energy.year), 1);
    if (system.hasMeter) {
      numericState(states, ids.feature(F.selfConsumptionToday), kwh(energy.selfConsumptionDay), 3);
    }
  }
  const lastError = reading.lastError ? errorText(reading.lastError, config.language) : '';
  if (lastError !== '') {
    states.push({ device_feature_external_id: ids.feature(F.lastError), text: lastError });
  } else if (reading.messagesCheckedAt !== null && !reading.messagesDenied) {
    states.push({
      device_feature_external_id: ids.feature(F.lastError),
      text: pick(ERROR_TEXTS.none, config.language),
    });
  }
  return states;
}

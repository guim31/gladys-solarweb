// -----------------------------------------------------------------------------
// The "Solar.web" dashboard widget, one PV system per instance: solar
// production, house, grid and battery flows, today's production, a chart of
// the day and a status list (online, rates, month, year, last error).
//
// A widget never costs a request to Solar.web (each one is billed): the
// content is built from the last readings. Tiles and chart are bound to the
// published features when the device exists in Gladys (the core then
// animates them live from the states); otherwise the tiles carry the cached
// values.
//
// Settings: the PV system (`source: "devices"`, the first one when empty),
// and one switch per optional block (chart, status list).
//
// Budget of the core: 8 components at most, 2 texts. This content uses at
// most 6 tiles + 1 chart + 1 status = 8, no text.
// -----------------------------------------------------------------------------

import {
  WIDGET_CHART_INTERVALS,
  WIDGET_CHART_TYPES,
  WIDGET_COLORS,
} from '@gladysassistant/integration-sdk';
import {
  BATTERY_MODES,
  WIDGET_MESSAGES,
  WIDGET_TEXT,
  formatNumber,
  localize,
  pick,
} from './i18n.js';
import { FEATURES, errorText, systemIds } from './devices.js';

export const WIDGET_KEY = 'pv_system';
export const WIDGET_TTL_SECONDS = 300;

/** A sentence instead of data (not configured, nothing read yet). */
export function messageContent(message) {
  return {
    ttl_seconds: WIDGET_TTL_SECONDS,
    components: [{ type: 'text', variant: 'body', text: message }],
  };
}

export const notConfiguredContent = () => messageContent(WIDGET_MESSAGES.notConfigured);
export const noDataContent = () => messageContent(WIDGET_MESSAGES.noData);
export const unknownSystemContent = () => messageContent(WIDGET_MESSAGES.unknownSystem);
export const addDeviceContent = () => messageContent(WIDGET_MESSAGES.addDevice);

/** kWh as a short text: one decimal under 1000 kWh, none above (tiles are narrow). */
function energyText(kwhValue, language) {
  return formatNumber(kwhValue, kwhValue >= 1000 ? 0 : 1, language);
}

function percentText(value, language) {
  return language === 'en' ? `${Math.round(value)}%` : `${Math.round(value)} %`;
}

function clockText(ms, timeZone) {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString().slice(11, 16);
  }
}

/**
 * A tile bound to a feature when Gladys has it, the cached value otherwise.
 * @param {Set<string>} created the feature external ids Gladys knows
 */
function tile(created, { label, icon, externalId, value, unit }) {
  if (created.has(externalId)) {
    return { type: 'value', label, icon, device_feature: externalId };
  }
  if (value === null || value === undefined) {
    return null;
  }
  return { type: 'value', label, icon, value, unit };
}

/** Which system a widget instance shows: its setting, or the first one. */
export function chooseSystem(gladys, inventory, settings) {
  const systems = inventory?.systems ?? [];
  const wanted = settings?.device;
  if (!wanted) return systems[0] ?? null;
  return systems.find((system) => systemIds(gladys, system).device === wanted) ?? undefined;
}

/**
 * @param {object} input
 * @param {object} input.gladys only for the external ids
 * @param {object} input.system the inventory entry
 * @param {object} input.reading service.reading(system.id)
 * @param {Set<string>} input.created feature external ids of the devices Gladys has
 * @param {object} [input.settings] widget settings
 * @param {string} [input.timeZone] for the time of the reading
 * @returns {object} the widget content
 */
export function buildSystemContent({ gladys, system, reading, created, settings = {}, timeZone }) {
  const ids = systemIds(gladys, system);
  // An empty answer (every channel null) shows no value rather than 0.
  const flow = reading.flow && !reading.flow.empty ? reading.flow : {};
  const F = FEATURES;
  const watts = (value) =>
    value === null || value === undefined ? null : Math.round(Math.max(value, 0));
  const pv = flow.pv ?? flow.output ?? null;

  const tiles = [
    tile(created, {
      label: WIDGET_TEXT.solar,
      icon: 'sun',
      externalId: ids.feature(F.pvPower),
      value: watts(pv ?? (flow.online === true ? 0 : null)),
      unit: 'W',
    }),
  ];
  if (system.hasMeter) {
    tiles.push(
      tile(created, {
        label: WIDGET_TEXT.house,
        icon: 'home',
        externalId: ids.feature(F.homePower),
        value: watts(flow.load == null ? null : -flow.load),
        unit: 'W',
      }),
      tile(created, {
        label: WIDGET_TEXT.fromGrid,
        icon: 'download',
        externalId: ids.feature(F.gridImport),
        value: watts(flow.grid),
        unit: 'W',
      }),
      tile(created, {
        label: WIDGET_TEXT.toGrid,
        icon: 'upload',
        externalId: ids.feature(F.gridExport),
        value: watts(flow.grid == null ? null : -flow.grid),
        unit: 'W',
      }),
    );
  }
  if (system.hasBattery) {
    tiles.push(
      tile(created, {
        label: WIDGET_TEXT.battery,
        icon: 'battery',
        externalId: ids.feature(F.batteryLevel),
        value: flow.soc == null ? null : Math.round(flow.soc),
        unit: '%',
      }),
    );
  }
  const today = reading.energy?.day;
  tiles.push(
    tile(created, {
      label: WIDGET_TEXT.today,
      icon: 'sunrise',
      externalId: ids.feature(F.productionToday),
      value:
        today === null || today === undefined
          ? null
          : localize((lang) => energyText(today / 1000, lang)),
      unit: 'kWh',
    }),
  );
  const components = tiles.filter(Boolean);

  // The chart needs the history Gladys keeps: only for created features.
  const charted = [
    ids.feature(F.pvPower),
    ...(system.hasMeter ? [ids.feature(F.homePower)] : []),
  ].filter((externalId) => created.has(externalId));
  if (settings.show_chart !== false && charted.length > 0) {
    components.push({
      type: 'chart',
      title: WIDGET_TEXT.chartTitle,
      device_features: charted,
      interval: WIDGET_CHART_INTERVALS.LAST_DAY,
      chart_type: WIDGET_CHART_TYPES.LINE,
    });
  }
  // The name given in Gladys, not the one of the API.
  const name =
    (gladys.devices ?? []).find((device) => device.external_id === ids.device)?.name ?? system.name;
  const items =
    settings.show_status === false ? [] : statusItems({ system, reading, timeZone, name });
  if (items.length > 0) {
    components.push({ type: 'status', items });
  }
  return { ttl_seconds: WIDGET_TTL_SECONDS, components };
}

function statusItems({ system, reading, timeZone, name }) {
  const flow = reading.flow;
  const items = [];
  if (flow && flow.online !== null) {
    items.push({
      label: (name ?? pick(WIDGET_TEXT.system, 'en')).slice(0, 40),
      value: flow.online ? WIDGET_TEXT.online : WIDGET_TEXT.offline,
      icon: flow.online ? 'cloud' : 'cloud-off',
      color: flow.online ? WIDGET_COLORS.SUCCESS : WIDGET_COLORS.DANGER,
    });
  }
  if (flow?.selfConsumption != null) {
    const value = flow.selfConsumption;
    items.push({
      label: WIDGET_TEXT.selfConsumption,
      value: localize((lang) => percentText(value, lang)),
      icon: 'refresh-cw',
    });
  }
  if (flow?.selfSufficiency != null) {
    const value = flow.selfSufficiency;
    items.push({
      label: WIDGET_TEXT.autonomy,
      value: localize((lang) => percentText(value, lang)),
      icon: 'shield',
    });
  }
  if (system.hasBattery && flow?.battMode) {
    const mode = BATTERY_MODES[flow.battMode.toLowerCase().replace(/[^a-z]/g, '')];
    items.push({
      label: WIDGET_TEXT.batteryMode,
      value: mode ?? flow.battMode.slice(0, 40),
      icon: 'battery-charging',
    });
  }
  const energy = reading.energy;
  if (energy?.month != null) {
    const month = energy.month;
    items.push({
      label: WIDGET_TEXT.thisMonth,
      value: localize((lang) => `${energyText(month / 1000, lang)} kWh`),
      icon: 'calendar',
    });
  }
  if (energy?.year != null) {
    const year = energy.year;
    items.push({
      label: WIDGET_TEXT.thisYear,
      value: localize((lang) => `${energyText(year / 1000, lang)} kWh`),
      icon: 'award',
    });
  }
  if (reading.lastError) {
    const message = reading.lastError;
    items.push({
      label: WIDGET_TEXT.lastError,
      value: localize((lang) => errorText(message, lang).slice(0, 40) || '-'),
      icon: 'alert-triangle',
      color: WIDGET_COLORS.WARNING,
    });
  }
  const measured = flow?.loggedAt ?? reading.flowAt;
  if (measured) {
    items.push({
      label: WIDGET_TEXT.updated,
      value: clockText(measured, timeZone),
      icon: 'clock',
    });
  }
  return items.slice(0, 10);
}

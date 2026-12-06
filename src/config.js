// -----------------------------------------------------------------------------
// Configuration of the integration, as filled in by the user from the
// manifest `config_schema`. DEFAULT_CONFIG mirrors the manifest defaults
// (test/manifest.test.js keeps them equal); normalizeConfig() turns whatever
// the form sends into checked values, so the rest of the code never deals
// with an empty or malformed field.
// -----------------------------------------------------------------------------

export const LANGUAGE_OPTIONS = ['fr', 'en', 'de', 'es'];
// Refresh intervals offered in the form, in minutes. Every power-flow request
// is a billed data point (Solar.web Query API pricing): 5 minutes is the
// floor, and the logging interval of most inverters anyway.
export const POLL_INTERVALS_MIN = [5, 10, 15, 30, 60];

export const DEFAULT_CONFIG = {
  access_key_id: '',
  access_key_value: '',
  pv_systems: '',
  poll_interval: '5',
  export_threshold: 1500,
  language: 'fr',
};

// A PV system id is a GUID; anything else typed in the list is ignored.
const SYSTEM_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The PV systems to follow: GUIDs separated by commas, spaces or new lines.
 * @returns {{ ids: string[], invalid: string[] }} ids lowercased, without duplicates
 */
export function parseSystemList(raw) {
  const ids = [];
  const invalid = [];
  for (const part of String(raw ?? '').split(/[\s,;]+/)) {
    if (part === '') continue;
    if (SYSTEM_ID.test(part)) {
      const id = part.toLowerCase();
      if (!ids.includes(id)) ids.push(id);
    } else {
      invalid.push(part);
    }
  }
  return { ids, invalid };
}

function integerIn(value, min, max, fallback) {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}

/**
 * @param {Record<string, unknown>} [raw] the config from the SDK
 */
export function normalizeConfig(raw = {}) {
  const interval = Number(raw.poll_interval ?? DEFAULT_CONFIG.poll_interval);
  const systems = parseSystemList(raw.pv_systems);
  return {
    accessKeyId: String(raw.access_key_id ?? '').trim(),
    accessKeyValue: String(raw.access_key_value ?? '').trim(),
    systemIds: systems.ids,
    invalidSystemIds: systems.invalid,
    pollIntervalMs:
      (POLL_INTERVALS_MIN.includes(interval) ? interval : Number(DEFAULT_CONFIG.poll_interval)) *
      60 *
      1000,
    exportThreshold: integerIn(raw.export_threshold, 0, 100000, DEFAULT_CONFIG.export_threshold),
    language: LANGUAGE_OPTIONS.includes(raw.language) ? raw.language : DEFAULT_CONFIG.language,
  };
}

/** The API can be called once both halves of the access key are set. */
export function isConfigured(config) {
  return config.accessKeyId !== '' && config.accessKeyValue !== '';
}

/** Same credentials (a change of key starts everything again). */
export function sameKey(a, b) {
  return a.accessKeyId === b.accessKeyId && a.accessKeyValue === b.accessKeyValue;
}

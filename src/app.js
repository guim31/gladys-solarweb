// -----------------------------------------------------------------------------
// The integration, wired to a Gladys client (the SDK's GladysIntegration, or
// its fake Gladys in the tests).
//
// Life of the integration:
// 1. On connection and on every configuration change: the systems kept in
//    /data are published at once, then the systems of the key are listed
//    (discovery) and their devices published again. The list is read again
//    once a day.
// 2. Every refresh interval (5 to 60 minutes), the container's own timer runs
//    a cycle over the PV systems the user added to Gladys: power flow, then
//    the energies and the error messages when they are due (hourly), the
//    states that changed, the scene events, the transport badges, the widget
//    nudge. The devices say `should_poll: false`: Gladys never polls them.
// 3. A PV system not added to Gladys is never read (each request is billed),
//    except once for the widget when nothing else is.
// 4. HTTP 429: every request pauses for the delay Solar.web gives (15 min
//    without one). HTTP 401: the key is refused, said once, tried again at
//    each interval.
//
// Logs: info for the life cycle only (start, systems found, lost and back,
// one line per user action); a normal cycle writes debug lines only.
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { DEFAULT_CONFIG, isConfigured, normalizeConfig, sameKey } from './config.js';
import { DEFAULT_BASE_URL, SolarwebError, createClient } from './solarweb/client.js';
import { createSolarwebService, keyFingerprint } from './solarweb/service.js';
import { buildDevices, buildStates, systemIds } from './devices.js';
import { createTriggerWatcher } from './triggers.js';
import { createIssueLog } from './issues.js';
import { MESSAGES } from './i18n.js';
import {
  WIDGET_KEY,
  buildSystemContent,
  chooseSystem,
  addDeviceContent,
  noDataContent,
  notConfiguredContent,
  unknownSystemContent,
} from './widgets.js';

export const ACTIONS = { testConnection: 'test_connection' };
export const WIDGETS = [WIDGET_KEY];

// A value that does not change is published again after this delay, so
// Gladys never shows "no recent value" (it does past 48 hours).
export const HEARTBEAT_MS = 6 * 60 * 60 * 1000;
// The list of systems and their devices is read again this often.
export const REDISCOVERY_MS = 24 * 60 * 60 * 1000;

/** An action failure: Gladys shows the message in red, in the user's language. */
export class ActionFailure extends Error {
  constructor(text) {
    super(text.en);
    this.message = text;
  }
}

/**
 * @param {object} options
 * @param {object} options.gladys GladysIntegration or the SDK's fake Gladys
 * @param {{ read: Function, write: Function }} options.store /data
 * @param {typeof fetch} [options.fetch]
 * @param {string} [options.baseUrl] the API root (SOLARWEB_API_URL)
 * @param {object} [options.logger]
 * @param {() => number} [options.now]
 * @param {boolean} [options.timers] run the refresh timer (tests may drive cycles by hand)
 * @param {string} [options.timeZone] defaults to TZ
 */
export function createApp({
  gladys,
  store,
  fetch: fetchImpl = globalThis.fetch,
  baseUrl = DEFAULT_BASE_URL,
  logger = createLogger({ name: 'solarweb' }),
  now = () => Date.now(),
  timers = true,
  timeZone = process.env.TZ || undefined,
}) {
  const issues = createIssueLog(logger);
  const triggers = createTriggerWatcher({ gladys, logger });

  let config = normalizeConfig(DEFAULT_CONFIG);
  let service = null;
  let timer = null;
  let stopped = false;
  let running = null; // the cycle in progress
  let discoveredAt = -Infinity;
  let pausedUntil = -Infinity;
  let reachable = null; // null: not known yet
  let lastMissing = [];

  // --- Helpers -----------------------------------------------------------------

  /** Our devices that the user added to Gladys, and their feature ids. */
  function createdOnGladys() {
    const devices = new Set();
    const features = new Set();
    const ours = new Set(
      (service?.inventory?.systems ?? []).map((system) => systemIds(gladys, system).device),
    );
    for (const device of gladys.devices ?? []) {
      if (ours.has(device.external_id)) {
        devices.add(device.external_id);
        for (const feature of device.features ?? []) {
          features.add(feature.external_id);
        }
      }
    }
    return { devices, features };
  }

  const createdSystems = () => {
    const { devices } = createdOnGladys();
    return (service?.inventory?.systems ?? []).filter((system) =>
      devices.has(systemIds(gladys, system).device),
    );
  };

  async function setStatus(connected, message) {
    await gladys.setConnectionStatus(connected, message).catch((err) => {
      logger.debug(`Connection status not sent (${err.message})`);
    });
  }

  async function publishTransports(entries) {
    if (entries.length === 0) return;
    await gladys
      .publishTransports(entries)
      .catch((err) => logger.debug(`Transport badges not sent (${err.message})`));
  }

  /** Every added device as unreachable (Solar.web itself does not answer). */
  async function allUnreachable() {
    await publishTransports(
      [...createdOnGladys().devices].map((external_id) => ({
        external_id,
        transport: 'unreachable',
      })),
    );
  }

  async function markReachable() {
    if (reachable === true) return;
    reachable = true;
    issues.ok('solarweb', 'Solar.web answers again');
    issues.ok('rate_limit', 'Solar.web accepts requests again');
    await setStatus(true);
  }

  /** What an API failure means for the whole integration. */
  async function reportFailure(err) {
    if (err instanceof SolarwebError && err.kind === 'rate_limit') {
      pausedUntil = now() + err.retryAfterMs;
      const minutes = Math.max(1, Math.ceil(err.retryAfterMs / 60000));
      issues.fail('rate_limit', `Solar.web rate limit reached (HTTP 429): pausing ${minutes} min`);
      await setStatus(false, MESSAGES.rateLimited(minutes));
      reachable = false;
      return;
    }
    if (err instanceof SolarwebError && err.kind === 'auth') {
      issues.fail('solarweb', 'Solar.web refused the access key (HTTP 401)');
      if (reachable !== false) await setStatus(false, MESSAGES.invalidKey);
      reachable = false;
      return;
    }
    if (err instanceof SolarwebError && err.kind === 'forbidden') {
      issues.fail('solarweb', 'Solar.web refused the list of PV systems (HTTP 403)');
      if (reachable !== false) await setStatus(false, MESSAGES.forbidden);
      reachable = false;
      return;
    }
    issues.fail('solarweb', `Solar.web unreachable (${err.message})`);
    if (reachable !== false) {
      await setStatus(false, MESSAGES.unreachable(err.message));
      await allUnreachable();
    }
    reachable = false;
  }

  async function publishDevices() {
    const devices = buildDevices(gladys, service?.inventory, config);
    if (devices.length === 0) return false;
    try {
      await gladys.publishDiscoveredDevices(devices);
      issues.ok('publish', 'Devices accepted by Gladys again');
      return true;
    } catch (err) {
      issues.fail('publish', `Gladys refused the devices (${err.message})`);
      await setStatus(false, MESSAGES.publishFailed(err.message));
      return false;
    }
  }

  /**
   * List the systems of the key, publish their devices.
   * @throws the reading error (after reporting it)
   */
  async function discoverAndPublish() {
    let result;
    try {
      result = await service.discover(config.systemIds);
    } catch (err) {
      await reportFailure(err);
      throw err;
    }
    discoveredAt = now();
    pausedUntil = -Infinity;
    for (const { system, err } of result.errors) {
      logger.debug(`Devices of PV system ${system} not read (${err.message})`);
    }
    const missing = result.missing.join(', ');
    if (result.changed || reachable === null || missing !== lastMissing.join(', ')) {
      const names = result.inventory.systems.map((system) => system.name ?? system.id);
      logger.info(
        `Solar.web: ${names.length} PV system(s) followed` +
          (missing ? `, not found for this key: ${missing}` : ''),
      );
    }
    lastMissing = result.missing;
    await markReachable();
    if (result.inventory.systems.length === 0) {
      await setStatus(false, MESSAGES.noSystem);
      return result;
    }
    if (await publishDevices()) {
      // Back to "connected" after a "no system" or a refused publication.
      await setStatus(true);
    }
    return result;
  }

  function nudgeWidget() {
    try {
      // Fire and forget: dropped by the SDK while disconnected.
      gladys.requestWidgetRefresh(WIDGET_KEY);
    } catch (err) {
      logger.debug(`Widget nudge not sent (${err.message})`);
    }
  }

  /** Publish the states of the cached readings (no request to Solar.web). */
  async function publishStates(systems) {
    const { features } = createdOnGladys();
    const states = systems
      .flatMap((system) => buildStates(gladys, system, service.reading(system.id), config))
      .filter((state) => features.has(state.device_feature_external_id));
    if (states.length === 0) return;
    try {
      const { count } = await gladys.publishChangedStates(states, { heartbeat: HEARTBEAT_MS });
      issues.ok('states', 'States accepted by Gladys again');
      logger.debug(`${count} state(s) published out of ${states.length}`);
    } catch (err) {
      issues.fail('states', `States not published (${err.message})`);
    }
  }

  /**
   * Read one system: flow always, energies and messages when due.
   * @returns {Promise<'ok'|'read-then-stop'|'failed'|'stop'>} stop: the whole cycle
   *   stops (429, 401, down); read-then-stop: the flow was read before that
   */
  async function readSystem(system) {
    const label = `PV system ${system.name ?? system.id}`;
    const key = `system ${system.id}`;
    try {
      const { flow, capabilitiesChanged } = await service.readFlow(system);
      if (capabilitiesChanged) {
        logger.info(`${label}: new measurements seen, devices updated`);
        await publishDevices();
      }
      await triggers.flow(system, flow, config);
    } catch (err) {
      return flowFailure(err, key, label);
    }
    issues.ok(key, `${label} read again`);
    // Energies and messages: a failure there keeps the flow just read, and
    // only a 429 or a refused key stops the cycle.
    if (service.energyDue(system)) {
      try {
        await service.readEnergy(system);
        issues.ok(`energy ${system.id}`, `${label}: energies read again`);
      } catch (err) {
        if (await escalates(err)) return 'read-then-stop';
        issues.fail(`energy ${system.id}`, `${label}: energies not read (${err.message})`);
      }
    }
    if (service.messagesDue(system)) {
      try {
        const { fresh, first, denied } = await service.readMessages(system, config.language);
        if (denied) {
          issues.fail(
            `messages ${system.id}`,
            `${label}: Solar.web refuses its messages (HTTP 403, supervisor rights needed)`,
          );
        } else {
          issues.ok(`messages ${system.id}`, `${label}: messages readable again`);
          await triggers.messages(system, fresh, first);
        }
      } catch (err) {
        if (await escalates(err)) return 'read-then-stop';
        issues.fail(`messages ${system.id}`, `${label}: messages not read (${err.message})`);
      }
    }
    return 'ok';
  }

  /** A 429 or a refused key: reported, and the cycle stops. */
  async function escalates(err) {
    if (err instanceof SolarwebError && ['rate_limit', 'auth'].includes(err.kind)) {
      await reportFailure(err);
      return true;
    }
    return false;
  }

  /** The power flow of a system could not be read. */
  async function flowFailure(err, key, label) {
    if (err instanceof SolarwebError && ['rate_limit', 'auth'].includes(err.kind)) {
      await reportFailure(err);
      return 'stop';
    }
    if (err instanceof SolarwebError && ['forbidden', 'not_found', 'format'].includes(err.kind)) {
      // This system only (access removed, deleted, odd answer).
      issues.fail(key, `${label} not read (${err.message})`);
      return 'failed';
    }
    await reportFailure(err);
    return 'stop';
  }

  // --- The cycle -------------------------------------------------------------------

  async function runCycle() {
    if (!isConfigured(config) || !service || gladys.connected === false) {
      logger.debug('Cycle skipped (not configured or Gladys unreachable)');
      return;
    }
    if (now() < pausedUntil) {
      logger.debug('Cycle skipped (Solar.web rate limit)');
      return;
    }
    if (!service.inventory || reachable === false || now() - discoveredAt >= REDISCOVERY_MS) {
      try {
        await discoverAndPublish();
      } catch {
        if (!service.inventory || reachable === false) return;
      }
    }
    const systems = createdSystems();
    if (systems.length === 0) {
      logger.debug('No PV system added to Gladys yet: nothing to refresh');
      return;
    }
    const read = [];
    let stop = false;
    for (const system of systems) {
      const outcome = await readSystem(system);
      if (outcome === 'ok' || outcome === 'read-then-stop') read.push(system);
      if (outcome === 'stop' || outcome === 'read-then-stop') {
        stop = true;
        break;
      }
    }
    if (!stop && reachable !== true) {
      await markReachable();
    }
    await publishStates(read);
    await publishTransports(
      read.map((system) => ({
        external_id: systemIds(gladys, system).device,
        transport: service.reading(system.id).flow.online === false ? 'unreachable' : 'cloud',
      })),
    );
    nudgeWidget();
  }

  /** One cycle at a time: a caller arriving during a cycle waits for it. */
  function cycle() {
    if (!running) {
      running = runCycle()
        .catch((err) => logger.error(`Refresh cycle failed (${err.message})`))
        .finally(() => {
          running = null;
        });
    }
    return running;
  }

  function schedule() {
    clearTimeout(timer);
    timer = null;
    if (!timers || stopped || !isConfigured(config)) return;
    timer = setTimeout(async () => {
      timer = null;
      await cycle();
      schedule();
    }, config.pollIntervalMs);
  }

  // --- Configuration -------------------------------------------------------------

  async function applyConfig(raw) {
    const previous = config;
    const next = normalizeConfig(raw ?? {});
    config = next;
    if (!isConfigured(config)) {
      clearTimeout(timer);
      service = null;
      logger.info('Waiting for the Solar.web access key');
      await setStatus(false, MESSAGES.notConfigured);
      return;
    }
    const keyChanged = !service || !sameKey(previous, next);
    if (keyChanged) {
      const client = createClient({
        accessKeyId: config.accessKeyId,
        accessKeyValue: config.accessKeyValue,
        baseUrl,
        fetch: fetchImpl,
        now,
      });
      service = createSolarwebService({
        client,
        store,
        fingerprint: keyFingerprint(config.accessKeyId),
        now,
        defaultTimeZone: timeZone,
      });
      triggers.reset();
      reachable = null;
      pausedUntil = -Infinity;
      if (await service.load()) {
        // Known from a previous run: the devices are there even if Solar.web
        // does not answer right now.
        await publishDevices();
      }
    }
    if (config.invalidSystemIds.length > 0) {
      logger.warn(
        `Ignored in "PV systems followed", not PV system IDs: ${config.invalidSystemIds.join(', ')}`,
      );
    }
    discoveredAt = -Infinity;
    // A cycle already running uses the previous configuration: one more after it.
    await running;
    await cycle();
    schedule();
  }

  // --- Handlers --------------------------------------------------------------------

  const handlers = {
    async scanRequest() {
      logger.info('Discovery requested from Gladys');
      if (!service) return;
      if (now() < pausedUntil) {
        // Solar.web asked for a pause (HTTP 429): the known devices only.
        await publishDevices();
        return;
      }
      await discoverAndPublish().catch(() => publishDevices());
    },

    /** A device was just added (or updated): Gladys needs all its states now. */
    async deviceChanged(device) {
      const system = createdSystems().find(
        (entry) => systemIds(gladys, entry).device === device.external_id,
      );
      if (!system) return;
      await running;
      if (!service.reading(system.id).flow && now() >= pausedUntil) {
        // Never read yet: this system only, not a whole cycle.
        await readSystem(system);
      }
      // Everything again: a state published before the device existed was dropped.
      await publishStates([system]);
      nudgeWidget();
    },

    async testConnection() {
      logger.info('Action: test the connection');
      if (!isConfigured(config) || !service) {
        throw new ActionFailure(MESSAGES.notConfigured);
      }
      if (now() < pausedUntil) {
        throw new ActionFailure(
          MESSAGES.rateLimited(Math.max(1, Math.ceil((pausedUntil - now()) / 60000))),
        );
      }
      let result;
      try {
        result = await discoverAndPublish();
      } catch (err) {
        if (err instanceof SolarwebError && err.kind === 'auth') {
          throw new ActionFailure(MESSAGES.invalidKey);
        }
        if (err instanceof SolarwebError && err.kind === 'forbidden') {
          throw new ActionFailure(MESSAGES.forbidden);
        }
        if (err instanceof SolarwebError && err.kind === 'rate_limit') {
          throw new ActionFailure(
            MESSAGES.rateLimited(Math.max(1, Math.ceil(err.retryAfterMs / 60000))),
          );
        }
        throw new ActionFailure(MESSAGES.unreachable(err.message));
      }
      const systems = result.inventory.systems;
      if (systems.length === 0) {
        throw new ActionFailure(MESSAGES.noSystem);
      }
      const names = systems
        .map((system) => system.name ?? system.id)
        .join(', ')
        .slice(0, 120);
      return MESSAGES.found({
        count: systems.length,
        names,
        missing: result.missing.length,
      });
    },

    async widgetGet({ settings } = {}) {
      if (!isConfigured(config) || !service) {
        return notConfiguredContent();
      }
      // A PV system not added to Gladys is never read (billed requests).
      if (service.inventory?.systems.length > 0 && createdSystems().length === 0) {
        return addDeviceContent();
      }
      const system = chooseSystem(gladys, service.inventory, settings);
      if (system === undefined) {
        return unknownSystemContent();
      }
      if (!system || !service.reading(system.id).flow) {
        return noDataContent();
      }
      return buildSystemContent({
        gladys,
        system,
        reading: service.reading(system.id),
        created: createdOnGladys().features,
        settings,
        timeZone: system.timeZone ?? timeZone,
      });
    },
  };

  return {
    handlers,
    get config() {
      return config;
    },
    get service() {
      return service;
    },
    cycle,

    /** Register every handler on the Gladys client (before connect()). */
    register() {
      gladys.onScanRequest(() => handlers.scanRequest());
      gladys.onDeviceCreated((device) => handlers.deviceChanged(device));
      gladys.onDeviceUpdated((device) => handlers.deviceChanged(device));
      gladys.onDeviceDeleted(() => nudgeWidget());
      gladys.onAction(ACTIONS.testConnection, () => handlers.testConnection());
      gladys.onWidgetGet(WIDGET_KEY, (request) => handlers.widgetGet(request));
      gladys.onConfigUpdated(async (raw) => {
        logger.info('Configuration updated');
        await applyConfig(raw);
      });
      gladys.on('connected', async () => {
        try {
          await applyConfig(await gladys.getConfig());
        } catch (err) {
          logger.error(`Initialization failed (${err.message})`);
        }
      });
    },

    async stop() {
      stopped = true;
      clearTimeout(timer);
      timer = null;
      await running;
    },
  };
}

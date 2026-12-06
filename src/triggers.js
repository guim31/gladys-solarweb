// -----------------------------------------------------------------------------
// Scene triggers: things that HAPPEN to a PV system.
//
// - `system_offline`: Solar.web stops seeing the system (status.isOnline goes
//   from true to false): a Datamanager without Internet, a power cut.
// - `error_message`: Solar.web logs a new error message for the system (an
//   inverter fault, "No feed in for 24 hours"...), with its code and text.
//   Read once an hour; the messages already there at start-up fire nothing.
// - `export_above_threshold`: the grid export rises above the configured
//   threshold. Hysteresis of 10 % (100 W at least): an export hovering around
//   the threshold fires once, and again only after going back under it.
//   The core's device-state trigger on "Grid export" can do a threshold too;
//   this one is armed by the configuration, needs no device added, and
//   carries the system name for a notification.
//
// No event on the first reading after a start: nothing has changed yet.
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { systemIds } from './devices.js';

export const SCENE_TRIGGERS = {
  systemOffline: 'system_offline',
  errorMessage: 'error_message',
  exportAbove: 'export_above_threshold',
};
export const SCENE_TRIGGER_KEYS = Object.values(SCENE_TRIGGERS);

/** The gap under the threshold that re-arms the export trigger. */
export const exportHysteresis = (threshold) => Math.max(100, threshold * 0.1);

/**
 * @param {object} options
 * @param {object} options.gladys
 * @param {object} [options.logger]
 */
export function createTriggerWatcher({ gladys, logger = createLogger({ name: 'triggers' }) }) {
  const systems = new Map(); // system id → { online, exportArmed }

  async function fire(key, data) {
    try {
      await gladys.publishSceneEvent(key, data);
    } catch (err) {
      logger.warn(`Scene event ${key} refused by Gladys (${err.message})`);
    }
  }

  const nameOf = (system) => system.name ?? system.id;

  return {
    /** A new power flow for one system. */
    async flow(system, flow, config) {
      const device = systemIds(gladys, system).device;
      const exported = flow.grid === null ? null : Math.max(-flow.grid, 0);
      const threshold = config.exportThreshold;
      const previous = systems.get(system.id);
      if (!previous) {
        systems.set(system.id, {
          online: flow.online,
          // Already above at start-up: armed only once back under.
          exportArmed: exported === null ? true : exported <= threshold,
        });
        return;
      }
      if (flow.online !== null) {
        if (previous.online === true && flow.online === false) {
          logger.info(`PV system ${nameOf(system)} went offline in Solar.web`);
          await fire(SCENE_TRIGGERS.systemOffline, { device, system: nameOf(system) });
        } else if (previous.online === false && flow.online === true) {
          logger.info(`PV system ${nameOf(system)} is online again in Solar.web`);
        }
        previous.online = flow.online;
      }
      if (exported !== null && threshold > 0) {
        if (previous.exportArmed && exported > threshold) {
          previous.exportArmed = false;
          logger.debug(`PV system ${nameOf(system)}: export ${exported} W above ${threshold} W`);
          await fire(SCENE_TRIGGERS.exportAbove, {
            device,
            system: nameOf(system),
            power: Math.round(exported),
          });
        } else if (!previous.exportArmed && exported < threshold - exportHysteresis(threshold)) {
          previous.exportArmed = true;
        }
      }
    },

    /**
     * New error messages for one system (oldest first).
     * @param {boolean} first the first check since the start: no event
     */
    async messages(system, fresh, first) {
      if (first) return;
      const device = systemIds(gladys, system).device;
      for (const message of fresh) {
        logger.info(
          `PV system ${nameOf(system)}: new error message ${message.code ?? ''} in Solar.web`,
        );
        await fire(SCENE_TRIGGERS.errorMessage, {
          device,
          system: nameOf(system),
          code: message.code ?? 0,
          message: message.text ?? '',
        });
      }
    },

    /** Another key or other systems: forget the previous states. */
    reset() {
      systems.clear();
    },
  };
}

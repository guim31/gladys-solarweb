// -----------------------------------------------------------------------------
// Entry point of the Fronius Solar.web integration: SDK wiring only.
//
// Everything else lives in src/app.js (handlers, refresh cycle),
// src/solarweb/ (Query API client, parsers, readings) and src/devices.js
// (what Gladys receives).
//
// Environment variables provided by the Gladys supervisor to the container:
// GLADYS_HOST_API_URL, GLADYS_INTEGRATION_TOKEN, GLADYS_INTEGRATION_SELECTOR
// (read by the SDK), TZ (the time zone of Gladys), LOG_LEVEL.
// SOLARWEB_API_URL and SOLARWEB_DATA_DIR exist for development and tests only.
// -----------------------------------------------------------------------------

import { GladysIntegration, logger } from '@gladysassistant/integration-sdk';
import { createApp } from './src/app.js';
import { createFileStore } from './src/store.js';
import { DEFAULT_BASE_URL } from './src/solarweb/client.js';

const gladys = new GladysIntegration();

// /data is the only writable volume of the container (read-only rootfs).
const app = createApp({
  gladys,
  store: createFileStore(process.env.SOLARWEB_DATA_DIR || '/data'),
  baseUrl: process.env.SOLARWEB_API_URL || DEFAULT_BASE_URL,
});

// Handlers are registered before connect().
app.register();

gladys.handleShutdown(async (signal) => {
  logger.info(`Received ${signal}: stopping`);
  await app.stop();
});

logger.info('Starting the Fronius Solar.web integration');
gladys.connect().catch((err) => {
  logger.error(`Initial connection to Gladys failed (${err.message})`);
  process.exit(1);
});

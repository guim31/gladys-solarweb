// -----------------------------------------------------------------------------
// A fake Solar.web Query API, faithful to its documentation (manual and
// Swagger of https://swqapi.solarweb.com): the same paths, the same
// AccessKeyId / AccessKeyValue headers (401 without them), the same answers
// (fixtures taken from the documentation's examples), the same errors
// (`{ responseError, responseMessage }`, 400 on a bad parameter, 403, 404,
// 429 with x-rate-limit-reset).
//
// Two PV systems:
//   gen24  11111111-...  GEN24 Plus with Smart Meter, battery, Ohmpilot,
//                        Wattpilot (Europe/Berlin)
//   symo   66666666-...  Symo without Smart Meter: PowerOutput only
//                        (Europe/Paris)
//
// `handle()` is used in-process by the tests (through `fetch`) and by
// `serve()`, a real HTTP server for the Docker check.
// -----------------------------------------------------------------------------

import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

const fixture = (name) =>
  JSON.parse(readFileSync(new URL(`../fixtures/solarweb/${name}`, import.meta.url), 'utf8'));

export const KEY_ID = 'FKIA0000000000000000000000000000TEST';
export const KEY_VALUE = '00000000-0000-4000-8000-000000000000';
export const GEN24 = '11111111-2222-3333-4444-555555555555';
export const SYMO = '66666666-7777-8888-9999-000000000000';

const dayChannels = (base, overrides = {}) => {
  const values = Object.fromEntries(base.data[0].channels.map((c) => [c.channelName, c.value]));
  return { ...values, ...overrides };
};

/** Energies per system and granularity, Wh (channel name → value). */
function energyTables() {
  const day = dayChannels(fixture('aggrdata-gen24-day.json'));
  return {
    [GEN24]: {
      day,
      month: { ...day, EnergyProductionTotal: 612345.6, EnergySelfConsumption: 301234.5 },
      year: { ...day, EnergyProductionTotal: 4512345.6, EnergySelfConsumption: 2101234.5 },
    },
    [SYMO]: {
      day: { EnergyProductionTotal: null, EnergyOutput: 18450.2, EnergySelfConsumption: null },
      month: { EnergyProductionTotal: null, EnergyOutput: 402000, EnergySelfConsumption: null },
      year: { EnergyProductionTotal: null, EnergyOutput: 3900000, EnergySelfConsumption: null },
    },
  };
}

const UNITS = { Savings: 'EUR', Profits: 'EUR', Earnings: 'EUR' };

/**
 * @param {object} [options]
 * @param {string[]} [options.systems] which systems the key owns
 */
export function createFakeSolarweb({ systems = [GEN24, SYMO] } = {}) {
  const allSystems = fixture('pvsystems.json');
  const state = {
    keyId: KEY_ID,
    keyValue: KEY_VALUE,
    systems,
    flows: { [GEN24]: fixture('flowdata-gen24.json'), [SYMO]: fixture('flowdata-symo.json') },
    devices: { [GEN24]: fixture('devices-gen24.json'), [SYMO]: fixture('devices-symo.json') },
    energy: energyTables(),
    messages: {
      [GEN24]: [],
      [SYMO]: [],
    },
    // Failure switches.
    rateLimited: false,
    rateLimitReset: null,
    down: false,
    messagesForbidden: false,
    aggrDown: false,
  };
  const requests = [];

  const json = (status, body, headers = {}) => ({
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
    body: body === undefined ? '' : JSON.stringify(body),
  });
  const error = (status, code, message, headers) =>
    json(status, { responseError: code, responseMessage: message }, headers);

  function flowOf(id) {
    return state.flows[id];
  }

  function setChannel(id, name, value) {
    const channel = flowOf(id).data.channels.find((c) => c.channelName === name);
    channel.value = value;
  }

  function aggregate(id, query) {
    const from = query.get('from');
    const duration = query.get('duration');
    const channels = query.get('channel');
    if (!from || duration !== '1') {
      return error(400, 1004, 'Input invalid.');
    }
    let granularity;
    if (/^\d{4}$/.test(from)) granularity = 'year';
    else if (/^\d{4}-\d{2}$/.test(from)) granularity = 'month';
    else if (/^\d{4}-\d{2}-\d{2}$/.test(from)) granularity = 'day';
    else return error(400, 1005, 'Invalid date and time format.');
    const table = state.energy[id][granularity];
    const wanted = channels ? channels.split(',') : Object.keys(table);
    const unknown = wanted.filter((name) => !(name in table));
    if (unknown.length > 0) {
      return error(400, 1008, `Invalid channels: ${unknown.join(',')}`);
    }
    if (table.empty) {
      return json(200, { pvSystemId: id, data: [], links: { totalItemsCount: 0 } });
    }
    return json(200, {
      pvSystemId: id,
      data: [
        {
          logDateTime: from,
          channels: wanted.map((name) => ({
            channelName: name,
            channelType: UNITS[name] ? 'Currency' : 'Energy',
            unit: UNITS[name] ?? 'Wh',
            value: table[name],
          })),
        },
      ],
      links: { totalItemsCount: 1 },
    });
  }

  function messages(id, query) {
    if (state.messagesForbidden) {
      return error(403, 1003, 'Forbidden: supervisor permission required.');
    }
    const from = Date.parse(query.get('from') ?? '');
    if (!Number.isFinite(from)) {
      return error(400, 1005, 'Invalid date and time format.');
    }
    // Query parameters are case-insensitive on the real API.
    const param = (name) =>
      [...query.entries()].find(([key]) => key.toLowerCase() === name)?.[1] ?? null;
    const severity = param('stateseverity');
    const type = param('statetype');
    const all = state.messages[id].filter(
      (message) =>
        Date.parse(message.logDateTime) >= from &&
        (!severity || message.stateSeverity.toLowerCase() === severity.toLowerCase()) &&
        (!type || message.stateType.toLowerCase() === type.toLowerCase()),
    );
    const offset = Number(param('offset') ?? 0);
    const limit = Number(param('limit') ?? 50);
    const list = all.slice(offset, offset + limit);
    return json(200, { messages: list, links: { totalItemsCount: all.length } });
  }

  /**
   * One request.
   * @returns {{ status: number, headers: Record<string, string>, body: string }}
   */
  function handle(method, rawUrl, headers) {
    const url = new URL(rawUrl, 'http://fake.invalid');
    const path = url.pathname.replace(/^\/swqapi/, '');
    const header = (name) => headers[name] ?? headers[name.toLowerCase()];
    const kind = path === '/pvsystems' ? 'pvsystems' : (path.split('/')[3] ?? 'system');
    requests.push({ method, path, query: url.searchParams, kind });

    if (state.down) return error(503, 1001, 'Error while processing request.');
    if (header('AccessKeyId') !== state.keyId || header('AccessKeyValue') !== state.keyValue) {
      // The real API's answer to an unknown key (checked on swqapi.solarweb.com).
      return error(401, 1102, 'AccessKey not found.');
    }
    if (state.rateLimited) {
      return error(429, 1009, 'Too many requests.', {
        'x-rate-limit-limit': '1000',
        'x-rate-limit-remaining': '0',
        'x-rate-limit-reset': state.rateLimitReset ?? new Date(Date.now() + 600000).toISOString(),
      });
    }
    if (method !== 'GET') return error(405, 1004, 'Method not allowed.');

    if (path === '/pvsystems') {
      const pvSystems = allSystems.pvSystems.filter((s) => state.systems.includes(s.pvSystemId));
      return json(200, {
        pvSystems,
        links: { ...allSystems.links, totalItemsCount: pvSystems.length },
      });
    }
    const match = path.match(/^\/pvsystems\/([^/]+)(?:\/([a-z]+)(?:\/([a-z]{2}))?)?$/i);
    if (!match) return error(404, 1002, 'Requested resource not found.');
    const [, id, sub, lang] = match;
    if (!allSystems.pvSystems.some((s) => s.pvSystemId === id)) {
      return error(404, 1002, 'Requested resource not found.');
    }
    if (!state.systems.includes(id)) {
      return error(403, 1003, 'Forbidden.');
    }
    switch (sub) {
      case 'devices':
        return json(200, state.devices[id]);
      case 'flowdata':
        return json(200, flowOf(id));
      case 'aggrdata':
        return state.aggrDown
          ? error(500, 1001, 'Error while processing request.')
          : aggregate(id, url.searchParams);
      case 'messages':
        return lang ? messages(id, url.searchParams) : error(404, 1002, 'Not found.');
      default:
        return error(404, 1002, 'Requested resource not found.');
    }
  }

  /** A fetch() over handle(), as the client calls it. */
  async function fetchImpl(url, init = {}) {
    const { status, headers, body } = handle(init.method ?? 'GET', String(url), init.headers ?? {});
    return new Response(status === 204 ? null : body, { status, headers });
  }

  return {
    state,
    requests,
    fetch: fetchImpl,
    handle,
    setChannel,
    setOnline(id, online) {
      flowOf(id).status.isOnline = online;
    },
    addMessage(id, message) {
      state.messages[id].push({
        pvSystemId: id,
        deviceId: 'c94ce7e1-a45b-4081-9ecf-6b0fdf691b5a',
        stateType: 'Error',
        stateSeverity: 'Error',
        ...message,
      });
    },
    /** How many requests of a kind (pvsystems, devices, flowdata, aggrdata, messages). */
    count(kind) {
      return requests.filter((request) => request.kind === kind).length;
    },
  };
}

/** A real HTTP server over a fake (the Docker check). */
export function serve(fake, port = 8080) {
  const server = createServer((req, res) => {
    const { status, headers, body } = fake.handle(req.method, req.url, req.headers);
    res.writeHead(status, headers);
    res.end(body);
  });
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}

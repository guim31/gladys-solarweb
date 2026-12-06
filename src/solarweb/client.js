// -----------------------------------------------------------------------------
// HTTP client of the Fronius Solar.web Query API (SWQAPI).
//
// Every call is a GET with two headers, AccessKeyId and AccessKeyValue (the
// key pair created in the Solar.web user settings). Errors come back as a
// SolarwebError whose `kind` drives the integration:
//   auth        401: the key is wrong or was revoked
//   forbidden   403: the key works, but not for this resource (a PV system
//               shared as guest, messages that need supervisor rights)
//   not_found   404
//   rate_limit  429: `retryAfterMs` from Retry-After or x-rate-limit-reset
//   http        any other status (5xx...)
//   network     DNS, connection refused, TLS...
//   timeout     no answer in time
//   format      an answer that is not the JSON the documentation describes
// The key never appears in an error message nor in a log line.
// -----------------------------------------------------------------------------

export const DEFAULT_BASE_URL = 'https://swqapi.solarweb.com';
export const REQUEST_TIMEOUT_MS = 20000;
// Without any hint from the API, a 429 pauses the requests this long.
export const DEFAULT_RATE_LIMIT_PAUSE_MS = 15 * 60 * 1000;
const MAX_RATE_LIMIT_PAUSE_MS = 2 * 60 * 60 * 1000;

export class SolarwebError extends Error {
  /**
   * @param {string} message
   * @param {{ kind: string, status?: number, apiCode?: number, retryAfterMs?: number }} details
   */
  constructor(message, { kind, status, apiCode, retryAfterMs } = {}) {
    super(message);
    this.name = 'SolarwebError';
    this.kind = kind;
    this.status = status ?? null;
    this.apiCode = apiCode ?? null;
    this.retryAfterMs = retryAfterMs ?? null;
  }
}

/** How long to wait after a 429, from the response headers. */
export function retryDelay(headers, nowMs) {
  const retryAfter = headers.get('retry-after');
  if (retryAfter !== null && retryAfter !== '') {
    const seconds = Number(retryAfter);
    const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - nowMs;
    if (Number.isFinite(ms) && ms > 0) return Math.min(ms, MAX_RATE_LIMIT_PAUSE_MS);
  }
  const reset = Date.parse(headers.get('x-rate-limit-reset') ?? '');
  if (Number.isFinite(reset) && reset > nowMs) {
    return Math.min(reset - nowMs, MAX_RATE_LIMIT_PAUSE_MS);
  }
  return DEFAULT_RATE_LIMIT_PAUSE_MS;
}

const KIND_BY_STATUS = { 401: 'auth', 403: 'forbidden', 404: 'not_found', 429: 'rate_limit' };

/**
 * @param {object} options
 * @param {string} options.accessKeyId
 * @param {string} options.accessKeyValue
 * @param {string} [options.baseUrl]
 * @param {typeof fetch} [options.fetch]
 * @param {() => number} [options.now]
 * @param {number} [options.timeoutMs]
 */
export function createClient({
  accessKeyId,
  accessKeyValue,
  baseUrl = DEFAULT_BASE_URL,
  fetch: fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  timeoutMs = REQUEST_TIMEOUT_MS,
}) {
  const root = baseUrl.replace(/\/+$/, '');

  /**
   * GET a path of the API.
   * @param {string} path e.g. /pvsystems
   * @param {Record<string, string|number|undefined>} [query]
   * @returns {Promise<any>} the parsed JSON (null for a 204)
   */
  async function get(path, query = {}) {
    const url = new URL(`${root}${path}`);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== '') {
        url.searchParams.set(key, String(value));
      }
    }
    let response;
    try {
      response = await fetchImpl(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          AccessKeyId: accessKeyId,
          AccessKeyValue: accessKeyValue,
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
        throw new SolarwebError(`no answer within ${timeoutMs} ms`, { kind: 'timeout' });
      }
      const cause = err?.cause?.code ?? err?.cause?.message ?? err?.message ?? 'unknown error';
      throw new SolarwebError(`connection failed (${cause})`, { kind: 'network' });
    }

    if (response.status === 204) {
      return null;
    }
    const text = await response.text().catch(() => '');
    let body = null;
    if (text !== '') {
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
    }
    if (!response.ok) {
      const apiCode = Number.isInteger(body?.responseError) ? body.responseError : undefined;
      const apiMessage =
        typeof body?.responseMessage === 'string' ? body.responseMessage.slice(0, 160) : '';
      const kind = KIND_BY_STATUS[response.status] ?? 'http';
      throw new SolarwebError(`HTTP ${response.status}${apiMessage ? ` (${apiMessage})` : ''}`, {
        kind,
        status: response.status,
        apiCode,
        retryAfterMs: kind === 'rate_limit' ? retryDelay(response.headers, now()) : undefined,
      });
    }
    if (body === null || typeof body !== 'object') {
      throw new SolarwebError('the answer is not JSON', {
        kind: 'format',
        status: response.status,
      });
    }
    return body;
  }

  return { get, baseUrl: root };
}

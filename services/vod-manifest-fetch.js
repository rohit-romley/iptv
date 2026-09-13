/**
 * Upstream VOD manifest fetch with a bounded timeout and ONE in-request
 * token retry.
 *
 * Why: the portal issues a single stream token per account. Any new token
 * (live TV, another client, a VOD refresh) silently kills every URL built on
 * the previous one. The CDN answers a stale-token request only after ~30 s
 * (403/404) when it carries the STB User-Agent, while a fresh token answers
 * in ~0.1 s. Without a timeout the very first Play of a movie stalled for
 * 30 s before the player's own `_refresh` loop recovered.
 *
 * Policy (per request):
 *  1. `buildUrl({ refresh: startRefreshed, refetchFileList: false })`, fetch
 *     with an AbortController armed for `timeoutMs`.
 *  2. 401/403, a timeout, or a network error are all treated as "dead
 *     token": `invalidate()` the cached URL, log, then
 *     `buildUrl({ refresh: true, ... })` and fetch once more. Attempt 2's
 *     response is returned whatever it is (no third attempt); a second
 *     timeout/network failure is thrown for the route to map to 5xx.
 *  3. 404/5xx on attempt 1 are NOT token problems and are returned as-is.
 */

const DEFAULT_UPSTREAM_TIMEOUT_MS = 8000;

/**
 * True when the CDN's answer means the tokenized URL is dead: 401/403, or no
 * response at all (`null`/`undefined` status = network error / timeout).
 * 404/5xx are content or origin problems, not token problems.
 * @param {number|null|undefined} status
 * @returns {boolean}
 */
function isAuthRejectionStatus(status) {
  return status == null || status === 401 || status === 403;
}

/**
 * Directory of `url` (scheme + host + path up to and including the last
 * `/`), with the query string dropped. Used as the base for rewriting
 * relative segment URIs inside a proxied HLS manifest. Must be derived from
 * the URL that was actually fetched, which may differ from the first
 * attempt's URL after a token retry.
 * @param {string} url
 * @returns {string}
 */
function streamBaseOf(url) {
  const urlObj = new URL(url);
  return `${urlObj.protocol}//${urlObj.host}${urlObj.pathname.substring(0, urlObj.pathname.lastIndexOf('/') + 1)}`;
}

/**
 * Fetch `url` with an AbortController that fires after `timeoutMs`.
 *
 * The timeout is raced explicitly rather than relying solely on the fetch
 * implementation honouring `signal`, so a stalled upstream (or a fetch
 * shim that ignores the signal) still yields a rejection on time. The timer
 * is cleared as soon as headers arrive; body streaming is never aborted.
 * @param {Function} fetchImpl node-fetch v2 compatible `fetch(url, init)`
 * @param {string} url
 * @param {object} init headers/agent for the request
 * @param {number} timeoutMs
 * @returns {Promise<object>} the fetch Response
 */
function isAbortLike(err) {
  return Boolean(err && (err.name === 'AbortError' || err.code === 'ABORT_ERR'));
}

/**
 * node-fetch v2 often rejects aborted requests with `{ name: 'AbortError' }` and
 * no `code`. Routes map only `UPSTREAM_TIMEOUT` to 504.
 * @param {Error} err
 * @param {number} timeoutMs
 * @returns {Error}
 */
function normalizeAbortError(err, timeoutMs) {
  if (!isAbortLike(err)) return err;
  if (err.code === 'UPSTREAM_TIMEOUT') return err;
  const normalized = new Error(`upstream timeout after ${timeoutMs} ms`);
  normalized.name = 'AbortError';
  normalized.code = 'UPSTREAM_TIMEOUT';
  return normalized;
}

function fetchWithTimeout(fetchImpl, url, init, timeoutMs) {
  const controller = new AbortController();
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      const err = new Error(`upstream timeout after ${timeoutMs} ms`);
      err.name = 'AbortError';
      err.code = 'UPSTREAM_TIMEOUT';
      reject(err);
    }, timeoutMs);
  });
  const request = fetchImpl(url, { ...init, signal: controller.signal }).catch((err) => {
    throw normalizeAbortError(err, timeoutMs);
  });
  return Promise.race([request, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/**
 * Classify a thrown fetch error for the retry log line.
 * @param {Error} err
 * @returns {'timeout'|'network error'}
 */
function describeFailure(err) {
  return err && (err.code === 'UPSTREAM_TIMEOUT' || err.name === 'AbortError') ? 'timeout' : 'network error';
}

/**
 * Fetch a tokenized VOD manifest, retrying once with a fresh token when the
 * first attempt looks like a dead token (401/403/timeout/network error).
 *
 * @param {object} options
 * @param {Function} options.fetchImpl `fetch(url, init)` (node-fetch v2)
 * @param {(opts: { refresh: boolean, refetchFileList: boolean }) => Promise<string>} options.buildUrl
 *   resolves the tokenized stream URL; `refresh: true` must mint a new token.
 * @param {() => void} options.invalidate drops the cached URL for this title
 * @param {number} [options.timeoutMs=8000] per-attempt upstream timeout
 * @param {object} [options.headers] request headers (STB User-Agent, Referer)
 * @param {(url: string) => object|undefined} [options.agentFor] http(s) agent picker
 * @param {(line: string) => void} [options.log]
 * @param {string} [options.tag='[VOD]'] log prefix
 * @param {boolean} [options.startRefreshed=false] the client already asked
 *   for `_refresh`: attempt 1 uses `refresh: true` (it may still retry once)
 * @param {(status: number|null|undefined) => boolean} [options.isAuthRejection]
 * @returns {Promise<{ response: object, attempts: 1|2, refreshed: boolean, streamUrl: string }>}
 *   `streamUrl` is the URL of the returned response (use it for `streamBase`).
 * @throws the attempt-2 error when it too times out or fails at network level,
 *   or whatever `buildUrl` throws (e.g. `PIN_REQUIRED`).
 */
async function fetchManifestWithRetry({
  fetchImpl,
  buildUrl,
  invalidate,
  timeoutMs = DEFAULT_UPSTREAM_TIMEOUT_MS,
  headers = {},
  agentFor = () => undefined,
  log = console.log,
  tag = '[VOD]',
  startRefreshed = false,
  isAuthRejection = isAuthRejectionStatus
}) {
  const fetchStream = async (streamUrl) => {
    const init = { headers, agent: agentFor(streamUrl) };
    return fetchWithTimeout(fetchImpl, streamUrl, init, timeoutMs);
  };

  let firstUrl;
  try {
    firstUrl = await buildUrl({ refresh: startRefreshed, refetchFileList: false });
  } catch (err) {
    throw err;
  }

  let firstResponse;
  let failure = null;
  try {
    firstResponse = await fetchStream(firstUrl);
  } catch (err) {
    failure = err;
  }

  if (!failure) {
    const status = firstResponse.status;
    if (firstResponse.ok || !isAuthRejection(status)) {
      return { response: firstResponse, attempts: 1, refreshed: startRefreshed, streamUrl: firstUrl };
    }
  }

  // Dead token signature: reject (401/403), timeout, or no response at all.
  const attempt1Status = failure ? null : firstResponse.status;
  const reason = failure ? describeFailure(failure) : String(attempt1Status);
  invalidate();
  log(`${tag} upstream ${reason} → re-minting token and retrying`);

  let secondUrl;
  try {
    secondUrl = await buildUrl({ refresh: true, refetchFileList: false });
  } catch (err) {
    throw err;
  }

  const secondResponse = await fetchStream(secondUrl);
  if (!secondResponse.ok && isAuthRejection(secondResponse.status)) {
    // Still rejected after a fresh token: do not keep serving this URL.
    invalidate();
  }
  return { response: secondResponse, attempts: 2, refreshed: true, streamUrl: secondUrl };
}

module.exports = {
  DEFAULT_UPSTREAM_TIMEOUT_MS,
  isAuthRejectionStatus,
  streamBaseOf,
  fetchWithTimeout,
  fetchManifestWithRetry
};

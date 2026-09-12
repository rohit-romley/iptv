/**
 * Per-title VOD / episode stream URL cache with in-flight dedupe.
 *
 * Why: creating a VOD stream URL costs three portal calls (file list ->
 * channel list -> create_link). Players re-request the manifest often (a
 * second tab, hls.js 403 refresh loops), and every fresh token invalidates
 * the previous one, so two clients used to ping-pong tokens forever.
 *
 * Two layers, both keyed by title (+pin):
 *  - stream URL (tokenized): TTL 200 s, below the 240 s token TTL. Minting a
 *    token for any key drops every other cached stream URL because the portal
 *    only honours the most recent token.
 *  - file-list result (untokenized vodUrl): TTL 10 min, so a `_refresh` for the
 *    same title only needs create_link (1 portal call) instead of 3.
 */

const DEFAULT_STREAM_TTL_MS = 200 * 1000;
const DEFAULT_FILE_LIST_TTL_MS = 10 * 60 * 1000;

function movieKey(movieId, pin = '0000') {
  return `movie:${movieId}:${pin}`;
}

function episodeKey(seriesId, seasonId, episodeId, pin = '0000') {
  return `episode:${seriesId}:${seasonId}:${episodeId}:${pin}`;
}

/**
 * The frontend appends `_refresh=<ts>` after a 403. Any value counts.
 * @param {object|undefined} query
 */
function hasRefreshParam(query) {
  return Boolean(query) && Object.prototype.hasOwnProperty.call(query, '_refresh');
}

function appendToken(url, token) {
  if (url.includes('token=')) return url;
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}token=${token}`;
}

/**
 * @param {object} [options]
 * @param {number} [options.streamTtlMs]
 * @param {number} [options.fileListTtlMs]
 * @param {() => number} [options.now]
 * @param {(line: string) => void} [options.log]
 */
function createVodLinkCache({
  streamTtlMs = DEFAULT_STREAM_TTL_MS,
  fileListTtlMs = DEFAULT_FILE_LIST_TTL_MS,
  now = Date.now,
  log = console.log
} = {}) {
  const streams = new Map(); // key -> { url, createdAt }
  const fileLists = new Map(); // key -> { vodUrl, cachedAt }
  const inflight = new Map(); // key -> Promise<string>

  function getCachedStreamUrl(key) {
    const entry = streams.get(key);
    if (!entry) return null;
    if (now() - entry.createdAt >= streamTtlMs) {
      streams.delete(key);
      return null;
    }
    return entry.url;
  }

  /**
   * Drop every cached tokenized stream URL. Called whenever a new portal
   * token is minted anywhere (VOD or live TV): the portal only honours the
   * most recent token, so every URL built on the previous one is dead.
   */
  function dropAllStreams() {
    streams.clear();
  }

  function invalidateStream(key) {
    streams.delete(key);
  }

  /**
   * True when a non-expired tokenized stream URL is cached for `key`.
   * @param {string} key
   */
  function hasStream(key) {
    return getCachedStreamUrl(key) !== null;
  }

  /**
   * Untokenized file-list URL for `key`, from the 10 min cache unless
   * `force` is set (used after a 404: the file may have moved on the CDN).
   * @param {string} key
   * @param {() => Promise<string>} fetchVodUrl
   * @param {{ force?: boolean }} [options]
   */
  async function getVodUrl(key, fetchVodUrl, { force = false } = {}) {
    const cached = fileLists.get(key);
    if (!force && cached && now() - cached.cachedAt < fileListTtlMs) {
      log(`[VOD CACHE] file-list hit ${key}`);
      return cached.vodUrl;
    }
    const vodUrl = await fetchVodUrl();
    fileLists.set(key, { vodUrl, cachedAt: now() });
    return vodUrl;
  }

  /**
   * Resolve the tokenized stream URL for `key`.
   * @param {string} key
   * @param {object} deps
   * @param {boolean} [deps.refresh] bypass the cached stream URL
   * @param {boolean} [deps.refetchFileList] with `refresh`, also bypass the
   *   cached file-list result (the previous attempt got a 404: moved file).
   *   Ignored while a valid cached stream URL is served.
   * @param {() => Promise<string>} deps.fetchVodUrl untokenized URL from the portal file list
   * @param {() => Promise<string>} deps.mintToken fresh stream token
   * @returns {Promise<string>}
   */
  async function resolve(key, { refresh = false, refetchFileList = false, fetchVodUrl, mintToken }) {
    if (!refresh) {
      const hit = getCachedStreamUrl(key);
      if (hit) {
        log(`[VOD CACHE] hit ${key}`);
        return hit;
      }
    }

    const pending = inflight.get(key);
    if (pending) {
      log(`[VOD CACHE] join in-flight ${key}`);
      return pending;
    }

    const task = (async () => {
      if (refresh) streams.delete(key);
      log(`[VOD CACHE] ${refresh ? 'refresh' : 'miss'} ${key}`);
      const vodUrl = await getVodUrl(key, fetchVodUrl, { force: refresh && refetchFileList });
      const token = await mintToken();
      const url = appendToken(vodUrl, token);
      // A new token invalidates every previously issued one.
      streams.clear();
      streams.set(key, { url, createdAt: now() });
      return url;
    })();

    inflight.set(key, task);
    try {
      return await task;
    } finally {
      if (inflight.get(key) === task) inflight.delete(key);
    }
  }

  function stats() {
    return { streams: streams.size, fileLists: fileLists.size, inflight: inflight.size };
  }

  return { resolve, getCachedStreamUrl, hasStream, dropAllStreams, invalidateStream, stats };
}

module.exports = {
  DEFAULT_STREAM_TTL_MS,
  DEFAULT_FILE_LIST_TTL_MS,
  createVodLinkCache,
  movieKey,
  episodeKey,
  hasRefreshParam,
  appendToken
};

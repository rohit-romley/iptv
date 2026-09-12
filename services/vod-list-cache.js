/**
 * In-memory stale-while-revalidate cache for portal VOD list pages
 * (`vod/get_ordered_list`).
 *
 * Keyed by `${categoryId}:${page}:${sortby}:${search||''}`. Every entry has
 * two lifetimes:
 *
 *   - `ttlMs` (default 5 min): while younger than this the entry is FRESH and
 *     served as a `HIT`.
 *   - `staleTtlMs` (default 30 min): between `ttlMs` and `staleTtlMs` the entry
 *     is STALE — it is still served immediately (`STALE`) and a single
 *     background refresh is started so the next reader gets a `HIT`. Refresh
 *     failures are logged and swallowed; the stale entry is kept.
 *   - Older than `staleTtlMs` (or unknown): `MISS` — the caller waits for the
 *     producer.
 *
 * Identical concurrent keys share one in-flight portal call, errors are never
 * cached. Values are handed out as copies so route-level mutation (series
 * detection, rating attachment) cannot poison the cached page. Eviction is
 * least-recently-used (reads re-insert the entry).
 */

const DEFAULT_VOD_LIST_TTL_MS = 5 * 60 * 1000;
const DEFAULT_VOD_LIST_STALE_TTL_MS = 30 * 60 * 1000;
const DEFAULT_MAX_ENTRIES = 400;

function vodListKey(categoryId, page, sortby, search) {
  return `${categoryId}:${page}:${sortby}:${search || ''}`;
}

function defaultClone(value) {
  return structuredClone(value);
}

/**
 * @param {object} [options]
 * @param {number} [options.ttlMs] fresh lifetime (served as HIT)
 * @param {number} [options.staleTtlMs] total lifetime (served as STALE past ttlMs)
 * @param {number} [options.maxEntries]
 * @param {() => number} [options.now]
 * @param {(value: any) => any} [options.clone]
 * @param {{ error?: Function, warn?: Function, log?: Function }} [options.logger]
 */
function createVodListCache({
  ttlMs = DEFAULT_VOD_LIST_TTL_MS,
  staleTtlMs = DEFAULT_VOD_LIST_STALE_TTL_MS,
  maxEntries = DEFAULT_MAX_ENTRIES,
  now = Date.now,
  clone = defaultClone,
  logger = console
} = {}) {
  const entries = new Map(); // key -> { value, cachedAt } (insertion order = recency)
  const inflight = new Map(); // key -> Promise<value>

  const logError = typeof logger.error === 'function'
    ? logger.error.bind(logger)
    : (typeof logger.log === 'function' ? logger.log.bind(logger) : () => {});

  /**
   * Look up an entry and classify its age. Entries past `staleTtlMs` are
   * deleted on sight so they never count towards `size()`.
   * @param {string} key
   * @returns {{ entry: { value: any, cachedAt: number }, fresh: boolean } | null}
   */
  function lookup(key) {
    const entry = entries.get(key);
    if (!entry) return null;
    const age = now() - entry.cachedAt;
    if (age >= staleTtlMs) {
      entries.delete(key);
      return null;
    }
    return { entry, fresh: age < ttlMs };
  }

  /** Re-insert so eviction is LRU rather than oldest-inserted. */
  function touch(key, entry) {
    entries.delete(key);
    entries.set(key, entry);
  }

  function evictIfNeeded() {
    while (entries.size > maxEntries) {
      const oldestKey = entries.keys().next().value;
      entries.delete(oldestKey);
    }
  }

  /**
   * Run (or join) the single in-flight producer for `key`. On success the
   * entry is (re)stamped with the current time; on failure nothing is cached
   * and the rejection propagates to every joiner.
   * @param {string} key
   * @param {() => Promise<any>} producer
   * @returns {Promise<any>} the raw (un-cloned) produced value
   */
  function produce(key, producer) {
    let pending = inflight.get(key);
    if (pending) return pending;
    pending = (async () => {
      const value = await producer();
      touch(key, { value, cachedAt: now() });
      evictIfNeeded();
      return value;
    })();
    inflight.set(key, pending);
    const settle = () => { if (inflight.get(key) === pending) inflight.delete(key); };
    pending.then(settle, settle);
    return pending;
  }

  /**
   * Start a background refresh for a stale key. Errors are logged and
   * swallowed (the stale entry stays in place); the returned promise never
   * rejects so callers can fire-and-forget it.
   * @param {string} key
   * @param {() => Promise<any>} producer
   */
  function revalidate(key, producer) {
    if (inflight.has(key)) return;
    produce(key, producer).catch((err) => {
      logError(`[VOD LIST CACHE] background refresh failed for ${key}: ${err && err.message ? err.message : err}`);
    });
  }

  /**
   * @param {string} key
   * @param {() => Promise<any>} producer
   * @returns {Promise<{ value: any, status: 'HIT'|'STALE'|'MISS' }>}
   */
  async function getOrCreate(key, producer) {
    const found = lookup(key);
    if (found) {
      touch(key, found.entry);
      if (found.fresh) {
        return { value: clone(found.entry.value), status: 'HIT' };
      }
      revalidate(key, producer);
      return { value: clone(found.entry.value), status: 'STALE' };
    }

    const value = await produce(key, producer);
    return { value: clone(value), status: 'MISS' };
  }

  /**
   * Force a refetch regardless of freshness (used by the warmer so entries
   * never age into STALE/MISS). Joins any in-flight producer for the key.
   * Rejects on producer failure; the previous entry is kept in that case.
   * @param {string} key
   * @param {() => Promise<any>} producer
   * @returns {Promise<any>} a copy of the new value
   */
  async function refresh(key, producer) {
    const value = await produce(key, producer);
    return clone(value);
  }

  /**
   * Inspect an entry's age without touching LRU recency or starting a refresh.
   * @param {string} key
   * @returns {{ cachedAt: number, ageMs: number, fresh: boolean } | null}
   */
  function peek(key) {
    const found = lookup(key);
    if (!found) return null;
    return {
      cachedAt: found.entry.cachedAt,
      ageMs: now() - found.entry.cachedAt,
      fresh: found.fresh
    };
  }

  function invalidate(key) {
    entries.delete(key);
  }

  function clear() {
    entries.clear();
  }

  function size() {
    return entries.size;
  }

  return { getOrCreate, refresh, peek, invalidate, clear, size };
}

module.exports = {
  DEFAULT_VOD_LIST_TTL_MS,
  DEFAULT_VOD_LIST_STALE_TTL_MS,
  DEFAULT_MAX_ENTRIES,
  createVodListCache,
  vodListKey
};

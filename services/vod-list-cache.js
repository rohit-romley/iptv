/**
 * In-memory cache for portal VOD list pages (`vod/get_ordered_list`).
 *
 * Keyed by `${categoryId}:${page}:${sortby}:${search||''}`, TTL 5 minutes,
 * identical concurrent keys share one in-flight portal call, errors are never
 * cached. Values are handed out as copies so route-level mutation (series
 * detection, rating attachment) cannot poison the cached page.
 */

const DEFAULT_VOD_LIST_TTL_MS = 5 * 60 * 1000;
const DEFAULT_MAX_ENTRIES = 400;

function vodListKey(categoryId, page, sortby, search) {
  return `${categoryId}:${page}:${sortby}:${search || ''}`;
}

function defaultClone(value) {
  return structuredClone(value);
}

/**
 * @param {object} [options]
 * @param {number} [options.ttlMs]
 * @param {number} [options.maxEntries]
 * @param {() => number} [options.now]
 * @param {(value: any) => any} [options.clone]
 */
function createVodListCache({
  ttlMs = DEFAULT_VOD_LIST_TTL_MS,
  maxEntries = DEFAULT_MAX_ENTRIES,
  now = Date.now,
  clone = defaultClone
} = {}) {
  const entries = new Map(); // key -> { value, cachedAt } (insertion order = recency)
  const inflight = new Map(); // key -> Promise<value>

  function getFresh(key) {
    const entry = entries.get(key);
    if (!entry) return null;
    if (now() - entry.cachedAt >= ttlMs) {
      entries.delete(key);
      return null;
    }
    return entry;
  }

  function evictIfNeeded() {
    while (entries.size > maxEntries) {
      const oldestKey = entries.keys().next().value;
      entries.delete(oldestKey);
    }
  }

  /**
   * @param {string} key
   * @param {() => Promise<any>} producer
   * @returns {Promise<{ value: any, status: 'HIT'|'MISS' }>}
   */
  async function getOrCreate(key, producer) {
    const fresh = getFresh(key);
    if (fresh) {
      // Re-insert so eviction is least-recently-used rather than oldest-inserted
      // (background catalog sync pages must not push out hot Home rows).
      entries.delete(key);
      entries.set(key, fresh);
      return { value: clone(fresh.value), status: 'HIT' };
    }

    let pending = inflight.get(key);
    if (!pending) {
      pending = (async () => {
        const value = await producer();
        entries.delete(key);
        entries.set(key, { value, cachedAt: now() });
        evictIfNeeded();
        return value;
      })();
      inflight.set(key, pending);
      pending.then(
        () => { if (inflight.get(key) === pending) inflight.delete(key); },
        () => { if (inflight.get(key) === pending) inflight.delete(key); }
      );
    }

    const value = await pending;
    return { value: clone(value), status: 'MISS' };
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

  return { getOrCreate, invalidate, clear, size };
}

module.exports = {
  DEFAULT_VOD_LIST_TTL_MS,
  DEFAULT_MAX_ENTRIES,
  createVodListCache,
  vodListKey
};

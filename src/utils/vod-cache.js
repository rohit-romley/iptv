/**
 * VOD list cache decisions and home-row patching.
 * Keeps stale-while-revalidate from getting stuck on in-memory data.
 */

import { vodListCacheKey } from './vod-sort-ui.js';

export const VOD_LIST_CACHE_TTL_MS = 5 * 60 * 1000;
export const VOD_ROW_VISIBLE_LIMIT = 20;
// Cap for the `iptv_vod_movies_cache` localStorage object (it grows ~1.9MB
// unbounded otherwise). Storage writers should run pruneVodMoviesCache
// before persisting so the oldest category pages are evicted first.
export const VOD_MOVIES_CACHE_MAX_ENTRIES = 20;
export const VOD_MOVIES_CACHE_MAX_BYTES = 1024 * 1024;
const SPECIAL_HOME_ROW_IDS = new Set([
  'continue-watching',
  'my-list',
  'most-watched',
  'for-you-en',
  'for-you-hi',
  'trending-now'
]);

function isSpecialHomeRowId(id) {
  const sid = String(id || '');
  if (SPECIAL_HOME_ROW_IDS.has(sid)) return true;
  return sid.startsWith('because-watched-');
}

export function resolveVodListCachePlan({
  useCache = true,
  memoryCache = null,
  storageCache = null,
  now = Date.now(),
  ttlMs = VOD_LIST_CACHE_TTL_MS
} = {}) {
  if (useCache === false) {
    return { source: 'network', refresh: false };
  }

  if (memoryCache && Array.isArray(memoryCache.movies)) {
    const timestamp = memoryCache.timestamp;
    const stale = typeof timestamp !== 'number' || (now - timestamp) > ttlMs;
    return { source: 'memory', refresh: stale };
  }

  if (storageCache && storageCache.data) {
    return { source: 'storage', refresh: storageCache.isStale === true };
  }

  return { source: 'network', refresh: false };
}

export function toVodGroupList(groups) {
  if (!groups) return [];
  return Array.isArray(groups) ? groups : Object.values(groups);
}

export function patchVodHomeGroups(groups, categoryId, movies) {
  return toVodGroupList(groups).map((group) => {
    if (!group || String(group.id) !== String(categoryId)) return group;
    return { ...group, items: movies };
  });
}

export function countVodRowTitles(groups) {
  return toVodGroupList(groups).reduce((sum, group) => {
    if (!group || group.id === 'continue-watching' || group.id === 'my-list') return sum;
    return sum + (Array.isArray(group.items) ? group.items.length : 0);
  }, 0);
}

export function vodItemIds(items, limit = VOD_ROW_VISIBLE_LIMIT) {
  const list = Array.isArray(items) ? items : [];
  const capped = Number.isFinite(limit) ? list.slice(0, limit) : list;
  return capped.map((item) => String(item && item.id != null ? item.id : ''));
}

export function vodHomeGroupsSignature(groups, limit = VOD_ROW_VISIBLE_LIMIT) {
  return toVodGroupList(groups).map((group) => ({
    id: String(group && group.id != null ? group.id : ''),
    ids: vodItemIds(group && group.items, limit)
  }));
}

export function shouldRepaintVodHome(prevGroups, nextGroups, limit = VOD_ROW_VISIBLE_LIMIT) {
  return JSON.stringify(vodHomeGroupsSignature(prevGroups, limit))
    !== JSON.stringify(vodHomeGroupsSignature(nextGroups, limit));
}

export function shouldPaintVodRefresh({
  homeRowsReady = false,
  pendingRefreshCount = 0,
  prevGroups = null,
  nextGroups = null
} = {}) {
  if (!homeRowsReady) return false;
  if (pendingRefreshCount > 0) return false;
  if (prevGroups != null && nextGroups != null && !shouldRepaintVodHome(prevGroups, nextGroups)) {
    return false;
  }
  return true;
}

export function hydrateVodHomeGroupsFromCache(groups, categoryCache) {
  const list = toVodGroupList(groups);
  if (!categoryCache) return list;

  return list.map((group) => {
    if (!group || isSpecialHomeRowId(group.id)) return group;
    const cached = categoryCache[vodListCacheKey(group.id, 'added')]
      || categoryCache[group.id]
      || categoryCache[String(group.id)];
    if (cached && Array.isArray(cached.movies) && cached.movies.length > 0) {
      return { ...group, items: cached.movies };
    }
    return group;
  });
}

/**
 * Approximate serialized size of one `iptv_vod_movies_cache` entry.
 * localStorage counts UTF-16 code units, so JSON length is a good proxy.
 */
export function estimateVodCacheEntryBytes(key, entry) {
  let size = String(key || '').length;
  try {
    size += JSON.stringify(entry != null ? entry : null).length;
  } catch {
    size += 0;
  }
  return size;
}

function vodCacheEntryTimestamp(entry) {
  const ts = entry && typeof entry.timestamp === 'number' ? entry.timestamp : 0;
  return Number.isFinite(ts) ? ts : 0;
}

/**
 * Cap the `iptv_vod_movies_cache` object with LRU-ish eviction by stored
 * timestamp (entries without a timestamp evict first). Returns a NEW object;
 * never mutates the input. Always keeps the single newest entry so a caller
 * that just wrote a page never ends up with an empty cache.
 */
export function pruneVodMoviesCache(allCache, {
  maxEntries = VOD_MOVIES_CACHE_MAX_ENTRIES,
  maxBytes = VOD_MOVIES_CACHE_MAX_BYTES
} = {}) {
  const source = allCache && typeof allCache === 'object' ? allCache : {};
  const keys = Object.keys(source);
  if (keys.length === 0) return {};

  const ranked = keys.map((key) => ({
    key,
    timestamp: vodCacheEntryTimestamp(source[key]),
    bytes: estimateVodCacheEntryBytes(key, source[key])
  })).sort((a, b) => a.timestamp - b.timestamp || (a.key < b.key ? -1 : 1));

  const entryLimit = Number.isFinite(maxEntries) && maxEntries > 0 ? Math.floor(maxEntries) : ranked.length;
  const byteLimit = Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : Infinity;

  let kept = ranked.slice(Math.max(0, ranked.length - entryLimit));
  if (kept.length === 0) kept = ranked.slice(-1);

  let totalBytes = kept.reduce((sum, item) => sum + item.bytes, 0);
  while (kept.length > 1 && totalBytes > byteLimit) {
    const evicted = kept.shift();
    totalBytes -= evicted.bytes;
  }

  const pruned = {};
  for (const item of kept) {
    pruned[item.key] = source[item.key];
  }
  return pruned;
}

export default {
  VOD_LIST_CACHE_TTL_MS,
  VOD_ROW_VISIBLE_LIMIT,
  VOD_MOVIES_CACHE_MAX_ENTRIES,
  VOD_MOVIES_CACHE_MAX_BYTES,
  estimateVodCacheEntryBytes,
  pruneVodMoviesCache,
  resolveVodListCachePlan,
  toVodGroupList,
  patchVodHomeGroups,
  countVodRowTitles,
  vodItemIds,
  vodHomeGroupsSignature,
  shouldRepaintVodHome,
  shouldPaintVodRefresh,
  hydrateVodHomeGroupsFromCache
};

/**
 * VOD list cache decisions and home-row patching.
 * Keeps stale-while-revalidate from getting stuck on in-memory data.
 */

export const VOD_LIST_CACHE_TTL_MS = 5 * 60 * 1000;
export const VOD_ROW_VISIBLE_LIMIT = 20;
const SPECIAL_HOME_ROW_IDS = new Set(['continue-watching', 'my-list', 'most-watched']);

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
    if (!group || SPECIAL_HOME_ROW_IDS.has(String(group.id))) return group;
    const cached = categoryCache[group.id] || categoryCache[String(group.id)];
    if (cached && Array.isArray(cached.movies) && cached.movies.length > 0) {
      return { ...group, items: cached.movies };
    }
    return group;
  });
}

export default {
  VOD_LIST_CACHE_TTL_MS,
  VOD_ROW_VISIBLE_LIMIT,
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

/**
 * Enrich star ratings for watched titles + recommendation candidates only.
 * Reuses rating-service getRating / ratings.db. Never rates the whole catalog.
 * Never asks an LLM for stars. Never rates CAM category items or Cam quality titles.
 */

const ratingCache = require('./rating-cache');
const ratingService = require('./rating-service');
const { cleanTitleForApi } = require('./title-clean');
const { isCamVodItem } = require('./catalog-lang');

const DEFAULT_CONCURRENCY = 3;
const LOOKUP_ID_CAP = 250;

/**
 * True when this tile should never show or look up a network/cache star.
 * CAM titles, seasons, and episodes are not rateable posters.
 * @param {object|null} item
 * @returns {boolean}
 */
function isUnrateableVodItem(item) {
  if (!item) return false;
  if (item.is_season === true || item.is_episode === true) return true;
  return isCamVodItem(item);
}

/**
 * @param {Array<{id?: *, vod_id?: *, title?: *, name?: *, cleaned_title?: *, cleanedTitle?: *, year?: *, type?: *, kind?: *}>} items
 * @returns {Array<{ id: string, title: string, year: string|null, type: string }>}
 */
function normalizeEnrichItems(items) {
  const out = [];
  const seen = new Set();
  for (const raw of items || []) {
    if (!raw || isCamVodItem(raw)) continue;
    const id = raw.id != null ? raw.id : raw.vod_id;
    if (id == null || id === '') continue;
    const sid = String(id);
    if (seen.has(sid)) continue;
    seen.add(sid);
    const title = raw.cleanedTitle
      || raw.cleaned_title
      || raw.title
      || raw.name
      || '';
    const cleaned = cleanTitleForApi(title);
    if (!cleaned) continue;
    const kind = raw.kind || raw.type || 'movie';
    const type = kind === 'series' || kind === 'tv' ? 'series' : 'movie';
    out.push({
      id: sid,
      title: cleaned,
      year: raw.year != null && raw.year !== '' ? String(raw.year) : null,
      type
    });
  }
  return out;
}

/**
 * True when ratings.db already has a non-expired row for this id.
 * @param {string} vodId
 * @param {{ get?: Function }|null} [cache]
 */
function hasCachedRating(vodId, cache = ratingCache) {
  if (!vodId || !cache || typeof cache.get !== 'function') return false;
  const hit = cache.get(String(vodId));
  // N/A / empty rows are not usable hits — retry when keys or matching improve.
  if (!hit || !hit.rating || hit.rating === 'N/A') return false;
  return true;
}

/**
 * Map of vodId → rating string for ids already in cache (skips N/A).
 * @param {string[]} vodIds
 * @param {{ get?: Function }|null} [cache]
 * @returns {Map<string, { rating: string, provider?: string|null }>}
 */
function collectCachedRatings(vodIds, cache = ratingCache) {
  const map = new Map();
  if (!cache) return map;
  if (typeof cache.getMany === 'function') {
    const raw = cache.getMany(vodIds) || new Map();
    for (const [id, hit] of raw.entries()) {
      if (!hit || !hit.rating || hit.rating === 'N/A') continue;
      map.set(String(id), { rating: String(hit.rating), provider: hit.provider || null });
    }
    return map;
  }
  if (typeof cache.get !== 'function') return map;
  for (const id of vodIds || []) {
    if (id == null) continue;
    const sid = String(id);
    const hit = cache.get(sid);
    if (!hit || !hit.rating || hit.rating === 'N/A') continue;
    map.set(sid, { rating: String(hit.rating), provider: hit.provider || null });
  }
  return map;
}

/**
 * Cache-only ratings.db lookup. Never calls OMDb/TMDB.
 * @param {Array<string|number>} ids
 * @param {{
 *   ratingCache?: { get?: Function, getMany?: Function },
 *   items?: object[],
 *   getCatalogItem?: (id: string) => object|null
 * }} [opts]
 * @returns {{ ratings: Record<string, { rating: string, provider: string|null }>, hits: number }}
 */
function lookupCachedRatings(ids, opts = {}) {
  const cache = opts.ratingCache || ratingCache;
  const items = opts.items || [];
  const getCatalogItem = opts.getCatalogItem;
  const itemById = new Map();
  for (const item of items) {
    if (!item) continue;
    const id = item.id != null ? item.id : item.vod_id;
    if (id == null || id === '') continue;
    itemById.set(String(id), item);
  }

  const unique = [];
  const seen = new Set();
  for (const id of ids || []) {
    if (id == null || id === '') continue;
    const sid = String(id);
    if (seen.has(sid)) continue;
    seen.add(sid);
    unique.push(sid);
    if (unique.length >= LOOKUP_ID_CAP) break;
  }

  const eligible = unique.filter((id) => {
    const item = itemById.get(id)
      || (typeof getCatalogItem === 'function' ? getCatalogItem(id) : null);
    if (item && isUnrateableVodItem(item)) return false;
    return true;
  });

  const map = collectCachedRatings(eligible, cache);
  const ratings = {};
  for (const [id, hit] of map.entries()) {
    ratings[id] = hit;
  }
  return { ratings, hits: Object.keys(ratings).length };
}

/**
 * Run async work with a fixed concurrency pool.
 * @template T, R
 * @param {T[]} items
 * @param {number} concurrency
 * @param {(item: T, index: number) => Promise<R>} worker
 * @returns {Promise<R[]>}
 */
async function mapPool(items, concurrency, worker) {
  const list = Array.isArray(items) ? items : [];
  const limit = Math.max(1, Number(concurrency) || DEFAULT_CONCURRENCY);
  const results = new Array(list.length);
  let next = 0;

  async function run() {
    while (next < list.length) {
      const index = next;
      next += 1;
      results[index] = await worker(list[index], index);
    }
  }

  const runners = [];
  for (let i = 0; i < Math.min(limit, list.length); i += 1) {
    runners.push(run());
  }
  await Promise.all(runners);
  return results;
}

/**
 * Fetch ratings for watched + rec-candidate ids only.
 * Skips ids already present in ratings.db (cache hit).
 *
 * @param {Array<object>} items
 * @param {{
 *   concurrency?: number,
 *   getRating?: Function,
 *   ratingCache?: object,
 * }} [opts]
 * @returns {Promise<Map<string, { rating: string, provider?: string|null }>>}
 */
async function enrichRatings(items, opts = {}) {
  const cache = opts.ratingCache || ratingCache;
  const getRating = opts.getRating || ((id, title, year, type) => ratingService.getRating(id, title, year, type));
  const concurrency = opts.concurrency != null ? opts.concurrency : DEFAULT_CONCURRENCY;
  const keysAvailable = opts.hasRatingApiKeys != null
    ? !!opts.hasRatingApiKeys
    : (typeof ratingService.hasRatingApiKeys === 'function'
      ? ratingService.hasRatingApiKeys()
      : true);

  const normalized = normalizeEnrichItems(items);
  const ratings = collectCachedRatings(normalized.map((item) => item.id), cache);
  // Without OMDb/TMDB keys, only return existing cache hits — do not spam getRating.
  if (!keysAvailable) {
    return ratings;
  }
  const missing = normalized.filter((item) => !hasCachedRating(item.id, cache));

  if (missing.length === 0) {
    return ratings;
  }

  await mapPool(missing, concurrency, async (item) => {
    try {
      const data = await getRating(item.id, item.title, item.year, item.type);
      if (data && data.rating && data.rating !== 'N/A') {
        ratings.set(item.id, {
          rating: String(data.rating),
          provider: data.provider || null
        });
      }
    } catch (err) {
      console.warn('[RATINGS ENRICH] getRating failed', {
        id: item.id,
        message: err && err.message ? err.message : String(err)
      });
    }
  });

  return ratings;
}

/**
 * Attach cached rating fields onto tile-like objects (mutates copies).
 * @param {Array<object>} tiles
 * @param {Map<string, { rating: string, provider?: string|null }>|null} [ratingsMap]
 * @param {{ get?: Function }|null} [cache]
 * @returns {Array<object>}
 */
function attachRatingsToTiles(tiles, ratingsMap = null, cache = ratingCache) {
  const map = ratingsMap || collectCachedRatings(
    (tiles || []).map((t) => (t && t.id != null ? t.id : null)),
    cache
  );
  return (tiles || []).map((tile) => {
    if (!tile || tile.id == null) return tile;
    if (isUnrateableVodItem(tile)) {
      const copy = { ...tile };
      delete copy.rating;
      delete copy.ratingProvider;
      return copy;
    }
    const hit = map.get(String(tile.id));
    if (!hit) return { ...tile };
    return {
      ...tile,
      rating: hit.rating,
      ratingProvider: hit.provider || null
    };
  });
}

module.exports = {
  DEFAULT_CONCURRENCY,
  LOOKUP_ID_CAP,
  normalizeEnrichItems,
  hasCachedRating,
  collectCachedRatings,
  lookupCachedRatings,
  isUnrateableVodItem,
  mapPool,
  enrichRatings,
  attachRatingsToTiles
};

/**
 * Playable-only VOD recommendation engine.
 *
 * Deterministic rank (taste overlap + TMDB trending/discover ∩ catalog +
 * portal most-watched signal), then optional OpenRouter rerank of ≤20.
 * Cache keyed by (historySignature, catalogSyncVersion).
 */

const crypto = require('crypto');
const catalogCacheSingleton = require('./catalog-cache');
const { detectCatalogLanguage, isCamVodItem } = require('./catalog-lang');
const { cleanTitleForApi } = require('./title-clean');
const { tokenOverlapScore, normalizeForMatch } = require('./title-matcher');
const { matchTrendingToCatalog, tmdbConfigured } = require('./tmdb-client');
const { enrichRatings, attachRatingsToTiles } = require('./ratings-enrich');
const { rerankCandidates } = require('./openrouter');
const { filterTasteHistory } = require('./watch-status');

const WATCH_EVENTS_MAX = 200;
const ROW_LIMIT = 16;
const RERANK_LIMIT = 20;
const CATALOG_SCAN_LIMIT = 8000;

const ROW_IDS = {
  FOR_YOU_EN: 'for-you-en',
  FOR_YOU_HI: 'for-you-hi',
  TRENDING: 'trending-now'
};

/**
 * Stable signature of watch history for rec_cache keys.
 * @param {Array<{id?: *, vod_id?: *, timestamp?: *, watched_at?: *}>} history
 * @returns {string}
 */
function historySignature(history) {
  const parts = (Array.isArray(history) ? history : [])
    .map((item) => {
      if (!item) return null;
      const id = item.vod_id != null ? item.vod_id : item.id;
      if (id == null || id === '') return null;
      const at = Number(item.watched_at != null ? item.watched_at : item.timestamp) || 0;
      return `${String(id)}:${at}`;
    })
    .filter(Boolean)
    .sort();
  return crypto.createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 32);
}

/**
 * @param {string} text
 * @returns {Set<string>}
 */
function splitPeople(text) {
  const set = new Set();
  if (!text) return set;
  for (const part of String(text).split(/[,;/|]+/)) {
    const name = normalizeForMatch(part);
    if (name && name.length > 1) set.add(name);
  }
  return set;
}

/**
 * @param {Set<string>} a
 * @param {Set<string>} b
 * @returns {number} overlap count
 */
function setOverlap(a, b) {
  if (!a || !b || a.size === 0 || b.size === 0) return 0;
  let n = 0;
  for (const v of a) {
    if (b.has(v)) n += 1;
  }
  return n;
}

/**
 * Map a catalog row to a Home tile (portal playable fields only).
 * @param {object} row
 * @returns {object|null}
 */
function catalogRowToTile(row) {
  if (!row || row.id == null) return null;
  const name = row.raw_name || row.resolved_title || row.cleaned_title || '';
  if (!name) return null;
  return {
    id: String(row.id),
    name: String(name),
    cleaned_title: row.cleaned_title || cleanTitleForApi(name),
    year: row.year || row.resolved_year || null,
    screenshot_uri: row.screenshot || '',
    logo: row.screenshot || '',
    category_id: row.category_id || null,
    category_name: row.category_title || null,
    language: row.language || null,
    kind: row.kind || null,
    type: row.kind === 'series' ? 'series' : 'vod',
    director: row.director || null,
    actors: row.actors || null,
    tmdb_id: row.tmdb_id != null ? Number(row.tmdb_id) : null
  };
}

/**
 * Ensure tile id exists in catalog (never emit unknown portal ids).
 * @param {object} tile
 * @param {Set<string>} knownIds
 * @returns {boolean}
 */
function isPlayableTile(tile, knownIds) {
  return !!(tile && tile.id != null && knownIds.has(String(tile.id)));
}

/**
 * Build taste profile from watched catalog rows.
 * @param {object[]} watchedCatalogRows
 */
function buildTasteProfile(watchedCatalogRows) {
  const directors = new Set();
  const actors = new Set();
  const languages = { en: 0, hi: 0 };
  const titleTokens = new Set();
  const watchedIds = new Set();

  for (const row of watchedCatalogRows || []) {
    if (!row || row.id == null) continue;
    watchedIds.add(String(row.id));
    for (const d of splitPeople(row.director)) directors.add(d);
    for (const a of splitPeople(row.actors)) actors.add(a);
    if (row.language === 'en' || row.language === 'hi') {
      languages[row.language] += 1;
    }
    for (const t of normalizeForMatch(row.cleaned_title || row.raw_name || '').split(' ')) {
      if (t.length > 2) titleTokens.add(t);
    }
  }

  return { directors, actors, languages, titleTokens, watchedIds };
}

/**
 * Deterministic score for a catalog candidate vs taste + signals.
 * @param {object} row
 * @param {ReturnType<typeof buildTasteProfile>} taste
 * @param {{ trendingIds?: Set<string>, mostWatchedIds?: Set<string>, ratings?: Map<string, {rating: string}> }} signals
 */
function scoreCandidate(row, taste, signals = {}) {
  if (!row || row.id == null) return 0;
  if (isCamVodItem(row)) return -Infinity;
  const id = String(row.id);
  if (taste.watchedIds.has(id)) return -Infinity;

  let score = 0;
  const dirOverlap = setOverlap(taste.directors, splitPeople(row.director));
  const actOverlap = setOverlap(taste.actors, splitPeople(row.actors));
  score += Math.min(dirOverlap, 3) * 28;
  score += Math.min(actOverlap, 5) * 12;

  const title = row.cleaned_title || row.raw_name || '';
  const titleOverlap = tokenOverlapScore(
    [...taste.titleTokens].join(' '),
    title
  );
  score += titleOverlap * 18;

  if (row.language === 'en' || row.language === 'hi') {
    const langPref = taste.languages[row.language] || 0;
    const other = taste.languages[row.language === 'en' ? 'hi' : 'en'] || 0;
    if (langPref > other) score += 14;
    else if (langPref === other && langPref > 0) score += 6;
  }

  const ratingHit = signals.ratings && signals.ratings.get(id);
  if (ratingHit && ratingHit.rating) {
    const n = Number(ratingHit.rating);
    if (Number.isFinite(n)) score += Math.min(n, 10) * 1.2;
  }

  if (signals.trendingIds && signals.trendingIds.has(id)) score += 22;
  if (signals.mostWatchedIds && signals.mostWatchedIds.has(id)) score += 16;

  if (row.tmdb_id != null) score += 4;

  return score;
}

/**
 * Reorder tiles by ordered id list; append leftovers in original order.
 * @param {object[]} tiles
 * @param {string[]} orderedIds
 */
function applyOrder(tiles, orderedIds) {
  const byId = new Map();
  for (const tile of tiles || []) {
    if (!tile || tile.id == null) continue;
    byId.set(String(tile.id), tile);
  }
  const seen = new Set();
  const out = [];
  for (const id of orderedIds || []) {
    const tile = byId.get(String(id));
    if (!tile || seen.has(String(id))) continue;
    seen.add(String(id));
    out.push(tile);
  }
  for (const tile of tiles || []) {
    if (!tile || tile.id == null) continue;
    const sid = String(tile.id);
    if (seen.has(sid)) continue;
    seen.add(sid);
    out.push(tile);
  }
  return out;
}

/**
 * @param {object[]} catalogRows
 * @param {ReturnType<typeof buildTasteProfile>} taste
 * @param {object} signals
 * @param {'en'|'hi'|null} language
 * @param {number} limit
 */
function pickScoredTiles(catalogRows, taste, signals, language, limit) {
  const scored = [];
  for (const row of catalogRows || []) {
    if (!row || row.id == null || isCamVodItem(row)) continue;
    if (language && row.language !== language) continue;
    const score = scoreCandidate(row, taste, signals);
    if (!Number.isFinite(score) || score <= 0) continue;
    const tile = catalogRowToTile(row);
    if (!tile) continue;
    scored.push({ score, tile });
  }
  scored.sort((a, b) => b.score - a.score || String(a.tile.id).localeCompare(String(b.tile.id)));
  return scored.slice(0, limit).map((s) => s.tile);
}

/**
 * Similar titles to a seed watch (cast/director/title overlap).
 * @param {object} seedRow
 * @param {object[]} catalogRows
 * @param {Set<string>} excludeIds
 * @param {number} limit
 */
function pickBecauseYouWatched(seedRow, catalogRows, excludeIds, limit) {
  if (!seedRow || isCamVodItem(seedRow)) return [];
  const seedDirs = splitPeople(seedRow.director);
  const seedActors = splitPeople(seedRow.actors);
  const seedTitle = seedRow.cleaned_title || seedRow.raw_name || '';
  const scored = [];

  for (const row of catalogRows || []) {
    if (!row || row.id == null || isCamVodItem(row)) continue;
    const id = String(row.id);
    if (excludeIds.has(id) || id === String(seedRow.id)) continue;
    if (seedRow.language && row.language && row.language !== seedRow.language) continue;

    let score = 0;
    score += Math.min(setOverlap(seedDirs, splitPeople(row.director)), 2) * 30;
    score += Math.min(setOverlap(seedActors, splitPeople(row.actors)), 4) * 14;
    score += tokenOverlapScore(seedTitle, row.cleaned_title || row.raw_name || '') * 20;
    if (score <= 0) continue;
    const tile = catalogRowToTile(row);
    if (!tile) continue;
    scored.push({ score, tile });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.tile);
}

/**
 * Resolve language for a history item via catalog or category title.
 * @param {object} event
 * @param {object|null} catalogRow
 */
function resolveEventLanguage(event, catalogRow) {
  if (catalogRow && (catalogRow.language === 'en' || catalogRow.language === 'hi')) {
    return catalogRow.language;
  }
  if (event && (event.language === 'en' || event.language === 'hi')) return event.language;
  const fromCat = detectCatalogLanguage(event && (event.category_name || event.category_title));
  return fromCat;
}

/**
 * Fetch portal most-watched ids that exist in catalog.
 * @param {Function|null} getVodList
 * @param {Set<string>} knownIds
 * @returns {Promise<Set<string>>}
 */
async function fetchMostWatchedIds(getVodList, knownIds) {
  const out = new Set();
  if (typeof getVodList !== 'function') return out;
  try {
    const result = await getVodList('*', 1, null, 'top');
    const movies = (result && result.movies) || [];
    for (const movie of movies) {
      if (!movie || movie.id == null) continue;
      const id = String(movie.id);
      if (knownIds.has(id)) out.add(id);
    }
  } catch (err) {
    console.warn('[REC] most-watched signal failed:', err.message);
  }
  return out;
}

/**
 * Build recommendation row groups (playable catalog ids only).
 *
 * @param {{
 *   history?: object[],
 *   cache?: object,
 *   getVodList?: Function|null,
 *   skipLlm?: boolean,
 *   rerank?: Function,
 *   enrich?: Function,
 * }} [opts]
 * @returns {Promise<{
 *   groups: Array<{id: string, title: string, items: object[]}>,
 *   fromCache: boolean,
 *   historySignature: string,
 *   catalogSyncVersion: string,
 *   usedLlm: boolean
 * }>}
 */
async function buildRecommendations(opts = {}) {
  const cache = opts.cache || catalogCacheSingleton;
  // Taste only — client should already omit click-only plays; filter drops
  // explicit watched:false / failing progress payloads.
  const history = filterTasteHistory(Array.isArray(opts.history) ? opts.history : []);
  const sig = historySignature(history);
  // Include TMDB availability in the cache key so enabling credentials
  // after a cold run does not keep serving pre-TMDB rows (no Trending / empty stars).
  const baseCatalogSyncVersion = cache.getCatalogSyncVersion
    ? cache.getCatalogSyncVersion()
    : '0';
  const catalogSyncVersion = tmdbConfigured()
    ? `${baseCatalogSyncVersion}|tmdb=1`
    : String(baseCatalogSyncVersion);

  if (typeof cache.syncWatchEvents === 'function') {
    cache.syncWatchEvents(history, WATCH_EVENTS_MAX);
  } else if (typeof cache.upsertWatchEvents === 'function') {
    cache.upsertWatchEvents(history, WATCH_EVENTS_MAX);
  }

  const cached = typeof cache.getRecCache === 'function'
    ? cache.getRecCache(sig, catalogSyncVersion)
    : null;
  if (cached && Array.isArray(cached.groups)) {
    // Re-attach ratings.db hits on cache hits so progressive enrichment shows up
    // without forcing a full rec rebuild. Drop leftover CAM tiles from older cache.
    const groups = cached.groups.map((group) => {
      if (!group || !Array.isArray(group.items)) return group;
      const items = attachRatingsToTiles(group.items.filter((item) => !isCamVodItem(item)));
      return { ...group, items };
    }).filter((group) => group && Array.isArray(group.items) && group.items.length > 0);
    return {
      groups,
      fromCache: true,
      historySignature: sig,
      catalogSyncVersion,
      usedLlm: false
    };
  }

  const catalogRows = (typeof cache.findItems === 'function'
    ? cache.findItems({ limit: CATALOG_SCAN_LIMIT })
    : []
  ).filter((row) => row && row.id != null && !isCamVodItem(row));
  const knownIds = new Set(catalogRows.map((r) => String(r.id)));

  const watchedCatalogRows = [];
  const watchListForLlm = [];
  for (const event of history) {
    if (!event) continue;
    const id = event.vod_id != null ? event.vod_id : event.id;
    if (id == null) continue;
    const sid = String(id);
    let row = knownIds.has(sid) && typeof cache.getItem === 'function'
      ? cache.getItem(sid)
      : null;
    if (!row && knownIds.has(sid)) {
      row = catalogRows.find((r) => String(r.id) === sid) || null;
    }
    if (row && !isCamVodItem(row) && !isCamVodItem(event)) {
      watchedCatalogRows.push({
        ...row,
        language: resolveEventLanguage(event, row) || row.language
      });
    }
    if (isCamVodItem(event) || (row && isCamVodItem(row))) continue;
    watchListForLlm.push({
      id: sid,
      title: cleanTitleForApi(event.name || (row && (row.cleaned_title || row.raw_name)) || ''),
      cleanedTitle: cleanTitleForApi(event.name || (row && row.cleaned_title) || ''),
      year: event.year || (row && row.year) || null,
      language: resolveEventLanguage(event, row),
      kind: event.kind || event.type || (row && row.kind) || null,
      category_name: event.category_name || (row && row.category_title) || null,
      category_title: (row && row.category_title) || event.category_title || null,
      category_id: event.category_id || (row && row.category_id) || null
    });
  }

  const taste = buildTasteProfile(watchedCatalogRows);

  // Ratings for watched first (rec candidates enriched after we know the shortlist)
  const enrich = opts.enrich || enrichRatings;
  let ratings = await enrich(watchListForLlm, { concurrency: 3 });
  for (const [id, data] of ratings.entries()) {
    const item = watchListForLlm.find((w) => w.id === id);
    if (item) item.rating = data.rating;
  }

  let trendingMatches = [];
  if (tmdbConfigured() && catalogRows.length > 0) {
    try {
      trendingMatches = await matchTrendingToCatalog(catalogRows, { languages: ['en', 'hi'] });
    } catch (err) {
      console.warn('[REC] TMDB trending match failed:', err.message);
      trendingMatches = [];
    }
  }
  const trendingIds = new Set(
    trendingMatches
      .map((m) => (m && m.catalog && m.catalog.id != null ? String(m.catalog.id) : null))
      .filter(Boolean)
  );

  const mostWatchedIds = await fetchMostWatchedIds(opts.getVodList || null, knownIds);

  const signals = { trendingIds, mostWatchedIds, ratings };

  const forYouEn = pickScoredTiles(catalogRows, taste, signals, 'en', ROW_LIMIT);
  const forYouHi = pickScoredTiles(catalogRows, taste, signals, 'hi', ROW_LIMIT);

  const seed = watchedCatalogRows[0] || null;
  const becauseExclude = new Set(taste.watchedIds);
  const becauseItems = seed
    ? pickBecauseYouWatched(seed, catalogRows, becauseExclude, ROW_LIMIT)
    : [];
  const becauseTitle = seed
    ? cleanTitleForApi(seed.raw_name || seed.cleaned_title || seed.resolved_title || 'this title')
    : '';

  const trendingTiles = [];
  const trendingSeen = new Set();
  for (const match of trendingMatches) {
    const tile = catalogRowToTile(match.catalog);
    if (!tile || isCamVodItem(tile) || !isPlayableTile(tile, knownIds) || taste.watchedIds.has(tile.id)) continue;
    if (trendingSeen.has(tile.id)) continue;
    trendingSeen.add(tile.id);
    trendingTiles.push(tile);
    if (trendingTiles.length >= ROW_LIMIT) break;
  }

  // Enrich ratings only for titles that land in rows
  const rowTiles = [...forYouEn, ...forYouHi, ...becauseItems, ...trendingTiles];
  const candidateRatings = await enrich(rowTiles, { concurrency: 3 });
  for (const [id, data] of candidateRatings.entries()) {
    ratings.set(id, data);
  }

  const attach = (tiles) => attachRatingsToTiles(tiles, ratings);

  // Optional single LLM rerank of ≤20 unique candidates (For You first)
  let usedLlm = false;
  let orderedIds = null;
  const rerankPool = [];
  const poolSeen = new Set();
  for (const tile of [...forYouEn, ...forYouHi, ...becauseItems, ...trendingTiles]) {
    if (!tile || tile.id == null || isCamVodItem(tile) || poolSeen.has(String(tile.id))) continue;
    poolSeen.add(String(tile.id));
    const ratingHit = ratings.get(String(tile.id));
    rerankPool.push({
      id: String(tile.id),
      title: tile.cleaned_title || tile.name,
      cleanedTitle: tile.cleaned_title || cleanTitleForApi(tile.name),
      year: tile.year,
      language: tile.language,
      rating: ratingHit ? ratingHit.rating : null
    });
    if (rerankPool.length >= RERANK_LIMIT) break;
  }

  if (!opts.skipLlm && rerankPool.length > 0) {
    const rerankFn = opts.rerank || rerankCandidates;
    try {
      orderedIds = await rerankFn({
        watchList: watchListForLlm,
        candidates: rerankPool
      });
      usedLlm = Array.isArray(orderedIds) && orderedIds.length > 0;
    } catch (err) {
      console.warn('[REC] rerank failed; keeping deterministic order', err.message);
      orderedIds = null;
    }
  }

  const orderIfNeeded = (tiles) => {
    if (!orderedIds) return attach(tiles);
    return attach(applyOrder(tiles, orderedIds));
  };

  const groups = [];

  const enItems = orderIfNeeded(forYouEn).filter((t) => isPlayableTile(t, knownIds));
  if (enItems.length > 0) {
    groups.push({
      id: ROW_IDS.FOR_YOU_EN,
      title: 'For You · English',
      items: enItems
    });
  }

  const hiItems = orderIfNeeded(forYouHi).filter((t) => isPlayableTile(t, knownIds));
  if (hiItems.length > 0) {
    groups.push({
      id: ROW_IDS.FOR_YOU_HI,
      title: 'For You · Hindi',
      items: hiItems
    });
  }

  const becauseOrdered = orderIfNeeded(becauseItems).filter((t) => isPlayableTile(t, knownIds));
  if (seed && becauseOrdered.length > 0) {
    groups.push({
      id: `because-watched-${String(seed.id)}`,
      title: `Because you watched ${becauseTitle || 'this title'}`,
      items: becauseOrdered
    });
  }

  const trendingOrdered = orderIfNeeded(trendingTiles).filter((t) => isPlayableTile(t, knownIds));
  if (trendingOrdered.length > 0) {
    groups.push({
      id: ROW_IDS.TRENDING,
      title: 'Trending now',
      items: trendingOrdered
    });
  }

  const payload = { groups };
  if (typeof cache.setRecCache === 'function') {
    cache.setRecCache(sig, catalogSyncVersion, payload);
  }

  return {
    groups,
    fromCache: false,
    historySignature: sig,
    catalogSyncVersion,
    usedLlm
  };
}

module.exports = {
  WATCH_EVENTS_MAX,
  ROW_LIMIT,
  RERANK_LIMIT,
  ROW_IDS,
  historySignature,
  catalogRowToTile,
  scoreCandidate,
  buildTasteProfile,
  pickScoredTiles,
  pickBecauseYouWatched,
  applyOrder,
  buildRecommendations
};

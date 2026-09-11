/**
 * TMDB HTTP helpers for search / trending / discover (en + hi).
 * Matching onto catalog IDs uses title-matcher (not results[0]).
 */

const fetch = require('node-fetch');
const { pickBestTmdbMatch, matchTmdbToCatalog, tmdbResultMeta, cleanedTitleWithoutYear, extractYearFromPortalItem, indexCatalogForMatch } = require('./title-matcher');
const { isCamVodItem } = require('./catalog-lang');

const TMDB_API_KEY = process.env.TMDB_API_KEY;
const TMDB_READ_TOKEN = process.env.TMDB_READ_TOKEN;
const TMDB_BASE = 'https://api.themoviedb.org/3';

function tmdbConfigured() {
  return !!(TMDB_READ_TOKEN || TMDB_API_KEY);
}

function authHeaders() {
  if (TMDB_READ_TOKEN) {
    return {
      Authorization: `Bearer ${TMDB_READ_TOKEN}`,
      Accept: 'application/json'
    };
  }
  return { Accept: 'application/json' };
}

/**
 * @param {string} path - e.g. /search/movie
 * @param {Record<string, string|number|undefined>} [query]
 */
async function tmdbGet(path, query = {}) {
  if (!tmdbConfigured()) {
    console.warn('[TMDB] API key not configured');
    return null;
  }

  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value == null || value === '') continue;
    params.set(key, String(value));
  }
  if (!TMDB_READ_TOKEN && TMDB_API_KEY) {
    params.set('api_key', TMDB_API_KEY);
  }

  const url = `${TMDB_BASE}${path}?${params.toString()}`;
  const response = await fetch(url, { headers: authHeaders(), timeout: 12000 });
  if (!response.ok) {
    console.error(`[TMDB] HTTP ${response.status} for ${path}`);
    return null;
  }
  return response.json();
}

/**
 * @param {{ query: string, year?: string|null, mediaType?: 'movie'|'tv', language?: string }} opts
 * @returns {Promise<object[]>}
 */
async function searchMedia(opts) {
  const mediaType = opts.mediaType === 'tv' ? 'tv' : 'movie';
  const query = cleanedTitleWithoutYear(opts.query);
  if (!query) return [];

  const params = { query };
  if (opts.language) params.language = opts.language;
  if (opts.year) {
    if (mediaType === 'tv') params.first_air_date_year = opts.year;
    else params.year = opts.year;
  }

  const data = await tmdbGet(`/search/${mediaType}`, params);
  return Array.isArray(data && data.results) ? data.results : [];
}

/**
 * Search both movie and tv, then pick best match (strict year rules).
 * @param {{ title: string, year?: string|null, prefer?: 'movie'|'tv'|'series' }} opts
 */
async function searchBestMatch(opts) {
  const preferTv = opts.prefer === 'tv' || opts.prefer === 'series';
  const order = preferTv ? ['tv', 'movie'] : ['movie', 'tv'];
  let best = null;

  for (const mediaType of order) {
    const results = await searchMedia({
      query: opts.title,
      year: opts.year,
      mediaType
    });
    const picked = pickBestTmdbMatch(opts.title, opts.year || null, results);
    if (!picked) continue;
    if (!best || (picked.confidence === 'high' && best.confidence !== 'high')) {
      best = picked;
    }
    if (best && best.confidence === 'high') break;
  }

  if (!best || best.tmdb_id == null) return null;

  // Optional external ids
  const mediaType = best.media_type === 'tv' ? 'tv' : 'movie';
  const detail = await tmdbGet(`/${mediaType}/${best.tmdb_id}`, {
    append_to_response: 'external_ids'
  });
  if (detail && detail.external_ids && detail.external_ids.imdb_id) {
    best.imdb_id = detail.external_ids.imdb_id;
  }
  return best;
}

/**
 * Resolve portal item → TMDB ids (for storing on catalog row).
 * @param {{ name?: string, raw_name?: string, cleaned_title?: string, year?: *, kind?: string }} item
 */
async function resolvePortalItemMatch(item) {
  if (!item || isCamVodItem(item)) return null;
  const title = item.cleaned_title || item.raw_name || item.name || '';
  const year = extractYearFromPortalItem(item);
  const prefer = item.kind === 'series' ? 'tv' : 'movie';
  return searchBestMatch({ title, year, prefer });
}

/**
 * @param {{ mediaType?: 'movie'|'tv'|'all', timeWindow?: 'day'|'week', language?: string }} [opts]
 */
async function fetchTrending(opts = {}) {
  const mediaType = opts.mediaType === 'movie' || opts.mediaType === 'tv' ? opts.mediaType : 'all';
  const timeWindow = opts.timeWindow === 'day' ? 'day' : 'week';
  const params = {};
  if (opts.language) params.language = opts.language;
  const data = await tmdbGet(`/trending/${mediaType}/${timeWindow}`, params);
  return Array.isArray(data && data.results) ? data.results : [];
}

/**
 * Discover by original language (en / hi).
 * @param {{ mediaType?: 'movie'|'tv', originalLanguage: 'en'|'hi', page?: number }} opts
 */
async function fetchDiscover(opts) {
  const mediaType = opts.mediaType === 'tv' ? 'tv' : 'movie';
  const lang = opts.originalLanguage === 'hi' ? 'hi' : 'en';
  const data = await tmdbGet(`/discover/${mediaType}`, {
    with_original_language: lang,
    sort_by: 'popularity.desc',
    page: opts.page || 1
  });
  return Array.isArray(data && data.results) ? data.results : [];
}

/**
 * Trending/discover for en+hi movie+tv (deduped by tmdb id).
 * @param {{ languages?: Array<'en'|'hi'> }} [opts]
 */
async function fetchEnHiTrendingPool(opts = {}) {
  const languages = opts.languages || ['en', 'hi'];
  const seen = new Set();
  const pool = [];

  const trending = await fetchTrending({ mediaType: 'all', timeWindow: 'week' });
  for (const item of trending) {
    const meta = tmdbResultMeta(item);
    if (!meta.tmdb_id || seen.has(meta.tmdb_id)) continue;
    // Keep all trending; language filter applied at catalog intersect
    seen.add(meta.tmdb_id);
    pool.push(item);
  }

  for (const language of languages) {
    for (const mediaType of ['movie', 'tv']) {
      const rows = await fetchDiscover({ mediaType, originalLanguage: language, page: 1 });
      for (const item of rows) {
        const meta = tmdbResultMeta(item);
        if (!meta.tmdb_id || seen.has(meta.tmdb_id)) continue;
        seen.add(meta.tmdb_id);
        pool.push({ ...item, media_type: mediaType, _discover_lang: language });
      }
    }
  }

  return pool;
}

/**
 * Map TMDB pool onto catalog rows (playable only).
 * @param {object[]} tmdbItems
 * @param {object[]} catalogItems
 * @returns {Array<{ catalog: object, tmdb: object, meta: object }>}
 */
function matchTmdbPoolToCatalog(tmdbItems, catalogItems) {
  const playable = (catalogItems || []).filter((item) => item && !isCamVodItem(item));
  const index = indexCatalogForMatch(playable);
  const out = [];
  const usedCatalogIds = new Set();
  for (const tmdbItem of tmdbItems || []) {
    const catalog = matchTmdbToCatalog(tmdbItem, playable, index);
    if (!catalog || catalog.id == null) continue;
    const cid = String(catalog.id);
    if (usedCatalogIds.has(cid)) continue;
    usedCatalogIds.add(cid);
    out.push({
      catalog,
      tmdb: tmdbItem,
      meta: tmdbResultMeta(tmdbItem)
    });
  }
  return out;
}

/**
 * Convenience: fetch en/hi trending+discover and intersect with catalog items.
 * @param {object[]} catalogItems
 * @param {{ languages?: Array<'en'|'hi'> }} [opts]
 */
async function matchTrendingToCatalog(catalogItems, opts = {}) {
  const pool = await fetchEnHiTrendingPool(opts);
  return matchTmdbPoolToCatalog(pool, catalogItems);
}

module.exports = {
  tmdbConfigured,
  tmdbGet,
  searchMedia,
  searchBestMatch,
  resolvePortalItemMatch,
  fetchTrending,
  fetchDiscover,
  fetchEnHiTrendingPool,
  matchTmdbPoolToCatalog,
  matchTrendingToCatalog
};

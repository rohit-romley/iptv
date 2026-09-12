/**
 * TMDB title metadata for the Netflix-style detail sheet / hero.
 *
 * `GET /api/vod/:id/meta` and `GET /api/vod/:id/meta/season/:n` payloads.
 * - Matching goes through title-matcher (never results[0]); the portal year is
 *   often the *added* year, so a failed year-bound match retries year-less and
 *   then requires a near-exact title.
 * - One TMDB detail request per title (append_to_response).
 * - `similar` = TMDB recommendations + similar mapped onto playable catalog
 *   rows (tmdb_id, then cleaned title + year), padded with newest rows from the
 *   same portal category. The candidate list is cached; the catalog mapping is
 *   recomputed on every read so tiles follow the live catalog.
 * - SQLite cache (title-meta-cache): found 7 d, not-found 1 d; in-flight
 *   dedupe per key; TMDB failure → stale *found* row if any, else `tmdb_error`
 *   uncached (a stale `no_match` is not re-served as authoritative).
 */

const {
  pickBestTmdbMatch,
  cleanedTitleWithoutYear,
  normalizeYear,
  normalizeForMatch,
  isNearExactTitle,
  yearDistance,
  indexCatalogForMatch
} = require('./title-matcher');
const { isAdultCategory, isCamCategory, isCamVodItem, titleHasCamQualityTag } = require('./catalog-lang');
const { titleKey, seasonKey } = require('./title-meta-cache');

const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p/';
const SERIES_CATEGORY_RE = /series|show|anime|web series/i;
const SIMILAR_MAX_CANDIDATES = 40;
const SIMILAR_MIN_BEFORE_PAD = 6;
const SIMILAR_PAD_TARGET = 12;
const CAST_LIMIT = 8;
const DEFAULT_INDEX_TTL_MS = 10 * 60 * 1000;
const CATALOG_FETCH_LIMIT = 100000;

const TV_APPEND = 'external_ids,credits,videos,content_ratings,recommendations,similar,images';
const MOVIE_APPEND = 'external_ids,credits,videos,release_dates,recommendations,similar,images';

class TmdbUnavailableError extends Error {
  constructor(message) {
    super(message || 'TMDB request failed');
    this.code = 'TMDB_ERROR';
  }
}

/**
 * @param {string|null|undefined} tmdbPath - e.g. /xxx.jpg
 * @param {string} size - TMDB size bucket (w1280, w500, w300, w185)
 * @returns {string|null} same-origin `/api/image?url=…` URL
 */
function tmdbImageProxyUrl(tmdbPath, size) {
  if (!tmdbPath) return null;
  return `/api/image?url=${encodeURIComponent(`${TMDB_IMAGE_BASE}${size}${tmdbPath}`)}`;
}

/**
 * @param {string|undefined} kind - movie | series | auto
 * @param {string|undefined} category - portal category title
 * @returns {Array<'movie'|'tv'>} search order
 */
function preferredMediaOrder(kind, category) {
  if (kind === 'series' || kind === 'tv') return ['tv', 'movie'];
  if (kind === 'movie') return ['movie', 'tv'];
  return SERIES_CATEGORY_RE.test(String(category || '')) ? ['tv', 'movie'] : ['movie', 'tv'];
}

/**
 * TMDB movie and tv ids are separate namespaces, so a catalog row may only be
 * matched to a candidate of the same kind. Rows without a movie/series kind
 * (`other`, null) are accepted.
 * @param {{ kind?: string|null }} row
 * @param {'movie'|'tv'|string} mediaType
 */
function rowKindMatches(row, mediaType) {
  const kind = row && row.kind;
  if (kind === 'series') return mediaType === 'tv';
  if (kind === 'movie') return mediaType === 'movie';
  return true;
}

function median(values) {
  const nums = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (nums.length === 0) return null;
  const mid = Math.floor(nums.length / 2);
  return nums.length % 2 ? nums[mid] : Math.round((nums[mid - 1] + nums[mid]) / 2);
}

function pickTrailerKey(videos) {
  const list = Array.isArray(videos && videos.results) ? videos.results : [];
  const youtube = list.filter((v) => v && v.site === 'YouTube' && v.key);
  const byType = (type) => {
    const ofType = youtube.filter((v) => v.type === type);
    if (ofType.length === 0) return null;
    const official = ofType.find((v) => v.official === true);
    return (official || ofType[0]).key;
  };
  return byType('Trailer') || byType('Teaser') || null;
}

function pickLogo(images) {
  const logos = Array.isArray(images && images.logos) ? images.logos : [];
  if (logos.length === 0) return null;
  const english = logos.find((l) => l && l.iso_639_1 === 'en' && l.file_path);
  const chosen = english || logos.find((l) => l && l.file_path);
  return chosen ? tmdbImageProxyUrl(chosen.file_path, 'w500') : null;
}

function movieCertification(releaseDates) {
  const results = Array.isArray(releaseDates && releaseDates.results) ? releaseDates.results : [];
  const us = results.find((r) => r && r.iso_3166_1 === 'US');
  const dates = us && Array.isArray(us.release_dates) ? us.release_dates : [];
  const hit = dates.find((d) => d && typeof d.certification === 'string' && d.certification.trim() !== '');
  return hit ? hit.certification.trim() : null;
}

function seriesCertification(contentRatings) {
  const results = Array.isArray(contentRatings && contentRatings.results) ? contentRatings.results : [];
  const us = results.find((r) => r && r.iso_3166_1 === 'US' && r.rating);
  return us ? String(us.rating) : null;
}

function mapCast(credits) {
  const cast = Array.isArray(credits && credits.cast) ? credits.cast : [];
  return cast.slice(0, CAST_LIMIT).map((c) => ({
    name: c.name || '',
    character: c.character || '',
    profile: tmdbImageProxyUrl(c.profile_path, 'w185')
  }));
}

function pickDirector(credits) {
  const crew = Array.isArray(credits && credits.crew) ? credits.crew : [];
  const director = crew.find((c) => c && c.job === 'Director' && c.name);
  return director ? director.name : null;
}

function mapSeasons(seasons) {
  const list = Array.isArray(seasons) ? seasons : [];
  const regular = list.filter((s) => s && Number(s.season_number) > 0);
  const source = regular.length > 0 ? regular : list;
  return source.map((s) => ({
    number: Number(s.season_number),
    name: s.name || `Season ${s.season_number}`,
    episodeCount: s.episode_count != null ? Number(s.episode_count) : null,
    poster: tmdbImageProxyUrl(s.poster_path, 'w300'),
    airDate: s.air_date || null
  }));
}

/**
 * Compact TMDB recommendation/similar rows (kept in the cached payload).
 * @returns {Array<{ id: number, title: string, year: string|null, media_type: 'movie'|'tv' }>}
 */
function collectSimilarCandidates(detail, mediaType) {
  const seen = new Set();
  const out = [];
  const sources = [detail.recommendations, detail.similar];
  for (const source of sources) {
    const rows = Array.isArray(source && source.results) ? source.results : [];
    for (const row of rows) {
      if (!row || row.id == null || row.adult === true) continue;
      const id = Number(row.id);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({
        id,
        title: String(row.title || row.name || row.original_title || row.original_name || ''),
        year: normalizeYear(row.release_date || row.first_air_date),
        media_type: row.media_type === 'tv' || row.media_type === 'movie' ? row.media_type : mediaType
      });
      if (out.length >= SIMILAR_MAX_CANDIDATES) return out;
    }
  }
  return out;
}

function catalogRowToTile(row) {
  return {
    id: String(row.id),
    name: row.raw_name != null ? String(row.raw_name) : (row.name != null ? String(row.name) : ''),
    screenshot_uri: row.screenshot || row.screenshot_uri || null,
    year: normalizeYear(row.resolved_year) || normalizeYear(row.year) || null,
    category_id: row.category_id != null ? String(row.category_id) : null,
    category_title: row.category_title || null,
    kind: row.kind || null
  };
}

function isUnplayableRow(row) {
  return isAdultCategory(row.category_title) || isCamVodItem(row);
}

/**
 * @param {object} deps
 * @param {(path: string, query?: object) => Promise<object|null>} deps.tmdbGet
 * @param {() => boolean} [deps.tmdbConfigured]
 * @param {{ getItem: Function, findItems: Function, setMatchIds: Function }} deps.catalog
 * @param {{ get: Function, getFresh: Function, set: Function }} deps.cache
 * @param {() => number} [deps.now]
 * @param {{ log: Function, warn: Function, error: Function }} [deps.logger]
 * @param {number} [deps.indexTtlMs]
 */
function createTitleMetaService({
  tmdbGet,
  tmdbConfigured = () => true,
  catalog,
  cache,
  now = Date.now,
  logger = console,
  indexTtlMs = DEFAULT_INDEX_TTL_MS
}) {
  const inflight = new Map();
  let catalogIndex = null; // { byTmdbId, byNorm, byCategory, builtAt, version }

  // -------------------------------------------------------------------------
  // Catalog helpers
  // -------------------------------------------------------------------------

  function getCatalogItem(vodId) {
    if (!catalog || typeof catalog.getItem !== 'function') return null;
    try {
      return catalog.getItem(vodId) || null;
    } catch (_) {
      return null;
    }
  }

  function catalogVersion() {
    if (!catalog || typeof catalog.getCatalogSyncVersion !== 'function') return null;
    try {
      return catalog.getCatalogSyncVersion();
    } catch (_) {
      return null;
    }
  }

  /**
   * Catalog index for `similar` mapping. Built from `indexCatalogForMatch`
   * (tmdb_id map + precomputed normalized titles) plus an O(1) title map, so a
   * read costs 40 lookups instead of 40 × 80k-row scans. Padding rows are kept
   * per category (newest-first, as `findItems` returns them) so padding is a
   * map lookup rather than a full-catalog scan. Rebuilt after `indexTtlMs` only
   * when the catalog sync version changed.
   */
  function getCatalogIndex() {
    if (catalogIndex) {
      if (now() - catalogIndex.builtAt < indexTtlMs) return catalogIndex;
      const version = catalogVersion();
      if (version != null && version === catalogIndex.version) {
        catalogIndex.builtAt = now();
        return catalogIndex;
      }
    }
    let rows = [];
    if (catalog && typeof catalog.findItems === 'function') {
      try {
        rows = catalog.findItems({ limit: CATALOG_FETCH_LIMIT }) || [];
      } catch (err) {
        logger.error(`[TITLE META] catalog read failed: ${err.message}`);
      }
    }
    const started = Date.now();
    const { byTmdbId, indexed } = indexCatalogForMatch(rows);
    const byNorm = new Map();
    for (const entry of indexed) {
      if (!entry.norm) continue;
      const bucket = byNorm.get(entry.norm);
      if (bucket) bucket.push(entry);
      else byNorm.set(entry.norm, [entry]);
    }
    const byCategory = new Map();
    for (const row of rows) {
      if (!row || row.id == null || row.category_id == null) continue;
      const categoryId = String(row.category_id);
      const bucket = byCategory.get(categoryId);
      if (bucket) bucket.push(row);
      else byCategory.set(categoryId, [row]);
    }
    catalogIndex = { byTmdbId, byNorm, byCategory, builtAt: now(), version: catalogVersion() };
    logger.log(`[TITLE META] indexed ${rows.length} catalog rows in ${Date.now() - started} ms`);
    return catalogIndex;
  }

  /**
   * tmdb_id first, then near-exact cleaned title with exact year (±1 fallback);
   * year-less candidates need a unique near-exact title. Rows whose `kind`
   * disagrees with the candidate's media type are never matched (TMDB movie/tv
   * ids collide, and a same-titled movie must not stand in for a series).
   */
  function matchCandidateToCatalog(candidate, { byTmdbId, byNorm }) {
    const mediaType = candidate.media_type === 'tv' ? 'tv' : 'movie';
    if (candidate.id != null) {
      const byId = byTmdbId.get(Number(candidate.id));
      if (byId && rowKindMatches(byId, mediaType)) return byId;
    }
    const norm = normalizeForMatch(candidate.title);
    if (!norm) return null;
    const bucket = (byNorm.get(norm) || []).filter((entry) => rowKindMatches(entry.row, mediaType));
    if (bucket.length === 0) return null;
    if (!candidate.year) return bucket.length === 1 ? bucket[0].row : null;
    let plusMinusOne = null;
    for (const entry of bucket) {
      const dist = yearDistance(candidate.year, entry.year);
      if (dist === 0) return entry.row;
      if (dist === 1 && !plusMinusOne) plusMinusOne = entry.row;
    }
    return plusMinusOne;
  }

  /**
   * @param {Array<{ id: number, title: string, year: string|null, media_type: string }>} candidates
   * @param {{ selfId: string, categoryId: string|null }} ctx
   */
  function mapSimilar(candidates, { selfId, categoryId }) {
    const index = getCatalogIndex();
    const seen = new Set([String(selfId)]);
    const tiles = [];

    for (const candidate of candidates || []) {
      const row = matchCandidateToCatalog(candidate, index);
      if (!row || row.id == null) continue;
      const id = String(row.id);
      if (seen.has(id) || isUnplayableRow(row)) continue;
      seen.add(id);
      tiles.push(catalogRowToTile(row));
    }

    if (tiles.length < SIMILAR_MIN_BEFORE_PAD && categoryId != null) {
      for (const row of index.byCategory.get(String(categoryId)) || []) {
        if (tiles.length >= SIMILAR_PAD_TARGET) break;
        const id = String(row.id);
        if (seen.has(id) || isUnplayableRow(row)) continue;
        seen.add(id);
        tiles.push(catalogRowToTile(row));
      }
    }
    return tiles;
  }

  // -------------------------------------------------------------------------
  // TMDB helpers
  // -------------------------------------------------------------------------

  async function tmdbRequire(path, query) {
    const data = await tmdbGet(path, query);
    if (data == null) throw new TmdbUnavailableError(`TMDB ${path} unavailable`);
    return data;
  }

  /**
   * Strict search for one media type; retries year-less when the portal year is bogus.
   * @returns {Promise<object|null>} pickBestTmdbMatch result
   */
  async function searchOne(mediaType, cleanTitle, year, hintTmdbId) {
    const yearParam = mediaType === 'tv' ? 'first_air_date_year' : 'year';
    // A stored catalog tmdb_id only wins when the hinted result is still
    // plausible (near-exact title or year within ±1); otherwise a wrong id
    // written earlier would be re-confirmed forever by the write-back.
    const isPlausibleHint = (r) => {
      if (isNearExactTitle(cleanTitle, r.title || r.name || r.original_title || r.original_name || '')) return true;
      const dist = yearDistance(year, normalizeYear(r.release_date || r.first_air_date));
      return dist != null && dist <= 1;
    };
    const pickHint = (results) => (hintTmdbId != null
      ? (results || []).find((r) => r && Number(r.id) === Number(hintTmdbId) && isPlausibleHint(r))
      : null);

    const first = await tmdbRequire(`/search/${mediaType}`, year ? { query: cleanTitle, [yearParam]: year } : { query: cleanTitle });
    let results = Array.isArray(first.results) ? first.results : [];
    let hinted = pickHint(results);
    let picked = pickBestTmdbMatch(cleanTitle, year, results);

    if (!picked && !hinted && year) {
      // Portal year is frequently the *added* year; retry without the filter but
      // demand a near-exact title (pickBestTmdbMatch's no-year rule).
      const second = await tmdbRequire(`/search/${mediaType}`, { query: cleanTitle });
      results = Array.isArray(second.results) ? second.results : [];
      hinted = pickHint(results);
      picked = pickBestTmdbMatch(cleanTitle, null, results);
    }

    if (hinted) {
      return { tmdb_id: Number(hinted.id), media_type: mediaType, confidence: 'high', reason: 'catalog_tmdb_id' };
    }
    return picked ? { ...picked, media_type: mediaType } : null;
  }

  async function resolveMatch({ title, year, kind, category, catalogItem }) {
    const cleanTitle = cleanedTitleWithoutYear(title);
    if (!cleanTitle) return null;
    const normYear = normalizeYear(year) || normalizeYear(catalogItem && catalogItem.resolved_year) || null;
    const hintTmdbId = catalogItem && catalogItem.tmdb_id != null ? Number(catalogItem.tmdb_id) : null;
    const order = preferredMediaOrder(kind, category || (catalogItem && catalogItem.category_title));

    for (const mediaType of order) {
      const picked = await searchOne(mediaType, cleanTitle, normYear, hintTmdbId);
      if (picked) return picked;
    }
    return null;
  }

  async function fetchSeasonDetail(tmdbId, seasonNumber) {
    return tmdbRequire(`/tv/${tmdbId}/season/${seasonNumber}`);
  }

  function mapSeason(tmdbId, seasonNumber, season) {
    const episodes = Array.isArray(season.episodes) ? season.episodes : [];
    return {
      found: true,
      tmdbId: Number(tmdbId),
      seasonNumber: Number(seasonNumber),
      name: season.name || `Season ${seasonNumber}`,
      overview: season.overview || '',
      poster: tmdbImageProxyUrl(season.poster_path, 'w500'),
      episodes: episodes.map((e) => ({
        number: Number(e.episode_number),
        name: e.name || '',
        overview: e.overview || '',
        still: tmdbImageProxyUrl(e.still_path, 'w300'),
        runtime: e.runtime != null ? Number(e.runtime) : null,
        airDate: e.air_date || null,
        voteAverage: e.vote_average != null ? Number(e.vote_average) : null
      }))
    };
  }

  async function seriesRuntime(detail, vodId) {
    const runTimes = Array.isArray(detail.episode_run_time) ? detail.episode_run_time.filter(Number.isFinite) : [];
    if (runTimes.length > 0) return Number(runTimes[0]);
    try {
      const season = await fetchSeasonDetail(detail.id, 1);
      const mapped = mapSeason(detail.id, 1, season);
      cache.set(seasonKey(vodId, 1), { vodId, tmdbId: detail.id, found: true, payload: mapped });
      return median(mapped.episodes.map((e) => e.runtime));
    } catch (err) {
      logger.warn(`[TITLE META] season-1 runtime lookup failed for ${detail.id}: ${err.message}`);
      return null;
    }
  }

  /**
   * Full detail → cached payload (contract shape + `similarCandidates`, minus `similar`).
   */
  async function buildTitlePayload({ vodId, match }) {
    const mediaType = match.media_type === 'tv' ? 'tv' : 'movie';
    const detail = await tmdbRequire(`/${mediaType}/${match.tmdb_id}`, {
      append_to_response: mediaType === 'tv' ? TV_APPEND : MOVIE_APPEND,
      include_image_language: 'en,null'
    });

    const isSeries = mediaType === 'tv';
    const title = String(detail.title || detail.name || '');
    const year = normalizeYear(isSeries ? detail.first_air_date : detail.release_date);
    const runtime = isSeries
      ? await seriesRuntime(detail, vodId)
      : (detail.runtime != null && Number(detail.runtime) > 0 ? Number(detail.runtime) : null);

    return {
      found: true,
      tmdbId: Number(detail.id),
      kind: isSeries ? 'series' : 'movie',
      imdbId: (detail.external_ids && detail.external_ids.imdb_id) || null,
      title,
      originalTitle: String(detail.original_title || detail.original_name || title),
      tagline: detail.tagline || '',
      overview: detail.overview || '',
      backdrop: tmdbImageProxyUrl(detail.backdrop_path, 'w1280'),
      poster: tmdbImageProxyUrl(detail.poster_path, 'w500'),
      logo: pickLogo(detail.images),
      genres: (Array.isArray(detail.genres) ? detail.genres : []).map((g) => g && g.name).filter(Boolean),
      runtime,
      year,
      certification: isSeries ? seriesCertification(detail.content_ratings) : movieCertification(detail.release_dates),
      voteAverage: detail.vote_average != null ? Number(detail.vote_average) : null,
      voteCount: detail.vote_count != null ? Number(detail.vote_count) : null,
      cast: mapCast(detail.credits),
      director: pickDirector(detail.credits),
      creators: (Array.isArray(detail.created_by) ? detail.created_by : []).map((c) => c && c.name).filter(Boolean),
      numberOfSeasons: isSeries && detail.number_of_seasons != null ? Number(detail.number_of_seasons) : null,
      numberOfEpisodes: isSeries && detail.number_of_episodes != null ? Number(detail.number_of_episodes) : null,
      seasons: isSeries ? mapSeasons(detail.seasons) : [],
      trailerKey: pickTrailerKey(detail.videos),
      similarCandidates: collectSimilarCandidates(detail, mediaType)
    };
  }

  function serveTitlePayload(stored, { vodId, catalogItem }) {
    if (!stored || stored.found !== true) return stored;
    const { similarCandidates, ...rest } = stored;
    return {
      ...rest,
      similar: mapSimilar(similarCandidates, {
        selfId: vodId,
        categoryId: catalogItem && catalogItem.category_id != null ? String(catalogItem.category_id) : null
      })
    };
  }

  function writeBackMatch(vodId, payload) {
    if (!catalog || typeof catalog.setMatchIds !== 'function') return;
    try {
      catalog.setMatchIds(vodId, {
        tmdb_id: payload.tmdbId,
        imdb_id: payload.imdbId || null,
        resolved_title: payload.title || null,
        resolved_year: payload.year || null
      });
    } catch (err) {
      logger.warn(`[TITLE META] setMatchIds failed for ${vodId}: ${err.message}`);
    }
  }

  /**
   * TMDB failed: serve the stale *found* row when one exists, else `tmdb_error`
   * (uncached). A stale `no_match` row is not re-served — during an outage the
   * honest answer is `tmdb_error`, so the client can retry rather than treat
   * the title as permanently unmatched.
   * @param {string} key
   * @param {Error} err
   * @param {string} what - log label
   * @param {(payload: object) => object} serve
   */
  function serveStaleOrError(key, err, what, serve) {
    const stale = cache.get(key);
    if (stale && stale.found && stale.payload) {
      logger.warn(`[TITLE META] TMDB failed for ${what}, serving stale: ${err.message}`);
      return serve(stale.payload);
    }
    logger.error(`[TITLE META] TMDB failed for ${what}: ${err.message}`);
    return { found: false, reason: 'tmdb_error' };
  }

  function dedupe(key, producer) {
    let pending = inflight.get(key);
    if (!pending) {
      pending = producer().finally(() => {
        if (inflight.get(key) === pending) inflight.delete(key);
      });
      inflight.set(key, pending);
    }
    return pending;
  }

  function isCamRequest({ title, category, catalogItem }) {
    if (isCamCategory(category)) return true;
    if (titleHasCamQualityTag(title)) return true;
    return !!(catalogItem && isCamVodItem(catalogItem));
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  /**
   * @param {{ vodId: string|number, title?: string, year?: string|number|null, kind?: string, category?: string }} params
   */
  async function getTitleMeta(params) {
    const vodId = String(params.vodId);
    const title = typeof params.title === 'string' ? params.title.trim() : '';
    const catalogItem = getCatalogItem(vodId);
    const ctx = { vodId, catalogItem };

    if (isCamRequest({ title, category: params.category, catalogItem })) {
      return { found: false, reason: 'cam' };
    }
    if (!tmdbConfigured()) return { found: false, reason: 'tmdb_unconfigured' };

    const key = titleKey(vodId);
    const fresh = cache.getFresh(key);
    if (fresh) return serveTitlePayload(fresh, ctx);

    const effectiveTitle = title || (catalogItem && (catalogItem.raw_name || catalogItem.cleaned_title)) || '';
    if (!effectiveTitle) return { found: false, reason: 'no_match' };

    return dedupe(key, async () => {
      try {
        const match = await resolveMatch({
          title: effectiveTitle,
          year: params.year,
          kind: params.kind,
          category: params.category,
          catalogItem
        });
        if (!match) {
          const miss = { found: false, reason: 'no_match' };
          cache.set(key, { vodId, tmdbId: null, found: false, payload: miss });
          logger.log(`[TITLE META] no match for ${vodId} "${effectiveTitle}"`);
          return miss;
        }
        const payload = await buildTitlePayload({ vodId, match });
        cache.set(key, { vodId, tmdbId: payload.tmdbId, found: true, payload });
        writeBackMatch(vodId, payload);
        logger.log(`[TITLE META] ${vodId} → tmdb ${payload.kind} ${payload.tmdbId} "${payload.title}" (${match.reason || match.confidence})`);
        return serveTitlePayload(payload, ctx);
      } catch (err) {
        return serveStaleOrError(key, err, vodId, (payload) => serveTitlePayload(payload, ctx));
      }
    });
  }

  /**
   * Resolve the series' TMDB id for the season endpoint: cached title row
   * (fresh or stale) first, else a full title lookup.
   * @returns {Promise<{ tmdbId: number, seasons: Array<{ number: number }>, numberOfSeasons: number|null }|{ reason: string }>}
   */
  async function resolveSeriesForSeason(params, vodId) {
    const row = cache.get(titleKey(vodId));
    if (row && row.found && row.tmdbId != null && row.payload && row.payload.kind === 'series') {
      return { tmdbId: row.tmdbId, seasons: row.payload.seasons || [], numberOfSeasons: row.payload.numberOfSeasons };
    }
    const meta = await getTitleMeta({ ...params, vodId, kind: 'series' });
    if (!meta.found) return { reason: meta.reason };
    if (meta.kind !== 'series') return { reason: 'no_match' };
    return { tmdbId: meta.tmdbId, seasons: meta.seasons || [], numberOfSeasons: meta.numberOfSeasons };
  }

  function seasonExists(series, seasonNumber) {
    if (Array.isArray(series.seasons) && series.seasons.length > 0) {
      return series.seasons.some((s) => Number(s.number) === seasonNumber);
    }
    if (series.numberOfSeasons != null) return seasonNumber <= Number(series.numberOfSeasons);
    return true;
  }

  /**
   * @param {{ vodId: string|number, seasonNumber: number|string, title?: string, year?: *, category?: string }} params
   */
  async function getSeasonMeta(params) {
    const vodId = String(params.vodId);
    const seasonNumber = Number(params.seasonNumber);
    if (!Number.isInteger(seasonNumber) || seasonNumber < 0) return { found: false, reason: 'no_match' };

    const catalogItem = getCatalogItem(vodId);
    if (isCamRequest({ title: params.title || '', category: params.category, catalogItem })) {
      return { found: false, reason: 'cam' };
    }
    if (!tmdbConfigured()) return { found: false, reason: 'tmdb_unconfigured' };

    const key = seasonKey(vodId, seasonNumber);
    const fresh = cache.getFresh(key);
    if (fresh) return fresh;

    return dedupe(key, async () => {
      const series = await resolveSeriesForSeason(params, vodId);
      if (series.reason) return { found: false, reason: series.reason };
      if (!seasonExists(series, seasonNumber)) return { found: false, reason: 'no_match' };

      try {
        const season = await fetchSeasonDetail(series.tmdbId, seasonNumber);
        const payload = mapSeason(series.tmdbId, seasonNumber, season);
        cache.set(key, { vodId, tmdbId: series.tmdbId, found: true, payload });
        return payload;
      } catch (err) {
        return serveStaleOrError(key, err, `${vodId} S${seasonNumber}`, (payload) => payload);
      }
    });
  }

  return { getTitleMeta, getSeasonMeta };
}

module.exports = {
  createTitleMetaService,
  tmdbImageProxyUrl,
  preferredMediaOrder,
  TmdbUnavailableError
};

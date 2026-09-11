/**
 * Partial-title + year matcher for catalog ↔ TMDB.
 *
 * Rules (from plan):
 * - Year required for a confident match when portal has a year
 * - Prefer exact year; allow ±1 only with prefix/containment title match
 * - No year → near-exact cleaned-title only
 * - Never take TMDB results[0] blindly; token-overlap then popularity
 */

const { cleanTitleForApi } = require('./title-clean');

const YEAR_IN_PARENS_RE = /\((\d{4})\)\s*$/;
const YEAR_ONLY_RE = /^(19|20)\d{2}$/;

/**
 * @param {string|number|null|undefined} value
 * @returns {string|null} four-digit year or null
 */
function normalizeYear(value) {
  if (value == null || value === '') return null;
  const raw = String(value).trim();
  if (YEAR_ONLY_RE.test(raw)) return raw;
  const match = raw.match(/(19|20)\d{2}/);
  return match ? match[0] : null;
}

/**
 * Prefer portal year field; else trailing (YYYY) on raw/cleaned name.
 * @param {{ year?: *, name?: *, raw_name?: * }|null|undefined} item
 * @returns {string|null}
 */
function extractYearFromPortalItem(item) {
  if (!item) return null;
  const fromField = normalizeYear(item.year);
  if (fromField) return fromField;

  const raw = item.raw_name != null ? String(item.raw_name) : (item.name != null ? String(item.name) : '');
  const cleaned = cleanTitleForApi(raw);
  const fromCleaned = cleaned.match(YEAR_IN_PARENS_RE);
  if (fromCleaned) return fromCleaned[1];
  const fromRaw = raw.match(YEAR_IN_PARENS_RE);
  return fromRaw ? fromRaw[1] : null;
}

/**
 * Strip trailing (YYYY) after language/quality cleanup for match tokens.
 * @param {string|null|undefined} title
 * @returns {string}
 */
function cleanedTitleWithoutYear(title) {
  return cleanTitleForApi(title).replace(YEAR_IN_PARENS_RE, '').replace(/\s+/g, ' ').trim();
}

/**
 * Lowercase, drop punctuation/articles for comparison.
 * @param {string|null|undefined} title
 * @returns {string}
 */
function normalizeForMatch(title) {
  return cleanedTitleWithoutYear(title)
    .toLowerCase()
    .replace(/[:\-–—_.,'!?]/g, ' ')
    .replace(/\b(the|a|an)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Near-exact: identical normalized forms, or one equals the other after trimming.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function isNearExactTitle(a, b) {
  const na = normalizeForMatch(a);
  const nb = normalizeForMatch(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  // Allow tiny punctuation-only differences already handled by normalize.
  return false;
}

/**
 * Prefix or containment on normalized titles (partial portal names).
 * @param {string} query
 * @param {string} candidate
 * @returns {boolean}
 */
function isPrefixOrContainment(query, candidate) {
  const q = normalizeForMatch(query);
  const c = normalizeForMatch(candidate);
  if (!q || !c) return false;
  if (q === c) return true;
  if (c.startsWith(q) || q.startsWith(c)) return true;
  if (c.includes(q) || q.includes(c)) return true;
  return false;
}

/**
 * Jaccard-like token overlap in [0, 1].
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function tokenOverlapFromNorm(na, nb) {
  const ta = new Set(String(na || '').split(' ').filter(Boolean));
  const tb = new Set(String(nb || '').split(' ').filter(Boolean));
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  for (const t of ta) {
    if (tb.has(t)) inter += 1;
  }
  const union = ta.size + tb.size - inter;
  return union === 0 ? 0 : inter / union;
}

function isPrefixOrContainmentNorm(queryNorm, candidateNorm) {
  const q = String(queryNorm || '');
  const c = String(candidateNorm || '');
  if (!q || !c) return false;
  if (q === c) return true;
  if (c.startsWith(q) || q.startsWith(c)) return true;
  if (c.includes(q) || q.includes(c)) return true;
  return false;
}

function tokenOverlapScore(a, b) {
  return tokenOverlapFromNorm(normalizeForMatch(a), normalizeForMatch(b));
}

/**
 * Precompute normalized titles so Home-sized TMDB∩catalog scans are O(n+m), not O(n*m) regex.
 * @param {object[]} catalogItems
 * @returns {{ byTmdbId: Map<number, object>, indexed: Array<{ row: object, norm: string, year: string|null }> }}
 */
function indexCatalogForMatch(catalogItems) {
  const byTmdbId = new Map();
  const indexed = [];
  for (const row of catalogItems || []) {
    if (!row) continue;
    const title = row.cleaned_title || row.raw_name || row.name || '';
    const norm = normalizeForMatch(title);
    const year = normalizeYear(row.year) || normalizeYear(row.resolved_year);
    const tmdbId = row.tmdb_id != null ? Number(row.tmdb_id) : null;
    if (tmdbId != null && !Number.isNaN(tmdbId) && !byTmdbId.has(tmdbId)) {
      byTmdbId.set(tmdbId, row);
    }
    indexed.push({ row, norm, year });
  }
  return { byTmdbId, indexed };
}

/**
 * Year distance. null year on either side → null.
 * @param {string|null} portalYear
 * @param {string|null} candidateYear
 * @returns {number|null}
 */
function yearDistance(portalYear, candidateYear) {
  const a = normalizeYear(portalYear);
  const b = normalizeYear(candidateYear);
  if (!a || !b) return null;
  return Math.abs(Number(a) - Number(b));
}

/**
 * Extract display title + year from a TMDB search/trending result.
 * @param {object} result
 * @returns {{ title: string, year: string|null, popularity: number, tmdb_id: number|null, media_type: string }}
 */
function tmdbResultMeta(result) {
  if (!result || typeof result !== 'object') {
    return { title: '', year: null, popularity: 0, tmdb_id: null, media_type: 'movie' };
  }
  const title = result.title || result.name || result.original_title || result.original_name || '';
  const date = result.release_date || result.first_air_date || '';
  const year = normalizeYear(date) || normalizeYear(result.year);
  const mediaType = result.media_type
    || (result.first_air_date && !result.release_date ? 'tv' : 'movie');
  return {
    title: String(title),
    year,
    popularity: Number(result.popularity) || 0,
    tmdb_id: result.id != null ? Number(result.id) : null,
    media_type: mediaType === 'tv' ? 'tv' : 'movie'
  };
}

/**
 * Pick best TMDB hit for a cleaned portal query + year.
 * Does NOT take results[0] blindly.
 *
 * @param {string} queryTitle - already cleaned preferred
 * @param {string|null} portalYear
 * @param {object[]} results - TMDB search results
 * @returns {{ tmdb_id: number, title: string, year: string|null, popularity: number, media_type: string, confidence: 'high'|'medium', reason: string }|null}
 */
function pickBestTmdbMatch(queryTitle, portalYear, results) {
  const list = Array.isArray(results) ? results : [];
  if (!queryTitle || list.length === 0) return null;

  const query = cleanedTitleWithoutYear(queryTitle);
  if (!query) return null;

  const year = normalizeYear(portalYear);
  const candidates = [];

  for (const raw of list) {
    const meta = tmdbResultMeta(raw);
    if (!meta.tmdb_id || !meta.title) continue;

    const overlap = tokenOverlapScore(query, meta.title);
    const prefix = isPrefixOrContainment(query, meta.title);
    const nearExact = isNearExactTitle(query, meta.title);
    const dist = yearDistance(year, meta.year);

    let eligible = false;
    let confidence = 'medium';
    let reason = '';

    if (year) {
      if (dist === 0 && (nearExact || prefix || overlap >= 0.34)) {
        eligible = true;
        confidence = nearExact || overlap >= 0.6 ? 'high' : 'medium';
        reason = 'year_exact';
      } else if (dist === 1 && prefix) {
        // ±1 only with prefix/containment
        eligible = true;
        confidence = 'medium';
        reason = 'year_plus_minus_1_prefix';
      }
    } else {
      // No year → near-exact only
      if (nearExact) {
        eligible = true;
        confidence = 'high';
        reason = 'no_year_near_exact';
      }
    }

    if (!eligible) continue;

    candidates.push({
      ...meta,
      overlap,
      confidence,
      reason
    });
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    if (b.overlap !== a.overlap) return b.overlap - a.overlap;
    if (b.popularity !== a.popularity) return b.popularity - a.popularity;
    return (a.tmdb_id || 0) - (b.tmdb_id || 0);
  });

  const best = candidates[0];
  // Require minimal token overlap when multiple year matches unless near-exact
  if (candidates.length > 1 && best.overlap < 0.2 && best.reason !== 'no_year_near_exact') {
    const strong = candidates.find((c) => c.overlap >= 0.34 || isNearExactTitle(query, c.title));
    if (!strong) return null;
  }

  return {
    tmdb_id: best.tmdb_id,
    title: best.title,
    year: best.year,
    popularity: best.popularity,
    media_type: best.media_type,
    confidence: best.confidence,
    reason: best.reason,
    imdb_id: null
  };
}

/**
 * Match a portal-style item against TMDB search results.
 * @param {{ name?: string, raw_name?: string, year?: *, cleaned_title?: string }} item
 * @param {object[]} tmdbResults
 */
function matchPortalItemToTmdb(item, tmdbResults) {
  const raw = item && (item.cleaned_title || item.raw_name || item.name) || '';
  const title = cleanedTitleWithoutYear(raw);
  const year = extractYearFromPortalItem(item);
  return pickBestTmdbMatch(title, year, tmdbResults);
}

/**
 * Match a TMDB trending/discover row onto catalog rows by cleaned title + year.
 * Prefer catalog rows that already have tmdb_id; otherwise title+year match.
 *
 * @param {object} tmdbItem
 * @param {object[]} catalogItems - vod_items-like rows
 * @returns {object|null} catalog row
 */
function matchTmdbToCatalog(tmdbItem, catalogItems, prepared) {
  const meta = tmdbResultMeta(tmdbItem);
  if (!meta.tmdb_id && !meta.title) return null;
  const index = prepared && prepared.indexed
    ? prepared
    : indexCatalogForMatch(catalogItems);

  if (meta.tmdb_id != null) {
    const byId = index.byTmdbId.get(Number(meta.tmdb_id));
    if (byId) return byId;
  }

  const queryNorm = normalizeForMatch(meta.title);
  if (!queryNorm) return null;

  const scored = [];
  for (const entry of index.indexed) {
    const nearExact = queryNorm === entry.norm;
    const prefix = isPrefixOrContainmentNorm(queryNorm, entry.norm);
    const overlap = tokenOverlapFromNorm(queryNorm, entry.norm);
    const dist = yearDistance(meta.year, entry.year);

    let ok = false;
    if (meta.year) {
      if (dist === 0 && (nearExact || prefix || overlap >= 0.34)) ok = true;
      else if (dist === 1 && prefix) ok = true;
    } else if (nearExact) {
      ok = true;
    }
    if (!ok) continue;
    scored.push({ row: entry.row, overlap, popularity: Number(entry.row.popularity) || 0 });
  }

  if (scored.length === 0) return null;
  scored.sort((a, b) => b.overlap - a.overlap);
  return scored[0].row;
}

module.exports = {
  normalizeYear,
  extractYearFromPortalItem,
  cleanedTitleWithoutYear,
  normalizeForMatch,
  isNearExactTitle,
  isPrefixOrContainment,
  tokenOverlapScore,
  yearDistance,
  tmdbResultMeta,
  pickBestTmdbMatch,
  matchPortalItemToTmdb,
  matchTmdbToCatalog,
  indexCatalogForMatch
};

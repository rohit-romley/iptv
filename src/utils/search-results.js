/**
 * Search overlay helpers — pure functions for ranking, grouping and
 * summarising global search results, plus the recent-searches list.
 *
 * Result items come from `apiService.globalSearch` and carry
 * `type: 'vod' | 'live'`, `name` and `category_name` ('HINDI | DUBBED SERIES').
 */

export const RECENT_SEARCHES_KEY = 'iptv_recent_searches';
export const RECENT_SEARCHES_MAX = 8;
const RECENT_SEARCH_MIN_LENGTH = 2;

// Parenthetical tags without digits — '(English)', '(Hindi Dubbed)',
// '(Dual Audio)' — are portal noise for matching; '(2021)' is kept so a
// query with the year still hits exactly.
const TITLE_TAG_RE = /\s*\([^)0-9]*\)/g;
const WHITESPACE_RE = /\s+/g;

const RANK_EXACT = 0;
const RANK_STARTS_WITH = 1;
const RANK_WORD_BOUNDARY = 2;
const RANK_CONTAINS = 3;
const RANK_NONE = 4;

function cleanTitle(value) {
  if (value == null) return '';
  return String(value).replace(TITLE_TAG_RE, ' ').replace(WHITESPACE_RE, ' ').trim().toLowerCase();
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchRank(title, query, wordBoundaryRe) {
  if (!title) return RANK_NONE;
  if (title === query) return RANK_EXACT;
  if (title.startsWith(query)) return RANK_STARTS_WITH;
  const index = title.indexOf(query);
  if (index === -1) return RANK_NONE;
  return wordBoundaryRe.test(title) ? RANK_WORD_BOUNDARY : RANK_CONTAINS;
}

/**
 * Sorted copy: exact title > starts-with > word-boundary contains > contains
 * > no match. Stable within each group; the input array is untouched.
 */
export function rankSearchResults(results, query) {
  const list = Array.isArray(results) ? results.slice() : [];
  const needle = cleanTitle(query);
  if (!needle) return list;

  // A hit that starts after a non-alphanumeric character counts as a word match.
  const wordBoundaryRe = new RegExp(`(^|[^a-z0-9])${escapeRegExp(needle)}`);
  const rawNeedle = String(query).replace(WHITESPACE_RE, ' ').trim().toLowerCase();

  return list
    .map((item, index) => {
      const cleaned = cleanTitle(item && item.name);
      const raw = item && item.name != null
        ? String(item.name).replace(WHITESPACE_RE, ' ').trim().toLowerCase()
        : '';
      // Best of cleaned and raw title so '(2021)' queries still match exactly.
      const rank = Math.min(
        matchRank(cleaned, needle, wordBoundaryRe),
        rawNeedle ? matchRank(raw, rawNeedle, wordBoundaryRe) : RANK_NONE
      );
      return { item, index, rank };
    })
    .sort((a, b) => (a.rank - b.rank) || (a.index - b.index))
    .map((entry) => entry.item);
}

function defaultIsSeries(item) {
  return /series/i.test(String((item && item.category_name) || ''));
}

/**
 * Splits results into { series, movies, live }. `type === 'live'` always
 * wins; VOD items are series when `isSeries(item)` says so, else movies.
 */
export function groupSearchResults(results, { isSeries = defaultIsSeries } = {}) {
  const groups = { series: [], movies: [], live: [] };
  if (!Array.isArray(results)) return groups;
  for (const item of results) {
    if (!item) continue;
    if (item.type === 'live') {
      groups.live.push(item);
    } else if (isSeries(item)) {
      groups.series.push(item);
    } else {
      groups.movies.push(item);
    }
  }
  return groups;
}

function count(list) {
  return Array.isArray(list) ? list.length : 0;
}

function plural(n, singular, pluralForm) {
  return `${n} ${n === 1 ? singular : pluralForm}`;
}

/**
 * 'No results' | '1 result' | '19 results · 3 series · 14 movies · 2 channels'.
 * Zero groups are omitted; when a single group holds every result the
 * breakdown is redundant and omitted too ('5 results').
 */
export function formatSearchSummary(groups) {
  const series = count(groups && groups.series);
  const movies = count(groups && groups.movies);
  const live = count(groups && groups.live);
  const total = series + movies + live;
  if (total === 0) return 'No results';

  const parts = [];
  if (series > 0) parts.push(`${series} series`);
  if (movies > 0) parts.push(plural(movies, 'movie', 'movies'));
  if (live > 0) parts.push(plural(live, 'channel', 'channels'));

  const head = plural(total, 'result', 'results');
  return parts.length > 1 ? [head, ...parts].join(' · ') : head;
}

function normaliseRecent(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((entry) => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length >= RECENT_SEARCH_MIN_LENGTH)
    .slice(0, RECENT_SEARCHES_MAX);
}

/** Newest first, at most 8. Corrupt or unavailable storage → []. */
export function readRecentSearches(storage) {
  if (!storage || typeof storage.getItem !== 'function') return [];
  try {
    const raw = storage.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    return normaliseRecent(JSON.parse(raw));
  } catch {
    return [];
  }
}

/**
 * Prepends `query` (trimmed; ignored under 2 chars), dedupes
 * case-insensitively, caps at 8 and persists. Returns the new list.
 */
export function pushRecentSearch(storage, query) {
  const current = readRecentSearches(storage);
  const value = query == null ? '' : String(query).trim();
  if (value.length < RECENT_SEARCH_MIN_LENGTH) return current;

  const lower = value.toLowerCase();
  const next = [value, ...current.filter((entry) => entry.toLowerCase() !== lower)].slice(0, RECENT_SEARCHES_MAX);
  if (storage && typeof storage.setItem === 'function') {
    try {
      storage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
    } catch {
      // Quota / private mode: the in-memory list is still returned.
    }
  }
  return next;
}

export function clearRecentSearches(storage) {
  if (!storage || typeof storage.removeItem !== 'function') return;
  try {
    storage.removeItem(RECENT_SEARCHES_KEY);
  } catch {
    // Nothing to recover from; the list simply reads as empty next time.
  }
}

export default {
  rankSearchResults,
  groupSearchResults,
  formatSearchSummary,
  readRecentSearches,
  pushRecentSearch,
  clearRecentSearches
};

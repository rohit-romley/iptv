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

// Tiers, best first. A raw exact title ('Dune') sits above one that is only
// exact once its tags are stripped ('Dune (Part Two)' → 'dune'), so the real
// title is never outranked by a tagged sibling that happens to come first.
const RANK_RAW_EXACT = 0;
const RANK_EXACT = 1;
const RANK_STARTS_WITH = 2;
const RANK_WORD_BOUNDARY = 3;
const RANK_CONTAINS = 4;
const RANK_NONE = 5;

function normaliseTitle(value) {
  if (value == null) return '';
  return String(value).replace(WHITESPACE_RE, ' ').trim().toLowerCase();
}

function cleanTitle(value) {
  if (value == null) return '';
  return normaliseTitle(String(value).replace(TITLE_TAG_RE, ' '));
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Whole-word hit: bounded by start/end of string or a non-alphanumeric on
// BOTH sides ('dune' in 'dunes' is not a word hit).
function wordBoundaryRegExp(needle) {
  const literal = escapeRegExp(needle);
  return new RegExp(`(^|[^a-z0-9])${literal}([^a-z0-9]|$)`);
}

function matchRank(title, query, wordBoundaryRe) {
  if (!title || !query) return RANK_NONE;
  if (title === query) return RANK_EXACT;
  if (title.startsWith(query)) return RANK_STARTS_WITH;
  if (title.indexOf(query) === -1) return RANK_NONE;
  return wordBoundaryRe.test(title) ? RANK_WORD_BOUNDARY : RANK_CONTAINS;
}

/**
 * Sorted copy: raw exact title > exact after tag stripping > starts-with >
 * word-boundary contains > contains > no match. The comparator is a total
 * order (tier, then input index), so the result is stable on every engine
 * and the input array is untouched.
 */
export function rankSearchResults(results, query) {
  const list = Array.isArray(results) ? results.slice() : [];
  const needle = cleanTitle(query);
  const rawNeedle = normaliseTitle(query);
  if (!needle && !rawNeedle) return list;

  const cleanedWordRe = wordBoundaryRegExp(needle);
  const rawWordRe = wordBoundaryRegExp(rawNeedle);

  return list
    .map((item, index) => {
      const raw = normaliseTitle(item && item.name);
      const cleaned = cleanTitle(item && item.name);
      let rank;
      if (raw && raw === rawNeedle) {
        rank = RANK_RAW_EXACT;
      } else {
        // Best of cleaned and raw title so '(2021)' queries still match exactly.
        rank = Math.min(
          matchRank(cleaned, needle, cleanedWordRe),
          matchRank(raw, rawNeedle, rawWordRe)
        );
      }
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

// Strings only, trimmed, ≥ 2 chars, case-insensitively unique (first =
// newest wins), capped — applied to stored data too, so a hand-edited or
// stale value can never surface duplicates or an oversized list.
function normaliseRecent(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const entry of list) {
    if (typeof entry !== 'string') continue;
    const value = entry.trim();
    if (value.length < RECENT_SEARCH_MIN_LENGTH) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(value);
    if (out.length >= RECENT_SEARCHES_MAX) break;
  }
  return out;
}

/** Newest first, at most 8. Corrupt or unavailable storage → []. */
export function readRecentSearches(storage) {
  if (!storage || typeof storage.getItem !== 'function') return [];
  try {
    const raw = storage.getItem(RECENT_SEARCHES_KEY);
    if (typeof raw !== 'string' || !raw) return [];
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

  const next = normaliseRecent([value, ...current]);
  if (storage && typeof storage.setItem === 'function') {
    try {
      storage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
    } catch {
      // Quota / private mode: the in-memory list is still returned and the
      // previously stored value is left as it was.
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

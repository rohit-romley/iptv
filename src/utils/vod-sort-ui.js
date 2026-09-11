/**
 * See-all / category-grid VOD sort helpers.
 * Keep the allowlist in sync with services/vod-sort.js (added|top|rating|name).
 */

import { shouldShowVodSeeAll } from './catalog-filters.js';

const ALLOWED_VOD_SORTBY = ['added', 'top', 'rating', 'name'];

export function resolveVodSortby(value) {
  const key = String(value || '').trim().toLowerCase();
  return ALLOWED_VOD_SORTBY.includes(key) ? key : 'added';
}

export const VOD_SORT_STORAGE_KEY = 'iptv_vod_sortby';

export const VOD_SORT_OPTIONS = [
  { value: 'added', label: 'Latest' },
  { value: 'top', label: 'Most watched' },
  { value: 'rating', label: 'Rating' },
  { value: 'name', label: 'Name (A–Z)' }
];

export function vodListCacheKey(categoryId, sortby) {
  return `${categoryId}:${resolveVodSortby(sortby)}`;
}

export function buildVodMoviesUrl(categoryId, page = 1, search = '', sortby) {
  let url = `/api/vod/${encodeURIComponent(categoryId)}?page=${page}`;
  if (search) {
    url += `&search=${encodeURIComponent(search)}`;
  }
  url += `&sortby=${encodeURIComponent(resolveVodSortby(sortby))}`;
  return url;
}

export function shouldShowVodSort(categoryId) {
  return shouldShowVodSeeAll(categoryId);
}

export function getSavedVodSort(storage) {
  const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!store || typeof store.getItem !== 'function') return 'added';
  try {
    return resolveVodSortby(store.getItem(VOD_SORT_STORAGE_KEY));
  } catch {
    return 'added';
  }
}

export function setSavedVodSort(sortby, storage) {
  const resolved = resolveVodSortby(sortby);
  const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!store || typeof store.setItem !== 'function') return resolved;
  try {
    store.setItem(VOD_SORT_STORAGE_KEY, resolved);
  } catch {
    // Ignore quota / private-mode failures
  }
  return resolved;
}

/**
 * Transient network / proxy failures that are worth one automatic retry.
 * @param {Error|string|null} error
 * @returns {boolean}
 */
export function isTransientVodSortError(error) {
  const msg = String(error && error.message ? error.message : error || '');
  return /Failed to fetch|ERR_CONNECTION_REFUSED|NetworkError|ECONNREFUSED|ETIMEDOUT|timeout|HTTP\s+502|HTTP\s+503|HTTP\s+504/i.test(msg);
}

/**
 * User-facing sort failure copy. Never claim the grid was replaced.
 * @param {Error|string|null} error
 * @param {string} [categoryTitle]
 * @returns {string}
 */
export function formatVodSortFailureMessage(error, categoryTitle) {
  const msg = String(error && error.message ? error.message : error || '');
  const title = categoryTitle || 'this category';
  if (/Failed to fetch|ERR_CONNECTION_REFUSED|NetworkError|ECONNREFUSED/i.test(msg)) {
    return `Could not reach the server to sort ${title}. Current posters are unchanged.`;
  }
  if (/HTTP\s+5\d\d/i.test(msg)) {
    return `The server failed while sorting ${title}. Current posters are unchanged.`;
  }
  return `Could not sort ${title}. Current posters are unchanged.`;
}

/**
 * Run `fn` once, then retry once when `shouldRetry` says the error is transient.
 * @template T
 * @param {() => Promise<T>} fn
 * @param {{ shouldRetry?: (error: Error) => boolean }} [options]
 * @returns {Promise<T>}
 */
export async function withOneRetry(fn, options = {}) {
  try {
    return await fn();
  } catch (error) {
    if (typeof options.shouldRetry === 'function' && !options.shouldRetry(error)) {
      throw error;
    }
    return fn();
  }
}

export default {
  VOD_SORT_STORAGE_KEY,
  VOD_SORT_OPTIONS,
  resolveVodSortby,
  vodListCacheKey,
  buildVodMoviesUrl,
  shouldShowVodSort,
  getSavedVodSort,
  setSavedVodSort,
  isTransientVodSortError,
  formatVodSortFailureMessage,
  withOneRetry
};

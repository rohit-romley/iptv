/**
 * Home Most Watched row from portal `sortby=top`.
 * Adult and CAM titles are dropped using category metadata / censored flags.
 */

import { isAdultVodItem, isCamVodItem } from './catalog-filters.js';

export const MOST_WATCHED_ROW_ID = 'most-watched';

export function filterMostWatchedItems(movies, categories = []) {
  return (movies || []).filter((item) => {
    if (!item || item.id == null || item.id === '' || !item.name) return false;
    return !isAdultVodItem(item, categories) && !isCamVodItem(item, categories);
  });
}

export function buildMostWatchedRow(movies, categories = []) {
  const items = filterMostWatchedItems(movies, categories);
  if (items.length === 0) return null;
  return {
    id: MOST_WATCHED_ROW_ID,
    title: 'Most Watched',
    items
  };
}

export default {
  MOST_WATCHED_ROW_ID,
  filterMostWatchedItems,
  buildMostWatchedRow
};

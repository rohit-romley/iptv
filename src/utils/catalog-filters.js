/**
 * Browse-tab and row-title helpers for the VOD catalog.
 * Portal category titles look like "ENGLISH | SERIES" or "ADULT | GENERAL".
 */

const ADULT_RE = /\badult\b/i;
const SERIES_RE = /\b(series|web\s*series|anime|drama|tv\b|standup|stand-up|documentary|kids\s+series|rhymes|learning)\b/i;
const MOVIE_RE = /\b(movie|movies|cinema|telefilm|cam)\b/i;
const SPECIAL_HOME_ROW_IDS = ['continue-watching', 'my-list', 'most-watched', 'seasons', 'episodes'];

export function classifyVodCategory(title) {
  const text = String(title || '');
  if (ADULT_RE.test(text)) return 'adult';
  if (SERIES_RE.test(text) && !MOVIE_RE.test(text)) return 'series';
  if (MOVIE_RE.test(text)) return 'movie';
  if (SERIES_RE.test(text)) return 'series';
  return 'other';
}

export function isAdultCategory(title) {
  return classifyVodCategory(title) === 'adult';
}

export function isAdultVodItem(item, categories = []) {
  if (!item) return false;
  const censored = item.censored;
  if (censored === 1 || censored === '1' || censored === true) return true;
  if (isAdultCategory(item.category_name)) return true;
  const match = (categories || []).find((category) => String(category.id) === String(item.category_id));
  return !!(match && isAdultCategory(match.title));
}

export function shouldShowVodSeeAll(groupId) {
  if (groupId == null || groupId === '') return false;
  return !SPECIAL_HOME_ROW_IDS.includes(String(groupId));
}

export function formatCategoryRowTitle(title) {
  const raw = String(title || '').trim();
  if (!raw) return '';
  const parts = raw.split('|').map((part) => part.trim()).filter(Boolean);
  if (parts.length >= 2) {
    return parts.slice(1).join(' · ');
  }
  return raw;
}

export function filterCategoriesForTab(categories, tab) {
  const list = (categories || []).filter((category) => category && String(category.id) !== '*');
  const withoutAdult = list.filter((category) => !isAdultCategory(category.title));

  if (tab === 'series') {
    return withoutAdult.filter((category) => classifyVodCategory(category.title) === 'series');
  }
  if (tab === 'movies') {
    return withoutAdult.filter((category) => classifyVodCategory(category.title) !== 'series');
  }
  return withoutAdult.slice(0, 6);
}

export function resolveLiveGenreLabel(channel, categories) {
  const genreId = channel && (channel.tv_genre_id ?? channel.category_id);
  if (genreId == null || genreId === '') return 'Live TV';
  const match = (categories || []).find((category) => String(category.id) === String(genreId));
  if (match && match.title) return formatCategoryRowTitle(match.title) || match.title;
  const asNumber = Number(genreId);
  if (Number.isFinite(asNumber) && String(genreId) === String(asNumber)) {
    return 'Live TV';
  }
  return String(genreId);
}

export default {
  classifyVodCategory,
  isAdultCategory,
  isAdultVodItem,
  formatCategoryRowTitle,
  filterCategoriesForTab,
  resolveLiveGenreLabel,
  shouldShowVodSeeAll
};

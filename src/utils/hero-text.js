/**
 * Hero banner copy (G2) as pure functions, plus the render-token guard that
 * stops a slow rating fetch for a previous hero from overwriting the current one.
 */

import { formatCategoryRowTitle } from './catalog-filters.js';

export function isCurrentHeroRender(renderToken, currentToken) {
  return renderToken === currentToken;
}

export function createHeroRenderGuard() {
  let current = 0;
  return {
    next() {
      current += 1;
      return current;
    },
    current() {
      return current;
    },
    isCurrent(token) {
      return isCurrentHeroRender(token, current);
    }
  };
}

function firstGenre(value) {
  return String(value || '').split(',')[0].trim();
}

/** Genre from ratings, else the portal `genres_str` (single-language only), else the category. */
export function heroGenreLine(content, ratingData = null) {
  const item = content || {};
  const category = formatCategoryRowTitle(item.category_name || '') || item.category_name || '';
  let genre = '';
  if (ratingData && ratingData.genre) {
    genre = firstGenre(ratingData.genre);
  } else if (item.genres_str && !String(item.genres_str).includes('|')) {
    genre = firstGenre(item.genres_str);
  }
  return genre || category;
}

/**
 * Portal description → TMDB/OMDb plot → `year · genre`. Never a placeholder
 * such as "Watch <name> now".
 */
export function heroDescriptionText(content, type, ratingData = null, { liveGenre = '' } = {}) {
  const item = content || {};
  if (type === 'live') {
    return liveGenre ? `Live TV · ${liveGenre}` : 'Live TV';
  }
  const portal = String(item.description || item.overview || '').trim();
  if (portal) return portal;
  const plot = ratingData && ratingData.plot && ratingData.plot !== 'N/A' ? String(ratingData.plot).trim() : '';
  if (plot) return plot;
  const year = ratingData && ratingData.year ? ratingData.year : item.year;
  return [year, heroGenreLine(item, ratingData)].filter(Boolean).join(' · ');
}

/** `⭐ 8.1 TMDB | 2021 | Sci-Fi`; falls back to `Movie` when nothing is known. */
export function heroMetaText(content, ratingData = null, { providerBadge = () => '' } = {}) {
  const item = content || {};
  const year = (ratingData && ratingData.year) || item.year || '';
  const genre = heroGenreLine(item, ratingData);
  const hasRating = Boolean(ratingData && ratingData.rating && ratingData.rating !== 'N/A');
  const parts = [];
  if (hasRating) {
    parts.push(`⭐ ${ratingData.rating} ${providerBadge(ratingData.provider) || ''}`.trim());
  }
  if (year) parts.push(String(year));
  if (genre) parts.push(genre);
  return parts.join(' | ') || 'Movie';
}

/** TMDB logo from /meta (`logo`, `logoUrl`, or `logo_path`); empty when absent. */
export function heroLogoUrl(meta) {
  const raw = meta && (meta.logo || meta.logoUrl || meta.logo_path);
  return raw ? String(raw) : '';
}

/** When false, hide the Welcome hero placeholder; true when a real title is shown. */
export function heroPlaceholderVisible(hasTitle) {
  return Boolean(hasTitle);
}

export default {
  isCurrentHeroRender,
  createHeroRenderGuard,
  heroGenreLine,
  heroDescriptionText,
  heroMetaText,
  heroLogoUrl,
  heroPlaceholderVisible
};

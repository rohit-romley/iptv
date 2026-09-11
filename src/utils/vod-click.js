/**
 * Decide how a VOD click should be handled.
 *
 * Search and Home tiles pass catalog titles (screenshot_uri / type === 'vod').
 * Season and episode grids pass portal drill-down objects (is_season / is_episode).
 * Leftover viewMode must not turn a title click into episode/channel playback —
 * that path asks for an adult PIN when the file-list is empty.
 *
 * Season/episode tiles must still drill in even if viewMode was clobbered to
 * 'movies' by a background home-row fetch.
 */

import { classifyVodCategory } from './catalog-filters.js';

const SEASON_NAME_RE = /^season\s+\d+/i;

export function isSeasonItem(item) {
  if (!item || typeof item !== 'object') return false;
  if (item.is_season === true) return true;
  if (item.is_episode === true) return false;
  if (item.season_number !== undefined && item.season_number !== null && item.season_number !== ''
    && !item.url && !item.cmd && !item.episode_id && item.series_number === undefined) {
    return true;
  }
  return SEASON_NAME_RE.test(String(item.name || ''));
}

export function isEpisodeItem(item) {
  if (!item || typeof item !== 'object') return false;
  if (item.is_episode === true) return true;
  if (item.is_season === true) return false;
  if (item.episode_num !== undefined || item.series_number !== undefined) return true;
  if (item.episode_id !== undefined && item.season_number === undefined && !SEASON_NAME_RE.test(String(item.name || ''))) {
    return true;
  }
  return false;
}

export function isVodCatalogTitle(item) {
  if (!item || typeof item !== 'object') return false;
  if (isSeasonItem(item) || isEpisodeItem(item)) return false;
  if (String(item.type || '').toLowerCase() === 'live') return false;
  if (String(item.type || '').toLowerCase() === 'vod') return true;
  if (item.season_number !== undefined && !item.url && !item.cmd) return false;
  if (item.series_number !== undefined || item.episode_num !== undefined) return false;
  if (item.screenshot_uri) return true;
  if (item.year || item.description || item.overview || item.category_name) return true;
  return false;
}

export function resolveVodClickAction(item, viewMode) {
  if (isSeasonItem(item)) return 'open-season';
  if (isEpisodeItem(item)) return 'play-episode';
  if (isVodCatalogTitle(item)) return 'open-title';
  if (viewMode === 'seasons') return 'open-season';
  if (viewMode === 'episodes') return 'play-episode';
  return 'open-title';
}

/**
 * B1: route a catalog title without a doomed `/seasons` probe for movies.
 * Returns 'play-movie' only when the item is confidently a movie
 * (explicit is_series=false, known-movie probe cache, kind=movie, or a
 * movie-classified category). Everything else returns 'probe-seasons' so
 * the working series flow (probe → seasons or fallback play) is preserved.
 */
export function isSeriesFlag(value) {
  return value === true || value === 1 || value === '1';
}

export function isMovieFlag(value) {
  return value === false || value === 0 || value === '0';
}

export function resolveTitleRoute(item, cache = {}) {  if (!item || typeof item !== 'object') return 'probe-seasons';
  const id = item.id != null && item.id !== '' ? String(item.id) : '';
  if (id) {
    const knownMovie = typeof cache.isKnownMovie === 'function'
      ? cache.isKnownMovie(id)
      : (typeof cache.hasKnownMovie === 'function' ? cache.hasKnownMovie(id) : false);
    if (knownMovie) return 'play-movie';
    const knownSeries = typeof cache.isKnownSeries === 'function'
      ? cache.isKnownSeries(id)
      : (typeof cache.hasKnownSeries === 'function' ? cache.hasKnownSeries(id) : false);
    if (knownSeries) return 'probe-seasons';
  }
  if (isMovieFlag(item.is_series)) return 'play-movie';
  if (isSeriesFlag(item.is_series)) return 'probe-seasons';
  const kind = String(item.kind || '').toLowerCase();
  if (kind === 'movie') return 'play-movie';
  if (kind === 'series') return 'probe-seasons';
  const category = item.category_name || item.category_title || '';
  if (category && classifyVodCategory(category) === 'movie') return 'play-movie';
  return 'probe-seasons';
}

/**
 * Rec rows (For You/Trending) carry slim {id,name,rating} records without
 * series-knowledge fields. Such items must be hydrated from cache before
 * routing, or they always fall through to a doomed `/seasons` probe.
 */
export function hasSeriesKnowledge(item) {
  if (!item || typeof item !== 'object') return false;
  if (item.is_series !== undefined && item.is_series !== null && item.is_series !== '') return true;
  if (item.kind) return true;
  if (item.category_name || item.category_title) return true;
  return false;
}

/**
 * Merge a cached full portal record under the clicked item: the clicked
 * item's own fields (e.g. rec rating) win; the cache fills the gaps
 * (posters, category, series flags) for routing and playback.
 */
export function hydrateTitleItem(item, full) {
  if (!item || typeof item !== 'object') return item;
  if (!full || typeof full !== 'object') return item;
  return { ...full, ...item };
}

function episodeSortNumber(episode) {
  if (!episode || typeof episode !== 'object') return null;
  const raw = episode.number ?? episode.series_number ?? episode.episode_num ?? episode.series;
  if (raw == null || raw === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

/**
 * B4: episodes render E1-first ascending. Numbered episodes sort ascending
 * (stable); unnumbered keep portal order after the numbered ones.
 * `pickNextEpisode` number-orders independently, so Next Episode is unaffected.
 */
export function sortEpisodesAscending(episodes) {
  const list = Array.isArray(episodes) ? episodes : [];
  return list
    .map((episode, index) => ({ episode, index, number: episodeSortNumber(episode) }))
    .sort((left, right) => {
      if (left.number != null && right.number != null) {
        return left.number - right.number || left.index - right.index;
      }
      if (left.number != null) return -1;
      if (right.number != null) return 1;
      return left.index - right.index;
    })
    .map((entry) => entry.episode);
}

function seasonSortNumber(season) {
  if (!season || typeof season !== 'object') return null;
  const raw = season.season_number;
  if (raw == null || raw === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

/**
 * G5: seasons render S1-first ascending by numeric `season_number` (stable);
 * unnumbered seasons (specials) keep portal order after the numbered ones.
 */
export function sortSeasonsAscending(seasons) {
  const list = Array.isArray(seasons) ? seasons : [];
  return list
    .map((season, index) => ({ season, index, number: seasonSortNumber(season) }))
    .sort((left, right) => {
      if (left.number != null && right.number != null) {
        return left.number - right.number || left.index - right.index;
      }
      if (left.number != null) return -1;
      if (right.number != null) return 1;
      return left.index - right.index;
    })
    .map((entry) => entry.season);
}

/**
 * G5/G8: which chrome a poster tile gets. Season/episode drill-down tiles are
 * plain posters (no hover Play / My List / info bar, no SERIES badge, no
 * rating); episodes keep the watched check. Live channel cards get
 * `is-channel` so logos can be letterboxed.
 */
export function resolveContentCardChrome(item, type) {
  if (type === 'live') {
    return { className: 'is-channel', preview: true, seriesBadge: false, ratingBadge: false, watchedBadge: false };
  }
  if (isSeasonItem(item)) {
    return { className: 'is-season', preview: false, seriesBadge: false, ratingBadge: false, watchedBadge: false };
  }
  if (isEpisodeItem(item)) {
    return { className: 'is-episode', preview: false, seriesBadge: false, ratingBadge: false, watchedBadge: true };
  }
  return { className: '', preview: true, seriesBadge: true, ratingBadge: true, watchedBadge: true };
}

function normalizeLabel(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * G6: second line under a row tile. Year, plus the first genre when the portal
 * `genres_str` is a real genre list and not just the category path. Never the
 * row title (that is already the row heading).
 */
export function formatTileMeta(item, group = {}) {
  if (!item || typeof item !== 'object') return '';
  const yearNumber = Number(item.year);
  const year = Number.isFinite(yearNumber) && yearNumber > 0 ? String(item.year).trim() : '';

  let genre = '';
  const genresStr = String(item.genres_str || '').trim();
  if (genresStr && !genresStr.includes('|')
    && normalizeLabel(genresStr) !== normalizeLabel(item.category_name)) {
    const first = genresStr.split(/[,/]/)[0].trim();
    if (first
      && normalizeLabel(first) !== normalizeLabel(group && group.title)
      && normalizeLabel(first) !== normalizeLabel(item.category_name)) {
      genre = first;
    }
  }

  return [year, genre].filter(Boolean).join(' · ');
}

export function toSeasonTile(season, series = {}) {
  if (!season) return null;
  return {
    ...season,
    id: season.id,
    name: season.name || (season.season_number != null ? `Season ${season.season_number}` : 'Season'),
    screenshot_uri: season.screenshot_uri || series.screenshot_uri,
    logo: season.logo || series.logo,
    year: season.year || series.year,
    category_name: season.category_name || series.category_name,
    description: season.description || series.description,
    overview: season.overview || series.overview,
    episode_count: season.episode_count,
    season_number: season.season_number,
    is_season: true,
    is_episode: false
  };
}

export function toEpisodeTile(episode, series = {}) {
  if (!episode) return null;
  return {
    ...episode,
    id: episode.id,
    name: episode.name || episode.ename || `Episode ${episode.number || ''}`,
    screenshot_uri: episode.screenshot_uri || series.screenshot_uri,
    logo: episode.logo || series.logo,
    year: episode.year || series.year,
    category_name: episode.category_name || series.category_name,
    number: episode.number,
    ename: episode.ename,
    episode_id: episode.episode_id,
    is_episode: true,
    is_season: false
  };
}

export default {
  isSeasonItem,
  isEpisodeItem,
  isVodCatalogTitle,
  resolveVodClickAction,
  isSeriesFlag,
  isMovieFlag,
  resolveTitleRoute,
  hasSeriesKnowledge,
  hydrateTitleItem,
  sortEpisodesAscending,
  sortSeasonsAscending,
  resolveContentCardChrome,
  formatTileMeta,
  toSeasonTile,
  toEpisodeTile
};

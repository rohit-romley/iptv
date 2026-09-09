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
  toSeasonTile,
  toEpisodeTile
};

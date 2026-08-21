/**
 * Decide how a VOD click should be handled.
 *
 * Search and Home tiles pass catalog titles (screenshot_uri / type === 'vod').
 * Season and episode grids pass portal drill-down objects (is_season / is_episode).
 * Leftover viewMode must not turn a title click into episode/channel playback —
 * that path asks for an adult PIN when the file-list is empty.
 */

export function isVodCatalogTitle(item) {
  if (!item || typeof item !== 'object') return false;
  if (item.is_season === true || item.is_episode === true) return false;
  if (String(item.type || '').toLowerCase() === 'live') return false;
  if (String(item.type || '').toLowerCase() === 'vod') return true;
  if (item.screenshot_uri) return true;
  if (item.season_number !== undefined && !item.url && !item.cmd) return false;
  if (item.series_number !== undefined || item.episode_num !== undefined) return false;
  if (item.year || item.description || item.overview || item.category_name) return true;
  return false;
}

export function resolveVodClickAction(item, viewMode) {
  if (isVodCatalogTitle(item)) {
    return 'open-title';
  }
  if (viewMode === 'seasons') {
    return 'open-season';
  }
  if (viewMode === 'episodes') {
    return 'play-episode';
  }
  return 'open-title';
}

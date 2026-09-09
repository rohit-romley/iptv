/**
 * Continue Watching row builder.
 *
 * Watch history is a local overlay on Stalker VOD objects (id/name/screenshot_uri).
 * Playback positions decide "in-progress" vs finished. No TMDB-only fields.
 */

const MIN_IN_PROGRESS_SECONDS = 5;
const COMPLETE_RATIO = 0.9;

function isVodHistoryItem(item) {
  if (!item || item.id == null || item.id === '') return false;
  const type = String(item.type || 'vod').toLowerCase();
  return type === 'vod' || type === 'movie' || type === 'series';
}

export function isInProgressPlayback(saved) {
  if (!saved) return null;
  const position = Number(saved.position || 0);
  const duration = Number(saved.duration || 0);
  if (!Number.isFinite(position) || position <= MIN_IN_PROGRESS_SECONDS) return false;
  if (duration > 0 && position >= duration * COMPLETE_RATIO) return false;
  return true;
}

export function toContinueWatchingTile(item) {
  if (!item || item.id == null || item.id === '' || !item.name) return null;
  return {
    id: item.id,
    type: item.type || 'vod',
    name: item.name,
    screenshot_uri: item.screenshot_uri || item.logo || '',
    logo: item.logo,
    description: item.description,
    overview: item.overview,
    year: item.year,
    category_name: item.category_name,
    director: item.director,
    actors: item.actors
  };
}

export function buildContinueWatchingRow({ history = [], getPosition } = {}) {
  const items = [];

  for (const item of history) {
    if (!isVodHistoryItem(item)) continue;
    if (typeof getPosition === 'function') {
      const progress = isInProgressPlayback(getPosition(item.id, item.type || 'vod'));
      if (progress === false) continue;
    }
    const tile = toContinueWatchingTile(item);
    if (!tile) continue;
    items.push(tile);
  }

  if (items.length === 0) return null;

  return {
    id: 'continue-watching',
    title: 'Continue Watching',
    items
  };
}

export function orderVodHomeGroups(groups) {
  const rows = Array.isArray(groups) ? [...groups] : Object.values(groups || {});
  const continueWatching = rows.find((row) => row && row.id === 'continue-watching');
  const myList = rows.find((row) => row && row.id === 'my-list');
  const mostWatched = rows.find((row) => row && row.id === 'most-watched');
  const rest = rows.filter((row) => (
    row
    && row.id !== 'continue-watching'
    && row.id !== 'my-list'
    && row.id !== 'most-watched'
  ));
  return [
    ...(continueWatching ? [continueWatching] : []),
    ...(myList ? [myList] : []),
    ...(mostWatched ? [mostWatched] : []),
    ...rest
  ];
}

export default { buildContinueWatchingRow, isInProgressPlayback, toContinueWatchingTile, orderVodHomeGroups };

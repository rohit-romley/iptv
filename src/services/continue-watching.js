/**
 * Continue Watching row builder.
 *
 * In-progress only (existing ~5s / not-finished rule). Catalog snapshots come
 * from playback catalog or leftover history — NOT the watched/taste bucket.
 * A title can sit here after a few seconds without counting as watched.
 */

import {
  isInProgressPlayback,
  MIN_IN_PROGRESS_SECONDS,
  resolveWatchKind
} from '../utils/watch-status.js';

function isVodHistoryItem(item) {
  if (!item || item.id == null || item.id === '') return false;
  const type = String(item.type || 'vod').toLowerCase();
  return type === 'vod' || type === 'movie' || type === 'series';
}

export { isInProgressPlayback };

/**
 * B3 gate: mini player only when this close has genuine progress.
 * A failed playback (currentTime 0) must not pop the mini player even if a
 * stale saved position exists. When no live currentTime is available
 * (null/undefined), fall back to the saved position.
 */
export function shouldShowMiniPlayerAfterClose({ currentTime = null, savedPosition = null } = {}) {
  if (currentTime == null || currentTime === '') {
    const saved = Number(savedPosition);
    return Number.isFinite(saved) && saved > MIN_IN_PROGRESS_SECONDS;
  }
  const live = Number(currentTime);
  return Number.isFinite(live) && live > MIN_IN_PROGRESS_SECONDS;
}

/**
 * G3: what the resume card's Resume button would re-open. Null when the
 * playback context cannot be re-opened (no card should be shown then).
 */
export function resolveResumeCardTarget({
  playbackType = 'vod',
  series = null,
  season = null,
  episode = null,
  catalogItem = null
} = {}) {
  if (playbackType === 'live') return null;
  if (playbackType === 'episode') {
    if (!series || !season || !episode) return null;
    return { kind: 'episode', series, season, episode };
  }
  if (!catalogItem) return null;
  return { kind: 'vod', movie: catalogItem };
}

// Legacy `iptv_watch_history` records stored
// `<portal name> - <ALL-CAPS CATEGORY | WITH PIPE>`; strip only that tail.
const LEGACY_CATEGORY_SUFFIX_RE = /\s+-\s+([^a-z]*\|[^a-z]*)$/;

export function stripLegacyCategorySuffix(name) {
  const raw = String(name == null ? '' : name).trim();
  if (!raw) return '';
  const match = raw.match(LEGACY_CATEGORY_SUFFIX_RE);
  if (!match || !/[A-Z]/.test(match[1])) return raw;
  const stripped = raw.slice(0, match.index).trim();
  return stripped || raw;
}

export function toContinueWatchingTile(item) {
  if (!item || item.id == null || item.id === '' || !item.name) return null;
  return {
    id: item.id,
    type: item.type || 'vod',
    name: stripLegacyCategorySuffix(item.name) || item.name,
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

function mergeContinueItems(items, history) {
  const merged = [];
  const seen = new Set();
  const source = [
    ...(Array.isArray(items) ? items : []),
    ...(Array.isArray(history) ? history : [])
  ];
  for (const item of source) {
    if (!item || item.id == null || item.id === '') continue;
    const key = String(item.id);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
  }
  return merged;
}

function episodeEntries(episodeMap) {
  if (!episodeMap) return [];
  const list = Array.isArray(episodeMap) ? episodeMap : Object.values(episodeMap);
  return list.filter((saved) => saved && typeof saved === 'object');
}

function seriesHasInProgressEpisode(episodeMap) {
  return episodeEntries(episodeMap).some((saved) => isInProgressPlayback(saved) === true);
}

/** Most recently touched in-progress episode drives the series tile meta. */
function latestInProgressEpisode(episodeMap) {
  return episodeEntries(episodeMap)
    .filter((saved) => isInProgressPlayback(saved) === true)
    .sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0))[0] || null;
}

function toNumberOrNull(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * G6: progress fields for a Continue Watching tile. `progressPct` is a whole
 * percent (0-100); `remainingSec` is null when the duration is unknown so the
 * UI never invents a "0 min left".
 */
export function computeContinueWatchingProgress(saved) {
  const position = toNumberOrNull(saved && saved.position);
  const duration = toNumberOrNull(saved && saved.duration);
  if (position == null || position < 0) {
    return { progressPct: 0, remainingSec: null };
  }
  if (duration == null || duration <= 0) {
    return { progressPct: 0, remainingSec: null };
  }
  const pct = Math.max(0, Math.min(100, Math.round((position / duration) * 100)));
  return {
    progressPct: pct,
    remainingSec: Math.max(0, Math.round(duration - position))
  };
}

/** `"42 min left"` or `"S1 · E3 · 12 min left"`; empty when unknown. */
export function formatContinueWatchingMeta(tile) {
  if (!tile) return '';
  const remaining = toNumberOrNull(tile.remainingSec);
  const parts = [];
  const season = toNumberOrNull(tile.seasonNumber);
  const episode = toNumberOrNull(tile.episodeNumber);
  if (season != null) parts.push(`S${season}`);
  if (episode != null) parts.push(`E${episode}`);
  if (remaining != null) {
    parts.push(`${Math.max(1, Math.round(remaining / 60))} min left`);
  }
  return parts.join(' · ');
}

export function buildContinueWatchingRow({
  history = [],
  items = [],
  getPosition,
  getEpisodeProgress,
  resolvePoster,
  onPosterResolved
} = {}) {
  const catalog = mergeContinueItems(items, history);
  const rowItems = [];

  for (const item of catalog) {
    if (!isVodHistoryItem(item)) continue;

    const episodeMap = typeof getEpisodeProgress === 'function'
      ? getEpisodeProgress(item.id)
      : null;
    const kind = resolveWatchKind(item, episodeMap);
    const hasEpisodes = !!(episodeMap && (
      (Array.isArray(episodeMap) && episodeMap.length > 0)
      || (!Array.isArray(episodeMap) && Object.keys(episodeMap).length > 0)
    ));

    let progress = { progressPct: 0, remainingSec: null };
    let seasonNumber = null;
    let episodeNumber = null;

    if (kind === 'series' || hasEpisodes) {
      // Series CW: any episode past ~5s and not finished. One accidental
      // episode click without progress does not appear here.
      if (!seriesHasInProgressEpisode(episodeMap)) continue;
      const latest = latestInProgressEpisode(episodeMap);
      progress = computeContinueWatchingProgress(latest);
      seasonNumber = toNumberOrNull(latest && latest.season_number);
      episodeNumber = toNumberOrNull(latest && latest.episode_number);
    } else if (typeof getPosition === 'function') {
      // Movies: require real in-progress playback. Missing position is not CW
      // (used to show click-only history rows).
      const saved = getPosition(item.id, item.type || 'vod');
      if (isInProgressPlayback(saved) !== true) continue;
      progress = computeContinueWatchingProgress(saved);
    }

    let tile = toContinueWatchingTile(item);
    if (!tile) continue;
    tile = {
      ...tile,
      progressPct: progress.progressPct,
      remainingSec: progress.remainingSec,
      seasonNumber,
      episodeNumber
    };
    // B2: old playback-catalog records predate poster storage — backfill a
    // missing poster from VOD cache/catalog data when a resolver is provided.
    if (!tile.screenshot_uri && typeof resolvePoster === 'function') {
      const poster = resolvePoster(item);
      if (poster && (poster.screenshot_uri || poster.logo)) {
        tile = {
          ...tile,
          screenshot_uri: poster.screenshot_uri || poster.logo || '',
          logo: poster.logo || tile.logo
        };
        if (typeof onPosterResolved === 'function') {
          onPosterResolved(item.id, {
            screenshot_uri: tile.screenshot_uri,
            logo: tile.logo
          });
        }
      }
    }
    rowItems.push(tile);
  }

  if (rowItems.length === 0) return null;

  return {
    id: 'continue-watching',
    title: 'Continue Watching',
    items: rowItems
  };
}

/** Personalized rec rows sit after Continue Watching / My List, before Most Watched. */
export function isRecommendationHomeRowId(id) {
  const sid = String(id || '');
  return sid === 'for-you-en'
    || sid === 'for-you-hi'
    || sid === 'trending-now'
    || sid.startsWith('because-watched-');
}

function recommendationRowSortKey(id) {
  const sid = String(id || '');
  if (sid === 'for-you-en') return 0;
  if (sid === 'for-you-hi') return 1;
  if (sid.startsWith('because-watched-')) return 2;
  if (sid === 'trending-now') return 3;
  return 9;
}

export function orderVodHomeGroups(groups) {
  const rows = Array.isArray(groups) ? [...groups] : Object.values(groups || {});
  const continueWatching = rows.find((row) => row && row.id === 'continue-watching');
  const myList = rows.find((row) => row && row.id === 'my-list');
  const mostWatched = rows.find((row) => row && row.id === 'most-watched');
  const recommendationRows = rows
    .filter((row) => row && isRecommendationHomeRowId(row.id))
    .sort((a, b) => recommendationRowSortKey(a.id) - recommendationRowSortKey(b.id));
  const rest = rows.filter((row) => (
    row
    && row.id !== 'continue-watching'
    && row.id !== 'my-list'
    && row.id !== 'most-watched'
    && !isRecommendationHomeRowId(row.id)
  ));
  return [
    ...(continueWatching ? [continueWatching] : []),
    ...(myList ? [myList] : []),
    ...recommendationRows,
    ...(mostWatched ? [mostWatched] : []),
    ...rest
  ];
}

export default {
  buildContinueWatchingRow,
  computeContinueWatchingProgress,
  formatContinueWatchingMeta,
  isInProgressPlayback,
  resolveResumeCardTarget,
  shouldShowMiniPlayerAfterClose,
  stripLegacyCategorySuffix,
  toContinueWatchingTile,
  isRecommendationHomeRowId,
  orderVodHomeGroups
};

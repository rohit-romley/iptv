/**
 * Watch vs Continue Watching thresholds (frontend ESM).
 * Keep in sync with services/watch-status.js (CJS for recs + unit tests).
 *
 * Two buckets — do not mix them:
 *
 * 1) Continue Watching (in-progress): ~5 seconds of playback.
 * 2) Watched / rec taste: movie 30% (or finished); series two progressed episodes.
 */

export const WATCHED_RATIO = 0.3;
export const SERIES_WATCHED_MIN_EPISODES = 2;
export const MIN_IN_PROGRESS_SECONDS = 5;
export const COMPLETE_RATIO = 0.9;

const SERIES_HINT_RE = /\b(series|web\s*series|anime|drama|standup|stand-up|documentary)\b/i;
const MOVIE_HINT_RE = /\b(movie|movies|cinema|telefilm)\b/i;

function toFiniteNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function normalizeEpisodeList(episodePositions) {
  if (!episodePositions) return [];
  if (Array.isArray(episodePositions)) return episodePositions.filter(Boolean);
  if (typeof episodePositions === 'object') return Object.values(episodePositions).filter(Boolean);
  return [];
}

export function isProgressWatched(position, duration) {
  const pos = toFiniteNumber(position, NaN);
  const dur = toFiniteNumber(duration, NaN);
  if (!Number.isFinite(pos) || !Number.isFinite(dur) || dur <= 0 || pos <= 0) return false;
  if (pos >= dur * COMPLETE_RATIO) return true;
  return (pos / dur) >= WATCHED_RATIO;
}

export function isInProgressPlayback(saved) {
  if (!saved) return null;
  const position = toFiniteNumber(saved.position, 0);
  const duration = toFiniteNumber(saved.duration, 0);
  if (!Number.isFinite(position) || position <= MIN_IN_PROGRESS_SECONDS) return false;
  if (duration > 0 && position >= duration * COMPLETE_RATIO) return false;
  return true;
}

export function isMovieWatched(saved) {
  if (!saved) return false;
  return isProgressWatched(saved.position, saved.duration);
}

export function countProgressedEpisodes(episodePositions) {
  return normalizeEpisodeList(episodePositions)
    .filter((entry) => isProgressWatched(entry.position, entry.duration))
    .length;
}

export function isSeriesWatched(episodePositions) {
  return countProgressedEpisodes(episodePositions) >= SERIES_WATCHED_MIN_EPISODES;
}

export function resolveWatchKind(item, episodePositions) {
  const episodes = normalizeEpisodeList(episodePositions);
  const type = String((item && (item.kind || item.type)) || '').toLowerCase();
  if (type === 'series') return 'series';
  if (item && (item.is_series === true || item.is_series === 1 || item.is_series === '1')) {
    return 'series';
  }
  const category = String((item && (item.category_name || item.category_title)) || '');
  if (SERIES_HINT_RE.test(category) && !MOVIE_HINT_RE.test(category)) return 'series';
  if (episodes.length > 0) return 'series';
  if (type === 'movie' || type === 'vod' || type === 'episode') {
    return episodes.length > 0 || type === 'episode' ? 'series' : 'movie';
  }
  return 'movie';
}

export function isTitleWatched({
  item,
  override,
  inHistory,
  moviePosition,
  episodePositions
} = {}) {
  if (override === 'unwatched') return false;
  if (override === 'watched') return true;
  if (inHistory) return true;
  const kind = resolveWatchKind(item, episodePositions);
  if (kind === 'series') return isSeriesWatched(episodePositions);
  return isMovieWatched(moviePosition);
}

export function watchedBadgeModel(watched) {
  const on = !!watched;
  return {
    watched: on,
    label: on ? 'Watched' : 'Not watched',
    title: on ? 'Mark as unwatched' : 'Mark as watched',
    className: on ? 'watched-badge is-watched' : 'watched-badge',
    pressed: on ? 'true' : 'false'
  };
}

export function watchedBadgeHtml(watched, extraAttrs = '') {
  const model = watchedBadgeModel(watched);
  const extra = extraAttrs ? ` ${extraAttrs}` : '';
  return (
    `<button type="button" class="${model.className}" aria-pressed="${model.pressed}"` +
    ` aria-label="${model.title}" title="${model.title}"${extra}>` +
    `<span class="watched-badge-icon" aria-hidden="true">✓</span></button>`
  );
}

export function isTasteEligibleWatchEvent(item) {
  if (!item) return false;
  if (item.watched === false || item.tasteEligible === false) return false;
  if (item.source === 'manual' || item.manual === true) return true;
  if (item.progressedEpisodes != null && item.progressedEpisodes !== '') {
    return toFiniteNumber(item.progressedEpisodes, 0) >= SERIES_WATCHED_MIN_EPISODES;
  }
  if (item.position != null && item.duration != null) {
    return isProgressWatched(item.position, item.duration);
  }
  return true;
}

export function filterTasteHistory(history) {
  return (Array.isArray(history) ? history : []).filter(isTasteEligibleWatchEvent);
}

export function shouldKeepHistoryItem({
  item,
  override,
  moviePosition,
  episodePositions
} = {}) {
  if (!item || item.id == null || item.id === '') return false;
  if (override === 'unwatched') return false;
  if (override === 'watched' || item.source === 'manual' || item.manual === true) return true;
  const kind = resolveWatchKind(item, episodePositions);
  if (kind === 'series') return isSeriesWatched(episodePositions);
  return isMovieWatched(moviePosition);
}

export default {
  WATCHED_RATIO,
  SERIES_WATCHED_MIN_EPISODES,
  MIN_IN_PROGRESS_SECONDS,
  COMPLETE_RATIO,
  isProgressWatched,
  isInProgressPlayback,
  isMovieWatched,
  countProgressedEpisodes,
  isSeriesWatched,
  resolveWatchKind,
  isTitleWatched,
  watchedBadgeModel,
  watchedBadgeHtml,
  isTasteEligibleWatchEvent,
  filterTasteHistory,
  shouldKeepHistoryItem
};

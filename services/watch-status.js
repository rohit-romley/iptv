/**
 * Watch vs Continue Watching thresholds (CJS for recs + unit tests).
 * Keep in sync with src/utils/watch-status.js (frontend ESM).
 *
 * Two buckets — do not mix them:
 *
 * 1) Continue Watching (in-progress)
 *    A title may appear after ~5 seconds of playback (existing resume rule).
 *    A few seconds of play is enough for the row, but NOT for taste.
 *
 * 2) Watched / rec taste (`iptv_watch_history` + `watch_events`)
 *    Movie:  position / duration >= 30% (or finished at 90%).
 *    Series: at least TWO episodes that each meet that same episode rule.
 *    Accidental clicks / a few seconds must not enter this bucket.
 */

const WATCHED_RATIO = 0.3;
const SERIES_WATCHED_MIN_EPISODES = 2;
const MIN_IN_PROGRESS_SECONDS = 5;
const COMPLETE_RATIO = 0.9;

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

/**
 * Episode (or movie) actually progressed — 30% of duration, or finished.
 * Duration must be known; a few seconds with unknown/zero duration is not watched.
 */
function isProgressWatched(position, duration) {
  const pos = toFiniteNumber(position, NaN);
  const dur = toFiniteNumber(duration, NaN);
  if (!Number.isFinite(pos) || !Number.isFinite(dur) || dur <= 0 || pos <= 0) return false;
  if (pos >= dur * COMPLETE_RATIO) return true;
  return (pos / dur) >= WATCHED_RATIO;
}

/**
 * Continue Watching only. Returns:
 *   true  — started (>5s) and not finished (<90%)
 *   false — missing, too short, or finished
 *   null  — no saved row (caller may treat as "unknown")
 */
function isInProgressPlayback(saved) {
  if (!saved) return null;
  const position = toFiniteNumber(saved.position, 0);
  const duration = toFiniteNumber(saved.duration, 0);
  if (!Number.isFinite(position) || position <= MIN_IN_PROGRESS_SECONDS) return false;
  if (duration > 0 && position >= duration * COMPLETE_RATIO) return false;
  return true;
}

function isMovieWatched(saved) {
  if (!saved) return false;
  return isProgressWatched(saved.position, saved.duration);
}

function countProgressedEpisodes(episodePositions) {
  return normalizeEpisodeList(episodePositions)
    .filter((entry) => isProgressWatched(entry.position, entry.duration))
    .length;
}

function isSeriesWatched(episodePositions) {
  return countProgressedEpisodes(episodePositions) >= SERIES_WATCHED_MIN_EPISODES;
}

function resolveWatchKind(item, episodePositions) {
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

/**
 * Poster "watched" state. Manual override wins so accidents can be fixed.
 */
function isTitleWatched({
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

function watchedBadgeModel(watched) {
  const on = !!watched;
  return {
    watched: on,
    label: on ? 'Watched' : 'Not watched',
    title: on ? 'Mark as unwatched' : 'Mark as watched',
    className: on ? 'watched-badge is-watched' : 'watched-badge',
    pressed: on ? 'true' : 'false'
  };
}

function watchedBadgeHtml(watched, extraAttrs = '') {
  const model = watchedBadgeModel(watched);
  const extra = extraAttrs ? ` ${extraAttrs}` : '';
  return (
    `<button type="button" class="${model.className}" aria-pressed="${model.pressed}"` +
    ` aria-label="${model.title}" title="${model.title}"${extra}>` +
    `<span class="watched-badge-icon" aria-hidden="true">✓</span></button>`
  );
}

/**
 * Server-side gate before upserting watch_events.
 * Explicit false drops the event. Progress fields, when present, must meet thresholds.
 * Bare client history (already pruned) is trusted so recs tests / manual marks still work.
 */
function isTasteEligibleWatchEvent(item) {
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

function filterTasteHistory(history) {
  return (Array.isArray(history) ? history : []).filter(isTasteEligibleWatchEvent);
}

function shouldKeepHistoryItem({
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

module.exports = {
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

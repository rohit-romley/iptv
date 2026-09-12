/**
 * Pure helpers behind the Netflix-style detail modal (src/ui/detail-modal.js).
 *
 * Everything here is data-in / data-out so the modal stays a thin DOM layer.
 * Thresholds come from watch-status.js: in progress = more than 5 s and under
 * 90 %, complete = 90 % or more.
 */

import { COMPLETE_RATIO, isInProgressPlayback } from './watch-status.js';

const LANGUAGE_TAGS = [
  'english', 'spanish', 'french', 'german', 'italian', 'portuguese',
  'hindi', 'russian', 'arabic', 'korean', 'japanese', 'chinese',
  'mandarin', 'cantonese', 'turkish', 'polish', 'dutch', 'swedish',
  'norwegian', 'danish', 'finnish', 'greek', 'hebrew', 'thai',
  'vietnamese', 'indonesian', 'malay', 'ukrainian', 'romanian',
  'hungarian', 'czech', 'slovak', 'latin', 'urdu', 'punjabi',
  'tamil', 'telugu', 'malayalam', 'kannada', 'bengali', 'marathi', 'gujarati'
];
const QUALITY_TAGS = ['4k', 'uhd', 'hd', '1080p', '720p', 'hdr', 'cam'];
const TRAILING_TAG_RE = /\s*[(\[]\s*([A-Za-z0-9]+)\s*[)\]]\s*$/;
const TRAILING_DATE_RE = /\s*[.\-–—:|]?\s*\d{4}-\d{2}-\d{2}\s*$/;

function toNumber(value) {
  if (value == null || value === '') return NaN;
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

function capitalise(word) {
  return word ? word.charAt(0).toUpperCase() + word.slice(1) : '';
}

function seasonNumberOf(season) {
  return toNumber(season && season.season_number);
}

function episodeNumberOf(episode) {
  return toNumber(episode && (episode.number ?? episode.series_number ?? episode.episode_num));
}

function bySeasonNumber(left, right) {
  const a = seasonNumberOf(left);
  const b = seasonNumberOf(right);
  if (Number.isNaN(a) && Number.isNaN(b)) return 0;
  if (Number.isNaN(a)) return 1;
  if (Number.isNaN(b)) return -1;
  return a - b;
}

function byEpisodeNumber(left, right) {
  const a = episodeNumberOf(left);
  const b = episodeNumberOf(right);
  if (Number.isNaN(a) && Number.isNaN(b)) return 0;
  if (Number.isNaN(a)) return 1;
  if (Number.isNaN(b)) return -1;
  return a - b;
}

function isComplete(progress) {
  if (!progress) return false;
  const position = toNumber(progress.position);
  const duration = toNumber(progress.duration);
  if (Number.isNaN(position) || Number.isNaN(duration) || duration <= 0) return false;
  return position >= duration * COMPLETE_RATIO;
}

/** 118 → '1h 58m', 47 → '47m', 120 → '2h', unknown → ''. */
export function formatRuntime(minutes) {
  const total = Math.round(toNumber(minutes));
  if (!Number.isFinite(total) || total <= 0) return '';
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}m`;
}

/**
 * Year · runtime (or 'N Seasons' for series) · ⭐ rating · certification · quality.
 * Empty values are dropped so the caller can render the array directly.
 */
export function buildMetaLine(input) {
  const source = input && typeof input === 'object' ? input : {};
  const items = [];
  const yearMatch = String(source.year == null ? '' : source.year).match(/\d{4}/);
  if (yearMatch) items.push(yearMatch[0]);

  const seasons = toNumber(source.numberOfSeasons);
  if (Number.isFinite(seasons) && seasons > 0) {
    items.push(`${seasons} ${seasons === 1 ? 'Season' : 'Seasons'}`);
  } else {
    const runtime = formatRuntime(source.runtime);
    if (runtime) items.push(runtime);
  }

  const rating = toNumber(source.rating);
  if (Number.isFinite(rating) && rating > 0) items.push(`⭐ ${rating.toFixed(1)}`);

  const certification = String(source.certification || '').trim();
  if (certification) items.push(certification);

  const quality = String(source.quality || '').trim();
  if (quality) items.push(quality);
  return items;
}

/**
 * Split trailing portal tags off a title: 'Dune (Hindi) (4K)' →
 * { title: 'Dune', language: 'Hindi', quality: '4K' }. Only known language /
 * quality words are treated as tags; '(2021)' stays part of the title.
 */
export function parseTitleTags(name) {
  let title = name == null ? '' : String(name).trim();
  let language = '';
  let quality = '';
  for (;;) {
    const match = title.match(TRAILING_TAG_RE);
    if (!match) break;
    const tag = match[1].toLowerCase();
    if (QUALITY_TAGS.includes(tag)) {
      if (!quality) quality = tag.toUpperCase();
    } else if (LANGUAGE_TAGS.includes(tag)) {
      if (!language) language = capitalise(tag);
    } else {
      break;
    }
    title = title.slice(0, match.index).trim();
  }
  return { title, language, quality };
}

/** Whole-number percentage watched (0..100), 0 when unknown. */
export function progressPercent(progress) {
  if (!progress) return 0;
  const position = toNumber(progress.position);
  const duration = toNumber(progress.duration);
  if (Number.isNaN(position) || Number.isNaN(duration) || duration <= 0 || position <= 0) return 0;
  return Math.min(100, Math.round((position / duration) * 100));
}

/** Thinnest bar the eye still registers; a resumable title never draws 0 %. */
export const MIN_PROGRESS_BAR_PERCENT = 2;

/**
 * Width (0..100) for a progress bar that must agree with the Play/Resume label.
 *
 * - in progress (more than 5 s, under 90 %): `max(2, percent)` — a 13 s start
 *   on a 55 min episode rounds to 0 % but the button says "Resume", so the bar
 *   shows a 2 % sliver instead of disappearing;
 * - complete (90 % or more): the real percentage (a full bar);
 * - anything else (no entry, 5 s or less): 0 → callers hide the bar.
 */
export function progressBarWidth(progress) {
  if (!progress) return 0;
  if (isInProgressPlayback(progress)) return Math.max(MIN_PROGRESS_BAR_PERCENT, progressPercent(progress));
  return isComplete(progress) ? progressPercent(progress) : 0;
}

/** '1h 02m left' / '2m left'; '' when the duration is unknown. */
export function formatTimeLeft(progress) {
  if (!progress) return '';
  const position = toNumber(progress.position);
  const duration = toNumber(progress.duration);
  if (Number.isNaN(position) || Number.isNaN(duration) || duration <= 0) return '';
  const minutes = Math.max(0, Math.ceil((duration - Math.max(0, position)) / 60));
  if (minutes <= 0) return '';
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hours === 0) return `${mins}m left`;
  return `${hours}h ${String(mins).padStart(2, '0')}m left`;
}

function progressFor(progressMap, season, episode) {
  if (!progressMap || typeof progressMap !== 'object') return null;
  const byId = episode && episode.id != null ? progressMap[String(episode.id)] : null;
  if (byId) return byId;
  const key = `${seasonNumberOf(season)}:${episodeNumberOf(episode)}`;
  return progressMap[key] || null;
}

/**
 * Next episode to offer on the Play button.
 *  1. the most recent in-progress episode (by timestamp, else highest S/E) → resume
 *  2. the first episode without a completed/in-progress entry, by (season, number)
 *  3. the first episode of the first loaded season
 * Only seasons whose episodes are loaded are considered; null when none are.
 */
export function pickNextUpEpisode(input) {
  const source = input && typeof input === 'object' ? input : {};
  const seasons = Array.isArray(source.seasons) ? source.seasons.slice().sort(bySeasonNumber) : [];
  const episodesBySeason = source.episodesBySeason && typeof source.episodesBySeason === 'object'
    ? source.episodesBySeason
    : {};
  const progressMap = source.progressBySeasonEpisode;

  const ordered = [];
  seasons.forEach((season) => {
    const list = episodesBySeason[String(seasonNumberOf(season))];
    if (!Array.isArray(list) || list.length === 0) return;
    list.slice().sort(byEpisodeNumber).forEach((episode) => {
      ordered.push({ season, episode, progress: progressFor(progressMap, season, episode) });
    });
  });
  if (ordered.length === 0) return null;

  const inProgress = ordered.filter((entry) => isInProgressPlayback(entry.progress));
  if (inProgress.length > 0) {
    const latest = inProgress.reduce((best, entry) => {
      const bestTime = toNumber(best.progress.timestamp);
      const time = toNumber(entry.progress.timestamp);
      if (Number.isNaN(bestTime) && Number.isNaN(time)) return entry;
      if (Number.isNaN(time)) return best;
      if (Number.isNaN(bestTime)) return entry;
      return time >= bestTime ? entry : best;
    });
    return { season: latest.season, episode: latest.episode, resume: true };
  }

  const unwatched = ordered.find((entry) => !isComplete(entry.progress));
  const pick = unwatched || ordered[0];
  return { season: pick.season, episode: pick.episode, resume: false };
}

/**
 * True when the season has episodes and every one of them has a completed
 * entry (≥ 90 %). The modal uses this to advance next-up into the following
 * season ("Play S2:E1") once S1 is finished.
 */
export function isSeasonComplete(episodes, progressMap, season) {
  const list = Array.isArray(episodes) ? episodes : [];
  if (list.length === 0) return false;
  return list.every((episode) => isComplete(progressFor(progressMap, season, episode)));
}

/** The lowest-numbered season after `season`, or null when it is the last one. */
export function nextSeasonAfter(seasons, season) {
  const current = seasonNumberOf(season);
  if (Number.isNaN(current)) return null;
  const list = Array.isArray(seasons) ? seasons.slice().sort(bySeasonNumber) : [];
  return list.find((candidate) => seasonNumberOf(candidate) > current) || null;
}

/**
 * Episode progress keyed by episode id. Storage returns this shape already;
 * list rows ({ episodeId, position, duration, timestamp, season_number, … })
 * are folded into a map. Entries are kept whole so timestamp / season_number
 * survive for pickNextUpSeason and pickNextUpEpisode.
 */
export function normalizeProgressMap(progress) {
  if (!progress || typeof progress !== 'object') return {};
  if (!Array.isArray(progress)) return progress;
  const out = {};
  progress.forEach((entry) => {
    if (!entry || typeof entry !== 'object') return;
    const id = entry.episodeId != null ? entry.episodeId : entry.id;
    if (id == null || id === '') return;
    out[String(id)] = entry;
  });
  return out;
}

/**
 * Season to show first: the one holding the most recent progress entry
 * (entries carry season_number), else the lowest-numbered season.
 */
export function pickNextUpSeason(seasons, progressMap) {
  const list = Array.isArray(seasons) ? seasons.slice().sort(bySeasonNumber) : [];
  if (list.length === 0) return null;
  const entries = progressMap && typeof progressMap === 'object' ? Object.values(progressMap) : [];
  let latest = null;
  entries.forEach((entry) => {
    if (!entry || Number.isNaN(toNumber(entry.season_number))) return;
    const time = toNumber(entry.timestamp);
    const bestTime = latest ? toNumber(latest.timestamp) : NaN;
    if (!latest || (Number.isNaN(bestTime) && !Number.isNaN(time)) || time > bestTime) latest = entry;
  });
  if (latest) {
    const wanted = toNumber(latest.season_number);
    const match = list.find((season) => seasonNumberOf(season) === wanted);
    if (match) return match;
  }
  return list[0];
}

/** 'Play' | 'Resume' | 'Play S1:E3' | 'Resume S1:E3'. */
export function playButtonLabel(input) {
  const source = input && typeof input === 'object' ? input : {};
  if (source.kind === 'series') {
    const nextUp = source.nextUp;
    if (!nextUp || !nextUp.episode) return 'Play';
    const verb = nextUp.resume ? 'Resume' : 'Play';
    const season = seasonNumberOf(nextUp.season);
    const episode = episodeNumberOf(nextUp.episode);
    if (Number.isNaN(season) || Number.isNaN(episode)) return verb;
    return `${verb} S${season}:E${episode}`;
  }
  return isInProgressPlayback(source.progress) ? 'Resume' : 'Play';
}

/** Attach TMDB episode data to portal episodes by numeric episode number. */
export function mergeEpisodeMeta(portalEpisodes, tmdbEpisodes) {
  const portal = Array.isArray(portalEpisodes) ? portalEpisodes : [];
  const byNumber = new Map();
  (Array.isArray(tmdbEpisodes) ? tmdbEpisodes : []).forEach((episode) => {
    const number = toNumber(episode && episode.number);
    if (!Number.isNaN(number) && !byNumber.has(number)) byNumber.set(number, episode);
  });
  return portal.map((episode) => {
    const tmdb = byNumber.get(episodeNumberOf(episode));
    return {
      ...episode,
      tmdb: tmdb
        ? {
          name: tmdb.name || '',
          overview: tmdb.overview || '',
          still: tmdb.still || null,
          runtime: tmdb.runtime == null ? null : tmdb.runtime,
          airDate: tmdb.airDate || null
        }
        : null
    };
  });
}

/** TMDB name, else the portal name without its trailing date, else 'Episode N'. */
export function episodeDisplayName(episode) {
  if (!episode || typeof episode !== 'object') return '';
  if (episode.tmdb && episode.tmdb.name) return String(episode.tmdb.name);
  const cleaned = String(episode.name || '').replace(TRAILING_DATE_RE, '').trim();
  if (cleaned) return cleaned;
  const number = episodeNumberOf(episode);
  return Number.isNaN(number) ? '' : `Episode ${number}`;
}

export default {
  formatRuntime,
  buildMetaLine,
  parseTitleTags,
  progressPercent,
  progressBarWidth,
  MIN_PROGRESS_BAR_PERCENT,
  formatTimeLeft,
  pickNextUpEpisode,
  pickNextUpSeason,
  isSeasonComplete,
  nextSeasonAfter,
  normalizeProgressMap,
  playButtonLabel,
  mergeEpisodeMeta,
  episodeDisplayName
};

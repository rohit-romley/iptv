/**
 * Player chrome title from portal fields already on the item, cleaned the
 * Netflix way. Never invents season/episode text — missing optional parts
 * are omitted.
 *
 * Movie:   `A Boyfriend to Die For`             (language / quality tags stripped)
 * Episode: `Reacher · S1:E4 In a Tree`           (series · S{season}:E{episode} {name})
 *
 * The episode name is, in order: the explicit `episodeName` argument (the
 * app's TMDB season-meta cache lookup), `episode.tmdb.name` (attached by the
 * detail modal), then the portal `ename` / `name` with trailing dates
 * stripped, then `Episode N`.
 */

import { displayTitle } from './display-title.js';
import { episodeDisplayName } from './detail-meta.js';

function text(value) {
  if (value == null) return '';
  return String(value).trim();
}

function numericToken(value) {
  if (value == null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? String(number) : null;
}

/**
 * `S1:E4` / `S1` / `E4` / '' from the portal season + episode records.
 * @param {object|null|undefined} season portal season (`season_number`)
 * @param {object|null|undefined} episode portal episode (`number`, else `episode_id`)
 * @returns {string}
 */
function episodeCode(season, episode) {
  const seasonNumber = numericToken(season && season.season_number);
  const episodeNumber = numericToken(
    episode && (episode.number != null && episode.number !== ''
      ? episode.number
      : episode.episode_id)
  );
  if (seasonNumber != null && episodeNumber != null) return `S${seasonNumber}:E${episodeNumber}`;
  if (seasonNumber != null) return `S${seasonNumber}`;
  if (episodeNumber != null) return `E${episodeNumber}`;
  return '';
}

/**
 * Best episode name available without a network call.
 * @param {object|null|undefined} episode
 * @param {string|null|undefined} override TMDB name resolved by the caller
 * @returns {string} '' when nothing usable exists (e.g. no number either)
 */
function episodeLabelName(episode, override) {
  const forced = text(override);
  if (forced) return forced;
  if (!episode || typeof episode !== 'object') return '';
  const tmdbName = text(episode.tmdb && episode.tmdb.name);
  if (tmdbName) return tmdbName;
  const raw = text(episode.ename) || text(episode.name);
  // episodeDisplayName strips trailing `(2024-01-03)` dates and falls back to `Episode N`.
  return episodeDisplayName({ ...episode, name: raw, tmdb: null });
}

/**
 * @param {{
 *   movie?: object|null,
 *   series?: object|null,
 *   season?: object|null,
 *   episode?: object|null,
 *   episodeName?: string|null
 * }} [input]
 * @returns {string}
 */
export function formatPlayerTitle({ movie, series, season, episode, episodeName } = {}) {
  if (movie) {
    return displayTitle(movie);
  }

  const seriesName = displayTitle(series);
  const label = [episodeCode(season, episode), episodeLabelName(episode, episodeName)]
    .filter(Boolean)
    .join(' ');
  return [seriesName, label].filter(Boolean).join(' · ');
}

/**
 * Transport clock: `m:ss` under an hour, `h:mm:ss` from one hour (`1:33:49`,
 * never `93:49`). Non-finite / negative input renders `0:00`.
 */
export function formatPlaybackTime(seconds) {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value < 0) return '0:00';

  const total = Math.floor(value);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${minutes}:${String(secs).padStart(2, '0')}`;
}

export default { formatPlayerTitle, formatPlaybackTime };

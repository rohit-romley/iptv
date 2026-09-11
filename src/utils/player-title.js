/**
 * Player chrome title from portal fields already on the item.
 * Never invents season/episode text — missing optional parts are omitted.
 *
 * Movie: name
 * Episode: series name + S{season_number} E{number|episode_id} {ename|name}
 */

function text(value) {
  if (value == null) return '';
  return String(value).trim();
}

function numericToken(value) {
  if (value == null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? String(number) : null;
}

function episodeCode(season, episode) {
  const parts = [];
  const seasonNumber = numericToken(season && season.season_number);
  const episodeNumber = numericToken(
    episode && (episode.number != null && episode.number !== ''
      ? episode.number
      : episode.episode_id)
  );
  if (seasonNumber != null) parts.push(`S${seasonNumber}`);
  if (episodeNumber != null) parts.push(`E${episodeNumber}`);
  return parts.join(' ');
}

function episodeName(episode) {
  return text(episode && episode.ename) || text(episode && episode.name);
}

export function formatPlayerTitle({ movie, series, season, episode } = {}) {
  if (movie) {
    return text(movie.name);
  }

  const seriesName = text(series && series.name);
  const label = [episodeCode(season, episode), episodeName(episode)].filter(Boolean).join(' ');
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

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

export default { formatPlayerTitle };

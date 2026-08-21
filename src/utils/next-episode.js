/**
 * Pure next-episode picker from portal season/episode lists already in hand.
 * Does not invent skip-intro timings or extra Stalker fields.
 *
 * Same season: later item after the current id.
 * Next season: only if that episode list is already provided (loaded / cheap fetch).
 */

function episodeKey(episode) {
  if (!episode || typeof episode !== 'object') return '';
  if (episode.id != null && episode.id !== '') return String(episode.id);
  if (episode.episode_id != null && episode.episode_id !== '') return String(episode.episode_id);
  return '';
}

function asList(value) {
  return Array.isArray(value) ? value : [];
}

export function pickNextEpisode(episodes, currentId, options = {}) {
  const list = asList(episodes);
  const currentKey = currentId == null || currentId === '' ? '' : String(currentId);
  if (!currentKey) return null;

  const index = list.findIndex((episode) => episodeKey(episode) === currentKey);
  if (index === -1) return null;
  if (index + 1 < list.length) return list[index + 1];

  const nextSeasonEpisodes = asList(options && options.nextSeasonEpisodes);
  return nextSeasonEpisodes[0] || null;
}

export function pickNextSeason(seasons, currentSeasonId) {
  const list = asList(seasons);
  const currentKey = currentSeasonId == null || currentSeasonId === '' ? '' : String(currentSeasonId);
  if (!currentKey || list.length === 0) return null;

  const ordered = list.slice().sort((left, right) => {
    const leftNumber = Number(left && left.season_number);
    const rightNumber = Number(right && right.season_number);
    const leftOk = Number.isFinite(leftNumber);
    const rightOk = Number.isFinite(rightNumber);
    if (leftOk && rightOk && leftNumber !== rightNumber) return leftNumber - rightNumber;
    return 0;
  });

  const index = ordered.findIndex((season) => {
    if (!season) return false;
    return String(season.id) === currentKey || String(season.season_number) === currentKey;
  });
  if (index === -1) return null;
  return ordered[index + 1] || null;
}

export default { pickNextEpisode, pickNextSeason };

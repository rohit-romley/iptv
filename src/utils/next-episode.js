/**
 * Pure next-episode picker from portal season/episode lists already in hand.
 * Does not invent skip-intro timings or extra Stalker fields.
 *
 * Same season: the next higher episode number (list order if numbers are missing).
 * Next season: first episode of that list when it is already provided.
 */

function episodeKey(episode) {
  if (!episode || typeof episode !== 'object') return '';
  if (episode.id != null && episode.id !== '') return String(episode.id);
  if (episode.episode_id != null && episode.episode_id !== '') return String(episode.episode_id);
  return '';
}

function episodeNumber(episode) {
  if (!episode || typeof episode !== 'object') return null;
  const raw = episode.number ?? episode.series_number ?? episode.episode_num ?? episode.series;
  if (raw == null || raw === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

function asList(value) {
  return Array.isArray(value) ? value : [];
}

function orderEpisodes(list) {
  const tagged = list.map((episode, index) => ({
    episode,
    number: episodeNumber(episode),
    index
  }));
  if (tagged.length === 0 || tagged.some((item) => item.number == null)) {
    return list.slice();
  }
  return tagged
    .slice()
    .sort((left, right) => left.number - right.number || left.index - right.index)
    .map((item) => item.episode);
}

function findCurrentIndex(ordered, currentKey, currentEpisode) {
  const currentNum = episodeNumber(currentEpisode);
  if (currentKey && currentNum != null) {
    const both = ordered.findIndex((episode) => (
      episodeKey(episode) === currentKey && episodeNumber(episode) === currentNum
    ));
    if (both !== -1) return both;
  }
  if (currentNum != null) {
    const byNumber = ordered.findIndex((episode) => episodeNumber(episode) === currentNum);
    if (byNumber !== -1) return byNumber;
  }
  if (currentKey) {
    return ordered.findIndex((episode) => episodeKey(episode) === currentKey);
  }
  return -1;
}

export function firstEpisode(episodes) {
  const ordered = orderEpisodes(asList(episodes));
  return ordered[0] || null;
}

export function pickNextEpisode(episodes, currentId, options = {}) {
  const list = asList(episodes);
  const currentKey = currentId == null || currentId === '' ? '' : String(currentId);
  const currentEpisode = options && options.currentEpisode;
  if (!currentKey && episodeNumber(currentEpisode) == null) return null;

  const ordered = orderEpisodes(list);
  const index = findCurrentIndex(ordered, currentKey, currentEpisode);
  if (index === -1) return null;
  if (index + 1 < ordered.length) return ordered[index + 1];

  return firstEpisode(options && options.nextSeasonEpisodes);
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

export default { firstEpisode, pickNextEpisode, pickNextSeason };

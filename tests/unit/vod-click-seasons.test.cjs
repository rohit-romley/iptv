const test = require('node:test');
const assert = require('node:assert/strict');

test('season tiles drill in even when viewMode was clobbered to movies', async () => {
  const { resolveVodClickAction, isVodCatalogTitle, toSeasonTile } = await import('../../src/utils/vod-click.js');

  const copiedFromSeries = toSeasonTile(
    { id: '130636', name: 'Season 7', season_number: 7 },
    {
      screenshot_uri: '/shots/rizzoli.jpg',
      year: '2016',
      description: 'Boston homicide',
      category_name: 'ENGLISH | SERIES'
    }
  );

  assert.equal(isVodCatalogTitle(copiedFromSeries), false);
  assert.equal(resolveVodClickAction(copiedFromSeries, 'movies'), 'open-season');
  assert.equal(resolveVodClickAction(copiedFromSeries, 'seasons'), 'open-season');
  assert.equal(resolveVodClickAction(copiedFromSeries, 'categories'), 'open-season');
});

test('episode tiles play even when viewMode is leftover movies', async () => {
  const { resolveVodClickAction, toEpisodeTile, isVodCatalogTitle } = await import('../../src/utils/vod-click.js');

  const episode = toEpisodeTile(
    { id: 'e1', name: 'Pilot', number: 1, episode_id: 1 },
    { screenshot_uri: '/shots/rizzoli.jpg', year: '2016' }
  );

  assert.equal(isVodCatalogTitle(episode), false);
  assert.equal(resolveVodClickAction(episode, 'movies'), 'play-episode');
  assert.equal(resolveVodClickAction(episode, 'episodes'), 'play-episode');
});

test('catalog titles still open as titles from leftover season view', async () => {
  const { resolveVodClickAction } = await import('../../src/utils/vod-click.js');

  const movie = {
    id: '442366',
    name: 'Novak Djokovic: The Wolf in Winter (English)',
    type: 'vod',
    screenshot_uri: '/shots/djokovic.jpg',
    year: '2026'
  };

  assert.equal(resolveVodClickAction(movie, 'seasons'), 'open-title');
  assert.equal(resolveVodClickAction(movie, 'episodes'), 'open-title');
});

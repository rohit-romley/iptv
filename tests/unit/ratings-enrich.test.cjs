const test = require('node:test');
const assert = require('node:assert/strict');

test('normalizeEnrichItems dedupes and cleans titles', async () => {
  const { normalizeEnrichItems } = require('../../services/ratings-enrich');
  const items = normalizeEnrichItems([
    { id: '1', name: 'Dangal (Hindi) (4K)', year: '2016', kind: 'movie' },
    { vod_id: '1', title: 'Dangal', year: '2016' },
    { id: '2', cleaned_title: 'Ted Lasso', type: 'series' },
    { id: '3', name: '' }
  ]);
  assert.deepEqual(items.map((i) => i.id), ['1', '2']);
  assert.equal(items[0].title, 'Dangal');
  assert.equal(items[0].year, '2016');
  assert.equal(items[0].type, 'movie');
  assert.equal(items[1].type, 'series');
});

test('enrichRatings skips cached ids and only calls getRating for misses', async () => {
  const { enrichRatings } = require('../../services/ratings-enrich');
  const calls = [];
  const fakeCache = {
    get(id) {
      if (String(id) === 'cached') {
        return { rating: '8.1', provider: 'omdb' };
      }
      return null;
    }
  };
  const map = await enrichRatings(
    [
      { id: 'cached', title: 'Cached', year: '2020' },
      { id: 'miss', title: 'Miss Title', year: '2021', kind: 'movie' }
    ],
    {
      concurrency: 2,
      hasRatingApiKeys: true,
      ratingCache: fakeCache,
      getRating: async (id, title, year, type) => {
        calls.push({ id, title, year, type });
        return { rating: '7.2', provider: 'tmdb' };
      }
    }
  );

  assert.equal(calls.length, 1);
  assert.equal(calls[0].id, 'miss');
  assert.equal(map.get('cached').rating, '8.1');
  assert.equal(map.get('miss').rating, '7.2');
});

test('attachRatingsToTiles copies rating onto tiles', async () => {
  const { attachRatingsToTiles } = require('../../services/ratings-enrich');
  const ratings = new Map([['10', { rating: '9.0', provider: 'omdb' }]]);
  const tiles = attachRatingsToTiles(
    [{ id: '10', name: 'A' }, { id: '11', name: 'B' }],
    ratings,
    { get: () => null }
  );
  assert.equal(tiles[0].rating, '9.0');
  assert.equal(tiles[1].rating, undefined);
});

test('enrichRatings skips network when rating API keys are unavailable', async () => {
  const { enrichRatings } = require('../../services/ratings-enrich');
  const calls = [];
  const map = await enrichRatings(
    [{ id: 'miss', title: 'Miss Title', year: '2021' }],
    {
      hasRatingApiKeys: false,
      ratingCache: { get: () => null },
      getRating: async (...args) => {
        calls.push(args);
        return { rating: '1.0', provider: 'omdb' };
      }
    }
  );
  assert.equal(calls.length, 0);
  assert.equal(map.size, 0);
});

test('enrichRatings never calls getRating for CAM category items', async () => {
  const { enrichRatings, normalizeEnrichItems } = require('../../services/ratings-enrich');
  const calls = [];
  assert.deepEqual(
    normalizeEnrichItems([
      { id: 'cam1', title: 'Cam Title', year: '2021', category_name: 'ENGLISH | CAM' },
      { id: 'ok', title: 'Normal', year: '2020', category_title: 'ENGLISH | MOVIES' }
    ]).map((i) => i.id),
    ['ok']
  );

  const map = await enrichRatings(
    [
      { id: 'cam1', title: 'Cam Title', year: '2021', category_name: 'ENGLISH | CAM' },
      { id: 'cam2', name: 'Also Cam (Cam)', year: '2022', category_title: 'HINDI | LATEST CAM MOVIES' },
      { id: 'ok', title: 'Normal', year: '2020', category_name: 'ENGLISH | MOVIES' }
    ],
    {
      hasRatingApiKeys: true,
      ratingCache: { get: () => null },
      getRating: async (id) => {
        calls.push(id);
        return { rating: '8.0', provider: 'omdb' };
      }
    }
  );
  assert.deepEqual(calls, ['ok']);
  assert.equal(map.has('cam1'), false);
  assert.equal(map.has('cam2'), false);
  assert.equal(map.get('ok').rating, '8.0');
});

test('enrichRatings skips title Cam quality tags but not Camera or Cameo', async () => {
  const { enrichRatings, normalizeEnrichItems } = require('../../services/ratings-enrich');
  const calls = [];
  assert.deepEqual(
    normalizeEnrichItems([
      { id: 'toy', name: 'Toy Story 5 (Hindi) (Cam)', year: '2026', category_name: 'HINDI | MOVIES' },
      { id: 'camera', title: 'The Camera', year: '2020', category_name: 'ENGLISH | MOVIES' },
      { id: 'cameo', name: 'Cameo', year: '2021', category_title: 'HINDI | MOVIES' }
    ]).map((i) => i.id),
    ['camera', 'cameo']
  );

  const map = await enrichRatings(
    [
      { id: 'toy', name: 'Toy Story 5 (Hindi) (Cam)', year: '2026', category_name: 'HINDI | MOVIES' },
      { id: 'camera', title: 'The Camera', year: '2020', category_name: 'ENGLISH | MOVIES' },
      { id: 'cameo', name: 'Cameo', year: '2021', category_title: 'HINDI | MOVIES' }
    ],
    {
      hasRatingApiKeys: true,
      ratingCache: { get: () => null },
      getRating: async (id) => {
        calls.push(id);
        return { rating: '7.0', provider: 'omdb' };
      }
    }
  );
  assert.deepEqual(calls, ['camera', 'cameo']);
  assert.equal(map.has('toy'), false);
  assert.equal(map.get('camera').rating, '7.0');
  assert.equal(map.get('cameo').rating, '7.0');
});

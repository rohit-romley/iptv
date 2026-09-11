const test = require('node:test');
const assert = require('node:assert/strict');

function fakeCache(rows) {
  const store = new Map(Object.entries(rows || {}));
  return {
    get(id) {
      return store.get(String(id)) || null;
    },
    getMany(ids) {
      const map = new Map();
      for (const id of ids || []) {
        const hit = store.get(String(id));
        if (hit) map.set(String(id), hit);
      }
      return map;
    }
  };
}

test('lookupCachedRatings returns only real cache hits', async () => {
  const { lookupCachedRatings } = require('../../services/ratings-enrich');
  const cache = fakeCache({
    10: { rating: '8.4', provider: 'omdb' },
    11: { rating: 'N/A', provider: 'omdb' },
    12: { rating: '7.1', provider: 'tmdb' }
  });

  const result = lookupCachedRatings(['10', '11', '12', '99', '10'], { ratingCache: cache });

  assert.deepEqual(result.ratings, {
    10: { rating: '8.4', provider: 'omdb' },
    12: { rating: '7.1', provider: 'tmdb' }
  });
  assert.equal(result.hits, 2);
});

test('lookupCachedRatings skips CAM titles even when cache has a score', async () => {
  const { lookupCachedRatings } = require('../../services/ratings-enrich');
  const cache = fakeCache({
    cam1: { rating: '9.9', provider: 'omdb' },
    ok: { rating: '6.5', provider: 'tmdb' }
  });

  const result = lookupCachedRatings(['cam1', 'ok'], {
    ratingCache: cache,
    items: [
      { id: 'cam1', name: 'Avatar (Cam)', category_name: 'ENGLISH | MOVIES' },
      { id: 'ok', name: 'Normal', category_name: 'ENGLISH | MOVIES' }
    ]
  });

  assert.equal(result.ratings.cam1, undefined);
  assert.equal(result.ratings.ok.rating, '6.5');
});

test('lookupCachedRatings skips season and episode tiles', async () => {
  const { lookupCachedRatings } = require('../../services/ratings-enrich');
  const cache = fakeCache({
    s1: { rating: '8.0', provider: 'omdb' },
    e1: { rating: '7.0', provider: 'omdb' },
    m1: { rating: '8.8', provider: 'omdb' }
  });

  const result = lookupCachedRatings(['s1', 'e1', 'm1'], {
    ratingCache: cache,
    items: [
      { id: 's1', name: 'Season 1', is_season: true },
      { id: 'e1', name: 'Episode 1', is_episode: true },
      { id: 'm1', name: 'Movie' }
    ]
  });

  assert.deepEqual(Object.keys(result.ratings), ['m1']);
});

test('lookupCachedRatings never calls a network getRating hook', async () => {
  const { lookupCachedRatings } = require('../../services/ratings-enrich');
  let networkCalls = 0;
  const cache = fakeCache({ 1: { rating: '5.0', provider: 'omdb' } });
  cache.getRating = async () => {
    networkCalls += 1;
    return { rating: '1.0' };
  };

  lookupCachedRatings(['1', '2'], {
    ratingCache: cache,
    getRating: async () => {
      networkCalls += 1;
      return { rating: '1.0' };
    }
  });

  assert.equal(networkCalls, 0);
});

test('attachRatingsToTiles does not copy stars onto CAM tiles', async () => {
  const { attachRatingsToTiles } = require('../../services/ratings-enrich');
  const ratings = new Map([
    ['cam1', { rating: '9.9', provider: 'omdb' }],
    ['ok', { rating: '7.0', provider: 'tmdb' }]
  ]);
  const tiles = attachRatingsToTiles(
    [
      { id: 'cam1', name: 'Avatar (Cam)', category_name: 'ENGLISH | MOVIES' },
      { id: 'ok', name: 'Normal', category_name: 'ENGLISH | MOVIES' }
    ],
    ratings,
    { get: () => null }
  );
  assert.equal(tiles[0].rating, undefined);
  assert.equal(tiles[1].rating, '7.0');
});

test('attachRatingsToTiles uses lookup hits for list paint', async () => {
  const { lookupCachedRatings, attachRatingsToTiles } = require('../../services/ratings-enrich');
  const cache = fakeCache({
    a: { rating: '9.1', provider: 'omdb' }
  });
  const { ratings } = lookupCachedRatings(['a', 'b'], { ratingCache: cache });
  const tiles = attachRatingsToTiles(
    [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }],
    new Map(Object.entries(ratings)),
    { get: () => null }
  );

  assert.equal(tiles[0].rating, '9.1');
  assert.equal(tiles[1].rating, undefined);
});

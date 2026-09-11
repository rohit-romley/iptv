const test = require('node:test');
const assert = require('node:assert/strict');

test('frontend fetchRating skips CAM without a network call', async () => {
  const { ratingService } = await import('../../src/services/rating-service.js');
  let called = 0;
  const originalFetch = global.fetch;
  global.fetch = async () => {
    called += 1;
    return { ok: true, status: 200, json: async () => ({ rating: '9.9', provider: 'omdb' }) };
  };
  try {
    const cam = await ratingService.fetchRating('1', {
      title: 'Avatar (Cam)',
      year: '2009',
      category: 'ENGLISH | CAM'
    });
    assert.equal(cam, null);

    const byCategoryId = await ratingService.fetchRating('2', {
      title: 'Some Title',
      item: { id: '2', category_id: '131' },
      categories: [{ id: '131', title: 'HINDI | LATEST CAM MOVIES' }]
    });
    assert.equal(byCategoryId, null);

    const titleCam = await ratingService.fetchRating('3', {
      title: 'Toy Story 5 (Hindi) (Cam)',
      year: '2026',
      category: 'HINDI | LATEST MOVIES'
    });
    assert.equal(titleCam, null);

    const camera = await ratingService.fetchRating('4', {
      title: 'The Camera',
      year: '2020',
      category: 'ENGLISH | LATEST MOVIES'
    });
    assert.equal(camera.rating, '9.9');

    const cameo = await ratingService.fetchRating('5', {
      title: 'Cameo',
      year: '2021',
      category: 'HINDI | LATEST MOVIES'
    });
    assert.equal(cameo.rating, '9.9');
    assert.equal(called, 2);
  } finally {
    global.fetch = originalFetch;
  }
});

test('lookupRatings posts ids and returns cache hits only', async () => {
  const { ratingService } = await import('../../src/services/rating-service.js');
  let called = 0;
  let body = null;
  const originalFetch = global.fetch;
  global.fetch = async (url, options = {}) => {
    called += 1;
    assert.match(String(url), /\/api\/vod\/ratings\/lookup$/);
    assert.equal(options.method, 'POST');
    body = JSON.parse(options.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        ratings: { 10: { rating: '8.2', provider: 'omdb' } },
        hits: 1
      })
    };
  };
  try {
    const ratings = await ratingService.lookupRatings(['10', '11', '10', '']);
    assert.equal(called, 1);
    assert.deepEqual(body.ids, ['10', '11']);
    assert.equal(ratings['10'].rating, '8.2');
    assert.equal(ratings['11'], undefined);
  } finally {
    global.fetch = originalFetch;
  }
});

test('lookupRatings skips fetch when there are no ids', async () => {
  const { ratingService } = await import('../../src/services/rating-service.js');
  let called = 0;
  const originalFetch = global.fetch;
  global.fetch = async () => {
    called += 1;
    return { ok: true, status: 200, json: async () => ({ ratings: {} }) };
  };
  try {
    const ratings = await ratingService.lookupRatings([]);
    assert.deepEqual(ratings, {});
    assert.equal(called, 0);
  } finally {
    global.fetch = originalFetch;
  }
});

test('attachLookupToItems copies cache hits onto tiles', async () => {
  const { ratingService } = await import('../../src/services/rating-service.js');
  const tiles = ratingService.attachLookupToItems(
    [{ id: '10', name: 'A' }, { id: '11', name: 'B' }],
    { 10: { rating: '8.2', provider: 'omdb' } }
  );
  assert.equal(tiles[0].rating, '8.2');
  assert.equal(tiles[0].ratingProvider, 'omdb');
  assert.equal(tiles[1].rating, undefined);
});

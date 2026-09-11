const test = require('node:test');
const assert = require('node:assert/strict');

// Mock node-fetch BEFORE rating-service loads (it captures fetch at require time).
const requestedUrls = [];
const fixtures = { search: { results: [] }, details: {} };

function mockFetch(url) {
  requestedUrls.push(String(url));
  const href = String(url);
  let payload;
  if (href.includes('/search/')) {
    payload = fixtures.search;
  } else {
    const match = href.match(/\/movie\/(\d+)/);
    payload = (match && fixtures.details[match[1]]) || {};
  }
  return Promise.resolve({
    ok: true,
    status: 200,
    json: () => Promise.resolve(payload)
  });
}

const nodeFetchPath = require.resolve('node-fetch');
require.cache[nodeFetchPath] = {
  id: nodeFetchPath,
  filename: nodeFetchPath,
  loaded: true,
  exports: mockFetch
};

process.env.TMDB_API_KEY = 'test-key';
delete process.env.TMDB_READ_TOKEN;

const {
  fetchFromTMDB,
  queryTitleForApi,
  TMDB_MIN_VOTES_FOR_RATING
} = require('../../services/rating-service.js');

function searchUrlOf(urls) {
  return urls.find((u) => u.includes('/search/'));
}

test('queryTitleForApi strips portal tags and trailing year', () => {
  assert.equal(queryTitleForApi('Deadly Vows (English) (4K) (2025)'), 'Deadly Vows');
  assert.equal(queryTitleForApi('Band of Brothers: Legacy (English)'), 'Band of Brothers: Legacy');
  assert.equal(queryTitleForApi('Matter of Time (2026)'), 'Matter of Time');
});

test('fetchFromTMDB does not take results[0] blindly', async () => {
  requestedUrls.length = 0;
  fixtures.search = {
    results: [
      { id: 111, title: 'Wrong Popular Hit', release_date: '2025-01-01', popularity: 500 },
      { id: 222, title: 'Deadly Vows', release_date: '2025-03-01', popularity: 5 }
    ]
  };
  fixtures.details = {
    111: { vote_average: 10.0, vote_count: 1, external_ids: { imdb_id: 'tt-wrong' } },
    222: {
      vote_average: 7.4,
      vote_count: 120,
      release_date: '2025-03-01',
      genres: [{ name: 'Thriller' }],
      overview: 'Correct match.',
      poster_path: '/x.jpg',
      external_ids: { imdb_id: 'tt-correct' }
    }
  };

  const result = await fetchFromTMDB('Deadly Vows (English) (2025)', '2025', 'movie');

  assert.ok(result);
  assert.equal(result.rating, '7.4');
  assert.equal(result.imdbId, 'tt-correct');
  assert.equal(result.provider, 'tmdb');

  const searchUrl = searchUrlOf(requestedUrls);
  assert.ok(searchUrl.includes('query=Deadly%20Vows'));
  assert.ok(!searchUrl.includes('(2025)'), 'year must not pollute the query title');
  assert.ok(searchUrl.includes('year=2025'));
});

test('fetchFromTMDB returns null when nothing title-matches (no blind fallback)', async () => {
  requestedUrls.length = 0;
  fixtures.search = {
    results: [
      { id: 111, title: 'Totally Different Film', release_date: '2025-01-01', popularity: 500 }
    ]
  };
  fixtures.details = {
    111: { vote_average: 9.9, vote_count: 9000, external_ids: { imdb_id: 'tt-wrong' } }
  };

  const result = await fetchFromTMDB('Deadly Vows (English)', '2025', 'movie');
  assert.equal(result, null);
});

test('fetchFromTMDB refuses low-vote ratings even on exact title match', async () => {
  requestedUrls.length = 0;
  assert.equal(TMDB_MIN_VOTES_FOR_RATING, 5);
  fixtures.search = {
    results: [
      { id: 333, title: 'Resident Dead', release_date: '2026-02-01', popularity: 3 }
    ]
  };
  fixtures.details = {
    333: { vote_average: 1.0, vote_count: 1, external_ids: { imdb_id: 'tt-lowvote' } }
  };

  const result = await fetchFromTMDB('Resident Dead (English)', '2026', 'movie');
  assert.equal(result, null);
});

test('fetchFromTMDB serves exact title match with enough votes', async () => {
  requestedUrls.length = 0;
  fixtures.search = {
    results: [
      { id: 444, title: 'Matter of Time', release_date: '2026-01-01', popularity: 30 }
    ]
  };
  fixtures.details = {
    444: {
      vote_average: 6.8,
      vote_count: 42,
      release_date: '2026-01-01',
      external_ids: { imdb_id: 'tt-ok' }
    }
  };

  const result = await fetchFromTMDB('Matter of Time (English)', '2026', 'movie');
  assert.ok(result);
  assert.equal(result.rating, '6.8');
  assert.equal(result.votes, '42');
});

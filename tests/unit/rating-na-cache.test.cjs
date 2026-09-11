const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Isolate ratings.db in a temp dir BEFORE rating-cache loads (it opens the DB at require time).
process.env.DB_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ratings-na-'));
process.on('exit', () => {
  try { fs.rmSync(process.env.DB_DIR, { recursive: true, force: true }); } catch (_) { /* best effort */ }
});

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
delete process.env.OMDB_API_KEY;

const ratingCache = require('../../services/rating-cache.js');
const { getRating, queryTitleForApi } = require('../../services/rating-service.js');

const DAY_MS = 24 * 60 * 60 * 1000;

function tmdbCalls() {
  return requestedUrls.filter((u) => u.includes('api.themoviedb.org')).length;
}

function lowVoteFixture(title) {
  fixtures.search = {
    results: [{ id: 901, title, release_date: '2026-01-01', popularity: 3 }]
  };
  fixtures.details = {
    901: { vote_average: 5.3, vote_count: 2, external_ids: { imdb_id: 'tt-low' } }
  };
}

test('ratings table has query_title and reason columns (idempotent migration)', () => {
  const columns = ratingCache.db.prepare('PRAGMA table_info(ratings)').all().map((c) => c.name);
  assert.ok(columns.includes('query_title'));
  assert.ok(columns.includes('reason'));
  // Re-running the migration must not throw on the already-added columns.
  assert.doesNotThrow(() => ratingCache.migrate());
});

test('a failing migration is logged and swallowed so server start never aborts on it', () => {
  const originalPrepare = ratingCache.db.prepare;
  const originalError = console.error;
  const logged = [];
  ratingCache.db.prepare = () => { throw new Error('attempt to write a readonly database'); };
  console.error = (...args) => logged.push(args.join(' '));
  try {
    assert.doesNotThrow(() => ratingCache.migrate());
  } finally {
    ratingCache.db.prepare = originalPrepare;
    console.error = originalError;
  }
  assert.ok(
    logged.some((line) => line.includes('[RATING CACHE] migration failed') && line.includes('readonly')),
    logged.join('\n')
  );
});

test('cached N/A with matching query_title makes no TMDB call', async () => {
  requestedUrls.length = 0;
  lowVoteFixture('A Mosquito in the Ear');
  const title = 'A Mosquito in the Ear (English) (2026)';

  const first = await getRating('443412', title, '2026');
  assert.equal(first, null);
  const callsAfterFirst = tmdbCalls();
  assert.ok(callsAfterFirst > 0, 'first request must hit TMDB');

  const row = ratingCache.get('443412');
  assert.ok(row);
  assert.equal(row.rating, 'N/A');
  assert.equal(row.queryTitle, queryTitleForApi(title));
  assert.equal(row.reason, 'low_votes');

  const second = await getRating('443412', title, '2026');
  assert.equal(second.rating, 'N/A');
  assert.equal(tmdbCalls(), callsAfterFirst, 'second request must be served from cache');

  // Case-insensitive title match still counts as the same lookup.
  await getRating('443412', title.toUpperCase(), '2026');
  assert.equal(tmdbCalls(), callsAfterFirst, 'case-only difference must not refetch');
});

test('cached N/A with a different query_title (poisoned) refetches', async () => {
  requestedUrls.length = 0;
  lowVoteFixture('Real Title');
  ratingCache.set('500', { rating: 'N/A', provider: 'none', imdbId: null, queryTitle: 'English /' });

  const result = await getRating('500', 'Real Title (English) (2026)', '2026');
  assert.equal(result, null);
  assert.ok(tmdbCalls() > 0, 'poisoned N/A must be bypassed');
  assert.equal(ratingCache.get('500').queryTitle, 'Real Title');
});

test('legacy N/A row without query_title refetches', async () => {
  requestedUrls.length = 0;
  lowVoteFixture('Legacy Film');
  ratingCache.set('501', { rating: 'N/A', provider: 'none', imdbId: null });
  assert.equal(ratingCache.get('501').queryTitle, null);

  await getRating('501', 'Legacy Film (English)', '2026');
  assert.ok(tmdbCalls() > 0, 'legacy N/A rows must not block a retry');
});

test('N/A rows expire after 3 days, real ratings after 30 days', () => {
  const before = Date.now();
  ratingCache.set('600', { rating: 'N/A', provider: 'none', queryTitle: 'Nothing' });
  ratingCache.set('601', { rating: '7.4', provider: 'tmdb', queryTitle: 'Something' });

  const na = ratingCache.db.prepare('SELECT cached_at, expires_at FROM ratings WHERE vod_id = ?').get('600');
  const real = ratingCache.db.prepare('SELECT cached_at, expires_at FROM ratings WHERE vod_id = ?').get('601');
  assert.ok(na.cached_at >= before);
  assert.equal(na.expires_at - na.cached_at, 3 * DAY_MS);
  assert.equal(real.expires_at - real.cached_at, 30 * DAY_MS);
});

test('real cached rating is returned without any network call', async () => {
  requestedUrls.length = 0;
  ratingCache.set('700', { rating: '8.1', provider: 'omdb', imdbId: 'tt1', queryTitle: 'Great Film' });
  const result = await getRating('700', 'Great Film (English) (2020)', '2020');
  assert.equal(result.rating, '8.1');
  assert.equal(tmdbCalls(), 0);
});

test('rating-service and rating-cache contain no agent telemetry fetches', () => {
  const root = path.resolve(__dirname, '../../services');
  for (const file of ['rating-service.js', 'rating-cache.js']) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    assert.ok(!source.includes('127.0.0.1:7243'), `${file} still posts to the dead telemetry endpoint`);
    assert.ok(!source.includes('#region agent log'), `${file} still has agent log regions`);
  }
});

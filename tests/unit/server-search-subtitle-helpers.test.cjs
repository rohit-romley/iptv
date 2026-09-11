const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// server.js constructs the rating-cache singleton at require time (with an
// idempotent ALTER TABLE migration). Isolate ratings.db in a temp dir so the
// test never touches the real database, as rating-na-cache.test.cjs does.
process.env.DB_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'server-helpers-'));
process.on('exit', () => {
  try { fs.rmSync(process.env.DB_DIR, { recursive: true, force: true }); } catch (_) { /* best effort */ }
});

// Task E (E4/E5): pure helpers exported from server.js for the search paging
// loop and the OpenSubtitles query cleaning. Same load pattern as
// image-proxy-resolve.test.cjs (server.js does not listen unless it is main).
const server = require('../../server.js');
const {
  collectVodSearchResults,
  resolveSubtitleSearchParams,
  searchPortalPageBudget,
  SEARCH_MAX_PORTAL_PAGES,
  invalidateVodStream,
  isUpstreamAuthRejection
} = server;

const SERVER_JS = path.resolve(__dirname, '../../server.js');

function portalPage(ids, { totalItems, maxPageItems = 14, page }) {
  return {
    movies: ids.map((id) => ({ id, name: `Title ${id}` })),
    total_items: totalItems,
    max_page_items: maxPageItems,
    page_count: Math.ceil(totalItems / maxPageItems),
    current_page: page
  };
}

test('search keeps fetching portal pages until limit is reached (capped at 4 pages)', async () => {
  const pagesFetched = [];
  const fetchPage = async (page) => {
    pagesFetched.push(page);
    const start = (page - 1) * 14 + 1;
    const ids = Array.from({ length: 14 }, (_, i) => start + i);
    return portalPage(ids, { totalItems: 200, page });
  };
  const results = await collectVodSearchResults(fetchPage, { limit: 50 });
  assert.deepEqual(pagesFetched, [1, 2, 3, 4]);
  assert.equal(results.length, 56);
});

test('search stops when page_count is exhausted', async () => {
  const pagesFetched = [];
  const fetchPage = async (page) => {
    pagesFetched.push(page);
    return page === 1
      ? portalPage(Array.from({ length: 14 }, (_, i) => i + 1), { totalItems: 20, page })
      : portalPage([15, 16, 17, 18, 19, 20], { totalItems: 20, page });
  };
  const results = await collectVodSearchResults(fetchPage, { limit: 50 });
  assert.deepEqual(pagesFetched, [1, 2]);
  assert.equal(results.length, 20);
});

test('search stops early when the limit is already satisfied by page 1', async () => {
  const pagesFetched = [];
  const fetchPage = async (page) => {
    pagesFetched.push(page);
    return portalPage(Array.from({ length: 14 }, (_, i) => i + 1), { totalItems: 100, page });
  };
  const results = await collectVodSearchResults(fetchPage, { limit: 10 });
  assert.deepEqual(pagesFetched, [1]);
  assert.equal(results.length, 14);
});

test('search never fetches more than 4 pages and dedupes ids across pages', async () => {
  const pagesFetched = [];
  const fetchPage = async (page) => {
    pagesFetched.push(page);
    return portalPage([1, 2, 3], { totalItems: 1000, page });
  };
  const results = await collectVodSearchResults(fetchPage, { limit: 500 });
  assert.deepEqual(pagesFetched, [1, 2, 3, 4]);
  assert.deepEqual(results.map((m) => m.id), [1, 2, 3]);
});

test('search stops on an empty page', async () => {
  const pagesFetched = [];
  const fetchPage = async (page) => {
    pagesFetched.push(page);
    return page === 1
      ? portalPage(Array.from({ length: 14 }, (_, i) => i + 1), { totalItems: 500, page })
      : portalPage([], { totalItems: 500, page });
  };
  const results = await collectVodSearchResults(fetchPage, { limit: 50 });
  assert.deepEqual(pagesFetched, [1, 2]);
  assert.equal(results.length, 14);
});

// Head-of-line blocking fix: short prefixes (typed while debouncing) must not
// enqueue 4 serialized portal pages each.
test('searchPortalPageBudget: 1 page below 3 chars, 2 pages for 3-4 chars, full cap otherwise', () => {
  assert.equal(SEARCH_MAX_PORTAL_PAGES, 4);
  assert.equal(searchPortalPageBudget(''), 1);
  assert.equal(searchPortalPageBudget('a'), 1);
  assert.equal(searchPortalPageBudget('av'), 1);
  assert.equal(searchPortalPageBudget('ave'), 2);
  assert.equal(searchPortalPageBudget('aven'), 2);
  assert.equal(searchPortalPageBudget('aveng'), SEARCH_MAX_PORTAL_PAGES);
  assert.equal(searchPortalPageBudget('avengers endgame'), SEARCH_MAX_PORTAL_PAGES);
  // Surrounding whitespace does not count as query length.
  assert.equal(searchPortalPageBudget('  av  '), 1);
  assert.equal(searchPortalPageBudget(undefined), 1);
  assert.equal(searchPortalPageBudget(null), 1);
});

test('collectVodSearchResults honours maxPages below the default cap', async () => {
  const pagesFetched = [];
  const fetchPage = async (page) => {
    pagesFetched.push(page);
    const start = (page - 1) * 14 + 1;
    return portalPage(Array.from({ length: 14 }, (_, i) => start + i), { totalItems: 200, page });
  };
  const two = await collectVodSearchResults(fetchPage, { limit: 50, maxPages: 2 });
  assert.deepEqual(pagesFetched, [1, 2]);
  assert.equal(two.length, 28);

  pagesFetched.length = 0;
  const one = await collectVodSearchResults(fetchPage, { limit: 50, maxPages: 1 });
  assert.deepEqual(pagesFetched, [1]);
  assert.equal(one.length, 14);
});

test('/api/search passes the query-derived page budget to collectVodSearchResults', () => {
  const source = fs.readFileSync(SERVER_JS, 'utf8');
  const routeStart = source.indexOf("app.get('/api/search'");
  assert.notEqual(routeStart, -1);
  const route = source.slice(routeStart, source.indexOf('\n});', routeStart));
  assert.match(route, /maxPages:\s*searchPortalPageBudget\(searchQuery\)/);
});

// VOD stream URL cache: an upstream 401/403 (token killed by another client)
// must drop the cached URL so the next manifest request re-mints.
test('isUpstreamAuthRejection: 401/403 and network failures (no status) invalidate, other statuses do not', () => {
  assert.equal(isUpstreamAuthRejection(401), true);
  assert.equal(isUpstreamAuthRejection(403), true);
  assert.equal(isUpstreamAuthRejection(null), true);
  assert.equal(isUpstreamAuthRejection(undefined), true);
  assert.equal(isUpstreamAuthRejection(200), false);
  assert.equal(isUpstreamAuthRejection(206), false);
  assert.equal(isUpstreamAuthRejection(404), false);
  assert.equal(isUpstreamAuthRejection(500), false);
  assert.equal(isUpstreamAuthRejection(502), false);
});

test('invalidateVodStream resolves the same cache key the create*StreamUrl helpers use', () => {
  assert.equal(invalidateVodStream({ movieId: '443424', pin: '0000' }), 'movie:443424:0000');
  assert.equal(invalidateVodStream({ movieId: '443424' }), 'movie:443424:0000');
  assert.equal(
    invalidateVodStream({ movieId: '418973', seasonId: '123332', episodeId: '2592607', pin: '1234' }),
    'episode:418973:123332:2592607:1234'
  );
  // A season without an episode (or vice versa) is a movie request in the routes.
  assert.equal(invalidateVodStream({ movieId: '5', seasonId: '1', pin: '0000' }), 'movie:5:0000');
});

test('every VOD manifest route fetches upstream through fetchVodManifest, which invalidates on rejection', () => {
  const source = fs.readFileSync(SERVER_JS, 'utf8');
  const sliceFn = (name) => {
    const start = source.indexOf(`async function ${name}(`);
    assert.notEqual(start, -1, `${name} must exist`);
    return source.slice(start, source.indexOf('\n}\n', start));
  };
  const helper = sliceFn('fetchVodManifest');
  assert.match(helper, /isUpstreamAuthRejection\(/, 'gates invalidation on 401/403');
  // Network error path (no response at all) also invalidates and rethrows.
  assert.match(helper, /catch \(err\) \{[\s\S]*invalidateVodStream\([\s\S]*throw err/);
  assert.ok((helper.match(/invalidateVodStream\(/g) || []).length >= 2, 'status and network paths both invalidate');

  const routeBody = (marker) => {
    const start = source.indexOf(marker);
    assert.notEqual(start, -1, `${marker} route must exist`);
    return source.slice(start, source.indexOf('\n});', start));
  };
  const vodBody = routeBody("app.get('/vod/:id'");
  assert.ok((vodBody.match(/fetchVodManifest\(/g) || []).length >= 2, 'movie and episode branches both use the helper');
  assert.doesNotMatch(vodBody, /await fetch\(streamUrl/, 'no bare upstream fetch left in /vod/:id');
  const nativeBody = routeBody("app.get('/vod-native/:id.m3u8'");
  assert.ok((nativeBody.match(/fetchVodManifest\(/g) || []).length >= 1, 'native route uses the helper');
  assert.doesNotMatch(nativeBody, /await fetch\(streamUrl/, 'no bare upstream fetch left in /vod-native');
});

test('subtitle query strips portal language/quality tags', () => {
  const params = resolveSubtitleSearchParams({
    title: 'RAGEBAIT (English) (4K)',
    year: '2026',
    cachedYear: null,
    now: new Date('2026-09-11T00:00:00Z')
  });
  assert.equal(params.query, 'RAGEBAIT');
});

test('subtitle year prefers the ratings-cache year for the title', () => {
  const params = resolveSubtitleSearchParams({
    title: 'RAGEBAIT (English) (4K)',
    year: '2026',
    cachedYear: '2025',
    now: new Date('2026-09-11T00:00:00Z')
  });
  assert.equal(params.year, '2025');
});

test('subtitle year is omitted when the portal year is the current year or later (added year)', () => {
  const now = new Date('2026-09-11T00:00:00Z');
  assert.equal(resolveSubtitleSearchParams({ title: 'X', year: '2026', now }).year, null);
  assert.equal(resolveSubtitleSearchParams({ title: 'X', year: '2027', now }).year, null);
  assert.equal(resolveSubtitleSearchParams({ title: 'X', year: 2026, now }).year, null);
});

test('subtitle year passes through when the portal year is in the past', () => {
  const now = new Date('2026-09-11T00:00:00Z');
  assert.equal(resolveSubtitleSearchParams({ title: 'X', year: '2019', now }).year, '2019');
  assert.equal(resolveSubtitleSearchParams({ title: 'X', year: '2019-05-01', now }).year, '2019');
});

test('subtitle year is null when nothing usable is provided', () => {
  const now = new Date('2026-09-11T00:00:00Z');
  assert.equal(resolveSubtitleSearchParams({ title: 'X', year: undefined, now }).year, null);
  assert.equal(resolveSubtitleSearchParams({ title: 'X', year: 'N/A', now }).year, null);
  assert.equal(resolveSubtitleSearchParams({ title: 'X', year: '', cachedYear: 'N/A', now }).year, null);
});

test('subtitle query falls back to the raw title if cleaning empties it', () => {
  const params = resolveSubtitleSearchParams({ title: '(English)', year: null, now: new Date() });
  assert.equal(params.query, '(English)');
});

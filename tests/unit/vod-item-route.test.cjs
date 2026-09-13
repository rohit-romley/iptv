const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const express = require('express');

const {
  catalogRowToVodItem,
  handleVodItemRequest,
  normaliseVodId,
  VOD_ITEM_CACHE_CONTROL
} = require('../../services/vod-item.js');

const ROW = {
  id: '277427',
  raw_name: 'Family Guy (English)',
  cleaned_title: 'Family Guy',
  year: '1999',
  category_id: '58',
  category_title: 'ENGLISH | KIDS SERIES',
  language: 'en',
  kind: 'series',
  added: '2024-03-01 10:00:00',
  screenshot: '/stalker_portal/screenshots/2765/276405.jpg',
  director: 'Seth MacFarlane',
  actors: 'Seth MacFarlane, Alex Borstein',
  tmdb_id: 1434,
  imdb_id: 'tt0182576',
  resolved_title: 'Family Guy',
  resolved_year: '1999',
  last_seen_at: 1700000000000,
  created_at: 1690000000000
};

/** Minimal Express-like response stub recording status/headers/body. */
function fakeRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: undefined,
    status(code) { res.statusCode = code; return res; },
    set(name, value) { res.headers[name.toLowerCase()] = value; return res; },
    json(payload) { res.body = payload; return res; }
  };
  return res;
}

test('catalogRowToVodItem maps a vod_items row into the tile shape the frontend expects', () => {
  assert.deepEqual(catalogRowToVodItem(ROW), {
    id: '277427',
    name: 'Family Guy (English)',
    screenshot_uri: '/stalker_portal/screenshots/2765/276405.jpg',
    logo: '/stalker_portal/screenshots/2765/276405.jpg',
    year: '1999',
    category_id: '58',
    category_name: 'ENGLISH | KIDS SERIES',
    director: 'Seth MacFarlane',
    actors: 'Seth MacFarlane, Alex Borstein',
    kind: 'series',
    tmdb_id: 1434,
    imdb_id: 'tt0182576',
    added: '2024-03-01 10:00:00'
  });
});

test('catalogRowToVodItem normalises missing columns to null/empty and stringifies id', () => {
  const item = catalogRowToVodItem({ id: 42, raw_name: null, screenshot: null, kind: undefined });
  assert.equal(item.id, '42');
  assert.equal(item.name, '');
  assert.equal(item.screenshot_uri, '');
  assert.equal(item.logo, '');
  assert.equal(item.year, null);
  assert.equal(item.category_id, null);
  assert.equal(item.category_name, null);
  assert.equal(item.director, null);
  assert.equal(item.actors, null);
  assert.equal(item.kind, null);
  assert.equal(item.tmdb_id, null);
  assert.equal(item.imdb_id, null);
  assert.equal(item.added, null);
});

test('catalogRowToVodItem only accepts movie|series for kind', () => {
  assert.equal(catalogRowToVodItem({ id: 1, kind: 'movie' }).kind, 'movie');
  assert.equal(catalogRowToVodItem({ id: 1, kind: 'series' }).kind, 'series');
  assert.equal(catalogRowToVodItem({ id: 1, kind: 'weird' }).kind, null);
});

test('catalogRowToVodItem returns null for a null row', () => {
  assert.equal(catalogRowToVodItem(null), null);
});

test('normaliseVodId export accepts decimal ids and rejects path/injection strings', () => {
  assert.equal(normaliseVodId('12'), '12');
  assert.equal(normaliseVodId('../x'), null);
  assert.equal(normaliseVodId('abc'), null);
});

test('handleVodItemRequest: 200 { found:true, item } with private 5-minute Cache-Control', () => {
  const seen = [];
  const handler = handleVodItemRequest({ getItem: (id) => { seen.push(id); return id === '277427' ? ROW : null; } });
  const res = fakeRes();
  handler({ params: { id: '277427' } }, res);
  assert.deepEqual(seen, ['277427']);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['cache-control'], 'private, max-age=300');
  assert.equal(VOD_ITEM_CACHE_CONTROL, 'private, max-age=300');
  assert.equal(res.body.found, true);
  assert.equal(res.body.item.name, 'Family Guy (English)');
  assert.equal(res.body.item.category_name, 'ENGLISH | KIDS SERIES');
  assert.equal(res.body.item.logo, ROW.screenshot);
});

test('handleVodItemRequest: 404 { found:false } for unknown ids', () => {
  const handler = handleVodItemRequest({ getItem: () => null });
  const res = fakeRes();
  handler({ params: { id: '999' } }, res);
  assert.equal(res.statusCode, 404);
  assert.deepEqual(res.body, { found: false });
  assert.equal(res.headers['cache-control'], 'private, max-age=300');
});

test('handleVodItemRequest: 400 for empty / non-numeric ids without hitting the catalog', () => {
  let calls = 0;
  const handler = handleVodItemRequest({ getItem: () => { calls += 1; return ROW; } });
  for (const id of ['', '   ', 'abc', '../x']) {
    const res = fakeRes();
    handler({ params: { id } }, res);
    assert.equal(res.statusCode, 400, `id=${JSON.stringify(id)}`);
    assert.equal(res.body.found, false);
  }
  assert.equal(calls, 0);
});

test('handleVodItemRequest: trims the id and tolerates a catalog without getItem', () => {
  const handler = handleVodItemRequest({});
  const res = fakeRes();
  handler({ params: { id: ' 277427 ' } }, res);
  assert.equal(res.statusCode, 404);
  assert.deepEqual(res.body, { found: false });
});

test('handleVodItemRequest: a throwing catalog yields 500 without leaking', () => {
  const errors = [];
  const handler = handleVodItemRequest(
    { getItem: () => { throw new Error('sqlite locked'); } },
    { logger: { error: (...args) => errors.push(args.join(' ')) } }
  );
  const res = fakeRes();
  handler({ params: { id: '1' } }, res);
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.found, false);
  assert.equal(res.body.error, 'sqlite locked');
  assert.ok(errors.some((l) => l.includes('sqlite locked')));
});

/** GET helper against an ephemeral in-test server. */
function httpGet(port, urlPath) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: urlPath }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(body) }));
    }).on('error', reject);
  });
}

test('Express dispatch: /api/vod/item/:id is served by the item handler, /api/vod/:categoryId still gets categories', async () => {
  const app = express();
  // Same registration order as server.js.
  app.get('/api/vod/item/:id', handleVodItemRequest({ getItem: (id) => (id === '277427' ? ROW : null) }));
  app.get('/api/vod/:categoryId', (req, res) => res.json({ category: req.params.categoryId }));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const { port } = server.address();
    const found = await httpGet(port, '/api/vod/item/277427');
    assert.equal(found.status, 200);
    assert.equal(found.headers['cache-control'], 'private, max-age=300');
    assert.equal(found.body.found, true);
    assert.equal(found.body.item.name, 'Family Guy (English)');

    const missing = await httpGet(port, '/api/vod/item/1');
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.body, { found: false });

    const category = await httpGet(port, '/api/vod/5?page=1');
    assert.equal(category.status, 200);
    assert.deepEqual(category.body, { category: '5' }, 'category route unaffected');

    const bareItem = await httpGet(port, '/api/vod/item');
    assert.deepEqual(bareItem.body, { category: 'item' }, 'a bare /api/vod/item is (still) just a category id — the two-segment item route does not shadow it');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('server.js registers GET /api/vod/item/:id before the /api/vod/:categoryId catch-all', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../server.js'), 'utf8');
  const itemIdx = src.indexOf("app.get('/api/vod/item/:id'");
  const catIdx = src.indexOf("app.get('/api/vod/:categoryId'");
  assert.ok(itemIdx > 0, 'item route registered');
  assert.ok(catIdx > 0, 'category route present');
  assert.ok(itemIdx < catIdx, 'item route must be registered before the category catch-all');
  assert.match(src, /handleVodItemRequest\(catalogCache\)/);
  assert.match(src, /require\('\.\/services\/vod-item'\)/);
});

test('server.js meta routes validate vod id and season number before TMDB lookup', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../server.js'), 'utf8');
  assert.match(src, /normaliseVodId/);
  const metaBlock = src.slice(
    src.indexOf("app.get('/api/vod/:id/meta'"),
    src.indexOf("app.get('/api/vod/:categoryId'")
  );
  assert.match(metaBlock, /normaliseVodId\(req\.params\.id\)/);
  assert.match(metaBlock, /found:\s*false,\s*reason:\s*'invalid_id'/);
  const seasonRoute = metaBlock.slice(metaBlock.indexOf("app.get('/api/vod/:id/meta/season/:number'"));
  assert.match(seasonRoute, /normaliseVodId\(req\.params\.id\)/);
  assert.ok(
    /positive|seasonNumber|req\.params\.number/.test(seasonRoute),
    'season route validates season number'
  );
});

test('server.js hoists rating-service require to top-level imports', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../server.js'), 'utf8');
  const top = src.slice(0, src.indexOf('const app = express()'));
  assert.match(top, /require\('\.\/services\/rating-service'\)/);
  const ratingRoute = src.slice(src.indexOf("app.get('/api/vod/:id/rating'"));
  assert.doesNotMatch(
    ratingRoute.slice(0, ratingRoute.indexOf('} catch')),
    /require\('\.\/services\/rating-service'\)/
  );
});

test('server.js wires forced refresh into the warmer and emits X-Cache on list routes', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../server.js'), 'utf8');
  assert.match(src, /async function refreshVodList\(/, 'refreshVodList helper exists');
  assert.match(src, /vodListCache\.refresh\(key, fetchPage\)/, 'refreshVodList forces the list cache');
  const warmerCall = src.slice(src.indexOf('startVodCacheWarmer({'), src.indexOf('isSkippedCategory', src.indexOf('startVodCacheWarmer({')));
  assert.match(warmerCall, /refreshMostWatched: \(\) => refreshVodList\('\*', 1, 'top'\)/);
  assert.match(warmerCall, /\brefreshVodList,/);
  assert.doesNotMatch(warmerCall, /getVodList:/, 'warmer no longer uses the cached getter');
  assert.equal((src.match(/res\.set\('X-Cache', cacheStatus\)/g) || []).length, 2, 'category + most-watched routes expose X-Cache');
  assert.match(src, /const categoriesCache = createVodListCache\(\{/, 'categories use the SWR cache');
  assert.match(src, /CATEGORIES_FRESH_TTL_MS = 30 \* 60 \* 1000/);
});

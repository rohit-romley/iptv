const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const VOD_JS_PATH = path.resolve(__dirname, '../../src/state/vod.js');

function extractMethod(source, methodName) {
  const asyncStart = source.indexOf('\n  async ' + methodName + '(');
  const syncStart = source.indexOf('\n  ' + methodName + '(');
  const start = asyncStart !== -1 ? asyncStart + 1 : (syncStart !== -1 ? syncStart + 1 : -1);
  if (start === -1) return null;
  const paren = source.indexOf('(', start);
  let parenDepth = 0;
  let closeParen = -1;
  for (let i = paren; i < source.length; i += 1) {
    if (source[i] === '(') parenDepth += 1;
    if (source[i] === ')') {
      parenDepth -= 1;
      if (parenDepth === 0) {
        closeParen = i;
        break;
      }
    }
  }
  if (closeParen === -1) return null;
  const brace = source.indexOf('{', closeParen);
  if (brace === -1) return null;
  let depth = 0;
  for (let i = brace; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  return null;
}

test('useCache false always networks even when memory and storage are full', async () => {
  const { resolveVodListCachePlan } = await import('../../src/utils/vod-cache.js');

  const plan = resolveVodListCachePlan({
    useCache: false,
    memoryCache: { movies: [{ id: 'old' }], timestamp: Date.now() },
    storageCache: { data: [{ id: 'old' }], isStale: false }
  });

  assert.deepEqual(plan, { source: 'network', refresh: false });
});

test('fresh memory cache is served without a network refresh', async () => {
  const { resolveVodListCachePlan, VOD_LIST_CACHE_TTL_MS } = await import('../../src/utils/vod-cache.js');
  const now = 1_000_000;

  const plan = resolveVodListCachePlan({
    useCache: true,
    memoryCache: { movies: [{ id: '1' }], timestamp: now - 1_000 },
    storageCache: { data: [{ id: 'stale' }], isStale: true },
    now,
    ttlMs: VOD_LIST_CACHE_TTL_MS
  });

  assert.deepEqual(plan, { source: 'memory', refresh: false });
});

test('stale memory cache is shown but marked for refresh', async () => {
  const { resolveVodListCachePlan } = await import('../../src/utils/vod-cache.js');
  const now = 1_000_000;

  const plan = resolveVodListCachePlan({
    useCache: true,
    memoryCache: { movies: [{ id: 'old' }], timestamp: now - (6 * 60 * 1000) },
    now,
    ttlMs: 5 * 60 * 1000
  });

  assert.deepEqual(plan, { source: 'memory', refresh: true });
});

test('memory cache without a timestamp is treated as stale', async () => {
  const { resolveVodListCachePlan } = await import('../../src/utils/vod-cache.js');

  const plan = resolveVodListCachePlan({
    useCache: true,
    memoryCache: { movies: [{ id: 'legacy' }] },
    now: Date.now()
  });

  assert.deepEqual(plan, { source: 'memory', refresh: true });
});

test('stale localStorage is shown then refreshed when memory is empty', async () => {
  const { resolveVodListCachePlan } = await import('../../src/utils/vod-cache.js');

  const plan = resolveVodListCachePlan({
    useCache: true,
    memoryCache: null,
    storageCache: { data: [{ id: 'dec-2025' }], isStale: true }
  });

  assert.deepEqual(plan, { source: 'storage', refresh: true });
});

test('fresh localStorage is served without refresh', async () => {
  const { resolveVodListCachePlan } = await import('../../src/utils/vod-cache.js');

  const plan = resolveVodListCachePlan({
    useCache: true,
    storageCache: { data: [{ id: '1' }], isStale: false }
  });

  assert.deepEqual(plan, { source: 'storage', refresh: false });
});

test('patchVodHomeGroups replaces only the refreshed category row', async () => {
  const { patchVodHomeGroups } = await import('../../src/utils/vod-cache.js');

  const groups = [
    { id: 'continue-watching', title: 'Continue Watching', items: [{ id: 'cw' }] },
    { id: '5', title: 'LATEST MOVIES 4K UHD', items: [{ id: 'old' }] },
    { id: '7', title: 'COLLECTION MOVIES', items: [{ id: 'keep' }] }
  ];

  const next = patchVodHomeGroups(groups, '5', [{ id: 'new' }]);
  assert.equal(next[0].items[0].id, 'cw');
  assert.equal(next[1].items[0].id, 'new');
  assert.equal(next[2].items[0].id, 'keep');
  assert.equal(groups[1].items[0].id, 'old');
});

test('countVodRowTitles skips continue-watching and my-list', async () => {
  const { countVodRowTitles } = await import('../../src/utils/vod-cache.js');
  const total = countVodRowTitles([
    { id: 'continue-watching', items: [{ id: '1' }] },
    { id: 'my-list', items: [{ id: '2' }, { id: '3' }] },
    { id: '5', items: [{ id: 'a' }, { id: 'b' }] },
    { id: '7', items: [{ id: 'c' }] }
  ]);
  assert.equal(total, 3);
});

test('loadMoviesInCategory uses the cache plan so forced refresh can reach the network', () => {
  const method = extractMethod(fs.readFileSync(VOD_JS_PATH, 'utf8'), 'loadMoviesInCategory');
  assert.ok(method, 'loadMoviesInCategory must exist');
  assert.match(method, /resolveVodListCachePlan\s*\(/);
  assert.match(method, /useCache,/);
  assert.match(method, /source === ['"]memory['"]/);
  assert.match(method, /source === ['"]storage['"]/);
  assert.match(method, /plan\.refresh/);
  assert.match(method, /_scheduleCategoryRefresh\(\s*category\s*,\s*initialPage\s*,\s*options\s*\)/);
});

test('home and grid loaders patch on refresh and paint only after the batch settles', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../src/main.js'), 'utf8');
  assert.match(source, /applyRefreshedVodCategory\s*\(/);
  assert.match(source, /onRefresh:\s*\(refreshedCategory,\s*freshMovies\)\s*=>/);
  assert.match(source, /onRefreshSettled:/);
  assert.match(source, /patchVodHomeGroups\(/);
  assert.match(source, /hydrateVodHomeGroupsFromCache\(/);
  assert.match(source, /shouldPaintVodRefresh\(/);
  assert.match(source, /shouldRepaintVodHome\(/);
  assert.match(source, /catalog-ready/);
});

test('stale refresh forces the network and keeps caller options', () => {
  const method = extractMethod(fs.readFileSync(VOD_JS_PATH, 'utf8'), '_scheduleCategoryRefresh');
  assert.ok(method, '_scheduleCategoryRefresh must exist');
  assert.match(
    method,
    /loadMoviesInCategory\(\s*category\s*,\s*initialPage\s*,\s*false\s*,\s*options\s*\)/,
    'stale refresh must call through with useCache=false'
  );
});

test('background refresh notifies the caller when the last in-flight category finishes', () => {
  const source = fs.readFileSync(VOD_JS_PATH, 'utf8');
  const schedule = extractMethod(source, '_scheduleCategoryRefresh');
  const complete = extractMethod(source, '_completeCategoryRefresh');
  const method = complete || schedule;
  assert.ok(method, '_completeCategoryRefresh or _scheduleCategoryRefresh must exist');
  assert.match(method, /onRefreshSettled/);
  assert.match(method, /refreshingCategoryIds/);
});

test('hydrateVodHomeGroupsFromCache prefers fresher categoryCache movies', async () => {
  const { hydrateVodHomeGroupsFromCache } = await import('../../src/utils/vod-cache.js');

  const groups = [
    { id: 'continue-watching', items: [{ id: 'cw' }] },
    { id: '5', items: [{ id: 'old' }] },
    { id: '7', items: [{ id: 'keep' }] }
  ];

  const next = hydrateVodHomeGroupsFromCache(groups, {
    5: { movies: [{ id: 'new' }, { id: 'newer' }] }
  });

  assert.equal(next[0].items[0].id, 'cw');
  assert.deepEqual(next[1].items.map((item) => item.id), ['new', 'newer']);
  assert.equal(next[2].items[0].id, 'keep');
  assert.equal(groups[1].items[0].id, 'old');
});

test('shouldRepaintVodHome ignores titles past the visible row limit', async () => {
  const { shouldRepaintVodHome, VOD_ROW_VISIBLE_LIMIT } = await import('../../src/utils/vod-cache.js');

  const visible = Array.from({ length: VOD_ROW_VISIBLE_LIMIT }, (_, i) => ({ id: `v${i}` }));
  const prev = [{ id: '5', items: [...visible, { id: 'hidden-old' }] }];
  const next = [{ id: '5', items: [...visible, { id: 'hidden-new' }] }];

  assert.equal(shouldRepaintVodHome(prev, next), false);
  assert.equal(shouldRepaintVodHome(prev, [{ id: '5', items: [{ id: 'v0-changed' }, ...visible.slice(1)] }]), true);
});

test('shouldPaintVodRefresh waits for the first paint and in-flight refreshes', async () => {
  const { shouldPaintVodRefresh } = await import('../../src/utils/vod-cache.js');

  const groups = [{ id: '5', items: [{ id: 'a' }] }];

  assert.equal(shouldPaintVodRefresh({
    homeRowsReady: false,
    pendingRefreshCount: 0,
    prevGroups: groups,
    nextGroups: [{ id: '5', items: [{ id: 'b' }] }]
  }), false);

  assert.equal(shouldPaintVodRefresh({
    homeRowsReady: true,
    pendingRefreshCount: 2,
    prevGroups: groups,
    nextGroups: [{ id: '5', items: [{ id: 'b' }] }]
  }), false);

  assert.equal(shouldPaintVodRefresh({
    homeRowsReady: true,
    pendingRefreshCount: 0,
    prevGroups: groups,
    nextGroups: groups
  }), false);

  assert.equal(shouldPaintVodRefresh({
    homeRowsReady: true,
    pendingRefreshCount: 0,
    prevGroups: groups,
    nextGroups: [{ id: '5', items: [{ id: 'b' }] }]
  }), true);
});

const test = require('node:test');
const assert = require('node:assert/strict');

function entry(movies, timestamp) {
  return { data: movies, pagination: { page: 1 }, timestamp };
}

test('pruneVodMoviesCache evicts oldest entries beyond maxEntries', async () => {
  const { pruneVodMoviesCache } = await import('../../src/utils/vod-cache.js');

  const cache = {
    '5:added': entry([{ id: 'old' }], 1000),
    '6:added': entry([{ id: 'mid' }], 2000),
    '7:added': entry([{ id: 'new' }], 3000)
  };

  const pruned = pruneVodMoviesCache(cache, { maxEntries: 2 });
  assert.deepEqual(Object.keys(pruned).sort(), ['6:added', '7:added']);
});

test('pruneVodMoviesCache evicts oldest until under maxBytes', async () => {
  const { pruneVodMoviesCache, estimateVodCacheEntryBytes } = await import('../../src/utils/vod-cache.js');

  const cache = {
    '5:added': entry([{ id: 'a', pad: 'x'.repeat(500) }], 1000),
    '6:added': entry([{ id: 'b', pad: 'y'.repeat(500) }], 2000)
  };
  const newestBytes = estimateVodCacheEntryBytes('6:added', cache['6:added']);

  const pruned = pruneVodMoviesCache(cache, { maxEntries: 50, maxBytes: newestBytes });
  assert.deepEqual(Object.keys(pruned), ['6:added']);
});

test('pruneVodMoviesCache keeps the newest entry even when it alone exceeds maxBytes', async () => {
  const { pruneVodMoviesCache } = await import('../../src/utils/vod-cache.js');

  const cache = {
    '5:added': entry([{ id: 'old' }], 1000),
    '6:added': entry([{ id: 'new' }], 2000)
  };

  const pruned = pruneVodMoviesCache(cache, { maxEntries: 50, maxBytes: 10 });
  assert.deepEqual(Object.keys(pruned), ['6:added']);
});

test('pruneVodMoviesCache treats missing timestamps as oldest', async () => {
  const { pruneVodMoviesCache } = await import('../../src/utils/vod-cache.js');

  const cache = {
    '5:added': { data: [{ id: 'legacy' }], pagination: {} },
    '6:added': entry([{ id: 'new' }], Date.now())
  };

  const pruned = pruneVodMoviesCache(cache, { maxEntries: 1 });
  assert.deepEqual(Object.keys(pruned), ['6:added']);
});

test('pruneVodMoviesCache leaves small caches alone and does not mutate', async () => {
  const mod = await import('../../src/utils/vod-cache.js');
  const { pruneVodMoviesCache, VOD_MOVIES_CACHE_MAX_ENTRIES, VOD_MOVIES_CACHE_MAX_BYTES } = mod;

  assert.ok(Number.isFinite(VOD_MOVIES_CACHE_MAX_ENTRIES) && VOD_MOVIES_CACHE_MAX_ENTRIES > 0);
  assert.ok(Number.isFinite(VOD_MOVIES_CACHE_MAX_BYTES) && VOD_MOVIES_CACHE_MAX_BYTES > 0);

  const cache = {
    '5:added': entry([{ id: 'a' }], 1000),
    '6:added': entry([{ id: 'b' }], 2000)
  };
  const before = JSON.stringify(cache);

  const pruned = pruneVodMoviesCache(cache);
  assert.deepEqual(pruned, cache);
  assert.equal(JSON.stringify(cache), before);
  assert.notEqual(pruned, cache);
});

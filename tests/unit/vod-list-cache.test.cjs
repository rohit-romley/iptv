const test = require('node:test');
const assert = require('node:assert/strict');

const { createVodListCache, vodListKey, DEFAULT_VOD_LIST_TTL_MS } = require('../../services/vod-list-cache.js');

function harness(overrides = {}) {
  let current = 5_000_000;
  const cache = createVodListCache({ now: () => current, ...overrides });
  return { cache, advance: (ms) => { current += ms; } };
}

function page(ids) {
  return {
    movies: ids.map((id) => ({ id, name: `Title ${id}` })),
    total_items: ids.length,
    max_page_items: 14,
    page_count: 1,
    current_page: 1
  };
}

test('default TTL is 5 minutes', () => {
  assert.equal(DEFAULT_VOD_LIST_TTL_MS, 5 * 60 * 1000);
});

test('key is categoryId:page:sortby:search with empty search normalised', () => {
  assert.equal(vodListKey('5', 1, 'added', null), '5:1:added:');
  assert.equal(vodListKey('*', 2, 'top', 'batman'), '*:2:top:batman');
});

test('first call is a MISS, second within TTL is a HIT and does not call the producer', async () => {
  const h = harness();
  let calls = 0;
  const producer = async () => { calls += 1; return page([1, 2]); };
  const first = await h.cache.getOrCreate('5:1:added:', producer);
  assert.equal(first.status, 'MISS');
  assert.equal(calls, 1);
  const second = await h.cache.getOrCreate('5:1:added:', producer);
  assert.equal(second.status, 'HIT');
  assert.equal(calls, 1);
  assert.deepEqual(second.value, first.value);
});

test('entries expire after the TTL', async () => {
  const h = harness();
  let calls = 0;
  const producer = async () => { calls += 1; return page([1]); };
  await h.cache.getOrCreate('k', producer);
  h.advance(DEFAULT_VOD_LIST_TTL_MS + 1);
  const res = await h.cache.getOrCreate('k', producer);
  assert.equal(res.status, 'MISS');
  assert.equal(calls, 2);
});

test('served values are copies so route-level mutation cannot poison the cache', async () => {
  const h = harness();
  const producer = async () => page([1, 2]);
  const a = await h.cache.getOrCreate('k', producer);
  a.value.movies[0].is_series = true;
  a.value.movies = [];
  const b = await h.cache.getOrCreate('k', producer);
  assert.equal(b.status, 'HIT');
  assert.equal(b.value.movies.length, 2);
  assert.equal(b.value.movies[0].is_series, undefined);
});

test('identical concurrent keys share one in-flight producer call', async () => {
  const h = harness();
  let calls = 0;
  const producer = async () => { calls += 1; await new Promise((r) => setTimeout(r, 5)); return page([7]); };
  const results = await Promise.all([
    h.cache.getOrCreate('k', producer),
    h.cache.getOrCreate('k', producer),
    h.cache.getOrCreate('k', producer)
  ]);
  assert.equal(calls, 1);
  for (const r of results) assert.equal(r.value.movies[0].id, 7);
});

test('errors are not cached', async () => {
  const h = harness();
  let calls = 0;
  const producer = async () => {
    calls += 1;
    if (calls === 1) throw new Error('HTTP 500');
    return page([3]);
  };
  await assert.rejects(() => h.cache.getOrCreate('k', producer), /HTTP 500/);
  const ok = await h.cache.getOrCreate('k', producer);
  assert.equal(ok.status, 'MISS');
  assert.equal(ok.value.movies[0].id, 3);
  assert.equal(calls, 2);
});

test('maxEntries evicts the least recently used entry', async () => {
  const h = harness({ maxEntries: 2 });
  await h.cache.getOrCreate('a', async () => page([1]));
  h.advance(1);
  await h.cache.getOrCreate('b', async () => page([2]));
  h.advance(1);
  // Touch `a` so `b` becomes the least recently used entry.
  assert.equal((await h.cache.getOrCreate('a', async () => page([1]))).status, 'HIT');
  await h.cache.getOrCreate('c', async () => page([3]));
  assert.equal(h.cache.size(), 2);
  assert.equal((await h.cache.getOrCreate('b', async () => page([2]))).status, 'MISS');
});

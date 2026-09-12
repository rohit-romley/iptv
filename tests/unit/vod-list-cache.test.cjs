const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createVodListCache,
  vodListKey,
  DEFAULT_VOD_LIST_TTL_MS,
  DEFAULT_VOD_LIST_STALE_TTL_MS
} = require('../../services/vod-list-cache.js');

/** Let queued microtasks / resolved promises settle. */
function flush() {
  return new Promise((resolve) => setImmediate(resolve));
}

function harness(overrides = {}) {
  let current = 5_000_000;
  const logged = [];
  const logger = { error: (...args) => logged.push(args.join(' ')), log: () => {} };
  const cache = createVodListCache({ now: () => current, logger, ...overrides });
  return { cache, logged, advance: (ms) => { current += ms; } };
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

test('default stale TTL is 30 minutes', () => {
  assert.equal(DEFAULT_VOD_LIST_STALE_TTL_MS, 30 * 60 * 1000);
});

test('entries older than staleTtlMs are a MISS that waits for the producer', async () => {
  const h = harness();
  let calls = 0;
  const producer = async () => { calls += 1; return page([1]); };
  await h.cache.getOrCreate('k', producer);
  h.advance(DEFAULT_VOD_LIST_STALE_TTL_MS + 1);
  const res = await h.cache.getOrCreate('k', producer);
  assert.equal(res.status, 'MISS');
  assert.equal(calls, 2);
});

test('SWR: entry past ttlMs but within staleTtlMs is served immediately as STALE and refreshed in the background', async () => {
  const h = harness();
  let calls = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const producer = async () => {
    calls += 1;
    if (calls === 1) return page([1]);
    await gate;
    return page([2]);
  };
  await h.cache.getOrCreate('k', producer);
  h.advance(DEFAULT_VOD_LIST_TTL_MS + 1);

  const stale = await h.cache.getOrCreate('k', producer);
  assert.equal(stale.status, 'STALE');
  assert.equal(stale.value.movies[0].id, 1, 'stale value is the old page');
  assert.equal(calls, 2, 'background refresh started');

  // A second request while the refresh is pending is still STALE and dedupes the producer.
  const again = await h.cache.getOrCreate('k', producer);
  assert.equal(again.status, 'STALE');
  assert.equal(calls, 2);

  release();
  await flush();
  const fresh = await h.cache.getOrCreate('k', producer);
  assert.equal(fresh.status, 'HIT');
  assert.equal(fresh.value.movies[0].id, 2, 'refreshed value replaces the stale one');
  assert.equal(calls, 2);
});

test('SWR: stale values are copies (mutation does not poison the cached entry)', async () => {
  const h = harness();
  const producer = async () => page([1, 2]);
  await h.cache.getOrCreate('k', producer);
  h.advance(DEFAULT_VOD_LIST_TTL_MS + 1);
  const stale = await h.cache.getOrCreate('k', async () => new Promise(() => {}));
  assert.equal(stale.status, 'STALE');
  stale.value.movies = [];
  const again = await h.cache.getOrCreate('k', async () => new Promise(() => {}));
  assert.equal(again.value.movies.length, 2);
});

test('SWR: a failed background refresh is swallowed and keeps the stale entry', async () => {
  const h = harness();
  let calls = 0;
  const producer = async () => {
    calls += 1;
    if (calls === 1) return page([1]);
    throw new Error('portal 500');
  };
  await h.cache.getOrCreate('k', producer);
  h.advance(DEFAULT_VOD_LIST_TTL_MS + 1);
  const stale = await h.cache.getOrCreate('k', producer);
  assert.equal(stale.status, 'STALE');
  await flush();
  assert.equal(calls, 2);
  assert.ok(h.logged.some((l) => l.includes('background refresh failed for k') && l.includes('portal 500')));
  // Still stale (not evicted, not a MISS) and a new refresh is attempted.
  const again = await h.cache.getOrCreate('k', producer);
  assert.equal(again.status, 'STALE');
  assert.equal(again.value.movies[0].id, 1);
  await flush();
  assert.equal(calls, 3);
  assert.equal(h.cache.size(), 1);
});

test('SWR: a stale read does not throw when a background refresh rejects (no unhandled rejection)', async () => {
  const h = harness();
  let calls = 0;
  const producer = async () => {
    calls += 1;
    if (calls === 1) return page([1]);
    throw new Error('boom');
  };
  await h.cache.getOrCreate('k', producer);
  h.advance(DEFAULT_VOD_LIST_TTL_MS + 1);
  await assert.doesNotReject(() => h.cache.getOrCreate('k', producer));
  await flush();
});

test('refresh(): forces the producer even when the entry is fresh and returns the new value', async () => {
  const h = harness();
  let calls = 0;
  const producer = async () => { calls += 1; return page([calls]); };
  await h.cache.getOrCreate('k', producer);
  assert.equal(calls, 1);
  const refreshed = await h.cache.refresh('k', producer);
  assert.equal(calls, 2);
  assert.equal(refreshed.movies[0].id, 2);
  const hit = await h.cache.getOrCreate('k', producer);
  assert.equal(hit.status, 'HIT');
  assert.equal(hit.value.movies[0].id, 2);
  assert.equal(calls, 2);
});

test('refresh(): dedupes with an in-flight producer for the same key', async () => {
  const h = harness();
  let calls = 0;
  const producer = async () => { calls += 1; await new Promise((r) => setTimeout(r, 5)); return page([9]); };
  const [a, b] = await Promise.all([
    h.cache.getOrCreate('k', producer),
    h.cache.refresh('k', producer)
  ]);
  assert.equal(calls, 1);
  assert.equal(a.value.movies[0].id, 9);
  assert.equal(b.movies[0].id, 9);
});

test('refresh(): rejects on producer failure and keeps the existing entry', async () => {
  const h = harness();
  await h.cache.getOrCreate('k', async () => page([1]));
  await assert.rejects(() => h.cache.refresh('k', async () => { throw new Error('HTTP 500'); }), /HTTP 500/);
  const hit = await h.cache.getOrCreate('k', async () => page([2]));
  assert.equal(hit.status, 'HIT');
  assert.equal(hit.value.movies[0].id, 1);
});

test('refresh(): the returned value is a copy', async () => {
  const h = harness();
  const refreshed = await h.cache.refresh('k', async () => page([1]));
  refreshed.movies = [];
  const hit = await h.cache.getOrCreate('k', async () => page([2]));
  assert.equal(hit.value.movies.length, 1);
});

test('peek(): null for unknown keys, { cachedAt, ageMs, fresh } otherwise', async () => {
  const h = harness();
  assert.equal(h.cache.peek('k'), null);
  await h.cache.getOrCreate('k', async () => page([1]));
  h.advance(1000);
  assert.deepEqual(h.cache.peek('k'), { cachedAt: 5_000_000, ageMs: 1000, fresh: true });
  h.advance(DEFAULT_VOD_LIST_TTL_MS);
  const stale = h.cache.peek('k');
  assert.equal(stale.fresh, false);
  assert.equal(stale.ageMs, DEFAULT_VOD_LIST_TTL_MS + 1000);
  h.advance(DEFAULT_VOD_LIST_STALE_TTL_MS);
  assert.equal(h.cache.peek('k'), null, 'entries past staleTtlMs are gone');
});

test('peek() does not touch LRU recency', async () => {
  const h = harness({ maxEntries: 2 });
  await h.cache.getOrCreate('a', async () => page([1]));
  h.advance(1);
  await h.cache.getOrCreate('b', async () => page([2]));
  h.advance(1);
  h.cache.peek('a');
  await h.cache.getOrCreate('c', async () => page([3]));
  assert.equal(h.cache.peek('a'), null, 'a was still the least recently used');
  assert.ok(h.cache.peek('b'));
});

test('invalidate() and clear() drop entries', async () => {
  const h = harness();
  await h.cache.getOrCreate('a', async () => page([1]));
  await h.cache.getOrCreate('b', async () => page([2]));
  h.cache.invalidate('a');
  assert.equal(h.cache.peek('a'), null);
  assert.equal(h.cache.size(), 1);
  h.cache.clear();
  assert.equal(h.cache.size(), 0);
});

test('custom ttlMs/staleTtlMs are honoured', async () => {
  const h = harness({ ttlMs: 100, staleTtlMs: 200 });
  let calls = 0;
  const producer = async () => { calls += 1; return page([calls]); };
  await h.cache.getOrCreate('k', producer);
  h.advance(50);
  assert.equal((await h.cache.getOrCreate('k', producer)).status, 'HIT');
  h.advance(100);
  const stale = await h.cache.getOrCreate('k', producer);
  assert.equal(stale.status, 'STALE');
  await flush();
  // Background refresh re-stamped the entry at t=150 → fresh again.
  assert.equal((await h.cache.getOrCreate('k', producer)).status, 'HIT');
  h.advance(250);
  assert.equal((await h.cache.getOrCreate('k', producer)).status, 'MISS');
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

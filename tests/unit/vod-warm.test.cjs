const test = require('node:test');
const assert = require('node:assert/strict');

const { startVodCacheWarmer } = require('../../services/vod-warm.js');
const { createVodListCache, vodListKey } = require('../../services/vod-list-cache.js');
const { isAdultCategory, isCamCategory } = require('../../services/catalog-lang.js');

const CATEGORIES = [
  { id: '*', title: 'All' },
  { id: '5', title: 'ENGLISH | LATEST MOVIES 4K UHD' },
  { id: '73', title: 'ADULT | GENERAL' },
  { id: '131', title: 'ENGLISH | CAM' },
  { id: '33', title: 'HINDI | WEB SERIES' }
];

function fakeTimers() {
  const timers = new Map();
  let nextId = 1;
  return {
    setTimeoutFn: (fn, ms) => {
      const id = nextId++;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimeoutFn: (id) => { timers.delete(id); },
    pending: () => [...timers.values()].map((t) => t.ms),
    /** Fire the oldest pending timer (returns its callback's promise). */
    async fireNext() {
      const [id, timer] = timers.entries().next().value;
      timers.delete(id);
      return timer.fn();
    },
    size: () => timers.size
  };
}

function quietLogger() {
  const lines = [];
  return {
    lines,
    log: (...args) => lines.push(args.join(' ')),
    warn: (...args) => lines.push(args.join(' ')),
    error: (...args) => lines.push(args.join(' '))
  };
}

function harness(overrides = {}) {
  const calls = [];
  const timers = fakeTimers();
  const logger = quietLogger();
  const deps = {
    getCategories: async () => { calls.push('categories'); return CATEGORIES; },
    getMostWatched: async () => { calls.push('most-watched'); return { movies: [] }; },
    getVodList: async (categoryId, page, sortby) => { calls.push(`list:${categoryId}:${page}:${sortby}`); return { movies: [] }; },
    isSkippedCategory: (category) => isAdultCategory(category.title) || isCamCategory(category.title),
    logger,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
    ...overrides
  };
  const warmer = startVodCacheWarmer(deps);
  return { warmer, calls, timers, logger };
}

test('runOnce: categories → most watched → every non-skipped category page 1 by added, sequentially', async () => {
  const { warmer, calls } = harness();
  const result = await warmer.runOnce();
  assert.deepEqual(calls, [
    'categories',
    'most-watched',
    'list:5:1:added',
    'list:33:1:added'
  ]);
  assert.equal(result.warmed, 2);
  assert.equal(result.failed, 0);
  assert.equal(typeof result.ms, 'number');
  warmer.stop();
});

test('runOnce prefers the forced refreshVodList / refreshMostWatched deps over the cached getters', async () => {
  const { warmer, calls } = harness({
    refreshMostWatched: async () => { calls.push('refresh-most-watched'); return { movies: [] }; },
    refreshVodList: async (categoryId, page, sortby) => { calls.push(`refresh:${categoryId}:${page}:${sortby}`); return { movies: [] }; }
  });
  const result = await warmer.runOnce();
  assert.deepEqual(calls, [
    'categories',
    'refresh-most-watched',
    'refresh:5:1:added',
    'refresh:33:1:added'
  ], 'cached getVodList/getMostWatched are never called when forced deps exist');
  assert.equal(result.warmed, 2);
  assert.equal(result.failed, 0);
  warmer.stop();
});

test('runOnce counts forced-refresh failures and keeps going', async () => {
  const { warmer, calls, logger } = harness({
    refreshMostWatched: async () => { calls.push('refresh-most-watched'); throw new Error('mw down'); },
    refreshVodList: async (categoryId) => {
      calls.push(`refresh:${categoryId}`);
      if (categoryId === '33') throw new Error('portal 502');
      return { movies: [] };
    }
  });
  const result = await warmer.runOnce();
  assert.deepEqual(calls, ['categories', 'refresh-most-watched', 'refresh:5', 'refresh:33']);
  assert.equal(result.warmed, 1);
  assert.equal(result.failed, 2);
  assert.ok(logger.lines.some((l) => l.includes('mw down')));
  assert.ok(logger.lines.some((l) => l.includes('portal 502')));
  assert.ok(logger.lines.some((l) => /\[VOD WARM\] warmed 1 categories in \d+ ms \(2 failed\)/.test(l)));
  warmer.stop();
});

test('startVodCacheWarmer throws when neither refreshVodList nor getVodList is provided', () => {
  const timers = fakeTimers();
  assert.throws(() => startVodCacheWarmer({
    getCategories: async () => CATEGORIES,
    getMostWatched: async () => ({}),
    isSkippedCategory: () => false,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn
  }), /refreshVodList or getVodList/);
});

test('a real SWR cache stays fresh across warm runs (second run refetches instead of HITting)', async () => {
  let current = 1_000_000;
  const cache = createVodListCache({ now: () => current, logger: { error() {}, log() {} } });
  let portalCalls = 0;
  const fetchPage = async () => { portalCalls += 1; return { movies: [{ id: portalCalls }] }; };
  const { warmer } = harness({
    refreshMostWatched: () => cache.refresh(vodListKey('*', 1, 'top', ''), fetchPage),
    refreshVodList: (categoryId, page, sortby) => cache.refresh(vodListKey(categoryId, page, sortby, ''), fetchPage)
  });
  await warmer.runOnce();
  assert.equal(portalCalls, 3);
  current += 240_000; // next tick, entries still fresh (ttl 5 min)
  await warmer.runOnce();
  assert.equal(portalCalls, 6, 'forced refresh refetched every page even though they were fresh');
  const peeked = cache.peek(vodListKey('5', 1, 'added', ''));
  assert.equal(peeked.ageMs, 0);
  assert.equal(peeked.fresh, true);
  warmer.stop();
});

test('runOnce isolates per-item failures and counts them', async () => {
  const { warmer, calls, logger } = harness({
    getVodList: async (categoryId) => {
      calls.push(`list:${categoryId}`);
      if (categoryId === '5') throw new Error('portal 500');
      return { movies: [] };
    }
  });
  const result = await warmer.runOnce();
  assert.deepEqual(calls, ['categories', 'most-watched', 'list:5', 'list:33']);
  assert.equal(result.warmed, 1);
  assert.equal(result.failed, 1);
  assert.ok(logger.lines.some((l) => l.includes('portal 500')));
  assert.ok(logger.lines.some((l) => /\[VOD WARM\] warmed 1 categories in \d+ ms \(1 failed\)/.test(l)));
  warmer.stop();
});

test('runOnce survives a most-watched failure and still warms categories', async () => {
  const { warmer, calls } = harness({
    getMostWatched: async () => { calls.push('most-watched'); throw new Error('boom'); }
  });
  const result = await warmer.runOnce();
  assert.deepEqual(calls, ['categories', 'most-watched', 'list:5:1:added', 'list:33:1:added']);
  assert.equal(result.warmed, 2);
  assert.equal(result.failed, 1);
  warmer.stop();
});

test('runOnce reports a categories failure without throwing', async () => {
  const { warmer } = harness({
    getCategories: async () => { throw new Error('auth down'); }
  });
  const result = await warmer.runOnce();
  assert.equal(result.warmed, 0);
  assert.equal(result.failed, 1);
  warmer.stop();
});

test('schedule: first run after initialDelayMs, then every intervalMs', async () => {
  const { warmer, calls, timers } = harness({ initialDelayMs: 3000, intervalMs: 240000 });
  assert.deepEqual(timers.pending(), [3000]);
  assert.equal(calls.length, 0);
  await timers.fireNext();
  assert.equal(calls.filter((c) => c === 'categories').length, 1);
  assert.deepEqual(timers.pending(), [240000]);
  await timers.fireNext();
  assert.equal(calls.filter((c) => c === 'categories').length, 2);
  assert.deepEqual(timers.pending(), [240000]);
  warmer.stop();
  assert.equal(timers.size(), 0);
});

test('overlapping runs are skipped: a tick during an in-flight run does not start a second one', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { warmer, calls, timers } = harness({
    getCategories: async () => { calls.push('categories'); await gate; return CATEGORIES; }
  });
  const first = timers.fireNext();
  const second = warmer.runOnce();
  assert.equal(calls.filter((c) => c === 'categories').length, 1);
  release();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(calls.filter((c) => c === 'categories').length, 1);
  assert.deepEqual(a, b);
  warmer.stop();
});

test('stop() before the first tick cancels the initial timer and nothing ever runs', () => {
  const { warmer, calls, timers } = harness();
  assert.equal(timers.size(), 1);
  warmer.stop();
  assert.equal(timers.size(), 0);
  assert.deepEqual(calls, []);
});

test('stop() cancels the pending timer and prevents rescheduling after an in-flight run', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { warmer, timers } = harness({
    getCategories: async () => { await gate; return CATEGORIES; }
  });
  const run = timers.fireNext();
  warmer.stop();
  release();
  await run;
  assert.equal(timers.size(), 0);
});

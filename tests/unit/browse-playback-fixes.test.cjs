const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Task B: Browse & playback-flow fixes (B1 route, B2 posters, B3 mini gate, B4 order, B6 dedupe).
// QA D-11 (bottom): play error paths in main.js — no /seasons probe after a
// stream failure on a confident movie; toasts use displayTitle().

const MAIN_JS_PATH = path.resolve(__dirname, '../../src/main.js');

/** Slice `  methodName(...) { ... }` (sync or async) out of the App class source. */
function extractMethod(source, methodName) {
  const asyncStart = source.indexOf('\n  async ' + methodName + '(');
  const syncStart = source.indexOf('\n  ' + methodName + '(');
  const start = asyncStart !== -1 ? asyncStart + 1 : (syncStart !== -1 ? syncStart + 1 : -1);
  if (start === -1) return null;
  const brace = source.indexOf('{', source.indexOf(')', start));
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

test('B1: confident movies play directly, series/maybes probe seasons', async () => {
  const { resolveTitleRoute } = await import('../../src/utils/vod-click.js');

  assert.equal(
    resolveTitleRoute({ id: '1', name: 'M', category_name: 'ENGLISH | LATEST MOVIES' }, {}),
    'play-movie'
  );
  assert.equal(
    resolveTitleRoute({ id: '2', name: 'S', category_name: 'ENGLISH | SERIES' }, {}),
    'probe-seasons'
  );
  assert.equal(resolveTitleRoute({ id: '3', is_series: false }, {}), 'play-movie');
  assert.equal(resolveTitleRoute({ id: '4', is_series: 0 }, {}), 'play-movie');
  assert.equal(resolveTitleRoute({ id: '5', is_series: true }, {}), 'probe-seasons');
  assert.equal(resolveTitleRoute({ id: '6', kind: 'movie' }, {}), 'play-movie');
  assert.equal(resolveTitleRoute({ id: '7', kind: 'series' }, {}), 'probe-seasons');
  // Unknown/other categories must keep the working probe path.
  assert.equal(resolveTitleRoute({ id: '8', name: 'No Cat' }, {}), 'probe-seasons');
  assert.equal(resolveTitleRoute({ id: '9', category_name: 'MYSTERY | PICKS' }, {}), 'probe-seasons');
  assert.equal(resolveTitleRoute(null, {}), 'probe-seasons');

  // Cached probe results win over category hints.
  const cache = {
    knownMovie: new Set(['10']),
    knownSeries: new Set(['11']),
    isKnownMovie: (id) => id === '10',
    isKnownSeries: (id) => id === '11'
  };
  assert.equal(
    resolveTitleRoute({ id: '10', category_name: 'ENGLISH | SERIES' }, cache),
    'play-movie'
  );
  assert.equal(
    resolveTitleRoute({ id: '11', category_name: 'ENGLISH | LATEST MOVIES' }, cache),
    'probe-seasons'
  );
});

test('B2: Continue Watching backfills missing posters and persists them', async () => {
  const { buildContinueWatchingRow } = await import('../../src/services/continue-watching.js');

  const history = [{ id: '777', type: 'vod', name: 'Old Entry' }];
  const inProgress = () => ({ position: 42, duration: 600 });
  const persisted = [];
  const row = buildContinueWatchingRow({
    history,
    getPosition: inProgress,
    resolvePoster: (item) => (String(item.id) === '777'
      ? { screenshot_uri: '/shots/old.jpg', logo: '/shots/old.jpg' }
      : null),
    onPosterResolved: (id, poster) => persisted.push([String(id), poster])
  });

  assert.ok(row);
  assert.equal(row.items[0].screenshot_uri, '/shots/old.jpg');
  assert.deepEqual(persisted, [['777', { screenshot_uri: '/shots/old.jpg', logo: '/shots/old.jpg' }]]);

  // Without a resolver, existing behavior is unchanged (empty poster kept).
  const plain = buildContinueWatchingRow({ history, getPosition: inProgress });
  assert.ok(plain);
  assert.equal(plain.items[0].screenshot_uri, '');
});

test('B3: mini player only on genuine close-time progress', async () => {
  const { shouldShowMiniPlayerAfterClose } = await import('../../src/services/continue-watching.js');

  // Failed playback (currentTime 0) must not pop the mini player via stale saved pos.
  assert.equal(shouldShowMiniPlayerAfterClose({ currentTime: 0, savedPosition: 100 }), false);
  assert.equal(shouldShowMiniPlayerAfterClose({ currentTime: 3, savedPosition: 100 }), false);
  assert.equal(shouldShowMiniPlayerAfterClose({ currentTime: 5, savedPosition: 100 }), false);
  assert.equal(shouldShowMiniPlayerAfterClose({ currentTime: 5.5, savedPosition: 0 }), true);
  assert.equal(shouldShowMiniPlayerAfterClose({ currentTime: 30, savedPosition: null }), true);
  // No live currentTime (no video element) falls back to the saved position.
  assert.equal(shouldShowMiniPlayerAfterClose({ currentTime: null, savedPosition: 100 }), true);
  assert.equal(shouldShowMiniPlayerAfterClose({ currentTime: null, savedPosition: 0 }), false);
  assert.equal(shouldShowMiniPlayerAfterClose({}), false);
});

test('B4: episodes sort E1-first ascending, Next Episode still advances', async () => {
  const { sortEpisodesAscending } = await import('../../src/utils/vod-click.js');
  const { pickNextEpisode, firstEpisode } = await import('../../src/utils/next-episode.js');

  const newestFirst = [8, 7, 6, 5, 4, 3, 2, 1].map((n) => ({ id: `e${n}`, number: n, name: `E${n}` }));
  const sorted = sortEpisodesAscending(newestFirst);
  assert.deepEqual(sorted.map((e) => e.number), [1, 2, 3, 4, 5, 6, 7, 8]);
  // Input untouched.
  assert.equal(newestFirst[0].number, 8);

  // Alternate number fields + stable ties; unnumbered keep order at the end.
  const mixed = [
    { id: 'a', series_number: 3 },
    { id: 'b', episode_num: 1 },
    { id: 'c', number: 2 },
    { id: 'd', name: 'Bonus' }
  ];
  assert.deepEqual(sortEpisodesAscending(mixed).map((e) => e.id), ['b', 'c', 'a', 'd']);

  // Next-episode number-order logic keeps working on the sorted list.
  assert.equal(firstEpisode(sorted).number, 1);
  assert.equal(pickNextEpisode(sorted, 'e1').number, 2);
  assert.equal(pickNextEpisode(sorted, 'e8'), null);
});

test('B6: concurrent rating fetches for one title hit the network once', async () => {  const { ratingService } = await import('../../src/services/rating-service.js');
  const originalFetch = global.fetch;
  let calls = 0;
  global.fetch = async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 20));
    return { ok: true, status: 200, json: async () => ({ rating: '8.1', provider: 'omdb' }) };
  };
  try {
    const [first, second] = await Promise.all([
      ratingService.fetchRating('b6-dedupe', { title: 'Dedupe', category: 'ENGLISH | LATEST MOVIES' }),
      ratingService.fetchRating('b6-dedupe', { title: 'Dedupe', category: 'ENGLISH | LATEST MOVIES' })
    ]);
    assert.equal(calls, 1);
    assert.equal(first.rating, '8.1');
    assert.equal(second.rating, '8.1');

    // A later fetch after settle goes to the network again (in-flight only).
    await ratingService.fetchRating('b6-dedupe', { title: 'Dedupe', category: 'ENGLISH | LATEST MOVIES' });
    assert.equal(calls, 2);
  } finally {
    global.fetch = originalFetch;
  }
});

test('B1 rec gap: slim rec items hydrate from cache before routing', async () => {
  const { hasSeriesKnowledge, hydrateTitleItem, resolveTitleRoute } = await import('../../src/utils/vod-click.js');

  // Slim rec-row record: no series-knowledge fields.
  const slim = { id: 'rb1', name: 'RAGEBAIT', rating: '7.2' };
  assert.equal(hasSeriesKnowledge(slim), false);
  assert.equal(hasSeriesKnowledge({ id: 'x', is_series: '0' }), true);
  assert.equal(hasSeriesKnowledge({ id: 'x', is_series: 0 }), true);
  assert.equal(hasSeriesKnowledge({ id: 'x', kind: 'movie' }), true);
  assert.equal(hasSeriesKnowledge({ id: 'x', category_name: 'ENGLISH | LATEST MOVIES' }), true);
  assert.equal(hasSeriesKnowledge(null), false);

  // Unhydrated slim item falls through to the probe (current safe fallback).
  assert.equal(resolveTitleRoute(slim, {}), 'probe-seasons');

  // Cached full portal record hydrates it: clicked fields win, cache fills gaps.
  const full = {
    id: 'rb1',
    name: 'RAGEBAIT',
    is_series: '0',
    category_name: 'ENGLISH | LATEST MOVIES',
    screenshot_uri: '/shots/rage.jpg'
  };
  const hydrated = hydrateTitleItem(slim, full);
  assert.equal(hydrated.rating, '7.2', 'rec rating from the clicked item wins');
  assert.equal(hydrated.category_name, 'ENGLISH | LATEST MOVIES');
  assert.equal(hydrated.screenshot_uri, '/shots/rage.jpg');
  assert.equal(hasSeriesKnowledge(hydrated), true);
  assert.equal(resolveTitleRoute(hydrated, {}), 'play-movie', 'no /seasons probe for the hydrated movie');

  // Slim series rec still probes (series flow preserved).
  const slimSeries = hydrateTitleItem(
    { id: 's1', name: 'Show' },
    { id: 's1', is_series: true, category_name: 'ENGLISH | SERIES' }
  );
  assert.equal(resolveTitleRoute(slimSeries, {}), 'probe-seasons');

  // Missing/empty cache input returns the item untouched.
  assert.equal(hydrateTitleItem(slim, null), slim);
});

test('B1 rec gap: storage returns the full cached record by id', async () => {
  if (!global.localStorage) {
    const data = new Map();
    global.localStorage = {
      getItem: (key) => (data.has(key) ? data.get(key) : null),
      setItem: (key, value) => data.set(String(key), String(value)),
      removeItem: (key) => data.delete(key),
      clear: () => data.clear()
    };
  }
  if (!global.window) {
    global.window = {
      location: { protocol: 'http:', origin: 'http://127.0.0.1', href: 'http://127.0.0.1/' },
      addEventListener() {}
    };
  }
  if (!global.document) {
    global.document = {
      addEventListener() {},
      createElement() {
        return { canPlayType() { return ''; } };
      }
    };
  }
  const { storageService, STORAGE_KEYS } = await import('../../src/services/storage.js');
  global.localStorage.setItem(STORAGE_KEYS.VOD_MOVIES_CACHE, JSON.stringify({
    '5:added': {
      data: [{ id: 'rb1', name: 'RAGEBAIT', is_series: '0', category_name: 'ENGLISH | LATEST MOVIES' }],
      pagination: null,
      timestamp: Date.now()
    }
  }));

  const found = storageService.findCachedVodMovieById('rb1');
  assert.ok(found);
  assert.equal(found.category_name, 'ENGLISH | LATEST MOVIES');
  assert.equal(storageService.findCachedVodMovieById('missing'), null);
});

// ---------------------------------------------------------------------------
// QA D-11: play error paths
// ---------------------------------------------------------------------------

test('D-11: confident-movie play failure (FALLBACK_EXHAUSTED / MANIFEST_TIMEOUT) toasts without probing /seasons', () => {
  const source = fs.readFileSync(MAIN_JS_PATH, 'utf8');
  assert.match(source, /import \{[^}]*\bisStreamFailure\b[^}]*\} from '\.\/services\/playback-errors\.js'/,
    'isStreamFailure must be imported at the top of main.js');
  const handle = extractMethod(source, 'handleVodItemClick');
  assert.ok(handle, 'handleVodItemClick must exist');

  const branchStart = handle.indexOf("resolveTitleRoute(item, vodState) === 'play-movie'");
  assert.ok(branchStart !== -1, 'B1 direct-play branch must exist');
  const branch = handle.slice(branchStart);
  const catchIdx = branch.indexOf('catch (playError)');
  const guardIdx = branch.indexOf('isStreamFailure(playError)');
  const probeIdx = branch.indexOf('this.loadSeriesSeasons(item)');
  assert.ok(catchIdx !== -1 && guardIdx > catchIdx, 'the play catch must check isStreamFailure(playError)');
  assert.ok(probeIdx > guardIdx, 'the stream-failure guard must run before the /seasons probe');
  const guard = branch.slice(guardIdx, probeIdx);
  assert.match(guard, /this\.showError\(this\.playbackFailureMessage\(item\)\)/, 'guard toasts the human message');
  assert.match(guard, /return;/, 'guard returns before the probe');
  assert.match(guard, /logger\.ui\.error\('Failed to play movie'/, 'raw name stays in the log');

  // The ambiguous path (probe first, then play) is untouched.
  const ambiguous = handle.slice(handle.indexOf('// Try to load seasons'));
  assert.match(ambiguous, /await this\.loadSeriesSeasons\(item\)/);
  assert.match(ambiguous, /await this\.playVod\(item, playOptions\)/);
});

test('D-11: playback toasts use displayTitle() and a human reason, never the raw portal name', () => {
  const source = fs.readFileSync(MAIN_JS_PATH, 'utf8');
  const helper = extractMethod(source, 'playbackFailureMessage');
  assert.ok(helper, 'playbackFailureMessage must exist');
  assert.match(helper, /displayTitle\(item\)/);
  assert.match(helper, /Couldn't play "\$\{[^}]+\}" \(stream unavailable\)/);
  assert.doesNotMatch(helper, /Retry/i, 'no retry UX in the toast');

  for (const name of ['handleVodItemClick', 'playVod', 'playEpisode']) {
    const method = extractMethod(source, name);
    assert.ok(method, `${name} must exist`);
    assert.doesNotMatch(method, /Failed to play "\$\{[^}]*\.name\}/, `${name} must not toast the raw name`);
    assert.doesNotMatch(method, /Failed to load "\$\{[^}]*\.name\}/, `${name} must not toast the raw name`);
    assert.match(method, /this\.showError\(this\.playbackFailureMessage\(/, `${name} toasts via playbackFailureMessage`);
  }
  const handle = extractMethod(source, 'handleVodItemClick');
  assert.match(handle, /Couldn't load "\$\{displayTitle\(item\)/, 'load failures also use the clean title');
});

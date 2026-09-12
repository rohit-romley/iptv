const test = require('node:test');
const assert = require('node:assert/strict');

// Task D: hash router (tab / search / title / player) with history semantics.

const HOME = { tab: 'home', search: null, titleId: null, player: false, categoryId: null };

/**
 * Minimal window stub: a hash-only history that behaves like the browser for
 * pushState / replaceState / back / go and fires popstate + hashchange on
 * traversal (never on push/replace, exactly like real browsers).
 */
function createWindowStub(initialHash = '') {
  const entries = [initialHash];
  let index = 0;
  const listeners = { hashchange: [], popstate: [] };
  const calls = { push: [], replace: [], back: 0, go: [] };

  const win = {
    location: { get hash() { return entries[index]; } },
    history: {
      pushState(_state, _title, url) {
        calls.push.push(url);
        entries.splice(index + 1);
        entries.push(url);
        index += 1;
      },
      replaceState(_state, _title, url) {
        calls.replace.push(url);
        entries[index] = url;
      },
      back() {
        calls.back += 1;
        win.history.go(-1);
      },
      go(delta) {
        calls.go.push(delta);
        const next = index + delta;
        if (next < 0 || next >= entries.length) return;
        index = next;
        win.fireTraversal();
      }
    },
    addEventListener(type, fn) { listeners[type].push(fn); },
    removeEventListener(type, fn) {
      listeners[type] = listeners[type].filter((f) => f !== fn);
    },
    fireTraversal() {
      for (const fn of [...listeners.popstate]) fn({ type: 'popstate' });
      for (const fn of [...listeners.hashchange]) fn({ type: 'hashchange' });
    },
    /** Simulate the user typing a new hash in the address bar. */
    setHashFromUser(hash) {
      entries.splice(index + 1);
      entries.push(hash);
      index += 1;
      win.fireTraversal();
    },
    calls,
    listeners,
    get entries() { return entries.slice(); },
    get index() { return index; }
  };
  return win;
}

function recorder() {
  const events = [];
  return {
    events,
    handlers: {
      onTab: (tab) => events.push(['tab', tab]),
      onTitle: (id) => events.push(['title', id]),
      onPlayer: (on) => events.push(['player', on]),
      onSearch: (q) => events.push(['search', q])
    }
  };
}

test('TABS lists the five top-level tabs in nav order', async () => {
  const { TABS } = await import('../../src/ui/router.js');
  assert.deepEqual(TABS, ['home', 'movies', 'series', 'my-list', 'live']);
});

test('parseRoute: grammar from the brief', async () => {
  const { parseRoute } = await import('../../src/ui/router.js');
  assert.deepEqual(parseRoute('#/movies'), { tab: 'movies', search: null, titleId: null, player: false, categoryId: null });
  assert.deepEqual(parseRoute('#/search/rea%20cher'), { tab: 'home', search: 'rea cher', titleId: null, player: false, categoryId: null });
  assert.deepEqual(parseRoute('#/series?title=100611'), { tab: 'series', search: null, titleId: '100611', player: false, categoryId: null });
  assert.deepEqual(parseRoute('#/home?title=1&play=1'), { tab: 'home', search: null, titleId: '1', player: true, categoryId: null });
  assert.deepEqual(parseRoute('#/live?play=1'), { tab: 'live', search: null, titleId: null, player: true, categoryId: null });
  assert.deepEqual(parseRoute('#/my-list'), { tab: 'my-list', search: null, titleId: null, player: false, categoryId: null });
  assert.deepEqual(parseRoute(''), HOME);
  assert.deepEqual(parseRoute('#'), HOME);
  assert.deepEqual(parseRoute('#/'), HOME);
  assert.deepEqual(parseRoute('#/nonsense'), HOME);
  assert.deepEqual(parseRoute(null), HOME);
  // Tolerant of a missing leading slash and of a search with a title.
  assert.deepEqual(parseRoute('#movies'), { tab: 'movies', search: null, titleId: null, player: false, categoryId: null });
  assert.deepEqual(parseRoute('#/search/foo?title=9'), { tab: 'home', search: 'foo', titleId: '9', player: false, categoryId: null });
  // Empty search term is not a search.
  assert.deepEqual(parseRoute('#/search/'), HOME);
  // Malformed percent-encoding does not throw.
  assert.equal(parseRoute('#/search/%E0%A4%A').search, '%E0%A4%A');
  // play without "1" is not the player.
  assert.equal(parseRoute('#/home?title=1&play=0').player, false);
});

test('buildHash <-> parseRoute round-trips', async () => {
  const { parseRoute, buildHash } = await import('../../src/ui/router.js');
  assert.equal(buildHash({ tab: 'movies' }), '#/movies');
  assert.equal(buildHash({}), '#/home');
  assert.equal(buildHash({ tab: 'bogus' }), '#/home');
  assert.equal(buildHash({ tab: 'home', search: 'rea cher' }), '#/search/rea%20cher');
  assert.equal(buildHash({ tab: 'series', titleId: '100611' }), '#/series?title=100611');
  assert.equal(buildHash({ tab: 'home', titleId: 1, player: true, categoryId: null }), '#/home?title=1&play=1');
  assert.equal(buildHash({ tab: 'live', player: true, categoryId: null }), '#/live?play=1');
  const routes = [
    { tab: 'home', search: null, titleId: null, player: false, categoryId: null },
    { tab: 'movies', search: null, titleId: '42', player: false, categoryId: null },
    { tab: 'series', search: null, titleId: '7', player: true, categoryId: null },
    { tab: 'live', search: null, titleId: null, player: true, categoryId: null },
    { tab: 'home', search: 'star trek: strange & new', titleId: null, player: false, categoryId: null },
    { tab: 'home', search: 'foo', titleId: '9', player: false, categoryId: null }
  ];
  for (const route of routes) {
    assert.deepEqual(parseRoute(buildHash(route)), route, JSON.stringify(route));
  }
});

test('start() fires the tab callback once (plus only the non-default parts of a deep link)', async () => {
  const { createRouter } = await import('../../src/ui/router.js');

  const plain = recorder();
  const win = createWindowStub('');
  const router = createRouter({ windowRef: win, ...plain.handlers });
  router.start();
  assert.deepEqual(plain.events, [['tab', 'home']]);
  assert.deepEqual(router.current(), HOME);
  assert.equal(win.listeners.hashchange.length, 1);
  assert.equal(win.listeners.popstate.length, 1);

  const deep = recorder();
  const win2 = createWindowStub('#/series?title=100611&play=1');
  const router2 = createRouter({ windowRef: win2, ...deep.handlers });
  router2.start();
  assert.deepEqual(deep.events, [['tab', 'series'], ['title', '100611'], ['player', true]]);

  const search = recorder();
  const win3 = createWindowStub('#/search/rea%20cher');
  createRouter({ windowRef: win3, ...search.handlers }).start();
  assert.deepEqual(search.events, [['tab', 'home'], ['search', 'rea cher']]);

  // start() is idempotent: a second call neither re-fires nor double-binds.
  router.start();
  assert.deepEqual(plain.events, [['tab', 'home']]);
  assert.equal(win.listeners.hashchange.length, 1);
});

test('set*/open*/enter* update the URL without echoing callbacks; Back fires only the changed parts', async () => {
  const { createRouter } = await import('../../src/ui/router.js');
  const rec = recorder();
  const win = createWindowStub('');
  const router = createRouter({ windowRef: win, ...rec.handlers });
  router.start();
  rec.events.length = 0;

  router.setTab('movies');
  router.setTab('movies'); // same-state call is a no-op
  assert.equal(win.location.hash, '#/movies');
  router.openTitle(42);
  router.openTitle('42');
  assert.equal(win.location.hash, '#/movies?title=42');
  router.enterPlayer();
  router.enterPlayer();
  assert.equal(win.location.hash, '#/movies?title=42&play=1');
  assert.deepEqual(win.calls.push, ['#/movies', '#/movies?title=42', '#/movies?title=42&play=1']);
  assert.deepEqual(rec.events, [], 'app-initiated changes never echo back');
  assert.deepEqual(router.current(), { tab: 'movies', search: null, titleId: '42', player: true, categoryId: null });
  // Re-opening the title that is already playing is ignored (callers exitPlayer first).
  router.openTitle(42);
  assert.equal(win.calls.push.length, 3);

  // Browser Back: player closes, nothing else fires.
  win.history.back();
  assert.deepEqual(rec.events, [['player', false]]);
  assert.equal(router.current().player, false);

  // Back again: title closes.
  win.history.back();
  assert.deepEqual(rec.events, [['player', false], ['title', null]]);

  // Back again: tab changes to home.
  win.history.back();
  assert.deepEqual(rec.events, [['player', false], ['title', null], ['tab', 'home']]);

  // Forward: tab only.
  win.history.go(1);
  assert.deepEqual(rec.events.at(-1), ['tab', 'movies']);
});

test('user-typed hash with several changes fires callbacks in tab, search, title, player order', async () => {
  const { createRouter } = await import('../../src/ui/router.js');
  const rec = recorder();
  const win = createWindowStub('#/home');
  const router = createRouter({ windowRef: win, ...rec.handlers });
  router.start();
  rec.events.length = 0;

  win.setHashFromUser('#/series?title=5&play=1');
  assert.deepEqual(rec.events, [['tab', 'series'], ['title', '5'], ['player', true]]);
  rec.events.length = 0;

  win.setHashFromUser('#/search/foo');
  assert.deepEqual(rec.events, [['tab', 'home'], ['search', 'foo'], ['title', null], ['player', false]]);
  rec.events.length = 0;

  // Unchanged hash re-fired by the browser (hashchange + popstate for one traversal) is a no-op.
  win.fireTraversal();
  assert.deepEqual(rec.events, []);
  assert.deepEqual(router.current(), { tab: 'home', search: 'foo', titleId: null, player: false, categoryId: null });
});

test('closeTitle / exitPlayer call history.back only when that part is in state and was pushed by the router', async () => {
  const { createRouter } = await import('../../src/ui/router.js');
  const rec = recorder();
  const win = createWindowStub('#/home');
  const router = createRouter({ windowRef: win, ...rec.handlers });
  router.start();
  rec.events.length = 0;

  router.closeTitle();
  router.exitPlayer();
  assert.equal(win.calls.back, 0, 'no title / player in state → no-op');

  router.openTitle('7');
  router.enterPlayer();
  router.exitPlayer();
  assert.equal(win.calls.back, 1);
  assert.equal(win.location.hash, '#/home?title=7');
  assert.deepEqual(rec.events, [], 'the router-initiated Back does not echo onPlayer(false)');
  assert.equal(router.current().player, false);

  router.exitPlayer();
  assert.equal(win.calls.back, 1, 'second exitPlayer is a no-op');

  router.closeTitle();
  assert.equal(win.calls.back, 2);
  assert.equal(win.location.hash, '#/home');
  assert.deepEqual(rec.events, []);
  assert.equal(router.current().titleId, null);

  // closeTitle while the player is still open pops both entries.
  router.openTitle('8');
  router.enterPlayer();
  router.closeTitle();
  assert.equal(win.location.hash, '#/home');
  assert.deepEqual(router.current(), HOME);
  assert.deepEqual(rec.events, []);
});

test('cold deep link: closeTitle / exitPlayer replace the URL instead of leaving the app', async () => {
  const { createRouter } = await import('../../src/ui/router.js');
  const rec = recorder();
  const win = createWindowStub('#/movies?title=100611&play=1');
  const router = createRouter({ windowRef: win, ...rec.handlers });
  router.start();
  rec.events.length = 0;

  router.exitPlayer();
  assert.equal(win.calls.back, 0, 'nothing to go back to');
  assert.equal(win.location.hash, '#/movies?title=100611');
  assert.deepEqual(win.calls.replace, ['#/movies?title=100611']);

  router.closeTitle();
  assert.equal(win.calls.back, 0);
  assert.equal(win.location.hash, '#/movies');
  assert.deepEqual(rec.events, []);
  assert.deepEqual(router.current(), { tab: 'movies', search: null, titleId: null, player: false, categoryId: null });
  assert.equal(win.entries.length, 1, 'no history entries were added');
});

test('re-entrancy guard: set*/close* called from inside a callback are ignored', async () => {
  const { createRouter } = await import('../../src/ui/router.js');
  const win = createWindowStub('#/home');
  let router;
  const events = [];
  router = createRouter({
    windowRef: win,
    onTab: (tab) => {
      events.push(['tab', tab]);
      router.setTab('live'); // app echo — must not navigate
    },
    onTitle: (id) => {
      events.push(['title', id]);
      router.closeTitle(); // modal.close → onClose → router.closeTitle() pattern
    },
    onPlayer: (on) => {
      events.push(['player', on]);
      router.exitPlayer();
    },
    onSearch: (q) => events.push(['search', q])
  });
  router.start();
  assert.equal(win.location.hash, '#/home', 'setTab inside onTab did nothing');
  events.length = 0;

  router.openTitle('3');
  router.enterPlayer();
  win.history.back(); // user Back → onPlayer(false) → exitPlayer() must not back() again
  assert.deepEqual(events, [['player', false]]);
  assert.equal(win.calls.back, 1);
  assert.equal(win.location.hash, '#/home?title=3');

  win.history.back(); // user Back → onTitle(null) → closeTitle() must not back() again
  assert.deepEqual(events, [['player', false], ['title', null]]);
  assert.equal(win.calls.back, 2);
  assert.equal(win.location.hash, '#/home');
});

test('setSearch: first keystroke pushes, typing replaces, clearing returns to the previous tab', async () => {
  const { createRouter } = await import('../../src/ui/router.js');
  const rec = recorder();
  const win = createWindowStub('#/series');
  const router = createRouter({ windowRef: win, ...rec.handlers });
  router.start();
  rec.events.length = 0;

  router.setSearch('r');
  assert.equal(win.location.hash, '#/search/r');
  assert.equal(win.calls.push.length, 1);
  router.setSearch('re');
  router.setSearch('rea cher');
  assert.equal(win.location.hash, '#/search/rea%20cher');
  assert.equal(win.calls.push.length, 1, 'typing does not spam history');
  assert.equal(win.calls.replace.length, 2);
  assert.deepEqual(rec.events, []);
  assert.deepEqual(router.current(), { tab: 'home', search: 'rea cher', titleId: null, player: false, categoryId: null });

  router.setSearch(null);
  assert.equal(win.location.hash, '#/series', 'closing search restores the tab the user was on');
  assert.equal(win.calls.back, 1);
  assert.deepEqual(rec.events, []);
  assert.deepEqual(router.current(), { tab: 'series', search: null, titleId: null, player: false, categoryId: null });

  router.setSearch('   ');
  assert.equal(win.calls.push.length, 1, 'blank query is treated as no search');

  // Browser Back out of a search fires onSearch(null) and the tab.
  router.setSearch('x');
  win.history.back();
  assert.deepEqual(rec.events, [['tab', 'series'], ['search', null]]);
});

test('setSearch(null) on a cold search deep link replaces with #/home', async () => {
  const { createRouter } = await import('../../src/ui/router.js');
  const rec = recorder();
  const win = createWindowStub('#/search/foo');
  const router = createRouter({ windowRef: win, ...rec.handlers });
  router.start();
  router.setSearch('');
  assert.equal(win.calls.back, 0);
  assert.equal(win.location.hash, '#/home');
});

test('setTab drops title / player / search and openTitle drops an open player', async () => {
  const { createRouter } = await import('../../src/ui/router.js');
  const rec = recorder();
  const win = createWindowStub('#/home');
  const router = createRouter({ windowRef: win, ...rec.handlers });
  router.start();

  router.openTitle('1');
  router.enterPlayer();
  router.setTab('my-list');
  assert.equal(win.location.hash, '#/my-list');
  assert.deepEqual(router.current(), { tab: 'my-list', search: null, titleId: null, player: false, categoryId: null });

  router.setSearch('q');
  router.setTab('live');
  assert.equal(win.location.hash, '#/live');

  router.openTitle('2');
  router.enterPlayer();
  router.openTitle('3'); // More Like This while playing → new title, player closed
  assert.equal(win.location.hash, '#/live?title=3');
  router.setTab('bogus');
  assert.equal(win.location.hash, '#/home');
  router.openTitle(null);
  assert.equal(win.location.hash, '#/home');
});

// Fix round 1 (review-D Important): nested title / player entries.

test('closeTitle on a title opened over another title unwinds to the title-less entry (no onTitle echo)', async () => {
  const { createRouter } = await import('../../src/ui/router.js');
  const rec = recorder();
  const win = createWindowStub('#/home');
  const router = createRouter({ windowRef: win, ...rec.handlers });
  router.start();
  rec.events.length = 0;

  router.setTab('movies');
  router.openTitle('2');
  router.openTitle('3'); // More Like This from inside the modal
  assert.equal(win.location.hash, '#/movies?title=3');
  router.closeTitle();
  assert.equal(win.location.hash, '#/movies', 'lands on the entry without a title');
  assert.deepEqual(win.calls.go, [-2]);
  assert.equal(win.entries.length, 4, 'the skipped title entry is still in browser history (forward)');
  assert.deepEqual(rec.events, [], 'the previous title must not reopen');
  assert.deepEqual(router.current(), { tab: 'movies', search: null, titleId: null, player: false, categoryId: null });

  // The unwound entries are gone from the router's point of view: Back leaves the tab.
  win.history.back();
  assert.deepEqual(rec.events, [['tab', 'home']]);
});

test('closeTitle after title → player → another title unwinds past the player entry (no onPlayer(true))', async () => {
  const { createRouter } = await import('../../src/ui/router.js');
  const rec = recorder();
  const win = createWindowStub('#/movies');
  const router = createRouter({ windowRef: win, ...rec.handlers });
  router.start();
  rec.events.length = 0;

  router.openTitle('2');
  router.enterPlayer();
  router.openTitle('3');
  assert.equal(win.location.hash, '#/movies?title=3');
  router.closeTitle();
  assert.equal(win.location.hash, '#/movies');
  assert.deepEqual(win.calls.go, [-3]);
  assert.deepEqual(rec.events, [], 'closing a modal must never start a stream');
  assert.deepEqual(router.current(), { tab: 'movies', search: null, titleId: null, player: false, categoryId: null });
  assert.equal(win.calls.replace.length, 0);
});

test('exitPlayer after title → player → title → player pops only the top player entry', async () => {
  const { createRouter } = await import('../../src/ui/router.js');
  const rec = recorder();
  const win = createWindowStub('#/home');
  const router = createRouter({ windowRef: win, ...rec.handlers });
  router.start();
  rec.events.length = 0;

  router.openTitle('2');
  router.enterPlayer();
  router.openTitle('3');
  router.enterPlayer();
  router.exitPlayer();
  assert.equal(win.location.hash, '#/home?title=3');
  assert.equal(win.calls.back, 1);
  assert.deepEqual(rec.events, []);
  router.closeTitle();
  assert.equal(win.location.hash, '#/home');
  assert.deepEqual(win.calls.go, [-1, -3]);
  assert.deepEqual(rec.events, []);
});

test('setSearch(null) after a title was open unwinds past the title entry (no onTitle echo)', async () => {
  const { createRouter } = await import('../../src/ui/router.js');
  const rec = recorder();
  const win = createWindowStub('#/movies');
  const router = createRouter({ windowRef: win, ...rec.handlers });
  router.start();
  rec.events.length = 0;

  router.openTitle('9');
  router.setSearch('a');
  assert.equal(win.location.hash, '#/search/a');
  router.setSearch(null);
  assert.equal(win.location.hash, '#/movies', 'returns to the tab the user searched from');
  assert.deepEqual(win.calls.go, [-2]);
  assert.deepEqual(rec.events, []);
  assert.deepEqual(router.current(), { tab: 'movies', search: null, titleId: null, player: false, categoryId: null });
});

test('closeTitle on a title opened over a cold title deep link replaces instead of leaving the app', async () => {
  const { createRouter } = await import('../../src/ui/router.js');
  const rec = recorder();
  const win = createWindowStub('#/movies?title=5');
  const router = createRouter({ windowRef: win, ...rec.handlers });
  router.start();
  rec.events.length = 0;

  router.openTitle('6');
  router.closeTitle();
  assert.equal(win.calls.back, 0);
  assert.deepEqual(win.calls.go, []);
  assert.deepEqual(win.calls.replace, ['#/movies']);
  assert.equal(win.location.hash, '#/movies');
  assert.deepEqual(rec.events, []);
  assert.equal(win.entries.length, 2, 'only the one entry the router pushed exists');
});

test('Forward into a router-pushed title entry is tracked, so closeTitle pops it instead of replacing', async () => {
  const { createRouter } = await import('../../src/ui/router.js');
  const rec = recorder();
  const win = createWindowStub('#/home');
  const router = createRouter({ windowRef: win, ...rec.handlers });
  router.start();
  rec.events.length = 0;

  router.openTitle('4');
  win.history.back(); // user Back closes the modal
  assert.deepEqual(rec.events, [['title', null]]);
  win.history.go(1); // user Forward reopens it
  assert.deepEqual(rec.events, [['title', null], ['title', '4']]);
  rec.events.length = 0;

  router.closeTitle();
  assert.equal(win.calls.back, 2, 'popped, not replaced');
  assert.equal(win.calls.replace.length, 0);
  assert.equal(win.location.hash, '#/home');
  assert.deepEqual(rec.events, []);
});

test('a hash typed by the user resets the router-owned history; closeTitle then replaces', async () => {
  const { createRouter } = await import('../../src/ui/router.js');
  const rec = recorder();
  const win = createWindowStub('#/home');
  const router = createRouter({ windowRef: win, ...rec.handlers });
  router.start();
  router.openTitle('1');
  rec.events.length = 0;

  win.setHashFromUser('#/series?title=8');
  assert.deepEqual(rec.events, [['tab', 'series'], ['title', '8']]);
  rec.events.length = 0;
  router.closeTitle();
  assert.deepEqual(win.calls.replace, ['#/series']);
  assert.equal(win.location.hash, '#/series');
  assert.deepEqual(rec.events, []);
});

test('a throwing callback does not skip the remaining callbacks of the same traversal', async (t) => {
  const { createRouter } = await import('../../src/ui/router.js');
  const errors = t.mock.method(console, 'error', () => {});
  const events = [];
  const win = createWindowStub('#/home');
  const router = createRouter({
    windowRef: win,
    onTab: (tab) => events.push(['tab', tab]),
    onTitle: () => { throw new Error('boom'); },
    onPlayer: (on) => events.push(['player', on]),
    onSearch: (q) => events.push(['search', q])
  });
  router.start();
  events.length = 0;

  win.setHashFromUser('#/series?title=5&play=1');
  assert.deepEqual(events, [['tab', 'series'], ['player', true]]);
  assert.equal(errors.mock.callCount(), 1);
  assert.deepEqual(router.current(), { tab: 'series', search: null, titleId: '5', player: true, categoryId: null });

  // The suppress flag is released: the app can navigate again.
  router.setTab('home');
  assert.equal(win.location.hash, '#/home');

  // start() on a deep link is protected the same way.
  const win2 = createWindowStub('#/movies?title=1&play=1');
  const events2 = [];
  createRouter({
    windowRef: win2,
    onTab: () => { throw new Error('boom'); },
    onTitle: (id) => events2.push(['title', id]),
    onPlayer: (on) => events2.push(['player', on])
  }).start();
  assert.deepEqual(events2, [['title', '1'], ['player', true]]);
  assert.equal(errors.mock.callCount(), 2);
});

// QA D-3: category grid route (#/category/<id>).

const CATEGORY_5 = { tab: null, search: null, titleId: null, player: false, categoryId: '5' };

function categoryRecorder() {
  const rec = recorder();
  rec.handlers.onCategory = (id) => rec.events.push(['category', id]);
  return rec;
}

test('parseRoute / buildHash: #/category/<id> carries categoryId with a null tab and combines with ?title / &play', async () => {
  const { parseRoute, buildHash } = await import('../../src/ui/router.js');
  assert.deepEqual(parseRoute('#/category/5'), CATEGORY_5);
  assert.deepEqual(parseRoute('#/category/5?title=9&play=1'), { ...CATEGORY_5, titleId: '9', player: true });
  assert.deepEqual(parseRoute('#/category/a%2Fb'), { ...CATEGORY_5, categoryId: 'a/b' });
  // An empty id is not a category route.
  assert.deepEqual(parseRoute('#/category/'), HOME);
  assert.deepEqual(parseRoute('#/category'), HOME);

  assert.equal(buildHash({ categoryId: '5' }), '#/category/5');
  assert.equal(buildHash({ categoryId: 5, titleId: 9, player: true }), '#/category/5?title=9&play=1');
  assert.equal(buildHash({ tab: 'series', categoryId: '5' }), '#/category/5', 'category wins over the tab');
  assert.equal(buildHash({ search: 'foo', categoryId: '5' }), '#/search/foo', 'search wins over the category');
  for (const route of [CATEGORY_5, { ...CATEGORY_5, titleId: '9', player: true }]) {
    assert.deepEqual(parseRoute(buildHash(route)), route, JSON.stringify(route));
  }
});

test('setCategory pushes #/category/<id> silently; Back fires onTab + onCategory(null); Forward fires onCategory(id)', async () => {
  const { createRouter } = await import('../../src/ui/router.js');
  const rec = categoryRecorder();
  const win = createWindowStub('#/series');
  const router = createRouter({ windowRef: win, ...rec.handlers });
  router.start();
  rec.events.length = 0;

  router.setCategory('5');
  router.setCategory(5); // same-state call is a no-op
  assert.equal(win.location.hash, '#/category/5');
  assert.deepEqual(win.calls.push, ['#/category/5']);
  assert.deepEqual(rec.events, [], 'app-initiated changes never echo back');
  assert.deepEqual(router.current(), CATEGORY_5);

  // A title opens over the grid and keeps the category in the URL.
  router.openTitle('9');
  assert.equal(win.location.hash, '#/category/5?title=9');
  router.closeTitle();
  assert.equal(win.location.hash, '#/category/5');
  assert.deepEqual(rec.events, []);

  // Browser Back: the tab view returns. onTab carries the tab, onCategory(null) follows.
  win.history.back();
  assert.deepEqual(rec.events, [['tab', 'series'], ['category', null]]);
  assert.deepEqual(router.current(), { tab: 'series', search: null, titleId: null, player: false, categoryId: null });

  // Forward: only the category fires (the tab is null on a category route).
  win.history.go(1);
  assert.deepEqual(rec.events.slice(2), [['category', '5']]);
  assert.deepEqual(router.current(), CATEGORY_5);

  // Category → category (typed hash or See all from a grid): onCategory only.
  rec.events.length = 0;
  router.setCategory('6');
  assert.equal(win.location.hash, '#/category/6');
  win.history.back();
  assert.deepEqual(rec.events, [['category', '5']]);

  // setTab leaves the grid and clears the category.
  router.setTab('movies');
  assert.equal(win.location.hash, '#/movies');
  assert.deepEqual(router.current(), { tab: 'movies', search: null, titleId: null, player: false, categoryId: null });
});

test('start() on a cold #/category/<id> deep link fires onCategory instead of onTab', async () => {
  const { createRouter } = await import('../../src/ui/router.js');
  const rec = categoryRecorder();
  const win = createWindowStub('#/category/12?title=3');
  createRouter({ windowRef: win, ...rec.handlers }).start();
  assert.deepEqual(rec.events, [['category', '12'], ['title', '3']]);
});

test('exitCategory unwinds to the previous tab entry when the router pushed the grid, else replaces', async () => {
  const { createRouter } = await import('../../src/ui/router.js');
  const rec = categoryRecorder();
  const win = createWindowStub('#/home');
  const router = createRouter({ windowRef: win, ...rec.handlers });
  router.start();
  rec.events.length = 0;

  router.setTab('series');
  router.setCategory('5');
  router.openTitle('9'); // title over the grid; leaving the grid drops it too
  router.exitCategory('series');
  assert.equal(win.location.hash, '#/series', 'history.back()-style unwind to our own entry');
  assert.deepEqual(win.calls.go, [-2]);
  assert.equal(win.calls.replace.length, 0);
  assert.deepEqual(rec.events, [], 'the app already rendered the tab; no echo');
  assert.deepEqual(router.current(), { tab: 'series', search: null, titleId: null, player: false, categoryId: null });

  // Not on a category: no-op.
  router.exitCategory('series');
  assert.deepEqual(win.calls.go, [-2]);

  // Cold deep link: nothing below → replaceState to the requested tab.
  const win2 = createWindowStub('#/category/7');
  const router2 = createRouter({ windowRef: win2, ...categoryRecorder().handlers });
  router2.start();
  router2.exitCategory('home');
  assert.equal(win2.calls.back, 0);
  assert.deepEqual(win2.calls.replace, ['#/home']);
  assert.equal(win2.location.hash, '#/home');
  assert.deepEqual(router2.current(), HOME);

  // The tab the user was on before the grid is what a bogus tab falls back from.
  const win3 = createWindowStub('#/category/7');
  const router3 = createRouter({ windowRef: win3, ...categoryRecorder().handlers });
  router3.start();
  router3.exitCategory('bogus');
  assert.equal(win3.location.hash, '#/home');
});

test('search over a grid returns to the grid when closed; setSearch clears the category in the URL', async () => {
  const { createRouter } = await import('../../src/ui/router.js');
  const rec = categoryRecorder();
  const win = createWindowStub('#/home');
  const router = createRouter({ windowRef: win, ...rec.handlers });
  router.start();
  rec.events.length = 0;

  router.setCategory('5');
  router.setSearch('foo');
  assert.equal(win.location.hash, '#/search/foo');
  assert.equal(router.current().categoryId, null);
  router.setSearch(null);
  assert.equal(win.location.hash, '#/category/5', 'closing the search lands back on the grid');
  assert.deepEqual(router.current(), CATEGORY_5);
  assert.deepEqual(rec.events, []);
});

test('re-entrancy guard covers setCategory / exitCategory', async () => {
  const { createRouter } = await import('../../src/ui/router.js');
  const win = createWindowStub('#/home');
  let router;
  const events = [];
  router = createRouter({
    windowRef: win,
    onTab: (tab) => events.push(['tab', tab]),
    onCategory: (id) => {
      events.push(['category', id]);
      router.setCategory('99'); // app echo — must not navigate
      router.exitCategory('home');
    }
  });
  router.start();
  events.length = 0;
  win.setHashFromUser('#/category/5');
  assert.deepEqual(events, [['category', '5']]);
  assert.equal(win.location.hash, '#/category/5');
  assert.equal(win.calls.push.length, 0);
  assert.equal(win.calls.replace.length, 0);
});

test('stop() removes the window listeners', async () => {
  const { createRouter } = await import('../../src/ui/router.js');
  const rec = recorder();
  const win = createWindowStub('#/home');
  const router = createRouter({ windowRef: win, ...rec.handlers });
  router.start();
  router.stop();
  assert.equal(win.listeners.hashchange.length, 0);
  assert.equal(win.listeners.popstate.length, 0);
  win.setHashFromUser('#/movies');
  assert.deepEqual(rec.events, [['tab', 'home']]);
});

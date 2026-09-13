const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// QA Wave 4 (Agent M): main.js integration fixes —
//   D-7 deep-link title resolution (no "Loading…" placeholder saved to My List),
//   D-1 clean player / next-up titles from the TMDB season-meta cache,
//   D-3 #/category/<id> route for the category grid,
//   D-5 recent searches recorded when a result is opened,
//   D-6 My List removal Undo + empty-state CTA.
// Source-level assertions read main.js as text (no jsdom); behavioural checks
// evaluate extracted methods against hand-rolled stubs or import the modules.

const ROOT = path.resolve(__dirname, '../..');
const MAIN_JS = path.join(ROOT, 'src/main.js');
const INDEX_HTML = path.join(ROOT, 'index.html');
const COMPONENTS_CSS = path.join(ROOT, 'src/styles/components.css');

const read = (file) => fs.readFileSync(file, 'utf8');

function installBrowserStubs() {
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
      location: { protocol: 'http:', origin: 'http://127.0.0.1', href: 'http://127.0.0.1/', pathname: '/', search: '' },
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
  if (!global.navigator) {
    global.navigator = { userAgent: 'Mozilla/5.0 (Macintosh) Chrome/128' };
  }
}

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

const main = read(MAIN_JS);
const method = (name) => {
  const body = extractMethod(main, name);
  assert.ok(body, `${name}() must exist in main.js`);
  return body;
};

/**
 * Compile an extracted (synchronous, non-async) App method into a callable
 * whose free identifiers come from `scope`. `this` is supplied by the caller.
 */
function compileMethod(name, scope) {
  const body = method(name).replace(/^\s*(async\s+)?/, '');
  const keys = Object.keys(scope);
  // eslint-disable-next-line no-new-func
  const factory = new Function(...keys, `return function ${body};`);
  return factory(...keys.map((key) => scope[key]));
}

// ---------------------------------------------------------------------------
// D-7 — deep link title resolution.
// ---------------------------------------------------------------------------

test('D-7 api.fetchVodItem hits /api/vod/item/:id and resolves the item, null on 404 / network error / empty id', async () => {
  installBrowserStubs();
  const { apiService } = await import('../../src/services/api.js');
  const calls = [];
  apiService.request = (url) => {
    calls.push(url);
    if (url.endsWith('/404')) {
      return Promise.resolve({ ok: false, status: 404, statusText: 'Not Found', json: async () => ({ found: false }) });
    }
    if (url.endsWith('/boom')) return Promise.reject(new Error('network down'));
    if (url.endsWith('/nofound')) {
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ found: false, item: null }) });
    }
    return Promise.resolve({
      ok: true,
      status: 200,
      json: async () => ({ found: true, item: { id: '277427', name: 'Reacher (English)', year: '2022', kind: 'series' } })
    });
  };

  const item = await apiService.fetchVodItem('277427');
  assert.deepEqual(item, { id: '277427', name: 'Reacher (English)', year: '2022', kind: 'series' });
  assert.equal(calls[0], '/api/vod/item/277427');

  assert.equal(await apiService.fetchVodItem('404'), null);
  assert.equal(await apiService.fetchVodItem('boom'), null);
  assert.equal(await apiService.fetchVodItem('nofound'), null);
  assert.equal(await apiService.fetchVodItem(''), null);
  assert.equal(await apiService.fetchVodItem(null), null);
  assert.equal(calls.length, 4, 'empty ids never hit the network');

  // Ids are URL-encoded.
  await apiService.fetchVodItem('a/b');
  assert.equal(calls.at(-1), '/api/vod/item/a%2Fb');
});

test('D-7 openTitleById resolves locally, then via fetchVodItem, and only then opens an empty-name __unresolved placeholder', () => {
  const open = method('openTitleById');
  assert.match(open, /^\s*async openTitleById\(/, 'must be async so the portal lookup can be awaited');
  // Synchronous local chain is kept.
  assert.match(open, /this\.resolveVodItem\(key\)/);
  assert.match(open, /vodState\.findCachedMovieById\(key\)/);
  assert.match(open, /storageService\.findCachedVodMovieById\(key\)/);
  assert.match(open, /storageService\.getMyList\(\)/);
  // Remote fallback.
  assert.match(open, /await apiService\.fetchVodItem\(key\)/);
  // Race guard: token + route title id.
  assert.match(open, /this\.openTitleRequestId \+= 1/);
  assert.match(open, /if \(token !== this\.openTitleRequestId\) return/);
  assert.match(open, /this\.isRouteTitle\(key\)/);
  // Placeholder: empty name, flagged; never "Loading…".
  assert.match(open, /\{ id: key, name: '', __unresolved: true \}/);
  assert.doesNotMatch(open, /Loading…/);
  assert.match(open, /this\.openDetailOverlay\(\{ \.\.\.(item|remote|resolved)[^}]*type: 'vod' \}, 'vod'\)/);
  assert.match(main, /this\.openTitleRequestId = 0;/, 'token initialised in the constructor');

  const isRoute = method('isRouteTitle');
  assert.match(isRoute, /this\.router\.current\(\)\.titleId/);
});

test('D-7 isRouteTitle: true without a router, else only when the URL still carries that title', () => {
  const isRouteTitle = compileMethod('isRouteTitle', {});
  assert.equal(isRouteTitle.call({ router: null }, '5'), true);
  assert.equal(isRouteTitle.call({ router: { current: () => ({ titleId: '5' }) } }, '5'), true);
  assert.equal(isRouteTitle.call({ router: { current: () => ({ titleId: 5 }) } }, '5'), true);
  assert.equal(isRouteTitle.call({ router: { current: () => ({ titleId: '6' }) } }, '5'), false, 'user opened another title');
  assert.equal(isRouteTitle.call({ router: { current: () => ({ titleId: null }) } }, '5'), false, 'user closed the sheet');
});

test('D-7 resolvedItemForStorage never yields an empty / "Loading…" / __unresolved record; resolves via the caches', () => {
  const cached = { id: '9', name: 'Reacher (English)', screenshot_uri: '/p.jpg', year: '2022' };
  const scope = {
    vodState: { findCachedMovieById: (id) => (String(id) === '9' ? cached : null) },
    storageService: {
      findCachedVodMovieById: (id) => (String(id) === '10' ? { id: '10', name: 'From Storage' } : null),
      getMyList: () => [{ id: '11', type: 'vod', name: 'From My List' }]
    },
    hydrateTitleItem: (item, full) => ({ ...full, ...item })
  };
  const resolve = compileMethod('resolvedItemForStorage', scope);
  const self = { resolveVodItem: () => null };

  // A complete item passes through untouched.
  const full = { id: '1', name: 'Dune (English)', year: '2021' };
  assert.equal(resolve.call(self, full), full);

  // Placeholders resolve via the caches; the cached name wins over the empty one.
  const fromVod = resolve.call(self, { id: '9', name: '', __unresolved: true, type: 'vod' });
  assert.equal(fromVod.name, 'Reacher (English)');
  assert.equal(fromVod.screenshot_uri, '/p.jpg');
  assert.equal(fromVod.__unresolved, undefined, 'the flag is dropped once resolved');
  assert.equal(resolve.call(self, { id: '10', name: 'Loading…' }).name, 'From Storage');
  assert.equal(resolve.call(self, { id: '11', name: '' }).name, 'From My List');

  // On-screen records win (resolveVodItem is first in the chain).
  const onScreen = { id: '9', name: 'On Screen' };
  assert.equal(resolve.call({ resolveVodItem: () => onScreen }, { id: '9', name: '' }).name, 'On Screen');

  // Nothing resolvable → null (callers skip the write).
  assert.equal(resolve.call(self, { id: '99', name: 'Loading…' }), null);
  assert.equal(resolve.call(self, { id: '99', name: '   ' }), null);
  assert.equal(resolve.call(self, { id: '1', name: 'Fine', __unresolved: true }), null, 'flag alone blocks the write');
  assert.equal(resolve.call(self, null), null);
  assert.equal(resolve.call(self, { name: 'No id' }), null);
});

test('D-7 My List / watched / playback-catalog writes go through resolvedItemForStorage', () => {
  const list = method('toggleMyList');
  assert.match(list, /const stored = this\.resolvedItemForStorage\(item\)/);
  assert.match(list, /if \(!stored\)[\s\S]*return false/, 'unresolved titles are never added');
  assert.match(list, /storageService\.addToMyList\(\{\s*id: stored\.id,[\s\S]*name: stored\.name/);
  const watched = method('toggleWatched');
  assert.match(watched, /this\.resolvedItemForStorage\(item\)/);
  assert.match(watched, /this\.recordWatchHistory\(stored, type/);
  const playVod = method('playVod');
  assert.match(playVod, /const catalogItem = this\.resolvedItemForStorage\(movie\);\s*if \(catalogItem\) storageService\.rememberPlaybackCatalog\(catalogItem\)/);
  const playEpisode = method('playEpisode');
  assert.match(playEpisode, /const catalogSeries = this\.resolvedItemForStorage\(series\);\s*if \(catalogSeries\) \{\s*storageService\.rememberPlaybackCatalog\(\{\s*\.\.\.catalogSeries,/);
});

// ---------------------------------------------------------------------------
// D-1 — player title and next-up card.
// ---------------------------------------------------------------------------

test('D-1 season-meta cache feeds the episode chrome title and the next-up card', () => {
  assert.match(main, /this\.seasonMetaCache = \{\};/);
  const key = method('seasonMetaKey');
  assert.match(key, /season_number/);
  const name = method('tmdbEpisodeName');
  assert.match(name, /this\.seasonMetaCache\[/);
  const ensure = method('ensureSeasonMeta');
  assert.match(ensure, /apiService\.fetchSeasonMeta\(series\.id, seasonNumber, \{/);
  assert.match(ensure, /title: series\.name/);
  const title = method('episodePlayerTitle');
  assert.match(title, /formatPlayerTitle\(\{\s*series,\s*season,\s*episode,\s*episodeName: this\.tmdbEpisodeName\(series, season, episode\)\s*\}\)/);

  const play = method('playEpisode');
  assert.match(play, /this\.setPlayerChromeTitle\(this\.episodePlayerTitle\(series, season, episode\)\)/);
  assert.match(play, /void this\.refreshEpisodeChromeTitle\(series, season, episode\)/, 'TMDB name arrives later → re-set the title');
  const refresh = method('refreshEpisodeChromeTitle');
  assert.match(refresh, /await this\.ensureSeasonMeta\(series, season\)/);
  assert.match(refresh, /this\.isEpisodePlaying\(episode\)/, 'only while the same episode is still playing');
  assert.match(refresh, /this\.setPlayerChromeTitle\(this\.episodePlayerTitle\(series, season, episode\)\)/);

  const nextUp = method('nextEpisodeDisplayName');
  assert.match(nextUp, /episodeName: this\.tmdbEpisodeName\(target\.series, target\.season, target\.episode\)/);
  assert.doesNotMatch(nextUp, /`Episode \$\{/, 'no hand-rolled Episode N fallback (formatPlayerTitle owns it)');

  // Live channels keep the raw channel name.
  assert.match(method('playChannel'), /this\.setPlayerChromeTitle\(channel\.name \|\| ''\)/);
  // Movies still go through the formatter (which now strips tags).
  assert.match(method('playVod'), /this\.setPlayerChromeTitle\(formatPlayerTitle\(\{ movie \}\)\)/);
});

test('D-1 tmdbEpisodeName looks the episode number up in the cached season meta', () => {
  const seasonMetaKey = compileMethod('seasonMetaKey', {});
  const tmdbEpisodeName = compileMethod('tmdbEpisodeName', {});
  const self = {
    seasonMetaKey,
    seasonMetaCache: {
      '277427:1': { episodes: [{ number: 4, name: 'In a Tree' }, { number: '5', name: 'No Apologies' }] },
      '277427:2': null
    }
  };
  const series = { id: 277427, name: 'Reacher (English)' };
  assert.equal(seasonMetaKey.call(self, series, { season_number: 1 }), '277427:1');
  assert.equal(seasonMetaKey.call(self, series, { id: 'x' }), null, 'no season number → no key');
  assert.equal(seasonMetaKey.call(self, null, { season_number: 1 }), null);

  assert.equal(tmdbEpisodeName.call(self, series, { season_number: 1 }, { number: 4 }), 'In a Tree');
  assert.equal(tmdbEpisodeName.call(self, series, { season_number: '1' }, { episode_id: '5' }), 'No Apologies');
  assert.equal(tmdbEpisodeName.call(self, series, { season_number: 1 }, { number: 6 }), '', 'unknown episode');
  assert.equal(tmdbEpisodeName.call(self, series, { season_number: 2 }, { number: 1 }), '', 'season meta not found');
  assert.equal(tmdbEpisodeName.call(self, series, { season_number: 3 }, { number: 1 }), '', 'season not fetched yet');
  assert.equal(tmdbEpisodeName.call(self, series, { season_number: 1 }, null), '');
});

test('D-1 end-to-end: cached TMDB name yields Netflix-style chrome and next-up titles', async () => {
  const { formatPlayerTitle } = await import('../../src/utils/player-title.js');
  const seasonMetaKey = compileMethod('seasonMetaKey', {});
  const tmdbEpisodeName = compileMethod('tmdbEpisodeName', {});
  const episodePlayerTitle = compileMethod('episodePlayerTitle', { formatPlayerTitle });
  const nextEpisodeDisplayName = compileMethod('nextEpisodeDisplayName', { formatPlayerTitle });
  const self = {
    seasonMetaKey,
    tmdbEpisodeName,
    seasonMetaCache: { '277427:1': { episodes: [{ number: 4, name: 'In a Tree' }, { number: 5, name: 'No Apologies' }] } }
  };
  const series = { id: '277427', name: 'Reacher (Hindi)' };
  const season = { id: '900', season_number: 1, name: 'Season 1' };
  assert.equal(episodePlayerTitle.call(self, series, season, { id: 'e4', number: 4, name: 'Episode 4' }), 'Reacher · S1:E4 In a Tree');
  // No cache → portal name.
  assert.equal(episodePlayerTitle.call({ ...self, seasonMetaCache: {} }, series, season, { id: 'e4', number: 4, name: 'Episode 4' }), 'Reacher · S1:E4 Episode 4');
  // Next-up card.
  assert.equal(nextEpisodeDisplayName.call(self, { series, season, episode: { id: 'e5', number: 5, name: 'Episode 5' } }), 'S1:E5 No Apologies');
  assert.equal(nextEpisodeDisplayName.call(self, { series, season: { name: 'Season 2', season_number: 2 }, episode: null }), 'Season 2 · Episode 1');
  assert.equal(nextEpisodeDisplayName.call(self, null), '');
});

// ---------------------------------------------------------------------------
// D-3 — category grid route.
// ---------------------------------------------------------------------------

test('D-3 category grids push #/category/<id>; the router opens them on Back/Forward/deep link', () => {
  const setup = method('setupRouter');
  assert.match(setup, /onCategory: \(id\) => this\.applyRouteCategory\(id\)/);
  const click = method('handleCategoryClick');
  assert.match(click, /this\.router\?\.setCategory\(category\.id\)/);
  const apply = method('applyRouteCategory');
  assert.match(apply, /this\.openCategoryById\(id\)/);
  assert.match(apply, /this\.vodBrowseLayout === 'grid'/, 'onCategory(null) returns to the tab only when a grid is still showing');
  const open = method('openCategoryById');
  assert.match(open, /store\.getState\(\)\.vodCategories/);
  assert.match(open, /store\.subscribe\(\['vodCategories'\]/, 'waits for categories on a cold deep link');
  assert.match(open, /this\.pendingCategoryRouteId/);
  assert.match(open, /this\.handleCategoryClick\(category\)/);
  assert.match(open, /this\.applyRouteTab\('home'\)/, 'unknown id falls back to Home');
});

test('D-3 grid ← Back renders the tab and unwinds the URL via history.back when the router pushed the grid', () => {
  const grid = method('renderContentGrid');
  assert.match(grid, /id="grid-back-btn"/);
  assert.match(grid, /this\.handleCategoryTab\(this\.currentBrowseFilter \|\| 'all'\)/);
  assert.match(grid, /this\.router\?\.exitCategory\(this\.currentRouteTab\(\)\)/);
  // Scroll: tab switches still start at the top; the grid opens at the top.
  assert.match(method('handleCategoryTab'), /this\.scrollToTop\(\)[\s\S]*loadVodHomeRows\(/);
  assert.match(method('handleCategoryClick'), /this\.scrollToTop\(\)/);
});

test('D-3 applyRouteCategory: null closes a grid via the tab; ids open the grid', () => {
  const applyRouteCategory = compileMethod('applyRouteCategory', {});
  const calls = [];
  const self = {
    vodBrowseLayout: 'grid',
    currentBrowseFilter: 'series',
    currentRouteTab: () => 'series',
    openCategoryById: (id) => calls.push(['open', id]),
    applyRouteTab: (tab) => calls.push(['tab', tab])
  };
  applyRouteCategory.call(self, '5');
  assert.deepEqual(calls, [['open', '5']]);
  applyRouteCategory.call(self, null);
  assert.deepEqual(calls, [['open', '5'], ['tab', 'series']]);
  // Rows already showing (onTab ran first): nothing to do.
  applyRouteCategory.call({ ...self, vodBrowseLayout: 'rows' }, null);
  assert.equal(calls.length, 2);
  // Back out of a search / title over the same grid: it is still on screen.
  applyRouteCategory.call({ ...self, currentGridCategoryId: '5' }, '5');
  assert.equal(calls.length, 2);
  applyRouteCategory.call({ ...self, currentGridCategoryId: '5' }, '6');
  assert.deepEqual(calls.at(-1), ['open', '6']);
  assert.match(method('handleCategoryClick'), /this\.currentGridCategoryId = String\(category\.id\)/);
});

// ---------------------------------------------------------------------------
// D-5 — recent searches.
// ---------------------------------------------------------------------------

test('D-5 opening a result (Enter or click) records the query as a recent search first', () => {
  const keys = method('handleSearchOverlayKeydown');
  assert.match(keys, /pushRecentSearch\(window\.localStorage, this\.searchOverlayQuery\);\s*focused\.click\(\)/);
  const search = method('handleSearchOverlay');
  assert.match(search, /item\.addEventListener\('click', async \(\) => \{[\s\S]*?pushRecentSearch\(window\.localStorage, this\.searchOverlayQuery \|\| query\)/);
});

// ---------------------------------------------------------------------------
// D-6 — My List Undo + empty-state CTA.
// ---------------------------------------------------------------------------

test('D-6 removing from My List offers Undo that restores the exact stored entry (tiles and the modal)', () => {
  const list = method('toggleMyList');
  assert.match(list, /const previous = \(storageService\.getMyList\(\) \|\| \[\]\)\.find\(/);
  assert.match(list, /this\.lastMyListRemoval = toast \? null : \(previous \|\| null\)/, 'remembered only for the modal (toast: false) path');
  assert.match(list, /showToast\('Removed from My List', \{\s*type: 'success',\s*action: this\.myListUndoAction\(previous\)/);
  assert.match(list, /showToast\('Added to My List', \{ type: 'success' \}\)/);
  const undo = method('myListUndoAction');
  assert.match(undo, /label: 'Undo'/);
  assert.match(undo, /storageService\.addToMyList\(previous\)/);
  assert.match(undo, /this\.refreshMyListAfterToggle\(\)/);
  assert.match(undo, /refreshListState\(\)/);
  // The modal's own "Removed from My List" toast (toast: false path) gets the same Undo.
  assert.match(method('setupDetailModal'), /showToast: \(message, options\) => this\.showDetailModalToast\(message, options\)/);
  const modalToast = method('showDetailModalToast');
  assert.match(modalToast, /message === 'Removed from My List' && this\.lastMyListRemoval/);
  assert.match(modalToast, /this\.myListUndoAction\(this\.lastMyListRemoval\)/);
});

test('D-6 myListUndoAction / showDetailModalToast behave: restore entry, decorate only the removal toast', () => {
  const restored = [];
  const toasts = [];
  const scope = {
    storageService: { addToMyList: (entry) => restored.push(entry) },
    showToast: (message, options) => { toasts.push([message, options]); return { dismiss() {} }; }
  };
  const myListUndoAction = compileMethod('myListUndoAction', scope);
  const showDetailModalToast = compileMethod('showDetailModalToast', scope);
  const refreshed = [];
  const self = {
    myListUndoAction,
    lastMyListRemoval: { id: '9', type: 'vod', name: 'Reacher (English)', timestamp: 1 },
    refreshMyListAfterToggle: () => refreshed.push(true),
    detailModal: { isOpen: () => false }
  };

  assert.equal(myListUndoAction.call(self, null), null, 'nothing stored → no Undo button');
  assert.equal(myListUndoAction.call(self, { name: 'no id' }), null);

  showDetailModalToast.call(self, 'Added to My List', { type: 'success' });
  assert.deepEqual(toasts[0], ['Added to My List', { type: 'success' }], 'other toasts pass through untouched');

  showDetailModalToast.call(self, 'Removed from My List', { type: 'success' });
  const [message, options] = toasts[1];
  assert.equal(message, 'Removed from My List');
  assert.equal(options.type, 'success');
  assert.equal(options.action.label, 'Undo');
  assert.equal(self.lastMyListRemoval, null, 'consumed — a later unrelated removal toast cannot reuse it');
  options.action.onClick();
  assert.deepEqual(restored, [{ id: '9', type: 'vod', name: 'Reacher (English)', timestamp: 1 }]);
  assert.equal(refreshed.length, 1);

  // No remembered removal → plain toast.
  showDetailModalToast.call(self, 'Removed from My List', { type: 'success' });
  assert.equal(toasts[2][1].action, undefined);
});

test('D-6 empty My List renders a Browse Home CTA wired to the Home tab', () => {
  const view = method('applyMyListBrowseView');
  assert.match(view, /Your list is empty\. Add titles with \+ to find them here\./);
  assert.match(view, /<button type="button" class="my-list-empty-cta"[^>]*>Browse Home<\/button>/);
  assert.match(view, /\.my-list-empty-cta'\)\?\.addEventListener\('click', \(\) => \{\s*this\.router\?\.setTab\('home'\);\s*this\.handleCategoryTab\('all'\);/);
  const css = read(COMPONENTS_CSS);
  assert.match(css, /\.my-list-empty-cta \{[^}]*cursor: pointer;/);
  assert.match(css, /\.my-list-empty-cta:hover \{/);
  assert.match(css, /\.my-list-empty-cta:focus-visible \{/);
});

// ---------------------------------------------------------------------------
// Netflix QoL wave 3 — main.js + index.html wiring.
// ---------------------------------------------------------------------------

test('QoL: escapeHtml is attribute-safe (quotes as &quot; and &#39;)', () => {
  const body = method('escapeHtml');
  assert.match(body, /&quot;/);
  assert.match(body, /&#39;/);
});

test('QoL: createHoverCard is imported and attached to content rows', () => {
  assert.match(main, /import \{ createHoverCard \} from '\.\/ui\/hover-card\.js'/);
  assert.match(main, /createHoverCard\(/);
  assert.match(main, /has-hover-card/);
  assert.match(main, /delayMs: 400/);
  assert.match(main, /this\.hoverCard\.attach\(this\.elements\.contentRows\)/);
});

test('QoL: LOAD_SUPERSEDED is swallowed and closeVideoOverlay unlocks persist', () => {
  assert.match(main, /LOAD_SUPERSEDED/);
  assert.match(main, /PLAYBACK_ERROR_CODES/);
  const close = method('closeVideoOverlay');
  assert.match(close, /this\.videoPlayer\.destroy\(\)/);
  assert.match(close, /positionPersistLocked = false/);
  assert.match(method('playEpisode'), /LOAD_SUPERSEDED/);
  assert.match(method('playVod'), /LOAD_SUPERSEDED/);
});

test('QoL: handleAppKeydown handles seek-percent, toggle-help, and next-episode', () => {
  const keydown = method('handleAppKeydown');
  assert.match(keydown, /isHelpOpen/);
  assert.match(keydown, /hideHelp\(\)/);
  assert.ok(
    keydown.indexOf('isHelpOpen') < keydown.indexOf('resolveKeyboardShortcut'),
    'help overlay Escape is handled before resolveKeyboardShortcut'
  );
  assert.match(keydown, /case 'seek-percent':/);
  assert.match(keydown, /case 'toggle-help':/);
  assert.match(keydown, /case 'next-episode':/);
});

test('QoL: applyMyListBrowseView hides the hero and paints a wrapping my-list-grid', () => {
  const view = method('applyMyListBrowseView');
  assert.match(view, /hideHero/);
  assert.match(view, /my-list-grid/);
  assert.match(view, /contentCardHtml\(item, 'vod'\)/);
  assert.doesNotMatch(view, /updateHeroBanner/);
});

test('QoL: player chrome gets onSeekBy and setTitleCard from setPlayerChromeTitle', () => {
  assert.match(method('setupVideoTransportControls'), /onSeekBy: \(delta\) => this\.seekOverlayBy\(delta\)/);
  assert.match(method('setPlayerChromeTitle'), /setTitleCard/);
});

test('QoL: M5 category subscribe is stored and cleared when the category route leaves', () => {
  assert.match(main, /this\.pendingCategoryUnsubscribe = null/);
  assert.match(method('openCategoryById'), /pendingCategoryUnsubscribe/);
  const apply = method('applyRouteCategory');
  assert.match(apply, /pendingCategoryRouteId = null/);
  assert.match(apply, /pendingCategoryUnsubscribe/);
});

test('QoL: hero logo is wired from TMDB meta; index.html has no Welcome and SVG search', () => {
  assert.match(main, /heroLogoUrl/);
  assert.match(main, /heroLogo: qs\('#hero-logo'\)/);
  assert.match(method('updateHeroBanner'), /heroLogo/);
  assert.match(method('loadHeroTitleMeta'), /heroLogoUrl\(meta\)/);
  const html = read(INDEX_HTML);
  assert.match(html, /id="hero-logo"/);
  assert.match(html, /id="hero-title"><\/h1>/);
  assert.match(html, /id="hero-description"><\/p>/);
  assert.doesNotMatch(html, />Welcome</);
  assert.doesNotMatch(html, /🔍/);
  assert.match(html, /id="search-toggle-btn"[^>]*>[\s\S]*?<svg/);
  assert.match(html, /aria-label="Search"/);
  assert.doesNotMatch(html, /Explore All/);
  assert.match(main, />See all<\/button>/);
});

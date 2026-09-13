const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Task F2: Netflix shell integration — player chrome, hash router, nav
// dropdown + Live TV tab, channel tiles, grouped search, keyboard additions.
// Source-level assertions read main.js / index.html / CSS the same way the
// other integration suites do; behavioural checks import the pure helpers.

const ROOT = path.resolve(__dirname, '../..');
const MAIN_JS = path.join(ROOT, 'src/main.js');
const INDEX_HTML = path.join(ROOT, 'index.html');
const LAYOUT_CSS = path.join(ROOT, 'src/styles/layout.css');
const VIDEO_CSS = path.join(ROOT, 'src/styles/video.css');
const RESPONSIVE_CSS = path.join(ROOT, 'src/styles/responsive.css');

const read = (file) => fs.readFileSync(file, 'utf8');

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

// ---------------------------------------------------------------------------
// Req 1 — Player chrome (Task B module) owns transport auto-hide, flashes,
// live mode, next-up card and dblclick fullscreen.
// ---------------------------------------------------------------------------

test('F2-1 player chrome is created once with the transport DOM and app callbacks', () => {
  assert.match(main, /import \{ createPlayerChrome \} from '\.\/ui\/player-chrome\.js'/);
  const setup = method('setupVideoTransportControls');
  assert.match(setup, /this\.playerChrome = createPlayerChrome\(\{/);
  for (const key of ['overlay', 'video', 'transport', 'seekInput', 'controlsRow', 'fullscreenButton']) {
    assert.match(setup, new RegExp(`\\b${key}\\b\\s*[:,]`), `createPlayerChrome receives ${key}`);
  }
  assert.match(setup, /onTogglePlay: \(\) => this\.toggleOverlayPlayback\(\)/);
  assert.match(setup, /onToggleFullscreen: \(\) => this\.toggleVideoFullscreen\(\)/);
  assert.match(setup, /onNextEpisode: \(\) => this\.playNextEpisode\(\)/);
  assert.match(setup, /onSeekBy: \(delta\) => this\.seekOverlayBy\(delta\)/);
  assert.match(setup, /formatTime: formatPlaybackTime/);
  // The module owns double-click → fullscreen; main.js must not double-bind it.
  assert.doesNotMatch(setup, /addEventListener\('dblclick'/);
  // Paused state feeds the big centre glyph.
  assert.match(setup, /setPaused\(video\.paused \|\| video\.ended\)/);
});

test('F2-1 open/close keep the chrome in sync (live mode, wake, hide next-up)', () => {
  const open = method('openVideoOverlay');
  assert.match(open, /this\.playerChrome\?\.setLive\(this\.isLivePlayback\(\)\)/);
  assert.match(open, /this\.playerChrome\?\.wake\(\)/);
  assert.match(open, /this\.hideNextUpCountdown\(\)/);
  assert.match(open, /this\.nextUpShownForEpisodeId = null/);
  const sync = method('syncVideoTransport');
  assert.match(sync, /this\.playerChrome\?\.setLive\(isLive\)/);
  const close = method('closeVideoOverlay');
  assert.match(close, /this\.hideNextUpCountdown\(\)/);
});

test('F2-1 mute / skip / play toggles flash the Netflix glyphs', () => {
  const mute = method('toggleOverlayMute');
  assert.match(mute, /flash\('unmute'\)/);
  assert.match(mute, /flash\('mute'\)/);
  const seek = method('seekOverlayBy');
  assert.match(seek, /flash\(delta < 0 \? 'back' : 'forward'\)/);
  const keydown = method('handleAppKeydown');
  assert.match(keydown, /case 'toggle-play':[\s\S]*flash\(video\.paused \? 'play' : 'pause'\)/);
});

// ---------------------------------------------------------------------------
// Req 2 — Next-up countdown during the last seconds of an episode.
// ---------------------------------------------------------------------------

test('F2-2 next-up countdown: episodes only, once per episode, hidden on seek-away', () => {
  assert.match(main, /const NEXT_UP_COUNTDOWN_SECONDS = 10;/);
  assert.match(main, /const NEXT_UP_CREDITS_WINDOW_SECONDS = \d+;/);
  const show = method('maybeShowNextUpCountdown');
  assert.match(show, /current\.type !== 'episode'\) return/);
  assert.match(show, /if \(this\.nextUpShownForEpisodeId === episodeKey\) return/);
  assert.match(show, /this\.resolveNextEpisodeTarget\(\)/);
  assert.match(show, /showNextUpCountdown\(\{[\s\S]*title: this\.nextEpisodeDisplayName\(target\),[\s\S]*seconds: NEXT_UP_COUNTDOWN_SECONDS/);
  const tick = method('syncNextUpCountdown');
  assert.match(tick, /duration - currentTime <= NEXT_UP_CREDITS_WINDOW_SECONDS/);
  const away = method('handleSeekAwayFromCredits');
  assert.match(away, /duration - currentTime > NEXT_UP_CREDITS_WINDOW_SECONDS/);
  assert.match(away, /this\.hideNextUpCountdown\(\);\s*this\.nextUpShownForEpisodeId = null/);
  const ended = method('handleOverlayEnded');
  assert.match(ended, /this\.maybeShowNextUpCountdown\(\)/);
  // Wiring: timeupdate ticks, ended shows, seek bar / skip-back hide.
  const setup = method('setupVideoTransportControls');
  assert.match(setup, /this\.syncNextUpCountdown\(video\)/);
  assert.match(setup, /this\.handleOverlayEnded\(\)/);
  assert.match(setup, /this\.handleSeekAwayFromCredits\(video, time\)/);
  assert.match(method('seekOverlayBy'), /this\.handleSeekAwayFromCredits\(this\.elements\.videoPlayerOverlay, next\)/);
});

// ---------------------------------------------------------------------------
// Req 3 — Hash router (Task D): tabs, ?title=, &play=1, /search/<q>.
// ---------------------------------------------------------------------------

test('F2-3 router is created with all four callbacks and started after the UI is ready', () => {
  assert.match(main, /import \{ createRouter, parseRoute \} from '\.\/ui\/router\.js'/);
  const setup = method('setupRouter');
  assert.match(setup, /this\.router = createRouter\(\{/);
  assert.match(setup, /onTab: \(tab\) => this\.applyRouteTab\(tab\)/);
  assert.match(setup, /onTitle: \(id\)/);
  assert.match(setup, /if \(id\) this\.openTitleById\(id\);\s*else this\.closeDetailOverlay\(\)/);
  assert.match(setup, /onPlayer: \(on\)/);
  assert.match(setup, /this\.closeVideoOverlay\(\{ fromRouter: true \}\)/);
  assert.match(setup, /onSearch: \(query\)/);
  assert.match(setup, /this\.openSearchOverlay\(query\)/);
  assert.match(setup, /this\.closeSearchOverlay\(\{ fromRouter: true \}\)/);
  const init = method('init');
  assert.match(init, /this\.setupRouter\(\);/);
  assert.match(init, /this\.applyInitialRouteFilter\(\);[\s\S]*await this\.loadInitialData\(\)/, 'cold deep link picks the tab before first load');
  assert.match(init, /this\.initializeUI\(\);[\s\S]*this\.router\.start\(\)/, 'router starts after the UI exists');
});

test('F2-3 UI writers push routes; router callbacks never echo back into the URL', () => {
  const detail = method('openDetailOverlay');
  assert.match(detail, /this\.router\?\.openTitle\(full\.id\)/);
  const closed = method('handleDetailModalClosed');
  assert.match(closed, /if \(!this\.detailClosingForPlayback\) \{\s*this\.router\?\.closeTitle\(\);/);
  const open = method('openVideoOverlay');
  assert.match(open, /this\.router\?\.enterPlayer\(\)/);
  const close = method('closeVideoOverlay');
  assert.match(close, /const fromRouter = Boolean\(options && options\.fromRouter\)/);
  assert.match(close, /if \(!fromRouter\) this\.router\?\.exitPlayer\(\)/);
  const search = method('handleSearchOverlay');
  assert.match(search, /this\.router\?\.setSearch\(query \|\| null\)/);
  const closeSearch = method('closeSearchOverlay');
  assert.match(closeSearch, /if \(!fromRouter\) this\.router\?\.setSearch\(null\)/);
  // Tab buttons (top nav + sidebar) write the tab before switching.
  const listeners = method('setupEventListeners');
  assert.match(listeners, /this\.router\?\.setTab\('live'\)/);
  assert.match(listeners, /ROUTE_TAB_BY_BROWSE_FILTER\[category\]/);
});

test('F2-3 title deep links resolve from cache and never block the modal', () => {
  const open = method('openTitleById');
  assert.match(open, /vodState\.findCachedMovieById/);
  assert.match(open, /storageService\.findCachedVodMovieById/);
  // QA D-7: unknown ids are looked up on the portal; the last-resort placeholder
  // has an empty name (the modal fills it from /meta) — never "Loading…".
  assert.match(open, /apiService\.fetchVodItem\(key\)/);
  assert.match(open, /name: '', __unresolved: true/, 'unknown id still opens the sheet, then hydrates');
  assert.doesNotMatch(open, /Loading…/);
  assert.match(open, /this\.openDetailOverlay\(/);
});

test('F2-3 closing the player from a title returns to the title sheet (Netflix)', () => {
  const close = method('closeVideoOverlay');
  assert.match(close, /const returnToTitleId = this\.router \? this\.router\.current\(\)\.titleId : null/);
  assert.match(close, /this\.openTitleById\(returnToTitleId\)/);
  assert.match(close, /maybeShowMiniPlayerAfterClose/);
  // Playing from the sheet closes it silently (URL keeps ?title=).
  for (const name of ['playVodFromDetail', 'playEpisodeFromDetail']) {
    const body = method(name);
    assert.match(body, /this\.detailClosingForPlayback = true;\s*this\.detailModal\?\.close\(\);\s*this\.detailClosingForPlayback = false;/, `${name} closes the sheet without popping ?title=`);
  }
});

test('F2-3 parseRoute round-trips the routes main.js writes', async () => {
  const { parseRoute } = await import('../../src/ui/router.js');
  assert.equal(parseRoute('#/live').tab, 'live');
  const withTitle = parseRoute('#/movies?title=443519');
  assert.equal(withTitle.tab, 'movies');
  assert.equal(String(withTitle.titleId), '443519');
  const playing = parseRoute('#/home?title=1&play=1');
  assert.equal(playing.player, true);
  assert.equal(String(playing.titleId), '1');
  const search = parseRoute('#/search/bbc%20news');
  assert.equal(search.search, 'bbc news');
});

// ---------------------------------------------------------------------------
// Req 4/5 — Nav: solid-on-scroll, Categories dropdown, Live TV tab.
// ---------------------------------------------------------------------------

test('F2-4 index.html has the Live TV tab and the Categories dropdown anchor', () => {
  const html = read(INDEX_HTML);
  assert.match(html, /<button class="top-nav-tab" data-category="live">Live TV<\/button>/);
  assert.match(html, /id="nav-categories-btn"/);
  assert.match(html, /class="top-nav-tab top-nav-categories"/);
  // The anchor is not a tab: listeners select tabs by [data-category].
  assert.match(main, /topNavTabs: qsa\('\.top-nav-tab\[data-category\]'\)/);
  assert.match(main, /navCategoriesBtn: qs\('#nav-categories-btn'\)/);
});

test('F2-4 nav chrome: scroll-solid + dropdown fed from the store, adult/cam hidden', () => {
  assert.match(main, /import \{ initScrollSolidNav, createCategoriesDropdown \} from '\.\/ui\/nav\.js'/);
  const setup = method('setupNavChrome');
  assert.match(setup, /initScrollSolidNav\(/);
  assert.match(setup, /createCategoriesDropdown\(\{/);
  assert.match(setup, /const anchor = this\.elements\.navCategoriesBtn/);
  assert.match(setup, /formatTitle: formatCategoryRowTitle/);
  assert.match(setup, /isHidden: \(category\) => isAdultCategory\([^)]*\) \|\| isCamCategory\(/);
  assert.match(setup, /onSelect: \(category\) => this\.handleCategoryClick\(category\)/);
  assert.match(setup, /store\.subscribe\(\['vodCategories'\]/);
  assert.match(setup, /setCategories\(/);
  // The legacy JS scroll handler is gone; the module toggles `is-solid`.
  assert.equal(extractMethod(main, 'handleScroll'), null, 'handleScroll() removed');
  const css = read(LAYOUT_CSS);
  assert.match(css, /\.top-nav\.is-solid \{\s*background-color: #141414;/);
  assert.doesNotMatch(css, /\.top-nav\.scrolled/);
  assert.match(css, /\.top-nav \{[^}]*background-image: linear-gradient\(180deg, rgba\(0, 0, 0, 0\.7\) 10%, rgba\(0, 0, 0, 0\)\)/);
  assert.doesNotMatch(css, /\.top-nav \{[^}]*backdrop-filter/, 'no blur over the hero (Netflix is a flat gradient)');
});

test('F2-4 desktop hides the hamburger drawer; phones hide the Categories dropdown', () => {
  const layout = read(LAYOUT_CSS);
  assert.match(layout, /@media \(min-width: 769px\) \{\s*#menu-toggle-btn,\s*\.sidebar,\s*\.sidebar-backdrop \{\s*display: none;/);
  // The override must come after `.sidebar { display: flex }` to win.
  assert.ok(layout.lastIndexOf('@media (min-width: 769px)') > layout.indexOf('.sidebar {'));
  const responsive = read(RESPONSIVE_CSS);
  assert.match(responsive, /#nav-categories-btn \{\s*display: none;/);
});

test('F2-5 Live TV is a first-class tab: route, active underline, no hero gap', () => {
  assert.match(main, /const ROUTE_TAB_BY_BROWSE_FILTER = \{[^}]*all: 'home'[^}]*\}/);
  assert.match(main, /const BROWSE_FILTER_BY_ROUTE_TAB = \{/);
  const apply = method('applyRouteTab');
  assert.match(apply, /tab === 'live'/);
  assert.match(apply, /this\.handleTabSwitch\('live'\)/);
  const sync = method('syncTopNavActive');
  assert.match(sync, /classList\.toggle\('active'/);
  const tabSwitch = method('handleTabSwitch');
  assert.match(tabSwitch, /this\.syncTopNavActive\('live'\)/);
  // Sentinel auto-paging survives.
  assert.match(main, /syncLiveLoadMoreSentinel\(/);
  assert.match(main, /syncLiveChannelRows\(/);
  const css = read(LAYOUT_CSS);
  assert.match(css, /\.content-rows\.hero-hidden \{[^}]*padding-top: 1\.5rem;/, '.main already clears the fixed nav; no doubled offset');
});

// ---------------------------------------------------------------------------
// Req 6 — Channel tiles (Task E) inside the existing live rows.
// ---------------------------------------------------------------------------

test('F2-6 live rows render channelTileHtml and keep the delegated data-id click path', () => {
  assert.match(main, /import \{ channelTileHtml \} from '\.\/utils\/live-tiles\.js'/);
  const card = method('contentCardHtml');
  assert.match(card, /if \(type === 'live'\) \{[\s\S]*return channelTileHtml\(item, \{/);
  assert.match(card, /isPlaying: this\.isChannelPlaying\(item\)/);
  assert.match(card, /logoUrl: item\.logo \? imageProxyService\.getProxyUrl\(item\.logo\) : ''/);
  const playing = method('isChannelPlaying');
  assert.match(playing, /currentPlaybackItem/);
  const play = method('playChannel');
  assert.match(play, /id: channel\.id/);
  assert.match(main, /data-row-type="\$\{[^}]*\}"|data-row-type=\$\{|data-row-type="live"/);
});

test('F2-6 a logo hides the initials even against live.css specificity', () => {
  const css = read(LAYOUT_CSS);
  assert.match(css, /\.content-card\.is-channel \.channel-logo \+ \.channel-initials \{\s*display: none;/);
});

// ---------------------------------------------------------------------------
// Req 7 — Grouped search with recent searches and keyboard focus.
// ---------------------------------------------------------------------------

test('F2-7 search ranks → groups → renders Series / Movies / Live TV sections', () => {
  assert.match(main, /from '\.\/utils\/search-results\.js'/);
  const search = method('handleSearchOverlay');
  assert.match(search, /this\.searchOverlayRequestId \+= 1/);
  assert.match(search, /if \(requestId !== this\.searchOverlayRequestId\) return/);
  assert.match(search, /rankSearchResults\(\[\.\.\.vodResults, \.\.\.liveResults\], query\)/);
  assert.match(search, /groupSearchResults\(results, \{ isSeries: \(item\) => this\.isSeriesCategory\(item\) \}\)/);
  assert.match(search, /title: 'Series', items: groups\.series/);
  assert.match(search, /title: 'Movies', items: groups\.movies/);
  assert.match(search, /title: 'Live TV', items: groups\.live/);
  assert.match(search, /class="search-group"/);
  assert.match(search, /class="search-group-title"/);
  assert.match(search, /formatSearchSummary\(/);
  assert.match(search, /No results for “\$\{this\.escapeHtml\(query\)\}”/);
  assert.match(search, /pushRecentSearch\(/);
});

test('F2-7 recent searches render as chips with Clear, and the empty state is a hint', () => {
  const recent = method('renderRecentSearches');
  assert.match(recent, /readRecentSearches\(/);
  assert.match(recent, /search-recent-chip/);
  assert.match(recent, /search-recent-clear/);
  assert.match(recent, /Start typing to search/);
  const click = method('handleSearchResultsClick');
  assert.match(click, /clearRecentSearches\(/);
  assert.match(click, /\.search-recent-chip/);
});

test('F2-7 ArrowUp/ArrowDown/Enter drive a flat focus index across the result grid', () => {
  assert.match(main, /const SEARCH_NAV_KEYS = new Set\(\['ArrowDown', 'ArrowUp', 'Enter'\]\)/);
  const keys = method('handleSearchOverlayKeydown');
  assert.match(keys, /SEARCH_NAV_KEYS\.has\(key\)/);
  assert.match(keys, /event\.key === 'Up' \? 'ArrowUp'/, 'legacy key names (Chrome 56)');
  assert.match(keys, /if \(next < -1\) next = tiles\.length - 1/, 'wraps around, -1 = input');
  assert.match(keys, /this\.searchResultTiles\(\)/);
  assert.match(keys, /this\.setSearchFocus\(tiles,/);
  assert.match(keys, /\.click\(\)/, 'Enter activates the focused tile');
  const focus = method('setSearchFocus');
  assert.match(focus, /classList\.toggle\('is-focused'/);
  assert.match(focus, /scrollIntoView/);
  const css = read(VIDEO_CSS);
  assert.match(css, /\.search-result-item\.is-focused/);
  assert.match(css, /\.search-group\[data-type="live"\] \.search-grid/);
});

test('F2-7 search sits under the detail sheet and the player (z-index)', () => {
  const css = read(VIDEO_CSS);
  const overlay = css.slice(css.indexOf('.search-overlay {'));
  assert.match(overlay.slice(0, overlay.indexOf('}')), /z-index: 900;/);
});

// ---------------------------------------------------------------------------
// Req 8 — Keyboard: ↑/↓ volume, K/J/L, search navigation.
// ---------------------------------------------------------------------------

test('F2-8 keyboard additions are wired through the resolver', async () => {
  const shortcuts = await import('../../src/utils/keyboard-shortcuts.js');
  assert.equal(typeof shortcuts.resolveVolumeTarget, 'function');
  assert.equal(shortcuts.VOLUME_STEP, 0.1);
  assert.match(main, /resolveVolumeTarget/);
  const keydown = method('handleAppKeydown');
  assert.match(keydown, /case 'volume-up':\s*case 'volume-down':/);
  assert.match(keydown, /this\.adjustOverlayVolume\(action\.delta\)/);
  assert.match(keydown, /searchOpen && !playerOpen && !detailOpen && !isEscapeKey/);
  const volume = method('adjustOverlayVolume');
  assert.match(volume, /resolveVolumeTarget\(video\.volume, delta, \{ muted \}\)/);
  assert.match(volume, /this\.videoPlayer\.setVolume\(next\)/);
  assert.match(volume, /if \(next > 0 && muted\) \{\s*this\.videoPlayer\.unmute\(\)/);
});

// ---------------------------------------------------------------------------
// Req 9 — Tab scroll positions survive tab switches; See all has Back.
// ---------------------------------------------------------------------------

test('F2-9 tab scroll positions are remembered per route tab and restored after render', () => {
  assert.match(main, /this\.tabScrollPositions = new Map\(\)/);
  const remember = method('rememberTabScroll');
  assert.match(remember, /this\.tabScrollPositions\.set\(key, Math\.max\(0,/);
  assert.match(remember, /DRILL_DOWN_VIEW_MODES\.has\(vodState\.getViewMode\(\)\)\) return/, 'never stores a grid/drill-down offset as the tab offset');
  const take = method('takeTabScroll');
  assert.match(take, /this\.tabScrollPositions\.delete\(tab\)/);
  const apply = method('applyPendingScrollRestore');
  assert.match(apply, /window\.scrollTo\(0, target\)/, 'two-arg scrollTo (Chrome 56)');
  for (const name of ['handleTabSwitch', 'handleCategoryTab']) {
    const body = method(name);
    assert.match(body, /this\.rememberTabScroll\(\)/, `${name} saves the outgoing offset`);
    assert.match(body, /this\.takeTabScroll\(/, `${name} consumes the incoming offset`);
    assert.match(body, /this\.applyPendingScrollRestore\(\)/, `${name} restores after render`);
  }
  const category = method('handleCategoryClick');
  assert.match(category, /this\.rememberTabScroll\(\)/);
  const grid = method('renderContentGrid');
  assert.match(grid, /id="grid-back-btn"/);
  assert.match(grid, /formatCategoryRowTitle\(category\.title\)/);
  assert.match(grid, /this\.handleCategoryTab\(this\.currentBrowseFilter \|\| 'all'\)/);
  // QA D-3: the grid has its own #/category/<id> entry; Back unwinds it.
  assert.match(grid, /this\.router\?\.exitCategory\(/);
});

// ---------------------------------------------------------------------------
// Invariants the brief asked to preserve.
// ---------------------------------------------------------------------------

test('F2 preserved: Escape ordering, subtitle modal on close, body scroll lock restore', () => {
  const keydown = method('handleAppKeydown');
  // Speed-menu Esc is captured by the player chrome module before this handler.
  const order = ['subtitle', 'detailModal', 'searchOverlay', 'fullscreen', 'closeVideoOverlay']
    .map((needle) => keydown.search(new RegExp(needle, 'i')));
  assert.ok(order.every((idx) => idx !== -1), 'all Escape targets present');
  assert.ok(order[0] < order[1], 'subtitle modal before detail modal');
  const close = method('closeVideoOverlay');
  assert.match(close, /subtitle/i);
  assert.match(close, /this\.restoreBodyScrollLock\(\)/);
  const restore = method('restoreBodyScrollLock');
  assert.match(restore, /document\.body\.style\.overflow/);
  assert.match(method('closeSearchOverlay'), /this\.restoreBodyScrollLock\(\)/);
  assert.match(method('handleDetailModalClosed'), /this\.restoreBodyScrollLock\(\)/);
});

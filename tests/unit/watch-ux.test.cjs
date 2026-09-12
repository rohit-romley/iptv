const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const MAIN_JS_PATH = path.resolve(__dirname, '../../src/main.js');
const STORAGE_JS_PATH = path.resolve(__dirname, '../../src/services/storage.js');
const LAYOUT_CSS_PATH = path.resolve(__dirname, '../../src/styles/layout.css');

function read(filePath) {
  return fs.readFileSync(filePath, 'utf8');
}

function extractMethod(source, methodName) {
  const asyncStart = source.indexOf('\n  async ' + methodName + '(');
  const syncStart = source.indexOf('\n  ' + methodName + '(');
  const start = asyncStart !== -1 ? asyncStart + 1 : (syncStart !== -1 ? syncStart + 1 : -1);
  if (start === -1) return null;
  const brace = source.indexOf('{', start);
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

test('Home all-rows prepend Continue Watching from persisted VOD watch history', () => {
  const method = extractMethod(read(MAIN_JS_PATH), 'loadVodHomeRows');
  assert.ok(method, 'loadVodHomeRows must exist');
  assert.match(method, /getWatchHistory\s*\(/);
  assert.match(method, /ENABLE_WATCH_HISTORY/);
  assert.match(method, /buildContinueWatchingRow\s*\(/);
  assert.match(method, /continue-watching/);
  const builder = read(path.resolve(__dirname, '../../src/services/continue-watching.js'));
  assert.match(builder, /Continue Watching/);
  const continueIdx = method.indexOf('continue-watching');
  const myListIdx = method.search(/(movieGroups|model\.groups|groups)\['my-list'\]/);
  assert.ok(continueIdx !== -1 && myListIdx !== -1 && continueIdx < myListIdx, 'Continue Watching must be prepended before My List');
});

test('Play writes existing VOD item fields to watch history', () => {
  const source = read(MAIN_JS_PATH);
  const record = extractMethod(source, 'recordWatchHistory');
  assert.ok(record, 'recordWatchHistory must exist');
  assert.match(record, /screenshot_uri/);
  assert.match(record, /category_name/);
  assert.equal(record.includes('poster'), false);
  assert.equal(record.includes('is_series'), false);
  const handle = extractMethod(source, 'handleVodItemClick');
  assert.equal(
    /this\.recordWatchHistory\(item/.test(handle),
    false,
    'Browsing a series title must not write Continue Watching'
  );
  const playVod = extractMethod(source, 'playVod');
  assert.equal(
    /this\.recordWatchHistory\(movie/.test(playVod),
    false,
    'Starting a movie must not add taste/history until 30% played'
  );
  assert.match(playVod, /rememberPlaybackCatalog/);
  const playEpisode = extractMethod(source, 'playEpisode');
  assert.equal(
    /this\.recordWatchHistory\(series/.test(playEpisode),
    false,
    'Starting an episode must not add series taste until two episodes progress'
  );
  assert.match(playEpisode, /rememberPlaybackCatalog/);
  const persist = extractMethod(source, 'persistPlaybackPosition');
  assert.match(persist, /maybePromoteWatchHistory/);
  assert.equal(
    persist.includes('this.recordWatchHistory'),
    false,
    'Position saves must not write taste history; only maybePromoteWatchHistory may'
  );
});

test('Playback resume persists and restores position for VOD and episodes', () => {
  const source = read(MAIN_JS_PATH);
  assert.match(source, /ENABLE_PLAYBACK_RESUME/);
  assert.match(source, /getPlaybackPosition\s*\(/);
  assert.match(source, /setPlaybackPosition\s*\(/);
  const playVod = extractMethod(source, 'playVod');
  const playEpisode = extractMethod(source, 'playEpisode');
  const close = extractMethod(source, 'closeVideoOverlay');
  assert.match(playVod, /getPlaybackPosition|restorePlaybackPosition/);
  assert.match(playEpisode, /getPlaybackPosition|restorePlaybackPosition/);
  assert.match(close, /setPlaybackPosition|persistPlaybackPosition/);
});

test('Series click drills into seasons as a row then episodes play the clicked episode', () => {
  const source = read(MAIN_JS_PATH);
  const handle = extractMethod(source, 'handleVodItemClick');
  assert.match(handle, /loadSeriesSeasons/);
  assert.match(handle, /loadSeasonEpisodes/);
  assert.match(handle, /playEpisode/);
  const seasons = extractMethod(source, 'renderSeasonsList');
  assert.ok(seasons, 'renderSeasonsList must exist');
  assert.match(seasons, /setHeroVisible\(false\)/);
  assert.match(seasons, /renderContentRows/);
  const setHero = extractMethod(source, 'setHeroVisible');
  assert.match(setHero, /scrollTo\s*\(\s*0/);
  const playEpisode = extractMethod(source, 'playEpisode');
  assert.match(playEpisode, /getVodUrl\(\s*series\.id,\s*season\.id,\s*episode\.id\s*\)/);
});

test('Search result click opens the matched VOD title in the detail modal (direct open only without a modal root)', () => {
  const source = read(MAIN_JS_PATH);
  const search = extractMethod(source, 'handleSearchOverlay');
  assert.ok(search, 'handleSearchOverlay must exist');
  assert.match(search, /globalSearch/);
  // Netflix / F1+F2: the sheet opens over the search results; the legacy
  // direct open is only the fallback when there is no modal root (remote page).
  assert.match(search, /if \(this\.detailModal\)[\s\S]*openDetailOverlay\(movie, 'vod'\)/);
  assert.match(search, /else \{[\s\S]*handleVodItemClick\(movie\)/);
  // Tiles are rendered by searchResultTileHtml (VOD card) / channelTileHtml (live).
  const tile = extractMethod(source, 'searchResultTileHtml');
  assert.ok(tile, 'searchResultTileHtml must exist');
  assert.match(tile, /search-result-item/);
  assert.match(tile, /channelTileHtml\(/);
  assert.match(search, /searchResultTileHtml\(/);
});

test('My List persist uses storageService localStorage keys', () => {
  const main = read(MAIN_JS_PATH);
  const storage = read(STORAGE_JS_PATH);
  assert.match(storage, /iptv_my_list/);
  assert.match(storage, /iptv_watch_history/);
  assert.match(storage, /iptv_playback_positions/);
  assert.match(storage, /addToMyList\s*\(/);
  assert.match(storage, /getMyList\s*\(/);
  assert.match(main, /toggleMyList/);
  assert.match(main, /storageService\.addToMyList/);
  assert.match(main, /storageService\.getMyList/);
  const home = extractMethod(main, 'loadVodHomeRows');
  assert.match(home, /getMyList\s*\(/);
});

function cssRuleBody(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(escaped + '\\s*\\{([^}]+)\\}'));
  return match ? match[1] : null;
}

function cssDecl(body, prop) {
  const match = body && body.match(new RegExp(prop + '\\s*:\\s*([^;]+);'));
  return match ? match[1].trim() : null;
}

function clearsStickyNav(value) {
  if (!value) return false;
  if (/calc\([^)]*(?:68px|70px)/.test(value)) return true;
  const px = value.match(/^(\d+(?:\.\d+)?)px$/);
  if (px && Number(px[1]) >= 68) return true;
  const rem = value.match(/^(\d+(?:\.\d+)?)rem$/);
  if (rem && Number(rem[1]) >= 4.25) return true;
  return false;
}

test('Hero-hidden series header stays fully below the sticky top nav after scroll', () => {
  const css = read(LAYOUT_CSS_PATH);
  const nav = cssRuleBody(css, '.top-nav');
  assert.ok(nav, 'top-nav rule must exist');
  assert.match(nav, /position:\s*fixed/);
  assert.match(nav, /height:\s*68px/);

  const rows = cssRuleBody(css, '.content-rows.hero-hidden');
  assert.ok(rows, 'series drill-in must use .content-rows.hero-hidden');
  const marginTop = cssDecl(rows, 'margin-top');
  assert.ok(marginTop, 'hero-hidden must override the home-row negative pull-up');
  assert.equal(marginTop.startsWith('-'), false, 'hero-hidden must not pull the Back header under the nav');

  // Margin scrolls away when the content box is brought to the top of the
  // viewport. Padding (or a back-header top offset) must clear the 68px nav.
  const title = cssRuleBody(css, '.content-rows.hero-hidden .content-row-title');
  const header = cssRuleBody(css, '.content-rows.hero-hidden .section-header');
  const pad = cssDecl(rows, 'padding-top');
  const titleOffset = title && (cssDecl(title, 'padding-top') || cssDecl(title, 'top') || cssDecl(title, 'scroll-margin-top'));
  const headerOffset = header && (cssDecl(header, 'padding-top') || cssDecl(header, 'top') || cssDecl(header, 'scroll-margin-top'));
  assert.ok(
    clearsStickyNav(pad) || clearsStickyNav(titleOffset) || clearsStickyNav(headerOffset),
    `seasons/episodes content or back-header needs >= 68px top padding/offset so Back + title stay below the sticky nav (padding-top=${pad})`
  );
});


test('VOD posters render a watched toggle badge', () => {
  const source = read(MAIN_JS_PATH);
  assert.match(source, /renderWatchedBadge/);
  assert.match(source, /shouldShowWatchedBadge/);
  assert.match(source, /watched-badge/);
  assert.match(source, /toggleWatched/);
  const show = extractMethod(source, 'shouldShowWatchedBadge');
  assert.match(show, /seasons/);
  assert.match(show, /episodes/);
  assert.equal(show.includes("=== 'movies'"), false);
  const css = read(path.resolve(__dirname, '../../src/styles/components.css'));
  assert.match(css, /\.watched-badge/);
  assert.match(css, /\.watched-badge\.is-watched/);
});

test('loadVodHomeRows builds Continue Watching via buildContinueWatchingRow', () => {
  const source = read(MAIN_JS_PATH);
  assert.match(source, /buildContinueWatchingRow/);
  const method = extractMethod(source, 'loadVodHomeRows');
  assert.match(method, /buildContinueWatchingRow\s*\(/);
});

test('closeVideoOverlay rebuilds Home rows after playback so Continue Watching can appear', () => {
  const source = read(MAIN_JS_PATH);
  const close = extractMethod(source, 'closeVideoOverlay');
  assert.ok(close, 'closeVideoOverlay must exist');
  assert.match(
    close,
    /loadVodHomeRows|refreshVodHomeAfterPlayback/,
    'Closing the player must reload Home rows; otherwise Continue Watching stays stale'
  );
});

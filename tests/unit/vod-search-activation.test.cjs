const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const MAIN_JS_PATH = path.resolve(__dirname, '../../src/main.js');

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

const signalLostSearchHit = {
  id: '2001',
  name: 'Signal Lost',
  type: 'vod',
  screenshot_uri: '/screenshots/demo/signal-lost.jpg',
  logo: '/screenshots/demo/signal-lost.jpg',
  year: '2022',
  category_name: 'Sci-Fi',
  description: 'A coastal radio station keeps broadcasting after the mainland goes silent.'
};

const ironCircuitSearchHit = {
  id: '1003',
  name: 'Iron Circuit',
  type: 'vod',
  screenshot_uri: '/screenshots/demo/iron-circuit.jpg',
  logo: '/screenshots/demo/iron-circuit.jpg',
  year: '2024',
  category_name: 'Action',
  description: 'A retired mechanic is forced back onto an illegal street-racing grid.'
};

const seasonTile = {
  id: '2102',
  name: 'Season 2',
  season_number: 2,
  is_season: true,
  video_id: '2001'
};

const episodeTile = {
  id: '3106',
  name: 'Night Watch',
  series_number: 2,
  is_episode: true
};

test('activating a VOD/series search result opens the title, not leftover season/episode playback', async () => {
  const { resolveVodClickAction } = await import('../../src/utils/vod-click.js');

  for (const leftoverMode of ['seasons', 'episodes', 'movies', 'categories']) {
    assert.equal(
      resolveVodClickAction(signalLostSearchHit, leftoverMode),
      'open-title',
      `Signal Lost search hit must open as a title from leftover viewMode=${leftoverMode}`
    );
    assert.equal(
      resolveVodClickAction(ironCircuitSearchHit, leftoverMode),
      'open-title',
      `Iron Circuit search hit must open as a title from leftover viewMode=${leftoverMode}`
    );
  }

  assert.notEqual(
    resolveVodClickAction(signalLostSearchHit, 'episodes'),
    'play-episode',
    'Search series must not be treated as the current season episode (that path hits adult PIN on empty file-list)'
  );
  assert.notEqual(
    resolveVodClickAction(ironCircuitSearchHit, 'seasons'),
    'open-season',
    'Search movie must not be treated as a season tile'
  );
  assert.notEqual(
    resolveVodClickAction(ironCircuitSearchHit, 'episodes'),
    'play-live',
    'Normal VOD search hits must not route to channel/create_link playback'
  );
});

test('season and episode tiles still drill in when viewMode matches', async () => {
  const { resolveVodClickAction } = await import('../../src/utils/vod-click.js');

  assert.equal(resolveVodClickAction(seasonTile, 'seasons'), 'open-season');
  assert.equal(resolveVodClickAction(episodeTile, 'episodes'), 'play-episode');
  assert.equal(resolveVodClickAction(seasonTile, 'movies'), 'open-season');
});

test('handleVodItemClick uses title routing for catalog/search items and never playChannel', () => {
  const source = read(MAIN_JS_PATH);
  const handle = extractMethod(source, 'handleVodItemClick');
  assert.ok(handle, 'handleVodItemClick must exist');
  assert.match(handle, /resolveVodClickAction/);
  assert.equal(handle.includes('playChannel'), false, 'VOD title clicks must not invoke playChannel');
  assert.match(handle, /loadSeriesSeasons/);
});

test('search overlay VOD activation opens the title sheet; the no-modal fallback resets leftover drill-down first', () => {
  const source = read(MAIN_JS_PATH);
  const search = extractMethod(source, 'handleSearchOverlay');
  assert.ok(search, 'handleSearchOverlay must exist');
  const vodBranchStart = search.indexOf("type === 'vod'");
  const liveBranchStart = search.indexOf("type === 'live'");
  assert.ok(vodBranchStart !== -1 && liveBranchStart > vodBranchStart, 'search must branch VOD vs live');
  const vodBranch = search.slice(vodBranchStart, liveBranchStart);
  assert.equal(vodBranch.includes('playChannel'), false, 'VOD search results must not fall through to playChannel');
  // Modal-first (Netflix): the sheet opens over the results and never touches
  // the seasons/episodes drill-down underneath; playback resets it later.
  assert.match(vodBranch, /openDetailOverlay\(movie, 'vod'\)/);
  const modalIdx = vodBranch.indexOf("openDetailOverlay(movie, 'vod')");
  const fallbackIdx = vodBranch.indexOf('handleVodItemClick(movie)');
  assert.ok(modalIdx !== -1 && fallbackIdx > modalIdx, 'modal path precedes the direct-open fallback');
  // Fallback (no modal root, e.g. /remote): clear leftover view, then open.
  const fallback = vodBranch.slice(modalIdx);
  assert.match(
    fallback,
    /goBackToMovies|prepareTitleOpen|setViewMode\(\s*['"]movies['"]\s*\)/,
    'Direct open must clear leftover seasons/episodes view before opening a title'
  );
  assert.ok(fallback.indexOf('goBackToMovies') < fallback.indexOf('handleVodItemClick(movie)'));
  // Live hits play directly (over the search overlay; Back returns to it).
  const liveBranch = search.slice(liveBranchStart);
  assert.match(liveBranch, /playChannel\(channel\)/);
});

test('VOD and episode playback never prompt for a Server API PIN', () => {
  const main = read(MAIN_JS_PATH);
  const api = read(path.resolve(__dirname, '../../src/services/api.js'));
  const config = read(path.resolve(__dirname, '../../src/config.js'));

  assert.equal(main.includes('prompt('), false, 'Player must not use window.prompt for adult PIN');
  assert.equal(main.includes('Adult content verification required'), false);
  assert.match(config, /DEFAULT_VOD_PIN:\s*'0000'/);
  assert.match(api, /CONFIG\.API\.DEFAULT_VOD_PIN/);
  assert.match(extractMethod(main, 'playEpisode'), /apiService\.getVodUrl\(series\.id,\s*season\.id,\s*episode\.id\)/);
  assert.match(extractMethod(main, 'playVod'), /apiService\.getVodUrl\(movie\.id\)/);
});

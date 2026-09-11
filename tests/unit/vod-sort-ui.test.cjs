const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const API_JS = path.resolve(__dirname, '../../src/services/api.js');
const STORAGE_JS = path.resolve(__dirname, '../../src/services/storage.js');
const VOD_JS = path.resolve(__dirname, '../../src/state/vod.js');
const MAIN_JS = path.resolve(__dirname, '../../src/main.js');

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

test('buildVodMoviesUrl always includes sortby', async () => {
  const { buildVodMoviesUrl } = await import('../../src/utils/vod-sort-ui.js');

  assert.equal(buildVodMoviesUrl(5, 1, '', 'top'), '/api/vod/5?page=1&sortby=top');
  assert.equal(
    buildVodMoviesUrl('5', 2, 'moana', 'name'),
    '/api/vod/5?page=2&search=moana&sortby=name'
  );
  assert.match(buildVodMoviesUrl(5), /[?&]sortby=added/);
  assert.match(buildVodMoviesUrl(5, 1, '', 'watched'), /[?&]sortby=added/);
});

test('vodListCacheKey includes the resolved sort', async () => {
  const { vodListCacheKey } = await import('../../src/utils/vod-sort-ui.js');

  assert.equal(vodListCacheKey(5, 'top'), '5:top');
  assert.equal(vodListCacheKey('5', 'added'), '5:added');
  assert.equal(vodListCacheKey(5, 'rating'), '5:rating');
  assert.equal(vodListCacheKey(5, 'name'), '5:name');
  assert.equal(vodListCacheKey(5, 'watched'), '5:added');
  assert.notEqual(vodListCacheKey(5, 'top'), vodListCacheKey(5, 'added'));
});

test('last VOD sort persists in provided storage', async () => {
  const {
    getSavedVodSort,
    setSavedVodSort,
    VOD_SORT_STORAGE_KEY
  } = await import('../../src/utils/vod-sort-ui.js');

  const store = new Map();
  const memory = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, value); }
  };

  assert.equal(getSavedVodSort(memory), 'added');
  setSavedVodSort('top', memory);
  assert.equal(getSavedVodSort(memory), 'top');
  assert.equal(store.get(VOD_SORT_STORAGE_KEY), 'top');
  setSavedVodSort('watched', memory);
  assert.equal(getSavedVodSort(memory), 'added');
});

test('shouldShowVodSort hides special Home rows', async () => {
  const { shouldShowVodSort } = await import('../../src/utils/vod-sort-ui.js');

  assert.equal(shouldShowVodSort('5'), true);
  assert.equal(shouldShowVodSort('continue-watching'), false);
  assert.equal(shouldShowVodSort('my-list'), false);
  assert.equal(shouldShowVodSort('most-watched'), false);
  assert.equal(shouldShowVodSort('for-you-en'), false);
  assert.equal(shouldShowVodSort('because-watched-10'), false);
});

test('fetchVodMovies builds the list URL with sortby', () => {
  const source = fs.readFileSync(API_JS, 'utf8');
  const method = extractMethod(source, 'fetchVodMovies');
  assert.ok(method, 'fetchVodMovies must exist');
  assert.match(method, /buildVodMoviesUrl\s*\(/);
  assert.match(method, /sortby/);
});

test('VOD movie cache get/set use a sort-aware key', () => {
  const source = fs.readFileSync(STORAGE_JS, 'utf8');
  const getMethod = extractMethod(source, 'getCachedVodMovies');
  const setMethod = extractMethod(source, 'setCachedVodMovies');
  assert.ok(getMethod, 'getCachedVodMovies must exist');
  assert.ok(setMethod, 'setCachedVodMovies must exist');
  assert.match(getMethod, /vodListCacheKey\s*\(/);
  assert.match(setMethod, /vodListCacheKey\s*\(/);
});

test('loadMoviesInCategory and loadMoviePages key cache and fetch by sort', () => {
  const source = fs.readFileSync(VOD_JS, 'utf8');
  const loadMovies = extractMethod(source, 'loadMoviesInCategory');
  const loadPages = extractMethod(source, 'loadMoviePages');
  assert.ok(loadMovies, 'loadMoviesInCategory must exist');
  assert.ok(loadPages, 'loadMoviePages must exist');
  assert.match(source, /vodListCacheKey\s*\(/);
  assert.match(loadMovies, /_cacheKey\s*\(\s*category\.id\s*,\s*sortby\s*\)/);
  assert.match(loadMovies, /options\.sortby|this\.sortby/);
  assert.match(loadPages, /fetchVodMovies\(/);
  assert.match(loadPages, /sortby/);
});

test('See-all grid has a sort control that reloads page 1 and busts cache', () => {
  const source = fs.readFileSync(MAIN_JS, 'utf8');
  assert.match(source, /shouldShowVodSort/);
  assert.match(source, /handleVodSortChange/);
  assert.match(source, /setSavedVodSort/);
  assert.match(source, /clearCategoryListCache|useCache\s*=\s*false/);

  const renderGrid = extractMethod(source, 'renderContentGrid');
  assert.ok(renderGrid, 'renderContentGrid must exist');
  assert.match(renderGrid, /vod-sort|content-grid-sort/);

  const renderRows = extractMethod(source, 'renderContentRows');
  assert.ok(renderRows, 'renderContentRows must exist');
  assert.equal(renderRows.includes('vod-sort'), false);
  assert.equal(renderRows.includes('handleVodSortChange'), false);
});

test('sort failures retry once, keep the grid, and explain a dead proxy', async () => {
  const {
    formatVodSortFailureMessage,
    isTransientVodSortError,
    withOneRetry
  } = await import('../../src/utils/vod-sort-ui.js');

  assert.equal(isTransientVodSortError(new Error('Failed to fetch')), true);
  assert.equal(isTransientVodSortError(new Error('ERR_CONNECTION_REFUSED')), true);
  assert.equal(isTransientVodSortError(new Error('HTTP 500: Internal Server Error')), false);

  const message = formatVodSortFailureMessage(
    new Error('Failed to fetch'),
    'ENGLISH | LATEST MOVIES 4K UHD'
  );
  assert.match(message, /Could not reach the server/);
  assert.match(message, /unchanged/i);

  let attempts = 0;
  const result = await withOneRetry(async () => {
    attempts += 1;
    if (attempts === 1) throw new Error('Failed to fetch');
    return 'ok';
  }, { shouldRetry: isTransientVodSortError });
  assert.equal(result, 'ok');
  assert.equal(attempts, 2);

  const source = fs.readFileSync(MAIN_JS, 'utf8');
  const handleSort = extractMethod(source, 'handleVodSortChange');
  assert.ok(handleSort, 'handleVodSortChange must exist');
  assert.match(handleSort, /withOneRetry/);
  assert.match(handleSort, /formatVodSortFailureMessage/);
  const persistAt = handleSort.indexOf('setSavedVodSort');
  const loadAt = handleSort.indexOf('loadMoviesInCategory');
  assert.ok(persistAt > loadAt, 'persist sort only after a successful load');
});

test('loadMoviesInCategory does not flip sortby before the fetch', () => {
  const source = fs.readFileSync(VOD_JS, 'utf8');
  const method = extractMethod(source, 'loadMoviesInCategory');
  assert.ok(method, 'loadMoviesInCategory must exist');
  assert.doesNotMatch(
    method,
    /const publish = options\.preserveViewMode !== true;\s*if \(publish\) \{\s*this\.sortby = sortby;/
  );
  assert.match(method, /this\.sortby = sortby/);
  assert.match(method, /loadMoviePages/);
});

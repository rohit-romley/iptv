const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('isAdultVodItem uses censored flag and adult category titles', async () => {
  const { isAdultVodItem } = await import('../../src/utils/catalog-filters.js');
  const categories = [
    { id: '5', title: 'ENGLISH | LATEST MOVIES 4K UHD' },
    { id: '73', title: 'ADULT | GENERAL' }
  ];

  assert.equal(isAdultVodItem({ id: '1', category_id: '5' }, categories), false);
  assert.equal(isAdultVodItem({ id: '2', category_id: '73' }, categories), true);
  assert.equal(isAdultVodItem({ id: '3', category_name: 'ADULT | SOFTCORE' }, []), true);
  assert.equal(isAdultVodItem({ id: '4', category_id: '5', censored: 1 }, categories), true);
  assert.equal(isAdultVodItem({ id: '5', category_id: '5', censored: '0' }, categories), false);
});

test('Most Watched row keeps portal order and drops adult titles', async () => {
  const { buildMostWatchedRow, MOST_WATCHED_ROW_ID } = await import('../../src/utils/most-watched.js');
  const categories = [
    { id: '5', title: 'ENGLISH | LATEST MOVIES 4K UHD' },
    { id: '33', title: 'HINDI | WEB SERIES' },
    { id: '73', title: 'ADULT | GENERAL' },
    { id: '131', title: 'ENGLISH | CAM' }
  ];

  const row = buildMostWatchedRow([
    { id: '373025', name: 'The Traitors (Hindi)', category_id: '33', screenshot_uri: '/a.jpg' },
    { id: '999', name: 'Adult title', category_id: '73', screenshot_uri: '/b.jpg' },
    { id: '888', name: 'Cam title', category_id: '131', screenshot_uri: '/d.jpg' },
    { id: '777', name: 'Toy Story 5 (Hindi) (Cam)', category_id: '5', screenshot_uri: '/e.jpg' },
    { id: '666', name: 'The Camera', category_id: '5', screenshot_uri: '/f.jpg' },
    { id: '555', name: 'Cameo', category_id: '33', screenshot_uri: '/g.jpg' },
    { id: '271080', name: 'Ted Lasso (English)', category_id: '5', screenshot_uri: '/c.jpg' }
  ], categories);

  assert.ok(row);
  assert.equal(row.id, MOST_WATCHED_ROW_ID);
  assert.equal(row.title, 'Most Watched');
  assert.deepEqual(row.items.map((item) => item.id), ['373025', '666', '555', '271080']);
});

test('empty or all-adult Most Watched lists produce no row', async () => {
  const { buildMostWatchedRow } = await import('../../src/utils/most-watched.js');
  assert.equal(buildMostWatchedRow([], []), null);
  assert.equal(buildMostWatchedRow([
    { id: '1', name: 'Adult', category_name: 'ADULT | GENERAL' }
  ], []), null);
  assert.equal(buildMostWatchedRow([
    { id: '2', name: 'Cam only', category_name: 'ENGLISH | CAM' }
  ], []), null);
});

test('Home order is Continue Watching, My List, Most Watched, then catalog rows', async () => {
  const { orderVodHomeGroups } = await import('../../src/services/continue-watching.js');
  const ordered = orderVodHomeGroups({
    5: { id: '5', title: 'LATEST MOVIES 4K UHD', items: [{ id: 'a' }] },
    'most-watched': { id: 'most-watched', title: 'Most Watched', items: [{ id: 'mw' }] },
    'my-list': { id: 'my-list', title: 'My List', items: [{ id: 'ml' }] },
    'continue-watching': { id: 'continue-watching', title: 'Continue Watching', items: [{ id: 'cw' }] }
  });

  assert.deepEqual(ordered.map((row) => row.id), [
    'continue-watching',
    'my-list',
    'most-watched',
    '5'
  ]);
});

test('See-all is hidden for Most Watched and other special Home rows', async () => {
  const { shouldShowVodSeeAll } = await import('../../src/utils/catalog-filters.js');
  assert.equal(shouldShowVodSeeAll('5'), true);
  assert.equal(shouldShowVodSeeAll('most-watched'), false);
  assert.equal(shouldShowVodSeeAll('continue-watching'), false);
  assert.equal(shouldShowVodSeeAll('my-list'), false);
  assert.equal(shouldShowVodSeeAll('seasons'), false);
});

test('hero banner does not steal VOD See-all clicks', () => {
  const css = fs.readFileSync(path.resolve(__dirname, '../../src/styles/components.css'), 'utf8');
  const heroBanner = css.slice(css.indexOf('.hero-banner {'), css.indexOf('.hero-banner::after'));
  const heroContent = css.slice(css.indexOf('.hero-content {'), css.indexOf('.hero-title {'));
  const heroActions = css.slice(css.indexOf('.hero-actions {'), css.indexOf('.hero-btn-icon {'));
  assert.match(heroBanner, /z-index:\s*1/);
  assert.match(heroContent, /pointer-events:\s*none/);
  assert.match(heroActions, /pointer-events:\s*auto/);
});

test('Home all-rows fetches Most Watched from the portal top sort', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../src/main.js'), 'utf8');
  const start = source.indexOf('async loadVodHomeRows');
  assert.ok(start !== -1);
  const method = source.slice(start, source.indexOf('\n  async handleCategoryClick', start));
  assert.match(method, /buildMostWatchedRow/);
  assert.match(method, /fetchMostWatched|sortby/);
  // B5: Most Watched still lands on Home, but as an async patch after first
  // paint — it must never block on recs/Most Watched before painting rows.
  assert.match(method, /mostWatchedPromise\.then\(/, 'Most Watched must patch in async, not block first paint');
  assert.equal(/await mostWatchedPromise/.test(method), false, 'Most Watched must not gate first paint');
  assert.match(source, /shouldShowVodSeeAll/);
});

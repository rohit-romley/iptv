const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('Home order places recommendation rows after My List and before Most Watched', async () => {
  const { orderVodHomeGroups, isRecommendationHomeRowId } = await import('../../src/services/continue-watching.js');

  assert.equal(isRecommendationHomeRowId('for-you-en'), true);
  assert.equal(isRecommendationHomeRowId('because-watched-101'), true);
  assert.equal(isRecommendationHomeRowId('most-watched'), false);

  const ordered = orderVodHomeGroups({
    5: { id: '5', title: 'LATEST', items: [{ id: 'a' }] },
    'most-watched': { id: 'most-watched', title: 'Most Watched', items: [{ id: 'mw' }] },
    'for-you-hi': { id: 'for-you-hi', title: 'For You · Hindi', items: [{ id: 'h' }] },
    'my-list': { id: 'my-list', title: 'My List', items: [{ id: 'ml' }] },
    'trending-now': { id: 'trending-now', title: 'Trending now', items: [{ id: 't' }] },
    'continue-watching': { id: 'continue-watching', title: 'Continue Watching', items: [{ id: 'cw' }] },
    'for-you-en': { id: 'for-you-en', title: 'For You · English', items: [{ id: 'e' }] },
    'because-watched-9': { id: 'because-watched-9', title: 'Because you watched X', items: [{ id: 'b' }] }
  });

  assert.deepEqual(ordered.map((row) => row.id), [
    'continue-watching',
    'my-list',
    'for-you-en',
    'for-you-hi',
    'because-watched-9',
    'trending-now',
    'most-watched',
    '5'
  ]);
});

test('See-all is hidden for recommendation Home rows', async () => {
  const { shouldShowVodSeeAll } = await import('../../src/utils/catalog-filters.js');
  assert.equal(shouldShowVodSeeAll('for-you-en'), false);
  assert.equal(shouldShowVodSeeAll('trending-now'), false);
  assert.equal(shouldShowVodSeeAll('because-watched-42'), false);
  assert.equal(shouldShowVodSeeAll('5'), true);
});

test('ENABLE_RECOMMENDATIONS flag sits next to ENABLE_MOST_WATCHED', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../src/config.js'), 'utf8');
  assert.match(source, /ENABLE_MOST_WATCHED:\s*true/);
  assert.match(source, /ENABLE_RECOMMENDATIONS:\s*true/);
});

test('Home all-rows fetches recommendations when feature enabled', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../src/main.js'), 'utf8');
  const start = source.indexOf('async loadVodHomeRows');
  assert.ok(start !== -1);
  const method = source.slice(start, source.indexOf('\n  async handleCategoryClick', start));
  assert.match(method, /ENABLE_RECOMMENDATIONS/);
  assert.match(method, /fetchRecommendations/);
  assert.match(method, /for-you|recommendationsPromise|recGroups/);
});

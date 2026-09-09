const test = require('node:test');
const assert = require('node:assert/strict');

test('classify and filter browse tabs exclude adult and split movies vs series', async () => {
  const { classifyVodCategory, filterCategoriesForTab, formatCategoryRowTitle } = await import('../../src/utils/catalog-filters.js');

  assert.equal(classifyVodCategory('ADULT | GENERAL'), 'adult');
  assert.equal(classifyVodCategory('ENGLISH | SERIES'), 'series');
  assert.equal(classifyVodCategory('HINDI | WEB SERIES'), 'series');
  assert.equal(classifyVodCategory('ENGLISH | LATEST MOVIES 4K UHD'), 'movie');
  assert.equal(formatCategoryRowTitle('ENGLISH | LATEST MOVIES 4K UHD'), 'LATEST MOVIES 4K UHD');

  const categories = [
    { id: '*', title: 'All' },
    { id: '5', title: 'ENGLISH | LATEST MOVIES 4K UHD' },
    { id: '42', title: 'ENGLISH | SERIES' },
    { id: '33', title: 'HINDI | WEB SERIES' },
    { id: '7', title: 'ENGLISH | COLLECTION MOVIES' },
    { id: '73', title: 'ADULT | GENERAL' },
    { id: '75', title: 'SPORTS | EVENTS' }
  ];

  const movies = filterCategoriesForTab(categories, 'movies');
  assert.deepEqual(movies.map((c) => c.id), ['5', '7', '75']);

  const series = filterCategoriesForTab(categories, 'series');
  assert.deepEqual(series.map((c) => c.id), ['42', '33']);

  const home = filterCategoriesForTab(categories, 'all');
  assert.equal(home.some((c) => c.id === '73'), false);
  assert.ok(home.length <= 6);
});

test('live sidebar never shows a raw numeric genre id', async () => {
  const { resolveLiveGenreLabel } = await import('../../src/utils/catalog-filters.js');

  const categories = [{ id: '248', title: 'ENGLISH | NEWS' }];
  assert.equal(resolveLiveGenreLabel({ tv_genre_id: 248 }, categories), 'NEWS');
  assert.equal(resolveLiveGenreLabel({ tv_genre_id: 248 }, []), 'Live TV');
  assert.equal(resolveLiveGenreLabel({ tv_genre_id: 'Sports' }, []), 'Sports');
});

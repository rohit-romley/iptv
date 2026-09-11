const test = require('node:test');
const assert = require('node:assert/strict');

test('classify and filter browse tabs exclude adult and split movies vs series', async () => {
  const { classifyVodCategory, filterCategoriesForTab, formatCategoryRowTitle } = await import('../../src/utils/catalog-filters.js');

  assert.equal(classifyVodCategory('ADULT | GENERAL'), 'adult');
  assert.equal(classifyVodCategory('ENGLISH | SERIES'), 'series');
  assert.equal(classifyVodCategory('HINDI | WEB SERIES'), 'series');
  assert.equal(classifyVodCategory('ENGLISH | LATEST MOVIES 4K UHD'), 'movie');
  assert.equal(formatCategoryRowTitle('ENGLISH | LATEST MOVIES 4K UHD'), 'Latest Movies 4K UHD · English');

  const categories = [
    { id: '*', title: 'All' },
    { id: '5', title: 'ENGLISH | LATEST MOVIES 4K UHD' },
    { id: '42', title: 'ENGLISH | SERIES' },
    { id: '33', title: 'HINDI | WEB SERIES' },
    { id: '7', title: 'ENGLISH | COLLECTION MOVIES' },
    { id: '73', title: 'ADULT | GENERAL' },
    { id: '75', title: 'SPORTS | EVENTS' },
    { id: '131', title: 'ENGLISH | CAM' },
    { id: '132', title: 'HINDI | LATEST CAM MOVIES' }
  ];

  const movies = filterCategoriesForTab(categories, 'movies');
  assert.deepEqual(movies.map((c) => c.id), ['5', '7', '75']);

  const series = filterCategoriesForTab(categories, 'series');
  assert.deepEqual(series.map((c) => c.id), ['42', '33']);

  const home = filterCategoriesForTab(categories, 'all');
  assert.equal(home.some((c) => c.id === '73'), false);
  assert.equal(home.some((c) => c.id === '131'), false);
  assert.equal(home.some((c) => c.id === '132'), false);
  assert.ok(home.length <= 8);
});

test('H1: titleCaseCategory keeps acronyms, tokens and roman numerals', async () => {
  const { titleCaseCategory } = await import('../../src/utils/catalog-filters.js');

  assert.equal(titleCaseCategory('LATEST MOVIES 4K UHD'), 'Latest Movies 4K UHD');
  assert.equal(titleCaseCategory('KOREAN SERIES'), 'Korean Series');
  assert.equal(titleCaseCategory('ZEE TV'), 'Zee TV');
  assert.equal(titleCaseCategory('MTV & DD NATIONAL'), 'MTV & DD National');
  assert.equal(titleCaseCategory('WEB SERIES (18+)'), 'Web Series (18+)');
  assert.equal(titleCaseCategory('LATEST CAM MOVIES'), 'Latest CAM Movies');
  assert.equal(titleCaseCategory('USA & UK HD'), 'USA & UK HD');
  assert.equal(titleCaseCategory('NCIS SEASON II'), 'NCIS Season II');
  assert.equal(titleCaseCategory('ROCKY IV'), 'Rocky IV');
  assert.equal(titleCaseCategory('STAND-UP COMEDY'), 'Stand-Up Comedy');
  assert.equal(titleCaseCategory('KIDS RHYMES'), 'Kids Rhymes');
  assert.equal(titleCaseCategory(''), '');
  assert.equal(titleCaseCategory(null), '');

  // Ordinals and slash-separated words.
  assert.equal(titleCaseCategory('3RD PARTY'), '3rd Party');
  assert.equal(titleCaseCategory('1ST 2ND 4TH'), '1st 2nd 4th');
  assert.equal(titleCaseCategory('ACTION/ADVENTURE'), 'Action/Adventure');
  assert.equal(titleCaseCategory('SCI-FI/FANTASY HD'), 'Sci-Fi/Fantasy HD');
});

test('H1 fix: mixed-case input is already human-cased and is returned unchanged', async () => {
  const { titleCaseCategory, formatCategoryRowTitle } = await import('../../src/utils/catalog-filters.js');

  assert.equal(titleCaseCategory('mixed Case input'), 'mixed Case input');
  assert.equal(titleCaseCategory('Because you watched The Boys'), 'Because you watched The Boys');
  assert.equal(titleCaseCategory('iZombie'), 'iZombie');
  assert.equal(titleCaseCategory('S.W.A.T.'), 'S.W.A.T.');
  assert.equal(titleCaseCategory('Game of Thrones'), 'Game of Thrones');
  assert.equal(titleCaseCategory('LATEST MOVIES 4K UHD'), 'Latest Movies 4K UHD');

  assert.equal(formatCategoryRowTitle('Because you watched The Boys'), 'Because you watched The Boys');
  assert.equal(formatCategoryRowTitle('iZombie'), 'iZombie');
  assert.equal(formatCategoryRowTitle('For You · Hindi'), 'For You · Hindi');
  // A mixed-case segment inside a "|" title is left alone too; the ALL CAPS one is cased.
  assert.equal(formatCategoryRowTitle('ENGLISH | iZombie Marathon'), 'iZombie Marathon · English');

  // Idempotent on its own output.
  for (const input of [
    'ENGLISH | LATEST MOVIES 4K UHD',
    'HINDI | WEB SERIES (18+)',
    'OLD COLLECTION',
    'Because you watched The Boys',
    'ENGLISH | KIDS | RHYMES',
    'HINDI | ZEE TV'
  ]) {
    const once = formatCategoryRowTitle(input);
    assert.equal(formatCategoryRowTitle(once), once, input);
    assert.equal(titleCaseCategory(titleCaseCategory(input)), titleCaseCategory(input), input);
  }
});

test('H1: formatCategoryRowTitle is Title Case with a language suffix', async () => {
  const { formatCategoryRowTitle, resolveLiveGenreLabel } = await import('../../src/utils/catalog-filters.js');

  assert.equal(formatCategoryRowTitle('HINDI | LATEST MOVIES 4K UHD'), 'Latest Movies 4K UHD · Hindi');
  assert.equal(formatCategoryRowTitle('ENGLISH | KOREAN SERIES'), 'Korean Series · English');
  assert.equal(formatCategoryRowTitle('HINDI | ZEE TV'), 'Zee TV · Hindi');
  assert.equal(formatCategoryRowTitle('HINDI | WEB SERIES (18+)'), 'Web Series (18+) · Hindi');
  assert.equal(formatCategoryRowTitle('PUNJABI | MOVIES'), 'Movies · Punjabi');
  assert.equal(formatCategoryRowTitle('ENGLISH | KIDS | RHYMES'), 'Kids · Rhymes · English');
  // No "|" -> Title Case, no suffix.
  assert.equal(formatCategoryRowTitle('OLD COLLECTION'), 'Old Collection');
  assert.equal(formatCategoryRowTitle('  '), '');
  assert.equal(formatCategoryRowTitle(undefined), '');

  // Live sidebar labels go through the same formatter.
  assert.equal(resolveLiveGenreLabel({ tv_genre_id: 7 }, [{ id: '7', title: 'ENGLISH | NEWS' }]), 'News · English');
});

test('H2: adult filter catches 18+, xxx, porn, erotic, adults only but not years', async () => {
  const { classifyVodCategory, isAdultCategory, filterCategoriesForTab } = await import('../../src/utils/catalog-filters.js');

  assert.equal(classifyVodCategory('HINDI | WEB SERIES (18+)'), 'adult');
  assert.equal(classifyVodCategory('ENGLISH | 18+ MOVIES'), 'adult');
  assert.equal(classifyVodCategory('XXX | GENERAL'), 'adult');
  assert.equal(classifyVodCategory('ENGLISH | PORN'), 'adult');
  assert.equal(classifyVodCategory('ENGLISH | PORNO'), 'adult');
  assert.equal(classifyVodCategory('ENGLISH | PORNOGRAPHY'), 'adult');
  assert.equal(classifyVodCategory('XXX'), 'adult');
  assert.equal(classifyVodCategory('ENGLISH | EROTIC THRILLERS'), 'adult');
  assert.equal(classifyVodCategory('ENGLISH | ADULTS ONLY'), 'adult');
  assert.equal(isAdultCategory('Adult | General'), true);

  assert.equal(classifyVodCategory('ENGLISH | MOVIES 2018'), 'movie');
  assert.equal(classifyVodCategory('ENGLISH | BEST OF 2018+'), 'other');
  assert.equal(classifyVodCategory('HINDI | WEB SERIES'), 'series');
  assert.equal(isAdultCategory('ENGLISH | ADULTERY DRAMAS'), false);
  assert.equal(isAdultCategory('FRENCH | PORNICHET'), false);
  assert.equal(isAdultCategory('ENGLISH | XXXTENTACION DOCS'), false);

  const categories = [
    { id: '1', title: 'ENGLISH | SERIES' },
    { id: '2', title: 'HINDI | WEB SERIES (18+)' },
    { id: '3', title: 'HINDI | WEB SERIES' }
  ];
  assert.deepEqual(filterCategoriesForTab(categories, 'series').map((c) => c.id), ['1', '3']);
  assert.deepEqual(filterCategoriesForTab(categories, 'all').map((c) => c.id), ['1', '3']);
});

test('H3: home rows interleave English and Hindi, up to 8, then other languages', async () => {
  const { filterCategoriesForTab } = await import('../../src/utils/catalog-filters.js');

  const categories = [
    { id: '*', title: 'All' },
    { id: 'e1', title: 'ENGLISH | LATEST MOVIES 4K UHD' },
    { id: 'e2', title: 'ENGLISH | SERIES' },
    { id: 'e3', title: 'ENGLISH | COLLECTION MOVIES' },
    { id: 'e4', title: 'ENGLISH | KIDS' },
    { id: 'e5', title: 'ENGLISH | DOCUMENTARY' },
    { id: 'e6', title: 'ENGLISH | OLD COLLECTION' },
    { id: 'a1', title: 'ADULT | GENERAL' },
    { id: 'c1', title: 'ENGLISH | CAM' },
    { id: 'h1', title: 'HINDI | LATEST MOVIES 4K UHD' },
    { id: 'h2', title: 'HINDI | WEB SERIES' },
    { id: 'h3', title: 'HINDI | ZEE TV' },
    { id: 'h4', title: 'HINDI | LATEST CAM MOVIES' },
    { id: 'p1', title: 'PUNJABI | MOVIES' },
    { id: 's1', title: 'SPORTS | EVENTS' }
  ];

  const home = filterCategoriesForTab(categories, 'all');
  assert.equal(home.length, 8);
  assert.deepEqual(home.map((c) => c.id), ['e1', 'h1', 'e2', 'h2', 'e3', 'h3', 'e4', 'e5']);

  // Fewer than 8 en/hi rows: other languages fill the remaining slots in portal order.
  const small = filterCategoriesForTab([
    { id: 'p1', title: 'PUNJABI | MOVIES' },
    { id: 'e1', title: 'ENGLISH | SERIES' },
    { id: 's1', title: 'SPORTS | EVENTS' },
    { id: 'h1', title: 'HINDI | WEB SERIES' }
  ], 'all');
  assert.deepEqual(small.map((c) => c.id), ['e1', 'h1', 'p1', 's1']);

  // Only English: still capped at 8, portal order.
  const enOnly = filterCategoriesForTab(
    Array.from({ length: 10 }, (_, i) => ({ id: `e${i}`, title: `ENGLISH | ROW ${i}` })),
    'all'
  );
  assert.deepEqual(enOnly.map((c) => c.id), ['e0', 'e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7']);
});

test('isCamVodItem treats category CAM and title Cam quality tags', async () => {
  const { isCamCategory, isCamVodItem } = await import('../../src/utils/catalog-filters.js');
  const categories = [
    { id: '5', title: 'ENGLISH | LATEST MOVIES 4K UHD' },
    { id: '19', title: 'HINDI | LATEST MOVIES 4K UHD' },
    { id: '131', title: 'ENGLISH | CAM' }
  ];

  assert.equal(isCamCategory('ENGLISH | CAM'), true);
  assert.equal(isCamCategory('HINDI | LATEST CAM MOVIES'), true);
  assert.equal(isCamCategory('english | cam'), true);
  assert.equal(isCamCategory('ENGLISH | LATEST MOVIES 4K UHD'), false);
  assert.equal(isCamCategory('ENGLISH | CAMERA'), false);
  assert.equal(isCamCategory('SPORTS | EVENTS'), false);

  assert.equal(isCamVodItem({ id: '1', category_id: '19', name: 'Toy Story 5 (Hindi) (Cam)' }, categories), true);
  assert.equal(isCamVodItem({ id: '1b', category_id: '5', name: 'Avatar (Cam)' }, categories), true);
  assert.equal(isCamVodItem({ id: '1c', category_id: '5', title: 'Rip [Cam]' }, categories), true);
  assert.equal(isCamVodItem({ id: '1d', category_id: '5', name: 'Rip Cam)' }, categories), true);
  assert.equal(isCamVodItem({ id: '1e', category_id: '5', name: 'Rip | Cam' }, categories), true);
  assert.equal(isCamVodItem({ id: '1f', category_id: '5', raw_name: 'Standalone Cam Rip' }, categories), true);
  assert.equal(isCamVodItem({ id: '2', category_id: '131', name: 'Some Title' }, categories), true);
  assert.equal(isCamVodItem({ id: '3', category_name: 'ENGLISH | CAM', name: 'Normal Name' }, []), true);
  assert.equal(isCamVodItem({ id: '4', category_title: 'HINDI | LATEST CAM MOVIES' }, []), true);
  assert.equal(isCamVodItem({ id: '5', category_id: '5', category_name: 'ENGLISH | LATEST MOVIES', name: 'Normal Name' }, categories), false);
  assert.equal(isCamVodItem({ id: '6', category_id: '5', name: 'The Camera' }, categories), false);
  assert.equal(isCamVodItem({ id: '7', category_id: '19', name: 'Cameo' }, categories), false);
  assert.equal(isCamVodItem({ id: '8', category_id: '5', title: 'Cambridge Spies' }, categories), false);
});

test('live sidebar never shows a raw numeric genre id', async () => {
  const { resolveLiveGenreLabel } = await import('../../src/utils/catalog-filters.js');

  const categories = [{ id: '248', title: 'ENGLISH | NEWS' }];
  assert.equal(resolveLiveGenreLabel({ tv_genre_id: 248 }, categories), 'News · English');
  assert.equal(resolveLiveGenreLabel({ tv_genre_id: 248 }, []), 'Live TV');
  assert.equal(resolveLiveGenreLabel({ tv_genre_id: 'Sports' }, []), 'Sports');
});

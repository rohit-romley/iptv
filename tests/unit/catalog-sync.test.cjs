const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { CatalogCache } = require('../../services/catalog-cache.js');
const {
  syncCategory,
  syncCatalog,
  mapPortalItem
} = require('../../services/catalog-sync.js');
const { filterEnHiCategories, detectCatalogLanguage, isCamCategory, isCamVodItem } = require('../../services/catalog-lang.js');

function tempDbPath() {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-')), 'catalog.db');
}

test('filterEnHiCategories keeps ENGLISH/HINDI and drops adult and CAM', () => {
  assert.equal(detectCatalogLanguage('ENGLISH | SERIES'), 'en');
  assert.equal(detectCatalogLanguage('HINDI | WEB SERIES'), 'hi');
  assert.equal(detectCatalogLanguage('ADULT | GENERAL'), null);
  assert.equal(detectCatalogLanguage('ENGLISH | CAM'), null);
  assert.equal(detectCatalogLanguage('HINDI | LATEST CAM MOVIES'), null);
  assert.equal(detectCatalogLanguage('SPORTS | EVENTS'), null);

  const filtered = filterEnHiCategories([
    { id: '*', title: 'All' },
    { id: '5', title: 'ENGLISH | LATEST MOVIES 4K UHD' },
    { id: '33', title: 'HINDI | WEB SERIES' },
    { id: '73', title: 'ADULT | GENERAL' },
    { id: '75', title: 'SPORTS | EVENTS' },
    { id: '131', title: 'ENGLISH | CAM' },
    { id: '132', title: 'HINDI | LATEST CAM MOVIES' }
  ]);
  assert.deepEqual(filtered.map((c) => c.id), ['5', '33']);
  assert.equal(filtered[0].language, 'en');
  assert.equal(filtered[1].language, 'hi');
  assert.equal(filtered[1].kind, 'series');
});

test('filterEnHiCategories interleaves en/hi so Hindi is not last', () => {
  const filtered = filterEnHiCategories([
    { id: '5', title: 'ENGLISH | LATEST MOVIES 4K UHD' },
    { id: '7', title: 'ENGLISH | COLLECTION MOVIES' },
    { id: '19', title: 'HINDI | LATEST MOVIES 4K UHD' },
    { id: '20', title: 'HINDI | COLLECTION MOVIES' }
  ]);
  assert.deepEqual(filtered.map((c) => c.id), ['5', '19', '7', '20']);
  assert.deepEqual(filtered.map((c) => c.language), ['en', 'hi', 'en', 'hi']);
});

test('isCam helpers treat category CAM and title Cam quality tags', () => {
  assert.equal(isCamCategory('ENGLISH | CAM'), true);
  assert.equal(isCamCategory('HINDI | LATEST CAM MOVIES'), true);
  assert.equal(isCamCategory('ENGLISH | LATEST MOVIES'), false);
  assert.equal(isCamVodItem({ name: 'Toy Story 5 (Hindi) (Cam)', category_name: 'HINDI | MOVIES' }), true);
  assert.equal(isCamVodItem({ name: 'Avatar (Cam)', category_name: 'ENGLISH | MOVIES' }), true);
  assert.equal(isCamVodItem({ title: 'Rip [Cam]', category_name: 'ENGLISH | MOVIES' }), true);
  assert.equal(isCamVodItem({ name: 'Rip Cam)', category_name: 'ENGLISH | MOVIES' }), true);
  assert.equal(isCamVodItem({ name: 'Rip | Cam', category_name: 'ENGLISH | MOVIES' }), true);
  assert.equal(isCamVodItem({ raw_name: 'Standalone Cam Rip', category_title: 'HINDI | MOVIES' }), true);
  assert.equal(isCamVodItem({ name: 'Avatar', category_title: 'ENGLISH | CAM' }), true);
  assert.equal(isCamVodItem({ name: 'The Camera', category_name: 'ENGLISH | MOVIES' }), false);
  assert.equal(isCamVodItem({ name: 'Cameo', category_name: 'HINDI | MOVIES' }), false);
  assert.equal(isCamVodItem({ title: 'Cambridge Spies', category_name: 'ENGLISH | MOVIES' }), false);
});

test('syncCategory skips CAM without paging the portal', async () => {
  const cache = new CatalogCache(tempDbPath());
  let calls = 0;
  const result = await syncCategory(
    {
      cache,
      getVodList: async () => {
        calls += 1;
        return { movies: [{ id: 'x', name: 'Cam Film' }], page_count: 1 };
      }
    },
    { id: '131', title: 'ENGLISH | CAM', language: 'en', kind: 'movie' }
  );
  assert.equal(result.mode, 'skipped_cam');
  assert.equal(result.pagesFetched, 0);
  assert.equal(calls, 0);
  cache.close();
});

test('cold sync pages to end; incremental stops on all-known page', async () => {
  const cache = new CatalogCache(tempDbPath());
  const category = {
    id: '5',
    title: 'ENGLISH | LATEST MOVIES',
    language: 'en',
    kind: 'movie'
  };

  const pages = {
    1: [
      { id: 'a', name: 'New Film (English)', year: '2024', added: '2026-09-01 10:00:00' },
      { id: 'b', name: 'Mid Film', year: '2023', added: '2026-08-01 10:00:00' }
    ],
    2: [
      { id: 'c', name: 'Old Film', year: '2020', added: '2026-01-01 10:00:00' }
    ]
  };

  let calls = [];
  const getVodList = async (categoryId, page) => {
    calls.push({ categoryId, page });
    return {
      movies: pages[page] || [],
      page_count: 2,
      total_items: 3,
      max_page_items: 2,
      current_page: page
    };
  };

  const cold = await syncCategory({ getVodList, cache }, category, { full: false });
  assert.equal(cold.mode, 'cold');
  assert.equal(cold.pagesFetched, 2);
  assert.equal(cold.stoppedEarly, false);
  assert.equal(cache.getItem('c').cleaned_title, 'Old Film');
  assert.equal(cache.getSyncState('5').item_count, 3);

  calls = [];
  // Add a brand-new first page item; page 2 is all known → stop
  pages[1] = [
    { id: 'z', name: 'Brand New', year: '2026', added: '2026-09-09 10:00:00' },
    { id: 'a', name: 'New Film (English)', year: '2024', added: '2026-09-01 10:00:00' }
  ];

  const incr = await syncCategory({ getVodList, cache }, category, { full: false });
  assert.equal(incr.mode, 'incremental');
  assert.ok(incr.pagesFetched >= 1);
  assert.equal(cache.hasItem('z'), true);
  // Should not need to walk forever: either stopped early on page of known ids or finished quickly
  assert.ok(calls.length <= 2);

  // Second incremental with no new ids: stop on first all-known page
  calls = [];
  pages[1] = [
    { id: 'z', name: 'Brand New', year: '2026', added: '2026-09-09 10:00:00' },
    { id: 'a', name: 'New Film (English)', year: '2024', added: '2026-09-01 10:00:00' }
  ];
  const idle = await syncCategory({ getVodList, cache }, category, { full: false });
  assert.equal(idle.mode, 'incremental');
  assert.equal(idle.stoppedEarly, true);
  assert.equal(idle.pagesFetched, 1);
  assert.deepEqual(calls.map((c) => c.page), [1]);

  cache.close();
});

test('full reconcile pages to end even when ids known', async () => {
  const cache = new CatalogCache(tempDbPath());
  const category = {
    id: '33',
    title: 'HINDI | WEB SERIES',
    language: 'hi',
    kind: 'series'
  };
  cache.upsertItems([
    mapPortalItem({ id: '1', name: 'Show', year: '2020', added: '2020-01-01' }, category),
    mapPortalItem({ id: '2', name: 'Show 2', year: '2021', added: '2021-01-01' }, category)
  ]);
  cache.setSyncState({
    category_id: '33',
    category_title: category.title,
    language: 'hi',
    last_sync_at: Date.now(),
    last_full_sync_at: Date.now(),
    newest_added: '2021-01-01',
    item_count: 2,
    last_page: 1
  });

  let pagesSeen = [];
  const getVodList = async (_id, page) => {
    pagesSeen.push(page);
    return {
      movies: page === 1
        ? [{ id: '1', name: 'Show', year: '2020', added: '2021-01-01' }]
        : [{ id: '2', name: 'Show 2', year: '2021', added: '2020-01-01' }],
      page_count: 2
    };
  };

  const full = await syncCategory({ getVodList, cache }, category, { full: true });
  assert.equal(full.mode, 'full');
  assert.equal(full.stoppedEarly, false);
  assert.deepEqual(pagesSeen, [1, 2]);
  cache.close();
});

test('syncCatalog orchestrates categories and reports stats', async () => {
  const cache = new CatalogCache(tempDbPath());
  const getCategories = async () => ([
    { id: '5', title: 'ENGLISH | MOVIES' },
    { id: '73', title: 'ADULT | GENERAL' },
    { id: '131', title: 'ENGLISH | CAM' }
  ]);
  const getVodList = async () => ({
    movies: [{ id: '10', name: 'Film (English) (4K)', year: '2019', added: '2026-01-01' }],
    page_count: 1
  });

  const result = await syncCatalog({ getCategories, getVodList, cache }, { full: true });
  assert.equal(result.ok, true);
  assert.equal(result.categories, 1);
  assert.equal(result.stats.total, 1);
  assert.equal(cache.getItem('10').language, 'en');
  assert.equal(cache.getItem('10').cleaned_title, 'Film');
  cache.close();
});

test('catalog routes are registered before parametric category route', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../server.js'), 'utf8');
  const syncIdx = source.indexOf("app.post('/api/vod/catalog/sync'");
  const statsIdx = source.indexOf("app.get('/api/vod/catalog/stats'");
  const catIdx = source.indexOf("app.get('/api/vod/:categoryId'");
  assert.ok(syncIdx > 0 && statsIdx > 0 && catIdx > 0);
  assert.ok(syncIdx < catIdx);
  assert.ok(statsIdx < catIdx);
});

const test = require('node:test');
const assert = require('node:assert/strict');

// Task G fix round 1: Live TV keeps its loaded pages across tab visits and
// appends per page instead of re-rendering everything.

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
    global.document = { addEventListener() {}, createElement() { return { canPlayType() { return ''; } }; } };
  }
  if (!global.navigator) {
    global.navigator = { userAgent: 'Mozilla/5.0 (Macintosh) Chrome/128' };
  }
}

function fakeChannelState({ page, limit = 50, hasMore = true, loading = false }) {
  const calls = [];
  return {
    calls,
    getPaginationState: () => ({ page, limit, hasMore, loading, totalItems: 1625, totalPages: 33 }),
    async loadPage(p, useCache = true) {
      calls.push({ page: p, useCache });
      return { channels: [], categories: [], pagination: { page: p } };
    }
  };
}

test('entering Live with 2 pages already loaded never calls loadPage(1)', async () => {
  const { enterLiveTab, shouldReuseLoadedChannels } = await import('../../src/utils/live-paging.js');
  const channels = Array.from({ length: 100 }, (_, i) => ({ id: String(i), tv_genre_id: '1' }));
  const channelState = fakeChannelState({ page: 2, limit: 50, hasMore: true });

  assert.equal(shouldReuseLoadedChannels({ channelCount: 100, limit: 50, page: 2 }), true);
  assert.equal(shouldReuseLoadedChannels({ channelCount: 50, limit: 50, page: 1 }), false);
  assert.equal(shouldReuseLoadedChannels({ channelCount: 0, limit: 50, page: 1 }), false);

  const result = await enterLiveTab({ channelState, channels, cacheStale: false });
  assert.equal(result.reused, true);
  assert.equal(result.nextPage, 3, 'auto-paging resumes from page + 1');
  assert.equal(result.hasMore, true);
  assert.deepEqual(channelState.calls.filter((c) => c.page === 1), [], 'zero loadPage(1) calls');
  assert.deepEqual(channelState.calls, []);
});

test('entering Live with a stale cache keeps the loaded pages and refreshes page 1 in the background', async () => {
  const { enterLiveTab } = await import('../../src/utils/live-paging.js');
  const channels = Array.from({ length: 100 }, (_, i) => ({ id: String(i), tv_genre_id: '1' }));
  const channelState = fakeChannelState({ page: 2, limit: 50, hasMore: true });

  const result = await enterLiveTab({ channelState, channels, cacheStale: true });
  assert.equal(result.reused, true);
  assert.equal(result.refreshing, true);
  // The refresh goes through the network path (useCache=false) so channels.js
  // swaps page 1 in place instead of resetting to a single cached page.
  assert.deepEqual(channelState.calls, [{ page: 1, useCache: false }]);
});

test('entering Live cold loads page 1', async () => {
  const { enterLiveTab } = await import('../../src/utils/live-paging.js');
  const channelState = fakeChannelState({ page: 1, limit: 50, hasMore: false });
  const result = await enterLiveTab({ channelState, channels: [], cacheStale: false });
  assert.equal(result.reused, false);
  assert.deepEqual(channelState.calls, [{ page: 1, useCache: true }]);
});

test('planLiveRowsAppend appends into existing genre rows and only creates rows for new genres', async () => {
  const { planLiveRowsAppend, applyLiveRowsPlan } = await import('../../src/utils/live-paging.js');
  const categories = [{ id: '1', title: 'TV' }, { id: '2', title: 'NEWS' }, { id: '3', title: 'SPORTS' }];

  const page1 = [
    { id: 'a', name: 'A', tv_genre_id: '1' },
    { id: 'b', name: 'B', tv_genre_id: '2' }
  ];
  const first = planLiveRowsAppend({ channels: page1, categories, renderedIds: new Set(), existingRowIds: new Set() });
  assert.deepEqual(first.create.map((row) => row.id), ['1', '2']);
  assert.deepEqual(first.create[0].items.map((c) => c.id), ['a']);
  assert.deepEqual(first.append, []);
  assert.deepEqual([...first.renderedIds], ['a', 'b']);

  // Fake DOM: rows keyed by id; assert identity survives the second page.
  const rows = new Map();
  const slides = new Map();
  const ops = {
    createRow: (row) => { rows.set(row.id, { id: row.id, title: row.title }); slides.set(row.id, row.items.map((c) => c.id)); },
    appendSlides: (rowId, items) => { slides.get(rowId).push(...items.map((c) => c.id)); }
  };
  applyLiveRowsPlan(first, ops);
  const rowOne = rows.get('1');
  const rowTwo = rows.get('2');

  const page2 = [
    ...page1,
    { id: 'c', name: 'C', tv_genre_id: '1' },
    { id: 'd', name: 'D', tv_genre_id: '3' },
    { id: 'e', name: 'E', tv_genre_id: '1' }
  ];
  const second = planLiveRowsAppend({
    channels: page2,
    categories,
    renderedIds: first.renderedIds,
    existingRowIds: new Set(rows.keys())
  });
  assert.deepEqual(second.create.map((row) => row.id), ['3'], 'only the new genre gets a row');
  assert.deepEqual(second.append, [{ rowId: '1', items: [page2[2], page2[4]] }]);
  assert.equal(second.append[0].items.length, 2, 'N new slides for the right genre row');
  assert.deepEqual([...second.renderedIds], ['a', 'b', 'c', 'd', 'e']);

  applyLiveRowsPlan(second, ops);
  assert.equal(rows.get('1'), rowOne, 'existing row element identity preserved');
  assert.equal(rows.get('2'), rowTwo);
  assert.deepEqual(slides.get('1'), ['a', 'c', 'e']);
  assert.deepEqual(slides.get('3'), ['d']);
  assert.equal(rows.size, 3);

  // Nothing new → no-op plan.
  const third = planLiveRowsAppend({ channels: page2, categories, renderedIds: second.renderedIds, existingRowIds: new Set(rows.keys()) });
  assert.deepEqual(third.create, []);
  assert.deepEqual(third.append, []);
  assert.equal(third.changed, false);
});

test('channels.js: a page-1 refresh on a multi-page store swaps only the first page and keeps page/hasMore', async () => {
  installBrowserStubs();
  const { channelState } = await import('../../src/state/channels.js');
  const { apiService } = await import('../../src/services/api.js');
  const { storageService } = await import('../../src/services/storage.js');
  const { store } = await import('../../src/state/store.js');

  const cats = [{ id: '1', title: 'TV' }];
  const pages = {
    1: { channels: [{ id: 'a', tv_genre_id: '1' }, { id: 'b', tv_genre_id: '1' }], categories: cats, pagination: { page: 1, total_items: 6, total_pages: 3, has_more: true } },
    2: { channels: [{ id: 'c', tv_genre_id: '1' }, { id: 'd', tv_genre_id: '1' }], categories: cats, pagination: { page: 2, total_items: 6, total_pages: 3, has_more: true } }
  };
  const refreshedPage1 = { channels: [{ id: 'a2', tv_genre_id: '1' }, { id: 'b2', tv_genre_id: '1' }], categories: cats, pagination: { page: 1, total_items: 6, total_pages: 3, has_more: true } };

  let refreshed = false;
  apiService.fetchChannels = async (page) => (page === 1 && refreshed ? refreshedPage1 : pages[page]);
  storageService.getCachedChannels = () => null;
  storageService.setCachedChannels = () => true;

  channelState.reset();
  channelState.pagination.limit = 2;
  await channelState.loadPage(1);
  await channelState.loadMore();
  assert.deepEqual(store.getState().channels.map((c) => c.id), ['a', 'b', 'c', 'd']);
  assert.equal(channelState.getPaginationState().page, 2);

  refreshed = true;
  const result = await channelState.loadPage(1, false);
  assert.deepEqual(result.channels.map((c) => c.id), ['a2', 'b2', 'c', 'd'], 'first page swapped in place');
  assert.deepEqual(store.getState().channels.map((c) => c.id), ['a2', 'b2', 'c', 'd']);
  assert.equal(result.pagination.page, 2, 'page is not reset to 1');
  assert.equal(result.pagination.hasMore, true);

  // Single-page store: a page-1 load replaces the list as before.
  channelState.reset();
  channelState.pagination.limit = 2;
  refreshed = false;
  await channelState.loadPage(1);
  refreshed = true;
  const replaced = await channelState.loadPage(1, false);
  assert.deepEqual(replaced.channels.map((c) => c.id), ['a2', 'b2']);
  assert.equal(replaced.pagination.page, 1);
});

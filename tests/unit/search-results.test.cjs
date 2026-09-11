const test = require('node:test');
const assert = require('node:assert/strict');

// Task E: search result ranking, grouping, summary and recent searches.

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(String(key), String(value)),
    removeItem: (key) => data.delete(key),
    _data: data
  };
}

test('rankSearchResults: exact > starts-with > word-boundary > contains, stable within groups, input untouched', async () => {
  const { rankSearchResults } = await import('../../src/utils/search-results.js');
  const results = [
    { id: 'a', name: 'The Dune Chronicles' },      // word-boundary contains
    { id: 'b', name: 'Dune: Part Two (English)' },  // starts-with
    { id: 'c', name: 'Undune' },                    // plain contains
    { id: 'd', name: 'Dune (English)' },            // exact after cleaning
    { id: 'e', name: 'Sand Dune Beach' },           // word-boundary contains (after a)
    { id: 'f', name: 'Unrelated Movie' },           // no match, last
    { id: 'g', name: 'DUNE' }                       // exact (case-insensitive), after d
  ];
  const ranked = rankSearchResults(results, 'dune');
  assert.deepEqual(ranked.map((r) => r.id), ['d', 'g', 'b', 'a', 'e', 'c', 'f']);
  assert.deepEqual(results.map((r) => r.id), ['a', 'b', 'c', 'd', 'e', 'f', 'g'], 'input order untouched');
  assert.notEqual(ranked, results, 'returns a copy');
  assert.equal(ranked[0], results[3], 'items are the same objects');
});

test('rankSearchResults: query is trimmed/case-insensitive, year tags are kept, empty query keeps order', async () => {
  const { rankSearchResults } = await import('../../src/utils/search-results.js');
  const results = [
    { id: 1, name: 'Dune (2021)' },
    { id: 2, name: 'Dune (Hindi Dubbed)' },
    { id: 3, name: 'Dune' }
  ];
  assert.deepEqual(rankSearchResults(results, '  DUNE ').map((r) => r.id), [2, 3, 1], 'language tags are stripped, "(2021)" is not');
  assert.deepEqual(rankSearchResults(results, 'dune (2021)').map((r) => r.id), [1, 2, 3], 'exact match on the raw year form');
  assert.deepEqual(rankSearchResults(results, '').map((r) => r.id), [1, 2, 3]);
  assert.deepEqual(rankSearchResults(results, null).map((r) => r.id), [1, 2, 3]);
  assert.deepEqual(rankSearchResults(null, 'x'), []);
  assert.deepEqual(rankSearchResults([{ id: 1, name: null }, { id: 2 }], 'x').map((r) => r.id), [1, 2]);
  // Regex metacharacters in the query never throw.
  assert.deepEqual(rankSearchResults([{ id: 1, name: 'C++ (English)' }, { id: 2, name: 'C' }], 'c++').map((r) => r.id), [1, 2]);
});

test('groupSearchResults: live by type, series via predicate, everything else is a movie', async () => {
  const { groupSearchResults } = await import('../../src/utils/search-results.js');
  const results = [
    { id: 1, type: 'vod', name: 'Show', category_name: 'HINDI | DUBBED SERIES' },
    { id: 2, type: 'live', name: 'CNN NEWS', category_name: 'HINDI | DUBBED SERIES' },
    { id: 3, type: 'vod', name: 'Movie', category_name: 'ENGLISH | LATEST MOVIES' },
    { id: 4, type: 'vod', name: 'Show 2', category_name: 'ENGLISH | SERIES' },
    { id: 5, name: 'Untyped movie', category_name: 'HINDI | LATEST MOVIES' }
  ];
  const groups = groupSearchResults(results, {
    isSeries: (item) => /SERIES/i.test(item.category_name || '')
  });
  assert.deepEqual(groups.series.map((r) => r.id), [1, 4]);
  assert.deepEqual(groups.movies.map((r) => r.id), [3, 5]);
  assert.deepEqual(groups.live.map((r) => r.id), [2], 'live wins over the series predicate');
  assert.deepEqual(groupSearchResults([], {}), { series: [], movies: [], live: [] });
  assert.deepEqual(groupSearchResults(null), { series: [], movies: [], live: [] });
  // Default predicate: category_name containing "series".
  const fallback = groupSearchResults([{ id: 1, type: 'vod', category_name: 'ENGLISH | SERIES' }, { id: 2, type: 'vod', category_name: 'ENGLISH | MOVIES' }]);
  assert.deepEqual(fallback.series.map((r) => r.id), [1]);
  assert.deepEqual(fallback.movies.map((r) => r.id), [2]);
});

test('formatSearchSummary: No results / 1 result / breakdown without zero groups', async () => {
  const { formatSearchSummary } = await import('../../src/utils/search-results.js');
  assert.equal(formatSearchSummary({ series: [], movies: [], live: [] }), 'No results');
  assert.equal(formatSearchSummary(null), 'No results');
  assert.equal(formatSearchSummary({ series: [], movies: [{}], live: [] }), '1 result');
  assert.equal(formatSearchSummary({ series: [], movies: [], live: [{}] }), '1 result');
  assert.equal(
    formatSearchSummary({ series: [{}, {}, {}], movies: new Array(14).fill({}), live: [{}, {}] }),
    '19 results · 3 series · 14 movies · 2 channels'
  );
  assert.equal(formatSearchSummary({ series: [{}], movies: [{}], live: [] }), '2 results · 1 series · 1 movie');
  assert.equal(formatSearchSummary({ series: [], movies: [{}, {}], live: [{}] }), '3 results · 2 movies · 1 channel');
  assert.equal(formatSearchSummary({ series: [], movies: [{}, {}, {}], live: [] }), '3 results', 'single group → no redundant breakdown');
});

test('recent searches: newest first, dedupe case-insensitively, trim, ignore < 2 chars, max 8', async () => {
  const { readRecentSearches, pushRecentSearch, clearRecentSearches } = await import('../../src/utils/search-results.js');
  const storage = memoryStorage();

  assert.deepEqual(readRecentSearches(storage), []);
  assert.deepEqual(pushRecentSearch(storage, '  dune '), ['dune']);
  assert.deepEqual(pushRecentSearch(storage, 'Batman'), ['Batman', 'dune']);
  assert.deepEqual(pushRecentSearch(storage, 'DUNE'), ['DUNE', 'Batman'], 'case-insensitive dedupe keeps the latest spelling on top');
  assert.deepEqual(pushRecentSearch(storage, 'x'), ['DUNE', 'Batman'], 'single character ignored');
  assert.deepEqual(pushRecentSearch(storage, '   '), ['DUNE', 'Batman'], 'blank ignored');
  assert.deepEqual(pushRecentSearch(storage, null), ['DUNE', 'Batman']);
  assert.deepEqual(readRecentSearches(storage), ['DUNE', 'Batman']);
  assert.equal(storage.getItem('iptv_recent_searches'), JSON.stringify(['DUNE', 'Batman']));

  for (let i = 1; i <= 10; i += 1) pushRecentSearch(storage, `query ${i}`);
  const list = readRecentSearches(storage);
  assert.equal(list.length, 8);
  assert.deepEqual(list.slice(0, 3), ['query 10', 'query 9', 'query 8']);
  assert.ok(!list.includes('DUNE') && !list.includes('Batman'), 'oldest entries fall off');

  clearRecentSearches(storage);
  assert.deepEqual(readRecentSearches(storage), []);
  assert.equal(storage.getItem('iptv_recent_searches'), null);
});

test('recent searches: corrupt or missing storage never throws', async () => {
  const { readRecentSearches, pushRecentSearch, clearRecentSearches } = await import('../../src/utils/search-results.js');
  const storage = memoryStorage();
  storage.setItem('iptv_recent_searches', '{not json');
  assert.deepEqual(readRecentSearches(storage), []);
  storage.setItem('iptv_recent_searches', JSON.stringify([1, null, 'ok', '', 'a', 'fine']));
  assert.deepEqual(readRecentSearches(storage), ['ok', 'fine'], 'non-strings and too-short entries dropped');
  assert.deepEqual(readRecentSearches(null), []);
  assert.deepEqual(readRecentSearches(undefined), []);
  assert.deepEqual(pushRecentSearch(null, 'dune'), ['dune'], 'no storage → in-memory result only');
  assert.doesNotThrow(() => clearRecentSearches(null));
  const throwing = {
    getItem() { throw new Error('quota'); },
    setItem() { throw new Error('quota'); },
    removeItem() { throw new Error('quota'); }
  };
  assert.deepEqual(readRecentSearches(throwing), []);
  assert.deepEqual(pushRecentSearch(throwing, 'dune'), ['dune']);
  assert.doesNotThrow(() => clearRecentSearches(throwing));
});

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
  // A raw exact title ('DUNE') outranks one that is only exact after tag
  // stripping ('Dune (English)'); the rest is tier order, then input order.
  assert.deepEqual(ranked.map((r) => r.id), ['g', 'd', 'b', 'a', 'e', 'c', 'f']);
  assert.deepEqual(results.map((r) => r.id), ['a', 'b', 'c', 'd', 'e', 'f', 'g'], 'input order untouched');
  assert.notEqual(ranked, results, 'returns a copy');
  assert.equal(ranked[0], results[6], 'items are the same objects');
});

test('rankSearchResults: raw exact beats cleaned exact, word boundaries are checked on both sides', async () => {
  const { rankSearchResults } = await import('../../src/utils/search-results.js');
  // Review finding: 'Dune (Part Two)' cleaned to 'dune' used to outrank the real 'Dune'.
  const partTwo = [
    { id: 'p2', name: 'Dune (Part Two)' },
    { id: 'd', name: 'Dune' },
    { id: 's', name: 'Dunes of Arrakis' }
  ];
  assert.deepEqual(rankSearchResults(partTwo, 'dune').map((r) => r.id), ['d', 'p2', 's']);

  // 'dune' inside 'dunes' is not a whole word: plain contains, behind a real word hit.
  const boundaries = [
    { id: 'in', name: 'Sand Dunes Beach' },
    { id: 'word', name: 'The Dune Chronicles' },
    { id: 'un', name: 'Undune' }
  ];
  assert.deepEqual(rankSearchResults(boundaries, 'dune').map((r) => r.id), ['word', 'in', 'un']);
  // Punctuation and end of string count as boundaries.
  assert.deepEqual(rankSearchResults([{ id: 1, name: 'Return to Dunes' }, { id: 2, name: 'Return to Dune.' }, { id: 3, name: 'Return to Dune' }], 'dune').map((r) => r.id), [2, 3, 1]);
});

test('rankSearchResults: query is trimmed/case-insensitive, year tags are kept, empty query keeps order', async () => {
  const { rankSearchResults } = await import('../../src/utils/search-results.js');
  const results = [
    { id: 1, name: 'Dune (Hindi Dubbed)' },
    { id: 2, name: 'Dune' },
    { id: 3, name: 'Dune (2021)' }
  ];
  assert.deepEqual(rankSearchResults(results, '  DUNE ').map((r) => r.id), [2, 1, 3], 'language tags are stripped, "(2021)" is not');
  assert.deepEqual(rankSearchResults(results, 'dune (2021)').map((r) => r.id), [3, 1, 2], 'exact match on the raw year form beats non-matches');
  assert.deepEqual(rankSearchResults(results, 'dune (hindi dubbed)').map((r) => r.id), [1, 2, 3], 'a query carrying a tag still matches the raw title first');
  assert.deepEqual(rankSearchResults(results, '').map((r) => r.id), [1, 2, 3]);
  assert.deepEqual(rankSearchResults(results, null).map((r) => r.id), [1, 2, 3]);
  assert.deepEqual(rankSearchResults(null, 'x'), []);
  assert.deepEqual(rankSearchResults([{ id: 1, name: null }, { id: 2 }], 'x').map((r) => r.id), [1, 2]);
  // Regex metacharacters in the query never throw.
  assert.deepEqual(rankSearchResults([{ id: 1, name: 'C++ (English)' }, { id: 2, name: 'C' }], 'c++').map((r) => r.id), [1, 2]);
  assert.deepEqual(rankSearchResults([{ id: 1, name: 'Plain' }, { id: 2, name: 'C++ (English)' }], 'c++ (').map((r) => r.id), [2, 1], 'unbalanced parentheses in the query are literal');
});

test('rankSearchResults: comparator is a total order (stable across engines, ties by input index)', async () => {
  const { rankSearchResults } = await import('../../src/utils/search-results.js');
  const results = Array.from({ length: 60 }, (_, i) => ({ id: i, name: i % 3 === 0 ? `Dune ${i}` : (i % 3 === 1 ? `The Dune ${i}` : `Nope ${i}`) }));
  const ranked = rankSearchResults(results, 'dune').map((r) => r.id);
  const startsWith = ranked.slice(0, 20);
  const wordHits = ranked.slice(20, 40);
  const misses = ranked.slice(40);
  assert.deepEqual(startsWith, startsWith.slice().sort((a, b) => a - b), 'starts-with hits keep input order');
  assert.deepEqual(wordHits, wordHits.slice().sort((a, b) => a - b), 'word hits keep input order');
  assert.deepEqual(misses, misses.slice().sort((a, b) => a - b), 'misses keep input order');
  assert.ok(startsWith.every((id) => id % 3 === 0) && wordHits.every((id) => id % 3 === 1) && misses.every((id) => id % 3 === 2));
  assert.deepEqual(rankSearchResults(results, 'dune').map((r) => r.id), ranked, 'deterministic across calls');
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
  // Corrupt-but-parseable shapes and hand-edited duplicates.
  storage.setItem('iptv_recent_searches', JSON.stringify({ 0: 'obj' }));
  assert.deepEqual(readRecentSearches(storage), [], 'a JSON object is not a list');
  storage.setItem('iptv_recent_searches', JSON.stringify('just a string'));
  assert.deepEqual(readRecentSearches(storage), []);
  storage.setItem('iptv_recent_searches', JSON.stringify(['Dune', ' dune ', 'DUNE', 'Batman', 'batman', 'Alien']));
  assert.deepEqual(readRecentSearches(storage), ['Dune', 'Batman', 'Alien'], 'stored duplicates collapse case-insensitively, first (newest) wins');
  storage.setItem('iptv_recent_searches', JSON.stringify(Array.from({ length: 30 }, (_, i) => `q${i}`)));
  assert.equal(readRecentSearches(storage).length, 8, 'oversized stored lists are capped on read');
  // A corrupt value is replaced, not appended to, by the next push.
  storage.setItem('iptv_recent_searches', '{not json');
  assert.deepEqual(pushRecentSearch(storage, 'dune'), ['dune']);
  assert.equal(storage.getItem('iptv_recent_searches'), JSON.stringify(['dune']));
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
  // Quota exceeded on write only: the merged list is still returned and the
  // previously stored list survives untouched.
  const quota = memoryStorage();
  pushRecentSearch(quota, 'alien');
  const original = quota.setItem;
  quota.setItem = () => { throw new Error('QuotaExceededError'); };
  assert.deepEqual(pushRecentSearch(quota, 'dune'), ['dune', 'alien']);
  assert.deepEqual(readRecentSearches(quota), ['alien'], 'stored value unchanged after a failed write');
  quota.setItem = original;
  assert.deepEqual(pushRecentSearch(quota, 'dune'), ['dune', 'alien']);
  // Storage objects without the full API are tolerated.
  assert.deepEqual(pushRecentSearch({ getItem: () => null }, 'dune'), ['dune']);
  assert.doesNotThrow(() => clearRecentSearches({}));
  assert.deepEqual(readRecentSearches({}), []);
});

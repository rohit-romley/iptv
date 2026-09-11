const test = require('node:test');
const assert = require('node:assert/strict');

const {
  extractYearFromPortalItem,
  pickBestTmdbMatch,
  matchPortalItemToTmdb,
  matchTmdbToCatalog,
  isNearExactTitle,
  isPrefixOrContainment,
  tokenOverlapScore,
  normalizeForMatch
} = require('../../services/title-matcher.js');

test('extractYearFromPortalItem prefers year field then trailing (YYYY)', () => {
  assert.equal(extractYearFromPortalItem({ year: '2018', name: 'Thing' }), '2018');
  assert.equal(extractYearFromPortalItem({ name: 'Dangal (Hindi) (2016)' }), '2016');
  assert.equal(extractYearFromPortalItem({ name: 'No Year (English)' }), null);
});

test('near-exact and prefix/containment helpers', () => {
  assert.equal(isNearExactTitle('The Dark Knight', 'Dark Knight'), true);
  assert.equal(isNearExactTitle('Dangal', 'Dangal 2'), false);
  assert.equal(isPrefixOrContainment('The Dark Kn', 'The Dark Knight'), true);
  assert.equal(isPrefixOrContainment('Knight', 'The Dark Knight'), true);
  assert.ok(tokenOverlapScore('The Dark Knight', 'Dark Knight Rises') > 0.3);
  assert.equal(normalizeForMatch('Film: Subtitle (English)'), 'film subtitle');
});

test('with year: prefer exact year; do not take results[0] blindly', () => {
  const results = [
    { id: 1, title: 'Wrong Hit', release_date: '2010-01-01', popularity: 99 },
    { id: 2, title: 'Correct Movie', release_date: '2018-05-01', popularity: 10 },
    { id: 3, title: 'Correct Movie', release_date: '2018-06-01', popularity: 40 }
  ];
  const picked = pickBestTmdbMatch('Correct Movie', '2018', results);
  assert.ok(picked);
  assert.equal(picked.tmdb_id, 3); // same year + higher popularity among year matches
  assert.equal(picked.year, '2018');
});

test('±1 year only allowed with prefix/containment', () => {
  const ok = pickBestTmdbMatch('The Dark Kn', '2008', [
    { id: 10, title: 'The Dark Knight', release_date: '2009-01-01', popularity: 50 }
  ]);
  assert.ok(ok);
  assert.equal(ok.tmdb_id, 10);
  assert.equal(ok.reason, 'year_plus_minus_1_prefix');

  const blocked = pickBestTmdbMatch('Unrelated Title', '2008', [
    { id: 11, title: 'Totally Different', release_date: '2009-01-01', popularity: 90 }
  ]);
  assert.equal(blocked, null);
});

test('no year requires near-exact title only', () => {
  const miss = pickBestTmdbMatch('The Dark Kn', null, [
    { id: 1, title: 'The Dark Knight', release_date: '2008-01-01', popularity: 100 }
  ]);
  assert.equal(miss, null);

  const hit = pickBestTmdbMatch('The Dark Knight', null, [
    { id: 1, title: 'Dark Knight', release_date: '2008-01-01', popularity: 100 }
  ]);
  assert.ok(hit);
  assert.equal(hit.tmdb_id, 1);
  assert.equal(hit.reason, 'no_year_near_exact');
});

test('matchPortalItemToTmdb cleans portal tags before matching', () => {
  const match = matchPortalItemToTmdb(
    { name: 'Dangal (Hindi) (4K)', year: '2016' },
    [
      { id: 99, title: 'Other', release_date: '2016-01-01', popularity: 80 },
      { id: 55, title: 'Dangal', release_date: '2016-12-21', popularity: 40 }
    ]
  );
  assert.ok(match);
  assert.equal(match.tmdb_id, 55);
});

test('matchTmdbToCatalog intersects by tmdb_id or title+year', () => {
  const catalog = [
    { id: 'p1', cleaned_title: 'Dangal', year: '2016', tmdb_id: null },
    { id: 'p2', cleaned_title: 'Other', year: '2010', tmdb_id: 777 }
  ];

  const byId = matchTmdbToCatalog({ id: 777, title: 'Whatever', release_date: '2010-01-01' }, catalog);
  assert.equal(byId.id, 'p2');

  const byTitle = matchTmdbToCatalog({ id: 55, title: 'Dangal', release_date: '2016-12-21' }, catalog);
  assert.equal(byTitle.id, 'p1');

  const none = matchTmdbToCatalog({ id: 1, title: 'Missing', release_date: '1999-01-01' }, catalog);
  assert.equal(none, null);
});

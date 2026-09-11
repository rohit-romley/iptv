const test = require('node:test');
const assert = require('node:assert/strict');

const { matchTmdbPoolToCatalog } = require('../../services/tmdb-client.js');

test('matchTmdbPoolToCatalog returns playable catalog rows only once each', () => {
  const catalog = [
    { id: '10', cleaned_title: 'Dangal', year: '2016', tmdb_id: 55 },
    { id: '11', cleaned_title: 'Inception', year: '2010', tmdb_id: null }
  ];
  const pool = [
    { id: 55, title: 'Dangal', release_date: '2016-12-21', popularity: 40 },
    { id: 27205, title: 'Inception', release_date: '2010-07-16', popularity: 90 },
    { id: 999, title: 'Missing', release_date: '1999-01-01', popularity: 1 },
    { id: 55, title: 'Dangal Dup', release_date: '2016-12-21', popularity: 1 }
  ];

  const matched = matchTmdbPoolToCatalog(pool, catalog);
  assert.equal(matched.length, 2);
  assert.deepEqual(matched.map((m) => m.catalog.id).sort(), ['10', '11']);
  assert.equal(matched.find((m) => m.catalog.id === '10').meta.tmdb_id, 55);
});

test('matchTmdbPoolToCatalog skips CAM catalog rows', () => {
  const catalog = [
    { id: '10', cleaned_title: 'Dangal', year: '2016', tmdb_id: 55, category_title: 'HINDI | MOVIES' },
    { id: '99', cleaned_title: 'Cam Dangal', year: '2016', tmdb_id: 55, category_title: 'HINDI | LATEST CAM MOVIES' }
  ];
  const pool = [
    { id: 55, title: 'Dangal', release_date: '2016-12-21', popularity: 40 }
  ];

  const matched = matchTmdbPoolToCatalog(pool, catalog);
  assert.equal(matched.length, 1);
  assert.equal(matched[0].catalog.id, '10');
});

test('matchTmdbPoolToCatalog indexes catalog once so a Home-sized scan stays fast', () => {
  const catalog = [];
  for (let i = 0; i < 4000; i += 1) {
    catalog.push({
      id: String(i),
      cleaned_title: `Random Title ${i} (English)`,
      year: String(2000 + (i % 25)),
      tmdb_id: i === 42 ? 55 : null,
      category_title: 'ENGLISH | MOVIES'
    });
  }
  const pool = [];
  for (let i = 0; i < 50; i += 1) {
    pool.push({
      id: 1000 + i,
      title: `Other Film ${i}`,
      release_date: '2016-01-01',
      popularity: 10
    });
  }
  pool.push({
    id: 55,
    title: 'Random Title 42',
    release_date: '2017-01-01',
    popularity: 40
  });

  const started = Date.now();
  const matched = matchTmdbPoolToCatalog(pool, catalog);
  const elapsedMs = Date.now() - started;
  assert.ok(elapsedMs < 3500, `expected <3500ms, took ${elapsedMs}ms`);
  assert.equal(matched.some((row) => row.catalog.id === '42'), true);
});

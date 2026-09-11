const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('historySignature is stable for same events regardless of order', () => {
  const { historySignature } = require('../../services/rec-engine');
  const a = historySignature([
    { id: '2', timestamp: 20 },
    { id: '1', timestamp: 10 }
  ]);
  const b = historySignature([
    { id: '1', watched_at: 10 },
    { id: '2', watched_at: 20 }
  ]);
  assert.equal(a, b);
  assert.notEqual(a, historySignature([{ id: '1', timestamp: 11 }]));
});

test('scoreCandidate rewards cast overlap and excludes watched ids', () => {
  const { buildTasteProfile, scoreCandidate } = require('../../services/rec-engine');
  const taste = buildTasteProfile([
    {
      id: 'w1',
      director: 'Nolan',
      actors: 'Bale, Freeman',
      language: 'en',
      cleaned_title: 'The Dark Knight'
    }
  ]);
  assert.equal(
    scoreCandidate({ id: 'w1', director: 'Nolan', actors: 'Bale', language: 'en' }, taste),
    -Infinity
  );
  const score = scoreCandidate(
    {
      id: 'c1',
      director: 'Nolan',
      actors: 'Bale, Oldman',
      language: 'en',
      cleaned_title: 'Batman Begins',
      tmdb_id: 1
    },
    taste,
    { trendingIds: new Set(['c1']), ratings: new Map([['c1', { rating: '8.2' }]]) }
  );
  assert.ok(score > 40);
  assert.equal(
    scoreCandidate(
      {
        id: 'cam1',
        director: 'Nolan',
        actors: 'Bale',
        language: 'en',
        cleaned_title: 'Cam Batman',
        category_title: 'ENGLISH | CAM'
      },
      taste
    ),
    -Infinity
  );
});

test('buildRecommendations returns playable rows only and caches by signature', async () => {
  const { CatalogCache } = require('../../services/catalog-cache');
  const { buildRecommendations, ROW_IDS } = require('../../services/rec-engine');

  const dbPath = path.join(os.tmpdir(), `iptv-rec-${Date.now()}.db`);
  const cache = new CatalogCache(dbPath);

  cache.upsertItems([
    {
      id: '101',
      raw_name: 'Seed Movie (English)',
      cleaned_title: 'Seed Movie',
      year: '2020',
      language: 'en',
      kind: 'movie',
      director: 'Jane Doe',
      actors: 'Alice, Bob',
      category_title: 'ENGLISH | MOVIES',
      screenshot: '/seed.jpg'
    },
    {
      id: '201',
      raw_name: 'Similar En (English)',
      cleaned_title: 'Similar En',
      year: '2021',
      language: 'en',
      kind: 'movie',
      director: 'Jane Doe',
      actors: 'Alice, Carol',
      category_title: 'ENGLISH | MOVIES',
      screenshot: '/en.jpg'
    },
    {
      id: '301',
      raw_name: 'Hindi Hit (Hindi)',
      cleaned_title: 'Hindi Hit',
      year: '2019',
      language: 'hi',
      kind: 'movie',
      director: 'Raj',
      actors: 'Dev',
      category_title: 'HINDI | MOVIES',
      screenshot: '/hi.jpg'
    },
    {
      id: '401',
      raw_name: 'Trending Playable (English)',
      cleaned_title: 'Trending Playable',
      year: '2022',
      language: 'en',
      kind: 'movie',
      director: 'Other',
      actors: 'Zed',
      category_title: 'ENGLISH | MOVIES',
      tmdb_id: 99901,
      screenshot: '/tr.jpg'
    },
    {
      id: '501',
      raw_name: 'Cam Rip (English)',
      cleaned_title: 'Cam Rip',
      year: '2021',
      language: 'en',
      kind: 'movie',
      director: 'Jane Doe',
      actors: 'Alice, Bob',
      category_title: 'ENGLISH | CAM',
      screenshot: '/cam.jpg'
    }
  ]);
  cache.setSyncState({
    category_id: '5',
    category_title: 'ENGLISH | MOVIES',
    language: 'en',
    last_sync_at: Date.now(),
    item_count: 4
  });

  const history = [
    {
      id: '101',
      name: 'Seed Movie (English)',
      year: '2020',
      type: 'vod',
      timestamp: Date.now(),
      category_name: 'ENGLISH | MOVIES'
    }
  ];

  const first = await buildRecommendations({
    history,
    cache,
    skipLlm: true,
    getVodList: async () => ({ movies: [{ id: '201' }, { id: '999999' }] }),
    enrich: async () => new Map([['201', { rating: '7.5', provider: 'omdb' }]]),
    rerank: async () => null
  });

  assert.equal(first.fromCache, false);
  const ids = first.groups.map((g) => g.id);
  assert.ok(ids.includes(ROW_IDS.FOR_YOU_EN));
  const en = first.groups.find((g) => g.id === ROW_IDS.FOR_YOU_EN);
  assert.ok(en.items.every((item) => item.id !== '101'));
  assert.ok(en.items.every((item) => item.id !== '501'));
  assert.ok(en.items.some((item) => String(item.id) === '201'));
  assert.equal(en.items.find((i) => i.id === '201').rating, '7.5');

  const because = first.groups.find((g) => String(g.id).startsWith('because-watched-'));
  assert.ok(because);
  assert.match(because.title, /Because you watched/i);
  assert.ok(because.items.every((item) => item.id !== '101'));
  assert.ok(because.items.every((item) => item.id !== '501'));

  // Unknown portal ids must never appear
  for (const group of first.groups) {
    for (const item of group.items) {
      assert.ok(cache.hasItem(item.id), `unknown id ${item.id}`);
    }
  }

  const second = await buildRecommendations({
    history,
    cache,
    skipLlm: true,
    enrich: async () => {
      throw new Error('should not enrich on cache hit');
    }
  });
  assert.equal(second.fromCache, true);
  assert.deepEqual(
    second.groups.map((g) => g.id),
    first.groups.map((g) => g.id)
  );

  cache.close();
  fs.unlinkSync(dbPath);
});

test('buildRecommendations drops title Cam tags from Hindi For You and Because you watched', async () => {
  const { CatalogCache } = require('../../services/catalog-cache');
  const { buildRecommendations, ROW_IDS, scoreCandidate, buildTasteProfile } = require('../../services/rec-engine');

  const dbPath = path.join(os.tmpdir(), `iptv-rec-camtitle-${Date.now()}.db`);
  const cache = new CatalogCache(dbPath);

  cache.upsertItems([
    {
      id: '101',
      raw_name: 'Seed Hindi (Hindi)',
      cleaned_title: 'Seed Hindi',
      year: '2020',
      language: 'hi',
      kind: 'movie',
      director: 'Raj',
      actors: 'Dev',
      category_title: 'HINDI | MOVIES',
      screenshot: '/seed.jpg'
    },
    {
      id: '201',
      raw_name: 'Similar Hindi (Hindi)',
      cleaned_title: 'Similar Hindi',
      year: '2021',
      language: 'hi',
      kind: 'movie',
      director: 'Raj',
      actors: 'Dev, Anya',
      category_title: 'HINDI | MOVIES',
      screenshot: '/hi.jpg'
    },
    {
      id: '601',
      raw_name: 'Toy Story 5 (Hindi) (Cam)',
      cleaned_title: 'Toy Story 5',
      year: '2026',
      language: 'hi',
      kind: 'movie',
      director: 'Raj',
      actors: 'Dev',
      category_title: 'HINDI | MOVIES',
      screenshot: '/cam.jpg'
    },
    {
      id: '701',
      raw_name: 'The Camera',
      cleaned_title: 'The Camera',
      year: '2020',
      language: 'hi',
      kind: 'movie',
      director: 'Raj',
      actors: 'Dev',
      category_title: 'HINDI | MOVIES',
      screenshot: '/camera.jpg'
    },
    {
      id: '801',
      raw_name: 'Cameo',
      cleaned_title: 'Cameo',
      year: '2021',
      language: 'hi',
      kind: 'movie',
      director: 'Raj',
      actors: 'Dev',
      category_title: 'HINDI | MOVIES',
      screenshot: '/cameo.jpg'
    }
  ]);

  const taste = buildTasteProfile([
    {
      id: '101',
      director: 'Raj',
      actors: 'Dev',
      language: 'hi',
      cleaned_title: 'Seed Hindi'
    }
  ]);
  assert.equal(
    scoreCandidate({
      id: '601',
      raw_name: 'Toy Story 5 (Hindi) (Cam)',
      cleaned_title: 'Toy Story 5',
      director: 'Raj',
      actors: 'Dev',
      language: 'hi',
      category_title: 'HINDI | MOVIES'
    }, taste),
    -Infinity
  );
  assert.ok(scoreCandidate({
    id: '701',
    raw_name: 'The Camera',
    cleaned_title: 'The Camera',
    director: 'Raj',
    actors: 'Dev',
    language: 'hi',
    category_title: 'HINDI | MOVIES'
  }, taste) > 0);

  const first = await buildRecommendations({
    history: [
      {
        id: '101',
        name: 'Seed Hindi (Hindi)',
        year: '2020',
        type: 'vod',
        timestamp: Date.now(),
        category_name: 'HINDI | MOVIES'
      }
    ],
    cache,
    skipLlm: true,
    getVodList: async () => ({ movies: [{ id: '201' }] }),
    enrich: async () => new Map(),
    rerank: async () => null
  });

  const hi = first.groups.find((g) => g.id === ROW_IDS.FOR_YOU_HI);
  assert.ok(hi);
  assert.ok(hi.items.every((item) => item.id !== '601'));
  assert.ok(hi.items.every((item) => !/\(cam\)/i.test(String(item.name || ''))));
  assert.ok(hi.items.some((item) => String(item.id) === '201'));
  assert.ok(hi.items.some((item) => String(item.id) === '701'));
  assert.ok(hi.items.some((item) => String(item.id) === '801'));

  const because = first.groups.find((g) => String(g.id).startsWith('because-watched-'));
  assert.ok(because);
  assert.ok(because.items.every((item) => item.id !== '601'));
  assert.ok(because.items.every((item) => !/\(cam\)/i.test(String(item.name || ''))));

  cache.close();
  fs.unlinkSync(dbPath);
});

test('POST /api/vod/recommendations is registered before category route', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../server.js'), 'utf8');
  const recIdx = source.indexOf("app.post('/api/vod/recommendations'");
  const catIdx = source.indexOf("app.get('/api/vod/:categoryId'");
  assert.ok(recIdx !== -1);
  assert.ok(recIdx < catIdx);
});

test('rating endpoint no-ops CAM before getRating', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../server.js'), 'utf8');
  const start = source.indexOf("app.get('/api/vod/:id/rating'");
  assert.ok(start !== -1);
  const method = source.slice(start, source.indexOf('// =============================================================================', start));
  assert.match(method, /isCamCategory/);
  assert.match(method, /isCamVodItem/);
});

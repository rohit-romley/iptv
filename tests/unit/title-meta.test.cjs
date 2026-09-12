const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { TitleMetaCache, titleKey, seasonKey, FOUND_TTL_MS, NOT_FOUND_TTL_MS } = require('../../services/title-meta-cache.js');
const { createTitleMetaService, tmdbImageProxyUrl, preferredMediaOrder } = require('../../services/title-meta.js');

// ---------------------------------------------------------------------------
// TMDB fixtures
// ---------------------------------------------------------------------------

const BREAKING_BAD_SEARCH = [
  { id: 62000, name: 'Breaking Bad: The Movie', first_air_date: '2018-01-01', popularity: 5 },
  { id: 1396, name: 'Breaking Bad', first_air_date: '2008-01-20', popularity: 400 }
];

const BREAKING_BAD_DETAIL = {
  id: 1396,
  name: 'Breaking Bad',
  original_name: 'Breaking Bad',
  tagline: 'All Hail the King',
  overview: 'A chemistry teacher…',
  backdrop_path: '/bb-backdrop.jpg',
  poster_path: '/bb-poster.jpg',
  genres: [{ id: 80, name: 'Crime' }, { id: 18, name: 'Drama' }],
  episode_run_time: [47],
  first_air_date: '2008-01-20',
  vote_average: 8.9,
  vote_count: 12000,
  number_of_seasons: 5,
  number_of_episodes: 62,
  created_by: [{ name: 'Vince Gilligan' }],
  seasons: [
    { season_number: 0, name: 'Specials', episode_count: 10, poster_path: '/s0.jpg', air_date: '2009-02-17' },
    { season_number: 1, name: 'Season 1', episode_count: 7, poster_path: '/s1.jpg', air_date: '2008-01-20' },
    { season_number: 2, name: 'Season 2', episode_count: 13, poster_path: null, air_date: '2009-03-08' }
  ],
  external_ids: { imdb_id: 'tt0903747' },
  content_ratings: { results: [{ iso_3166_1: 'GB', rating: '18' }, { iso_3166_1: 'US', rating: 'TV-MA' }] },
  credits: {
    cast: Array.from({ length: 10 }, (_, i) => ({
      name: i === 0 ? 'Bryan Cranston' : `Actor ${i}`,
      character: i === 0 ? 'Walter White' : `Role ${i}`,
      profile_path: i === 0 ? '/cranston.jpg' : null
    })),
    crew: [{ job: 'Producer', name: 'Someone' }, { job: 'Director', name: 'Michelle MacLaren' }]
  },
  videos: {
    results: [
      { site: 'Vimeo', type: 'Trailer', key: 'nope', official: true },
      { site: 'YouTube', type: 'Teaser', key: 'teaser1', official: true },
      { site: 'YouTube', type: 'Trailer', key: 'unofficial1', official: false },
      { site: 'YouTube', type: 'Trailer', key: 'HhesaQXLuRY', official: true }
    ]
  },
  images: { logos: [{ file_path: '/logo-de.png', iso_639_1: 'de' }, { file_path: '/logo-en.png', iso_639_1: 'en' }] },
  recommendations: {
    results: [
      { id: 60059, name: 'Better Call Saul', first_air_date: '2015-02-08', media_type: 'tv' },
      { id: 1399, name: 'Game of Thrones', first_air_date: '2011-04-17', media_type: 'tv' },
      { id: 777, name: 'Adult Show', first_air_date: '2011-04-17', media_type: 'tv', adult: true }
    ]
  },
  similar: {
    results: [
      { id: 60059, name: 'Better Call Saul', first_air_date: '2015-02-08' },
      { id: 4607, name: 'Lost', first_air_date: '2004-09-22' }
    ]
  }
};

const BREAKING_BAD_SEASON_1 = {
  id: 3572,
  name: 'Season 1',
  overview: 'High school chemistry teacher…',
  poster_path: '/s1.jpg',
  season_number: 1,
  episodes: [
    { episode_number: 1, name: 'Pilot', overview: 'Walter…', still_path: '/e1.jpg', runtime: 58, air_date: '2008-01-20', vote_average: 8.3 },
    { episode_number: 2, name: "Cat's in the Bag...", overview: '…', still_path: null, runtime: 48, air_date: '2008-01-27', vote_average: 8.1 }
  ]
};

const HEAT_SEARCH = [
  { id: 949, title: 'Heat', release_date: '1995-12-15', popularity: 60 },
  { id: 1001, title: 'Heat', release_date: '1986-03-07', popularity: 10 }
];

const HEAT_DETAIL = {
  id: 949,
  title: 'Heat',
  original_title: 'Heat',
  tagline: 'A Los Angeles crime saga.',
  overview: 'Obsessive master thief…',
  backdrop_path: '/heat-backdrop.jpg',
  poster_path: '/heat-poster.jpg',
  genres: [{ id: 28, name: 'Action' }, { id: 80, name: 'Crime' }],
  runtime: 170,
  release_date: '1995-12-15',
  vote_average: 7.9,
  vote_count: 6000,
  external_ids: { imdb_id: 'tt0113277' },
  release_dates: {
    results: [
      { iso_3166_1: 'US', release_dates: [{ certification: '', type: 1 }, { certification: 'R', type: 3 }] }
    ]
  },
  credits: {
    cast: [{ name: 'Al Pacino', character: 'Vincent Hanna', profile_path: '/pacino.jpg' }],
    crew: [{ job: 'Director', name: 'Michael Mann' }]
  },
  videos: { results: [{ site: 'YouTube', type: 'Teaser', key: 'teaserOnly', official: false }] },
  images: { logos: [] },
  recommendations: { results: [] },
  similar: { results: [{ id: 111, title: 'Collateral', release_date: '2004-08-04' }] }
};

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

const tempDirs = [];

function tempDbPath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'title-meta-svc-'));
  tempDirs.push(dir);
  return path.join(dir, 'meta.db');
}

test.after(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function catalogRows() {
  return [
    { id: '100', raw_name: 'Breaking Bad (English)', cleaned_title: 'Breaking Bad', year: '2008', category_id: '42', category_title: 'ENGLISH | SERIES', kind: 'series', added: '2026-01-05 10:00:00', screenshot: '/shots/bb.jpg', tmdb_id: null },
    { id: '443355', raw_name: 'Better Call Saul (English)', cleaned_title: 'Better Call Saul', year: '2015', category_id: '42', category_title: 'ENGLISH | SERIES', kind: 'series', added: '2026-01-04 10:00:00', screenshot: '/shots/bcs.jpg', tmdb_id: 60059 },
    { id: '200', raw_name: 'Game of Thrones (English)', cleaned_title: 'Game of Thrones', year: '2011', category_id: '42', category_title: 'ENGLISH | SERIES', kind: 'series', added: '2026-01-03 10:00:00', screenshot: '/shots/got.jpg', tmdb_id: null },
    { id: '300', raw_name: 'Adult Show (English)', cleaned_title: 'Adult Show', year: '2011', category_id: '73', category_title: 'ADULT | GENERAL', kind: 'series', added: '2026-01-02 10:00:00', screenshot: null, tmdb_id: 777 },
    { id: '400', raw_name: 'Lost (Cam)', cleaned_title: 'Lost', year: '2004', category_id: '42', category_title: 'ENGLISH | SERIES', kind: 'series', added: '2026-01-01 10:00:00', screenshot: null, tmdb_id: null },
    { id: '501', raw_name: 'Filler One (English)', cleaned_title: 'Filler One', year: '2020', category_id: '42', category_title: 'ENGLISH | SERIES', kind: 'series', added: '2025-12-30 10:00:00', screenshot: '/shots/f1.jpg', tmdb_id: null },
    { id: '502', raw_name: 'Filler Two (English)', cleaned_title: 'Filler Two', year: '2020', category_id: '42', category_title: 'ENGLISH | SERIES', kind: 'series', added: '2025-12-31 10:00:00', screenshot: '/shots/f2.jpg', tmdb_id: null },
    { id: '600', raw_name: 'Other Category (English)', cleaned_title: 'Other Category', year: '2020', category_id: '5', category_title: 'ENGLISH | LATEST MOVIES', kind: 'movie', added: '2026-01-06 10:00:00', screenshot: null, tmdb_id: null },
    { id: '900', raw_name: 'Heat (English)', cleaned_title: 'Heat', year: '1995', category_id: '5', category_title: 'ENGLISH | LATEST MOVIES', kind: 'movie', added: '2026-01-01 10:00:00', screenshot: '/shots/heat.jpg', tmdb_id: null }
  ];
}

function fakeCatalog(rows = catalogRows()) {
  const matchWrites = [];
  return {
    matchWrites,
    getItem: (id) => rows.find((r) => r.id === String(id)) || null,
    findItems: () => rows.slice().sort((a, b) => (a.added < b.added ? 1 : -1)),
    setMatchIds: (id, match) => { matchWrites.push({ id: String(id), ...match }); return true; }
  };
}

function fakeTmdb(overrides = {}) {
  const calls = [];
  const routes = {
    '/search/tv': (q) => (/breaking bad/i.test(q.query) ? { results: BREAKING_BAD_SEARCH } : { results: [] }),
    '/search/movie': (q) => (/^heat$/i.test(q.query) ? { results: HEAT_SEARCH } : { results: [] }),
    '/tv/1396': () => BREAKING_BAD_DETAIL,
    '/tv/1396/season/1': () => BREAKING_BAD_SEASON_1,
    '/movie/949': () => HEAT_DETAIL,
    ...overrides
  };
  const tmdbGet = async (route, query = {}) => {
    calls.push({ path: route, query });
    const handler = routes[route];
    if (!handler) return null;
    const out = handler(query);
    if (out instanceof Error) throw out;
    return out;
  };
  return { tmdbGet, calls };
}

function harness(opts = {}) {
  let current = 1_700_000_000_000;
  const cache = new TitleMetaCache(tempDbPath(), { now: () => current });
  const catalog = opts.catalog || fakeCatalog();
  const tmdb = opts.tmdb || fakeTmdb();
  const service = createTitleMetaService({
    tmdbGet: tmdb.tmdbGet,
    tmdbConfigured: opts.tmdbConfigured || (() => true),
    catalog,
    cache,
    now: () => current,
    logger: { log() {}, warn() {}, error() {} }
  });
  return {
    service,
    cache,
    catalog,
    tmdb,
    advance: (ms) => { current += ms; }
  };
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

test('tmdbImageProxyUrl wraps a TMDB path in the same-origin image proxy', () => {
  assert.equal(
    tmdbImageProxyUrl('/xxx.jpg', 'w1280'),
    '/api/image?url=https%3A%2F%2Fimage.tmdb.org%2Ft%2Fp%2Fw1280%2Fxxx.jpg'
  );
  assert.equal(tmdbImageProxyUrl(null, 'w500'), null);
  assert.equal(tmdbImageProxyUrl('', 'w500'), null);
});

test('preferredMediaOrder: explicit kind wins; auto uses the category regex', () => {
  assert.deepEqual(preferredMediaOrder('series', ''), ['tv', 'movie']);
  assert.deepEqual(preferredMediaOrder('movie', 'ENGLISH | SERIES'), ['movie', 'tv']);
  assert.deepEqual(preferredMediaOrder('auto', 'ENGLISH | SERIES'), ['tv', 'movie']);
  assert.deepEqual(preferredMediaOrder('auto', 'HINDI | WEB SERIES'), ['tv', 'movie']);
  assert.deepEqual(preferredMediaOrder('auto', 'ENGLISH | TV SHOWS'), ['tv', 'movie']);
  assert.deepEqual(preferredMediaOrder('auto', 'ENGLISH | ANIME'), ['tv', 'movie']);
  assert.deepEqual(preferredMediaOrder('auto', 'ENGLISH | LATEST MOVIES 4K UHD'), ['movie', 'tv']);
  assert.deepEqual(preferredMediaOrder(undefined, undefined), ['movie', 'tv']);
});

// ---------------------------------------------------------------------------
// Series mapping
// ---------------------------------------------------------------------------

test('series: maps TMDB tv detail to the contract shape', async () => {
  const h = harness();
  const meta = await h.service.getTitleMeta({
    vodId: '100', title: 'Breaking Bad (English)', year: '2008', kind: 'series', category: 'ENGLISH | SERIES'
  });

  assert.equal(meta.found, true);
  assert.equal(meta.tmdbId, 1396);
  assert.equal(meta.kind, 'series');
  assert.equal(meta.imdbId, 'tt0903747');
  assert.equal(meta.title, 'Breaking Bad');
  assert.equal(meta.originalTitle, 'Breaking Bad');
  assert.equal(meta.tagline, 'All Hail the King');
  assert.equal(meta.overview, 'A chemistry teacher…');
  assert.equal(meta.backdrop, tmdbImageProxyUrl('/bb-backdrop.jpg', 'w1280'));
  assert.equal(meta.poster, tmdbImageProxyUrl('/bb-poster.jpg', 'w500'));
  assert.equal(meta.logo, tmdbImageProxyUrl('/logo-en.png', 'w500'));
  assert.deepEqual(meta.genres, ['Crime', 'Drama']);
  assert.equal(meta.runtime, 47);
  assert.equal(meta.year, '2008');
  assert.equal(meta.certification, 'TV-MA');
  assert.equal(meta.voteAverage, 8.9);
  assert.equal(meta.voteCount, 12000);
  assert.equal(meta.cast.length, 8);
  assert.deepEqual(meta.cast[0], { name: 'Bryan Cranston', character: 'Walter White', profile: tmdbImageProxyUrl('/cranston.jpg', 'w185') });
  assert.equal(meta.cast[1].profile, null);
  assert.equal(meta.director, 'Michelle MacLaren');
  assert.deepEqual(meta.creators, ['Vince Gilligan']);
  assert.equal(meta.numberOfSeasons, 5);
  assert.equal(meta.numberOfEpisodes, 62);
  // Specials (season 0) are dropped when regular seasons exist.
  assert.deepEqual(meta.seasons, [
    { number: 1, name: 'Season 1', episodeCount: 7, poster: tmdbImageProxyUrl('/s1.jpg', 'w300'), airDate: '2008-01-20' },
    { number: 2, name: 'Season 2', episodeCount: 13, poster: null, airDate: '2009-03-08' }
  ]);
  // Official YouTube Trailer preferred over unofficial trailer and teaser.
  assert.equal(meta.trailerKey, 'HhesaQXLuRY');
  assert.equal('similarCandidates' in meta, false);

  // Detail call carries the append_to_response list in one request.
  const detail = h.tmdb.calls.find((c) => c.path === '/tv/1396');
  for (const part of ['external_ids', 'credits', 'videos', 'content_ratings', 'recommendations', 'similar', 'images']) {
    assert.ok(detail.query.append_to_response.includes(part), `missing ${part}`);
  }
  // Season 1 is not fetched when episode_run_time is present.
  assert.equal(h.tmdb.calls.some((c) => c.path === '/tv/1396/season/1'), false);
  h.cache.close();
});

test('series: similar maps recommendations then similar onto catalog rows (tmdb_id first, then title+year), drops self/adult/CAM, dedupes', async () => {
  const h = harness();
  const meta = await h.service.getTitleMeta({ vodId: '100', title: 'Breaking Bad (English)', year: '2008', kind: 'series' });

  const ids = meta.similar.map((s) => s.id);
  // 60059 → by tmdb_id; 1399 → Game of Thrones by title+year; 777 adult dropped; Lost (Cam) dropped.
  assert.deepEqual(ids.slice(0, 2), ['443355', '200']);
  assert.equal(ids.includes('300'), false, 'adult row must be dropped');
  assert.equal(ids.includes('400'), false, 'CAM row must be dropped');
  assert.equal(ids.includes('100'), false, 'the title itself must be excluded');
  assert.equal(new Set(ids).size, ids.length, 'no duplicate tiles');

  assert.deepEqual(meta.similar[0], {
    id: '443355',
    name: 'Better Call Saul (English)',
    screenshot_uri: '/shots/bcs.jpg',
    year: '2015',
    category_id: '42',
    category_title: 'ENGLISH | SERIES',
    kind: 'series'
  });

  // Fewer than 6 matched → padded with newest rows from the same category_id (not other categories), up to 12.
  assert.ok(ids.includes('501') && ids.includes('502'), 'padding from same category');
  assert.equal(ids.includes('600'), false, 'other category must not be used for padding');
  assert.deepEqual(ids.slice(2), ['502', '501'], 'padding is newest-first by added');
  h.cache.close();
});

test('similar: catalog index is built once, reused past its TTL while the sync version is unchanged, rebuilt when it changes', async () => {
  const rows = catalogRows();
  let reads = 0;
  let version = 'v1';
  const catalog = { ...fakeCatalog(rows), getCatalogSyncVersion: () => version };
  const inner = catalog.findItems;
  catalog.findItems = (...args) => { reads += 1; return inner(...args); };
  const h = harness({ catalog });
  const args = { vodId: '100', title: 'Breaking Bad (English)', year: '2008', kind: 'series' };

  await h.service.getTitleMeta(args);
  await h.service.getTitleMeta(args);
  assert.equal(reads, 1, 'index reused within TTL');

  h.advance(11 * 60 * 1000);
  await h.service.getTitleMeta(args);
  assert.equal(reads, 1, 'TTL elapsed but catalog unchanged → no rebuild');

  version = 'v2';
  h.advance(11 * 60 * 1000);
  const meta = await h.service.getTitleMeta(args);
  assert.equal(reads, 2, 'catalog changed → rebuilt');
  assert.deepEqual(meta.similar.map((s) => s.id).slice(0, 2), ['443355', '200']);
  h.cache.close();
});

test('similar: year-less candidates only match a unique near-exact title; ±1 year is accepted when exact is absent', async () => {
  const rows = catalogRows();
  rows.push({ id: '701', raw_name: 'Heat (English)', cleaned_title: 'Heat', year: '1986', category_id: '5', category_title: 'ENGLISH | LATEST MOVIES', kind: 'movie', added: '2025-01-01 10:00:00', screenshot: null, tmdb_id: null });
  const detail = {
    ...HEAT_DETAIL,
    recommendations: { results: [
      { id: 5001, title: 'Heat' }, // no year, two catalog "Heat" rows → ambiguous, skipped
      { id: 5002, name: 'Game of Thrones', first_air_date: '2012-01-01', media_type: 'tv' }, // ±1 → GoT (2011)
      { id: 5003, title: 'Heat', release_date: '1986-06-06' } // exact 1986 → 701
    ] },
    similar: { results: [] }
  };
  const h = harness({ catalog: fakeCatalog(rows), tmdb: fakeTmdb({ '/movie/949': () => detail }) });
  const meta = await h.service.getTitleMeta({ vodId: '900', title: 'Heat (English)', year: '1995', kind: 'movie' });
  assert.deepEqual(meta.similar.map((s) => s.id).slice(0, 2), ['200', '701']);
  h.cache.close();
});

test('similar: a candidate never matches a catalog row of the other kind (tmdb_id namespaces collide; same-titled movie ≠ series)', async () => {
  const rows = catalogRows();
  // Movie row whose tmdb_id happens to equal Game of Thrones' *tv* id (1399).
  rows.push({ id: '800', raw_name: 'Unrelated Film (English)', cleaned_title: 'Unrelated Film', year: '2011', category_id: '5', category_title: 'ENGLISH | LATEST MOVIES', kind: 'movie', added: '2026-02-01 10:00:00', screenshot: null, tmdb_id: 1399 });
  // Movie row titled exactly like the Lost series recommendation (same year).
  rows.push({ id: '801', raw_name: 'Lost (English)', cleaned_title: 'Lost', year: '2004', category_id: '5', category_title: 'ENGLISH | LATEST MOVIES', kind: 'movie', added: '2026-02-02 10:00:00', screenshot: null, tmdb_id: null });
  // Series row with the Breaking Bad *movie* id (62000) — a movie candidate must not pick it up either.
  // (Different category from the title so it cannot arrive via same-category padding.)
  rows.push({ id: '802', raw_name: 'Unrelated Show (English)', cleaned_title: 'Unrelated Show', year: '2018', category_id: '9', category_title: 'HINDI | WEB SERIES', kind: 'series', added: '2026-02-03 10:00:00', screenshot: null, tmdb_id: 62000 });
  // Row without a movie/series kind still matches by id.
  rows.push({ id: '803', raw_name: 'Kindless (English)', cleaned_title: 'Kindless', year: '2020', category_id: '9', category_title: 'ENGLISH | MISC', kind: 'other', added: '2026-02-04 10:00:00', screenshot: null, tmdb_id: 4242 });
  const detail = {
    ...BREAKING_BAD_DETAIL,
    recommendations: { results: [
      { id: 1399, name: 'Game of Thrones', first_air_date: '2011-04-17', media_type: 'tv' },
      { id: 4607, name: 'Lost', first_air_date: '2004-09-22', media_type: 'tv' },
      { id: 62000, title: 'Breaking Bad: The Movie', release_date: '2018-01-01', media_type: 'movie' },
      { id: 4242, name: 'Kindless', first_air_date: '2020-01-01', media_type: 'tv' }
    ] },
    similar: { results: [] }
  };
  const h = harness({ catalog: fakeCatalog(rows), tmdb: fakeTmdb({ '/tv/1396': () => detail }) });
  const meta = await h.service.getTitleMeta({ vodId: '100', title: 'Breaking Bad (English)', year: '2008', kind: 'series' });
  const ids = meta.similar.map((s) => s.id);
  assert.equal(ids.includes('800'), false, 'tv id must not hit a movie row with the same tmdb_id');
  assert.ok(ids.includes('200'), 'falls through to the title+year match on the series row');
  assert.equal(ids.includes('801'), false, 'tv candidate must not match a same-titled movie row');
  assert.equal(ids.includes('802'), false, 'movie id must not hit a series row with the same tmdb_id');
  assert.ok(ids.includes('803'), 'rows without a movie/series kind are still matched by tmdb_id');
  h.cache.close();
});

test('series: writes the TMDB/IMDB match back onto the catalog row', async () => {
  const h = harness();
  await h.service.getTitleMeta({ vodId: '100', title: 'Breaking Bad (English)', year: '2008', kind: 'series' });
  assert.deepEqual(h.catalog.matchWrites, [
    { id: '100', tmdb_id: 1396, imdb_id: 'tt0903747', resolved_title: 'Breaking Bad', resolved_year: '2008' }
  ]);
  h.cache.close();
});

test('series: runtime falls back to the median of season-1 episode runtimes when episode_run_time is empty', async () => {
  const detail = { ...BREAKING_BAD_DETAIL, episode_run_time: [] };
  const tmdb = fakeTmdb({ '/tv/1396': () => detail });
  const h = harness({ tmdb });
  const meta = await h.service.getTitleMeta({ vodId: '100', title: 'Breaking Bad (English)', year: '2008', kind: 'series' });
  assert.equal(meta.runtime, 53); // median of [58, 48]
  assert.ok(tmdb.calls.some((c) => c.path === '/tv/1396/season/1'));
  // The season-1 fetch is stored under its own key so the season endpoint is a cache hit.
  assert.equal(h.cache.getFresh(seasonKey('100', 1)).episodes.length, 2);
  h.cache.close();
});

// ---------------------------------------------------------------------------
// Movie mapping
// ---------------------------------------------------------------------------

test('movie: maps TMDB movie detail (runtime, US certification, director, teaser fallback, no seasons)', async () => {
  const h = harness();
  const meta = await h.service.getTitleMeta({ vodId: '900', title: 'Heat (English)', year: '1995', kind: 'movie', category: 'ENGLISH | LATEST MOVIES' });

  assert.equal(meta.found, true);
  assert.equal(meta.kind, 'movie');
  assert.equal(meta.tmdbId, 949, 'strict year match picks the 1995 film, not results[0] by popularity');
  assert.equal(meta.imdbId, 'tt0113277');
  assert.equal(meta.runtime, 170);
  assert.equal(meta.year, '1995');
  assert.equal(meta.certification, 'R', 'first non-empty US certification');
  assert.equal(meta.director, 'Michael Mann');
  assert.deepEqual(meta.creators, []);
  assert.equal(meta.numberOfSeasons, null);
  assert.equal(meta.numberOfEpisodes, null);
  assert.deepEqual(meta.seasons, []);
  assert.equal(meta.logo, null);
  assert.equal(meta.trailerKey, 'teaserOnly', 'Teaser is used when no Trailer exists');
  assert.equal(meta.cast.length, 1);
  assert.equal(Array.isArray(meta.similar), true);
  h.cache.close();
});

// ---------------------------------------------------------------------------
// kind:auto selection and fallbacks
// ---------------------------------------------------------------------------

test('kind:auto prefers tv for series-like categories and falls back to movie when tv has no match', async () => {
  const h = harness();
  const meta = await h.service.getTitleMeta({ vodId: '900', title: 'Heat (English)', year: '1995', kind: 'auto', category: 'ENGLISH | WEB SERIES' });
  assert.equal(meta.found, true);
  assert.equal(meta.kind, 'movie');
  const searches = h.tmdb.calls.filter((c) => c.path.startsWith('/search/')).map((c) => c.path);
  assert.equal(searches[0], '/search/tv');
  assert.ok(searches.includes('/search/movie'));
  h.cache.close();
});

test('kind:auto prefers movie for movie categories and searches movie first', async () => {
  const h = harness();
  const meta = await h.service.getTitleMeta({ vodId: '900', title: 'Heat (English)', year: '1995', kind: 'auto', category: 'ENGLISH | LATEST MOVIES 4K UHD' });
  assert.equal(meta.kind, 'movie');
  const searches = h.tmdb.calls.filter((c) => c.path.startsWith('/search/')).map((c) => c.path);
  assert.deepEqual(searches, ['/search/movie']);
  h.cache.close();
});

test('bogus portal year (added year) still resolves via a year-less near-exact retry', async () => {
  const h = harness();
  const meta = await h.service.getTitleMeta({ vodId: '100', title: 'Breaking Bad (English)', year: '2026', kind: 'series' });
  assert.equal(meta.found, true);
  assert.equal(meta.tmdbId, 1396);
  const searches = h.tmdb.calls.filter((c) => c.path === '/search/tv');
  assert.equal(searches[0].query.first_air_date_year, '2026');
  assert.equal(searches[1].query.first_air_date_year, undefined);
  h.cache.close();
});

test('a stored catalog tmdb_id is preferred when it appears in the search results', async () => {
  const rows = catalogRows();
  rows.find((r) => r.id === '900').tmdb_id = 1001;
  const h = harness({ catalog: fakeCatalog(rows), tmdb: fakeTmdb({ '/movie/1001': () => ({ ...HEAT_DETAIL, id: 1001, release_date: '1986-03-07' }) }) });
  const meta = await h.service.getTitleMeta({ vodId: '900', title: 'Heat (English)', year: null, kind: 'movie' });
  assert.equal(meta.tmdbId, 1001);
  h.cache.close();
});

test('a stored catalog tmdb_id is ignored when the hinted result is neither near-exact nor year-plausible', async () => {
  const rows = catalogRows();
  rows.find((r) => r.id === '900').tmdb_id = 2002; // wrong id written earlier by another matcher
  const search = [...HEAT_SEARCH, { id: 2002, title: 'Completely Different', release_date: '1970-01-01', popularity: 99 }];
  const h = harness({ catalog: fakeCatalog(rows), tmdb: fakeTmdb({ '/search/movie': () => ({ results: search }) }) });
  const meta = await h.service.getTitleMeta({ vodId: '900', title: 'Heat (English)', year: '1995', kind: 'movie' });
  assert.equal(meta.tmdbId, 949, 'title-matcher result wins over an implausible hint');
  assert.equal(h.catalog.matchWrites[0].tmdb_id, 949, 'the corrected id is written back');
  h.cache.close();
});

test('kind:auto prefers movie for movie categories but falls back to tv when movie has no match', async () => {
  const h = harness();
  const meta = await h.service.getTitleMeta({ vodId: '100', title: 'Breaking Bad (English)', year: '2008', kind: 'auto', category: 'ENGLISH | LATEST MOVIES' });
  assert.equal(meta.found, true);
  assert.equal(meta.kind, 'series');
  const searches = h.tmdb.calls.filter((c) => c.path.startsWith('/search/')).map((c) => c.path);
  assert.equal(searches[0], '/search/movie');
  assert.ok(searches.includes('/search/tv'));
  h.cache.close();
});

test('explicit kind falls back to the other media type (returned kind may differ from the requested one)', async () => {
  const h = harness();
  const meta = await h.service.getTitleMeta({ vodId: '100', title: 'Breaking Bad (English)', year: '2008', kind: 'movie' });
  assert.equal(meta.found, true);
  assert.equal(meta.kind, 'series');
  assert.equal(meta.tmdbId, 1396);
  h.cache.close();
});

test('series: Specials (season 0) is kept only when no regular season exists', async () => {
  const detail = { ...BREAKING_BAD_DETAIL, seasons: [{ season_number: 0, name: 'Specials', episode_count: 3, poster_path: null, air_date: '2009-02-17' }] };
  const h = harness({ tmdb: fakeTmdb({ '/tv/1396': () => detail }) });
  const meta = await h.service.getTitleMeta({ vodId: '100', title: 'Breaking Bad (English)', year: '2008', kind: 'series' });
  assert.deepEqual(meta.seasons, [{ number: 0, name: 'Specials', episodeCount: 3, poster: null, airDate: '2009-02-17' }]);
  h.cache.close();
});

// ---------------------------------------------------------------------------
// found:false paths
// ---------------------------------------------------------------------------

test('no confident match → found:false no_match, cached (1d TTL), no catalog write', async () => {
  const h = harness();
  const meta = await h.service.getTitleMeta({ vodId: '501', title: 'Filler One (English)', year: '2020', kind: 'series' });
  assert.deepEqual(meta, { found: false, reason: 'no_match' });
  assert.deepEqual(h.cache.getFresh(titleKey('501')), { found: false, reason: 'no_match' });
  assert.equal(h.catalog.matchWrites.length, 0);
  const before = h.tmdb.calls.length;
  await h.service.getTitleMeta({ vodId: '501', title: 'Filler One (English)', year: '2020', kind: 'series' });
  assert.equal(h.tmdb.calls.length, before, 'served from cache');
  h.cache.close();
});

test('CAM titles / categories are never looked up', async () => {
  const h = harness();
  assert.deepEqual(
    await h.service.getTitleMeta({ vodId: '400', title: 'Lost (Cam)', year: '2004', kind: 'series' }),
    { found: false, reason: 'cam' }
  );
  assert.deepEqual(
    await h.service.getTitleMeta({ vodId: '1', title: 'Heat (English)', year: '1995', kind: 'movie', category: 'ENGLISH | CAM' }),
    { found: false, reason: 'cam' }
  );
  // Catalog row flagged as CAM even if the query title is clean.
  assert.deepEqual(
    await h.service.getTitleMeta({ vodId: '400', title: 'Lost', year: '2004', kind: 'series' }),
    { found: false, reason: 'cam' }
  );
  assert.equal(h.tmdb.calls.length, 0);
  h.cache.close();
});

test('TMDB not configured → found:false tmdb_unconfigured without touching the network', async () => {
  const h = harness({ tmdbConfigured: () => false });
  assert.deepEqual(
    await h.service.getTitleMeta({ vodId: '100', title: 'Breaking Bad (English)', year: '2008', kind: 'series' }),
    { found: false, reason: 'tmdb_unconfigured' }
  );
  assert.equal(h.tmdb.calls.length, 0);
  h.cache.close();
});

test('missing title: unknown vod → no_match without network; known vod falls back to the catalog title', async () => {
  const h = harness();
  assert.deepEqual(await h.service.getTitleMeta({ vodId: 'unknown-1', title: '', kind: 'series' }), { found: false, reason: 'no_match' });
  assert.equal(h.tmdb.calls.length, 0);
  assert.equal(h.cache.get(titleKey('unknown-1')), null, 'nothing to cache when there is no title');

  const meta = await h.service.getTitleMeta({ vodId: '100', kind: 'series' });
  assert.equal(meta.found, true);
  assert.equal(meta.tmdbId, 1396);
  h.cache.close();
});

// ---------------------------------------------------------------------------
// Caching, dedupe, errors
// ---------------------------------------------------------------------------

test('found payload is cached for 7 days and served without TMDB calls; similar is remapped on read', async () => {
  const h = harness();
  const args = { vodId: '100', title: 'Breaking Bad (English)', year: '2008', kind: 'series' };
  const first = await h.service.getTitleMeta(args);
  const callsAfterFirst = h.tmdb.calls.length;
  h.advance(FOUND_TTL_MS - 1000);
  const second = await h.service.getTitleMeta(args);
  assert.equal(h.tmdb.calls.length, callsAfterFirst);
  assert.deepEqual(second, first);
  h.advance(2000);
  await h.service.getTitleMeta(args);
  assert.ok(h.tmdb.calls.length > callsAfterFirst, 'expired → refetched');
  h.cache.close();
});

test('concurrent requests for the same key share one TMDB lookup', async () => {
  const h = harness();
  const args = { vodId: '100', title: 'Breaking Bad (English)', year: '2008', kind: 'series' };
  const [a, b] = await Promise.all([h.service.getTitleMeta(args), h.service.getTitleMeta(args)]);
  assert.deepEqual(a, b);
  assert.equal(h.tmdb.calls.filter((c) => c.path === '/tv/1396').length, 1);
  h.cache.close();
});

test('TMDB error with no cache → found:false tmdb_error, not cached', async () => {
  const tmdb = fakeTmdb({ '/search/tv': () => new Error('ECONNRESET'), '/search/movie': () => null });
  const h = harness({ tmdb });
  const meta = await h.service.getTitleMeta({ vodId: '100', title: 'Breaking Bad (English)', year: '2008', kind: 'series' });
  assert.deepEqual(meta, { found: false, reason: 'tmdb_error' });
  assert.equal(h.cache.get(titleKey('100')), null);
  h.cache.close();
});

test('TMDB HTTP failure (tmdbGet → null) on details → tmdb_error', async () => {
  const tmdb = fakeTmdb({ '/tv/1396': () => null });
  const h = harness({ tmdb });
  const meta = await h.service.getTitleMeta({ vodId: '100', title: 'Breaking Bad (English)', year: '2008', kind: 'series' });
  assert.deepEqual(meta, { found: false, reason: 'tmdb_error' });
  h.cache.close();
});

test('TMDB error with a stale cache row → serves the stale payload', async () => {
  const h = harness();
  const args = { vodId: '100', title: 'Breaking Bad (English)', year: '2008', kind: 'series' };
  const fresh = await h.service.getTitleMeta(args);
  h.advance(FOUND_TTL_MS + 1);
  // Break TMDB for the refetch.
  const broken = fakeTmdb({ '/search/tv': () => new Error('down') });
  const service = createTitleMetaService({
    tmdbGet: broken.tmdbGet,
    tmdbConfigured: () => true,
    catalog: h.catalog,
    cache: h.cache,
    logger: { log() {}, warn() {}, error() {} }
  });
  const stale = await service.getTitleMeta(args);
  assert.equal(stale.found, true);
  assert.equal(stale.tmdbId, fresh.tmdbId);
  assert.deepEqual(stale.similar, fresh.similar);
  h.cache.close();
});

test('TMDB error with only a stale no_match row → tmdb_error (stale miss is not re-served), row left untouched', async () => {
  const h = harness();
  const args = { vodId: '501', title: 'Filler One (English)', year: '2020', kind: 'series' };
  assert.deepEqual(await h.service.getTitleMeta(args), { found: false, reason: 'no_match' });
  const missRow = h.cache.get(titleKey('501'));
  h.advance(NOT_FOUND_TTL_MS + 1);
  const broken = fakeTmdb({ '/search/tv': () => new Error('down'), '/search/movie': () => null });
  const service = createTitleMetaService({
    tmdbGet: broken.tmdbGet, tmdbConfigured: () => true, catalog: h.catalog, cache: h.cache,
    logger: { log() {}, warn() {}, error() {} }
  });
  assert.deepEqual(await service.getTitleMeta(args), { found: false, reason: 'tmdb_error' });
  const after = h.cache.get(titleKey('501'));
  assert.equal(after.fetchedAt, missRow.fetchedAt, 'tmdb_error is never cached — the old miss row is untouched');
  assert.deepEqual(after.payload, { found: false, reason: 'no_match' });
  h.cache.close();
});

// ---------------------------------------------------------------------------
// Season endpoint
// ---------------------------------------------------------------------------

test('season: maps TMDB season detail and caches under season:<vodId>:<n>', async () => {
  const h = harness();
  const season = await h.service.getSeasonMeta({ vodId: '100', seasonNumber: 1, title: 'Breaking Bad (English)', year: '2008' });
  assert.equal(season.found, true);
  assert.equal(season.tmdbId, 1396);
  assert.equal(season.seasonNumber, 1);
  assert.equal(season.name, 'Season 1');
  assert.equal(season.overview, 'High school chemistry teacher…');
  assert.equal(season.poster, tmdbImageProxyUrl('/s1.jpg', 'w500'));
  assert.equal(season.episodes.length, 2);
  assert.deepEqual(season.episodes[0], {
    number: 1, name: 'Pilot', overview: 'Walter…', still: tmdbImageProxyUrl('/e1.jpg', 'w300'), runtime: 58, airDate: '2008-01-20', voteAverage: 8.3
  });
  assert.equal(season.episodes[1].still, null);
  assert.deepEqual(h.cache.getFresh(seasonKey('100', 1)), season);

  const calls = h.tmdb.calls.length;
  const again = await h.service.getSeasonMeta({ vodId: '100', seasonNumber: 1, title: 'Breaking Bad (English)', year: '2008' });
  assert.deepEqual(again, season);
  assert.equal(h.tmdb.calls.length, calls, 'season served from cache');
  h.cache.close();
});

test('season: reuses the cached title match (no second search) and reports unknown seasons as no_match', async () => {
  const h = harness();
  await h.service.getTitleMeta({ vodId: '100', title: 'Breaking Bad (English)', year: '2008', kind: 'series' });
  const before = h.tmdb.calls.length;
  await h.service.getSeasonMeta({ vodId: '100', seasonNumber: 1 });
  const newCalls = h.tmdb.calls.slice(before).map((c) => c.path);
  assert.deepEqual(newCalls, ['/tv/1396/season/1']);

  const missing = await h.service.getSeasonMeta({ vodId: '100', seasonNumber: 9 });
  assert.deepEqual(missing, { found: false, reason: 'no_match' });
  h.cache.close();
});

test('season: when the title cannot be matched the season is found:false with the title reason', async () => {
  const h = harness();
  assert.deepEqual(
    await h.service.getSeasonMeta({ vodId: '501', seasonNumber: 1, title: 'Filler One (English)', year: '2020' }),
    { found: false, reason: 'no_match' }
  );
  assert.deepEqual(
    await h.service.getSeasonMeta({ vodId: '400', seasonNumber: 1, title: 'Lost (Cam)' }),
    { found: false, reason: 'cam' }
  );
  h.cache.close();
});

test('season: TMDB failure → tmdb_error uncached, or stale payload when present', async () => {
  const h = harness();
  const args = { vodId: '100', seasonNumber: 1, title: 'Breaking Bad (English)', year: '2008' };
  const good = await h.service.getSeasonMeta(args);
  h.advance(FOUND_TTL_MS + 1);
  const broken = fakeTmdb({ '/tv/1396/season/1': () => new Error('down') });
  const service = createTitleMetaService({
    tmdbGet: broken.tmdbGet, tmdbConfigured: () => true, catalog: h.catalog, cache: h.cache,
    logger: { log() {}, warn() {}, error() {} }
  });
  assert.deepEqual(await service.getSeasonMeta(args), good);

  const h2 = harness({ tmdb: fakeTmdb({ '/tv/1396/season/1': () => null }) });
  assert.deepEqual(await h2.service.getSeasonMeta(args), { found: false, reason: 'tmdb_error' });
  assert.equal(h2.cache.get(seasonKey('100', 1)), null);
  h.cache.close();
  h2.cache.close();
});

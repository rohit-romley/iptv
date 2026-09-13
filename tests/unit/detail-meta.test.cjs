const test = require('node:test');
const assert = require('node:assert/strict');

// Task C: pure helpers behind the Netflix-style detail modal.

const load = () => import('../../src/utils/detail-meta.js');

test('formatRuntime renders hours and minutes, empty for unknown', async () => {
  const { formatRuntime } = await load();
  assert.equal(formatRuntime(118), '1h 58m');
  assert.equal(formatRuntime(47), '47m');
  assert.equal(formatRuntime(120), '2h');
  assert.equal(formatRuntime('95'), '1h 35m');
  assert.equal(formatRuntime(null), '');
  assert.equal(formatRuntime(0), '');
  assert.equal(formatRuntime(NaN), '');
  assert.equal(formatRuntime(-4), '');
});

test('buildMetaLine drops empties and uses seasons instead of runtime for series', async () => {
  const { buildMetaLine } = await load();
  assert.deepEqual(
    buildMetaLine({ year: '2024', runtime: 118, rating: 7.2, certification: 'PG-13', quality: '4K' }),
    ['2024', '1h 58m', '⭐ 7.2', 'PG-13', '4K']
  );
  assert.deepEqual(
    buildMetaLine({ year: 2008, runtime: 47, numberOfSeasons: 3, rating: 8.94 }),
    ['2008', '3 Seasons', '⭐ 8.9']
  );
  assert.deepEqual(buildMetaLine({ numberOfSeasons: 1 }), ['1 Season']);
  assert.deepEqual(buildMetaLine({ year: '2019-05-01', rating: 0, certification: '' }), ['2019']);
  assert.deepEqual(buildMetaLine({}), []);
  assert.deepEqual(buildMetaLine(null), []);
});

test('parseTitleTags splits language/quality suffixes from the display title', async () => {
  const { parseTitleTags } = await load();
  assert.deepEqual(parseTitleTags('Wentworth (English)'), { title: 'Wentworth', language: 'English', quality: '' });
  assert.deepEqual(parseTitleTags('Dune (Hindi) (4K)'), { title: 'Dune', language: 'Hindi', quality: '4K' });
  assert.deepEqual(parseTitleTags('Some Movie [HD]'), { title: 'Some Movie', language: '', quality: 'HD' });
  assert.deepEqual(parseTitleTags('Novak Djokovic: The Wolf in Winter (English)'), {
    title: 'Novak Djokovic: The Wolf in Winter', language: 'English', quality: ''
  });
  // Years are tags in parseDisplayTitle; the wrapper keeps { title, language, quality }.
  assert.deepEqual(parseTitleTags('Dune (2021)'), { title: 'Dune', language: '', quality: '' });
  assert.equal(parseTitleTags('Reacher (Hindi) - HINDI | DUBBED SERIES').title, 'Reacher');
  assert.deepEqual(parseTitleTags('Dune (HDR)'), { title: 'Dune', language: '', quality: 'HDR' });
  assert.deepEqual(parseTitleTags(''), { title: '', language: '', quality: '' });
  assert.deepEqual(parseTitleTags(null), { title: '', language: '', quality: '' });
});

test('progressPercent and formatTimeLeft are defensive', async () => {
  const { progressPercent, formatTimeLeft } = await load();
  assert.equal(progressPercent({ position: 600, duration: 3000 }), 20);
  assert.equal(progressPercent({ position: 2999, duration: 3000 }), 100);
  assert.equal(progressPercent({ position: 10, duration: 0 }), 0);
  assert.equal(progressPercent(null), 0);
  assert.equal(formatTimeLeft({ position: 600, duration: 4320 }), '1h 02m left');
  assert.equal(formatTimeLeft({ position: 3000, duration: 3120 }), '2m left');
  assert.equal(formatTimeLeft({ position: 10 }), '');
  assert.equal(formatTimeLeft(null), '');
});

test('progressBarWidth agrees with the Resume threshold and never renders an invisible sliver', async () => {
  const { progressBarWidth } = await load();
  assert.equal(progressBarWidth(null), 0);
  assert.equal(progressBarWidth({ position: 0, duration: 3000 }), 0);
  assert.equal(progressBarWidth({ position: 5, duration: 3000 }), 0, 'exactly 5 s is not "in progress" (watch-status.js)');
  assert.equal(progressBarWidth({ position: 12.98, duration: 3276 }), 2, 'rounds to 0% but is resumable → 2% floor');
  assert.equal(progressBarWidth({ position: 40, duration: 3276 }), 2, '1% → floor');
  assert.equal(progressBarWidth({ position: 900, duration: 3000 }), 30);
  assert.equal(progressBarWidth({ position: 2990, duration: 3000 }), 100, 'complete entries keep their real width');
  assert.equal(progressBarWidth({ position: 2700, duration: 3000 }), 90);
  assert.equal(progressBarWidth({ position: 30 }), 2, 'unknown duration but resumable → floor');
});

test('pickNextUpEpisode prefers the latest in-progress episode', async () => {
  const { pickNextUpEpisode } = await load();
  const seasons = [{ id: 's2', season_number: 2 }, { id: 's1', season_number: 1 }];
  const episodesBySeason = {
    1: [{ id: 'e1', number: 1 }, { id: 'e2', number: 2 }, { id: 'e3', number: 3 }],
    2: [{ id: 'e4', number: 1 }, { id: 'e5', number: 2 }]
  };
  const progress = {
    e1: { position: 3000, duration: 3100, timestamp: 10 }, // complete (>= 90%)
    e2: { position: 700, duration: 3000, timestamp: 30 }, // in progress, newest
    e4: { position: 400, duration: 3000, timestamp: 20 } // in progress, older
  };
  const pick = pickNextUpEpisode({ seasons, episodesBySeason, progressBySeasonEpisode: progress });
  assert.equal(pick.season.id, 's1');
  assert.equal(pick.episode.id, 'e2');
  assert.equal(pick.resume, true);
});

test('pickNextUpEpisode falls back to the first unwatched by (season, number), then the first episode', async () => {
  const { pickNextUpEpisode } = await load();
  const seasons = [{ id: 's1', season_number: 1 }, { id: 's2', season_number: 2 }];
  const episodesBySeason = {
    1: [{ id: 'e3', number: 3 }, { id: 'e1', number: 1 }, { id: 'e2', number: 2 }],
    2: [{ id: 'e4', number: 1 }]
  };
  // e1 complete, e2 barely started (<= 5 s counts as unwatched), e3 complete.
  const progress = {
    e1: { position: 2900, duration: 3000 },
    e2: { position: 3, duration: 3000 },
    e3: { position: 2950, duration: 3000 }
  };
  const pick = pickNextUpEpisode({ seasons, episodesBySeason, progressBySeasonEpisode: progress });
  assert.equal(pick.season.id, 's1');
  assert.equal(pick.episode.id, 'e2');
  assert.equal(pick.resume, false);

  // Everything watched → first episode of the first season.
  const allDone = { e1: progress.e1, e2: progress.e1, e3: progress.e3, e4: progress.e1 };
  const first = pickNextUpEpisode({ seasons, episodesBySeason, progressBySeasonEpisode: allDone });
  assert.equal(first.season.id, 's1');
  assert.equal(first.episode.id, 'e1');
  assert.equal(first.resume, false);

  // Progress keyed by "season:episode" is honoured too.
  const keyed = pickNextUpEpisode({
    seasons,
    episodesBySeason,
    progressBySeasonEpisode: { '1:1': { position: 600, duration: 3000 } }
  });
  assert.equal(keyed.episode.id, 'e1');
  assert.equal(keyed.resume, true);

  // Nothing loaded → null, never throws.
  assert.equal(pickNextUpEpisode({ seasons, episodesBySeason: {}, progressBySeasonEpisode: {} }), null);
  assert.equal(pickNextUpEpisode({}), null);
});

test('pickNextUpSeason follows the most recent progress entry, else the first season', async () => {
  const { pickNextUpSeason } = await load();
  const seasons = [{ id: 's3', season_number: 3 }, { id: 's1', season_number: 1 }, { id: 's2', season_number: 2 }];
  assert.equal(pickNextUpSeason(seasons, {}).id, 's1');
  assert.equal(pickNextUpSeason(seasons, {
    a: { position: 100, duration: 1000, timestamp: 5, season_number: 3 },
    b: { position: 900, duration: 1000, timestamp: 9, season_number: '2' }
  }).id, 's2');
  assert.equal(pickNextUpSeason([], {}), null);
  assert.equal(pickNextUpSeason(null, null), null);
});

test('isSeasonComplete / nextSeasonAfter drive cross-season next-up', async () => {
  const { isSeasonComplete, nextSeasonAfter } = await load();
  const season1 = { id: 's1', season_number: 1 };
  const seasons = [{ id: 's3', season_number: 3 }, season1, { id: 's2', season_number: 2 }];
  const episodes = [{ id: 'e1', number: 1 }, { id: 'e2', number: 2 }];
  const done = { position: 2900, duration: 3000 };
  assert.equal(isSeasonComplete(episodes, { e1: done, e2: done }, season1), true);
  assert.equal(isSeasonComplete(episodes, { e1: done, e2: { position: 600, duration: 3000 } }, season1), false, 'in progress');
  assert.equal(isSeasonComplete(episodes, { e1: done }, season1), false, 'unwatched');
  assert.equal(isSeasonComplete([], { e1: done }, season1), false, 'no episodes is not complete');
  assert.equal(isSeasonComplete(null, null, season1), false);
  // "season:episode" keys count too.
  assert.equal(isSeasonComplete(episodes, { '1:1': done, '1:2': done }, season1), true);

  assert.equal(nextSeasonAfter(seasons, season1).id, 's2');
  assert.equal(nextSeasonAfter(seasons, { season_number: '2' }).id, 's3');
  assert.equal(nextSeasonAfter(seasons, { season_number: 3 }), null);
  assert.equal(nextSeasonAfter(seasons, {}), null);
  assert.equal(nextSeasonAfter(null, season1), null);
});

test('normalizeProgressMap keeps timestamp/season fields and folds list rows into an id map', async () => {
  const { normalizeProgressMap } = await load();
  const map = { e1: { position: 10, duration: 100, timestamp: 5, season_number: 2, episode_number: 3 } };
  assert.equal(normalizeProgressMap(map), map, 'object maps pass through untouched');
  assert.deepEqual(normalizeProgressMap([
    { episodeId: 'e1', position: 10, duration: 100, timestamp: 5, season_number: 2, episode_number: 3 },
    null,
    { position: 1, duration: 2 }
  ]), { e1: { episodeId: 'e1', position: 10, duration: 100, timestamp: 5, season_number: 2, episode_number: 3 } });
  assert.deepEqual(normalizeProgressMap(null), {});
  assert.deepEqual(normalizeProgressMap('nope'), {});
});

test('playButtonLabel covers movie and series states', async () => {
  const { playButtonLabel } = await load();
  assert.equal(playButtonLabel({ kind: 'movie', progress: null }), 'Play');
  assert.equal(playButtonLabel({ kind: 'movie', progress: { position: 600, duration: 3000 } }), 'Resume');
  assert.equal(playButtonLabel({ kind: 'movie', progress: { position: 2950, duration: 3000 } }), 'Play');
  assert.equal(playButtonLabel({ kind: 'movie', progress: { position: 3, duration: 3000 } }), 'Play');
  assert.equal(playButtonLabel({ kind: 'series', nextUp: null }), 'Play');
  assert.equal(playButtonLabel({
    kind: 'series',
    nextUp: { season: { season_number: 1 }, episode: { number: 3 }, resume: false }
  }), 'Play S1:E3');
  assert.equal(playButtonLabel({
    kind: 'series',
    nextUp: { season: { season_number: '2' }, episode: { number: '10' }, resume: true }
  }), 'Resume S2:E10');
});

test('mergeEpisodeMeta joins portal and TMDB episodes by numeric episode number', async () => {
  const { mergeEpisodeMeta } = await load();
  const portal = [
    { id: 'p1', number: '1', name: 'Episode 1. 2008-01-20' },
    { id: 'p2', number: 2, name: 'Episode 2' },
    { id: 'p9', number: 9, name: 'Episode 9' }
  ];
  const tmdb = [
    { number: 1, name: 'Pilot', overview: 'A chemistry teacher…', still: '/api/image?url=x', runtime: 58, airDate: '2008-01-20', voteAverage: 8.3 },
    { number: 2, name: "Cat's in the Bag...", overview: '', still: null, runtime: 48, airDate: '2008-01-27' }
  ];
  const merged = mergeEpisodeMeta(portal, tmdb);
  assert.equal(merged.length, 3);
  assert.equal(merged[0].id, 'p1');
  assert.deepEqual(merged[0].tmdb, { name: 'Pilot', overview: 'A chemistry teacher…', still: '/api/image?url=x', runtime: 58, airDate: '2008-01-20' });
  assert.equal(merged[1].tmdb.name, "Cat's in the Bag...");
  assert.equal(merged[2].tmdb, null);
  assert.deepEqual(mergeEpisodeMeta(portal, null).map((e) => e.tmdb), [null, null, null]);
  assert.deepEqual(mergeEpisodeMeta(null, tmdb), []);
});

test('episodeDisplayName prefers TMDB, else the cleaned portal name', async () => {
  const { episodeDisplayName } = await load();
  assert.equal(episodeDisplayName({ number: 1, name: 'Episode 1', tmdb: { name: 'Pilot' } }), 'Pilot');
  assert.equal(episodeDisplayName({ number: 3, name: 'Episode 3. 2026-09-11', tmdb: null }), 'Episode 3');
  assert.equal(episodeDisplayName({ number: 4, name: 'Episode 4 - 2026-09-11' }), 'Episode 4');
  assert.equal(episodeDisplayName({ number: 5, name: '' }), 'Episode 5');
  assert.equal(episodeDisplayName({ number: 6, name: 'The Finale' }), 'The Finale');
  assert.equal(episodeDisplayName(null), '');
});

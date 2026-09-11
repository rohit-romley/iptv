const test = require('node:test');
const assert = require('node:assert/strict');

const {
  WATCHED_RATIO,
  SERIES_WATCHED_MIN_EPISODES,
  isProgressWatched,
  isInProgressPlayback,
  isMovieWatched,
  countProgressedEpisodes,
  isSeriesWatched,
  isTitleWatched,
  watchedBadgeModel,
  shouldKeepHistoryItem,
  isTasteEligibleWatchEvent
} = require('../../services/watch-status');

test('movie watched requires 30% or finished, not a few seconds', () => {
  assert.equal(WATCHED_RATIO, 0.3);
  assert.equal(isProgressWatched(6, 600), false);
  assert.equal(isProgressWatched(179, 600), false);
  assert.equal(isProgressWatched(180, 600), true);
  assert.equal(isProgressWatched(540, 600), true);
  assert.equal(isProgressWatched(10, 0), false);
  assert.equal(isMovieWatched({ position: 6, duration: 600 }), false);
  assert.equal(isMovieWatched({ position: 180, duration: 600 }), true);
  assert.equal(isMovieWatched(null), false);
});

test('Continue Watching 5s rule is separate from watched', () => {
  assert.equal(isInProgressPlayback({ position: 6, duration: 600 }), true);
  assert.equal(isMovieWatched({ position: 6, duration: 600 }), false);
  assert.equal(isInProgressPlayback({ position: 3, duration: 600 }), false);
  assert.equal(isInProgressPlayback({ position: 550, duration: 600 }), false);
});

test('series watched requires two progressed episodes', () => {
  assert.equal(SERIES_WATCHED_MIN_EPISODES, 2);
  const one = [{ position: 200, duration: 400 }];
  const two = [
    { position: 200, duration: 400 },
    { position: 360, duration: 400 }
  ];
  const twoShort = [
    { position: 8, duration: 400 },
    { position: 200, duration: 400 }
  ];
  assert.equal(countProgressedEpisodes(one), 1);
  assert.equal(isSeriesWatched(one), false);
  assert.equal(isSeriesWatched(two), true);
  assert.equal(isSeriesWatched(twoShort), false);
  assert.equal(isSeriesWatched({ e1: { position: 200, duration: 400 }, e2: { position: 50, duration: 50 } }), true);
});

test('watched badge helper reflects mark/unmark state', () => {
  const off = watchedBadgeModel(false);
  const on = watchedBadgeModel(true);
  assert.equal(off.watched, false);
  assert.equal(off.pressed, 'false');
  assert.match(off.className, /watched-badge/);
  assert.equal(off.className.includes('is-watched'), false);
  assert.match(off.title, /Mark as watched/i);
  assert.equal(on.watched, true);
  assert.equal(on.pressed, 'true');
  assert.match(on.className, /is-watched/);
  assert.match(on.title, /unwatched/i);
});

test('isTitleWatched honors unwatched override over progress', () => {
  assert.equal(isTitleWatched({
    item: { id: '1', type: 'vod' },
    override: 'unwatched',
    moviePosition: { position: 400, duration: 500 }
  }), false);
  assert.equal(isTitleWatched({
    item: { id: '1', type: 'vod' },
    override: 'watched',
    moviePosition: { position: 1, duration: 500 }
  }), true);
  assert.equal(isTitleWatched({
    item: { id: '1', type: 'vod' },
    inHistory: true,
    moviePosition: null
  }), true);
});

test('prune helper drops click-only history and keeps threshold hits', () => {
  assert.equal(shouldKeepHistoryItem({
    item: { id: 'kill', name: 'Kill', type: 'vod' },
    moviePosition: { position: 3, duration: 600 }
  }), false);
  assert.equal(shouldKeepHistoryItem({
    item: { id: 'kill', name: 'Kill', type: 'vod' },
    moviePosition: null
  }), false);
  assert.equal(shouldKeepHistoryItem({
    item: { id: '2', type: 'vod' },
    moviePosition: { position: 200, duration: 500 }
  }), true);
  assert.equal(shouldKeepHistoryItem({
    item: { id: '3', type: 'series', kind: 'series' },
    episodePositions: [{ position: 200, duration: 400 }]
  }), false);
  assert.equal(shouldKeepHistoryItem({
    item: { id: '3', type: 'series', kind: 'series' },
    episodePositions: [
      { position: 200, duration: 400 },
      { position: 200, duration: 400 }
    ]
  }), true);
});

test('taste events with watched:false or failing progress are dropped', () => {
  assert.equal(isTasteEligibleWatchEvent({ id: '1', watched: false }), false);
  assert.equal(isTasteEligibleWatchEvent({ id: '1', position: 5, duration: 600 }), false);
  assert.equal(isTasteEligibleWatchEvent({ id: '1', position: 200, duration: 600 }), true);
  assert.equal(isTasteEligibleWatchEvent({ id: '1', progressedEpisodes: 1 }), false);
  assert.equal(isTasteEligibleWatchEvent({ id: '1', progressedEpisodes: 2 }), true);
  assert.equal(isTasteEligibleWatchEvent({ id: '1', source: 'manual' }), true);
});

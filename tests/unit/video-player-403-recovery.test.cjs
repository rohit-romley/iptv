const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// QA D-11 — the first manifest load of a title whose cached stream token is
// stale gets a fatal 403. setupHlsEventHandlers() already schedules a token
// refresh for it, so loadSource() must keep waiting for the refreshed
// MANIFEST_PARSED instead of rejecting (which made main.js toast "Failed to
// play" for a video that then started playing). It must still fail fast on
// non-403 fatals, when the refresh cap trips, when the refresh itself fails,
// and after an overall manifest timeout (MANIFEST_TIMEOUT).
//
// Same harness idea as video-player-403-loop.test.cjs: the class is evaluated
// with a fake Hls / logger / PlaybackEngine; PlaybackError and the error codes
// are the real ones from playback-errors.js (pure ESM, no DOM needed).

const VIDEO_PLAYER = path.resolve(__dirname, '../../src/services/video-player.js');
const PLAYBACK_ERRORS = path.resolve(__dirname, '../../src/services/playback-errors.js');

function readSource() {
  return fs.readFileSync(VIDEO_PLAYER, 'utf8');
}

const HLS_EVENTS = {
  MANIFEST_LOADED: 'hlsManifestLoaded',
  MANIFEST_PARSED: 'hlsManifestParsed',
  LEVEL_LOADED: 'hlsLevelLoaded',
  LEVEL_SWITCHED: 'hlsLevelSwitched',
  FRAG_LOADED: 'hlsFragLoaded',
  FRAG_BUFFERED: 'hlsFragBuffered',
  ERROR: 'hlsError'
};

const HLS_ERROR_TYPES = {
  NETWORK_ERROR: 'networkError',
  MEDIA_ERROR: 'mediaError',
  OTHER_ERROR: 'otherError'
};

function makeFakeHlsClass(record) {
  class FakeHls {
    constructor() {
      this.handlers = new Map();
      this.loadedSources = [];
      this.stopLoadCalls = 0;
      this.startLoadCalls = 0;
      this.destroyed = false;
      this.levels = [];
      record.instances.push(this);
    }

    static isSupported() {
      return true;
    }

    on(event, handler) {
      if (!this.handlers.has(event)) this.handlers.set(event, []);
      this.handlers.get(event).push(handler);
    }

    off(event, handler) {
      const list = this.handlers.get(event) || [];
      const idx = list.indexOf(handler);
      if (idx !== -1) list.splice(idx, 1);
    }

    trigger(event, data = {}) {
      const list = [...(this.handlers.get(event) || [])];
      for (const handler of list) handler(event, data);
    }

    loadSource(url) {
      this.loadedSources.push(url);
    }

    attachMedia() {}

    stopLoad() {
      this.stopLoadCalls += 1;
    }

    startLoad() {
      this.startLoadCalls += 1;
    }

    recoverMediaError() {}

    destroy() {
      this.destroyed = true;
    }
  }
  FakeHls.Events = HLS_EVENTS;
  FakeHls.ErrorTypes = HLS_ERROR_TYPES;
  return FakeHls;
}

function makeLogger(record) {
  const make = (level) => (message, meta) => {
    record.logs.push({ level, message, meta });
  };
  return {
    video: {
      trace: make('trace'),
      debug: make('debug'),
      info: make('info'),
      warn: make('warn'),
      error: make('error')
    },
    startTimer: () => ({ end: () => {} })
  };
}

class FakePlaybackEngine {
  constructor(hooks) {
    this.hooks = hooks;
  }

  async load(videoElement, sourceUrl, options) {
    return this.hooks.loadFallback(videoElement, sourceUrl, options);
  }

  async destroy() {
    this.hooks.destroyFallback();
  }

  async play() {
    return this.hooks.playFallback();
  }

  pause() {
    this.hooks.pauseFallback();
  }

  setVolume(v) {
    this.hooks.setFallbackVolume(v);
  }

  seek(t) {
    this.hooks.seekFallback(t);
  }
}

function makeVideoElement() {
  const listeners = new Map();
  return {
    currentTime: 0,
    paused: false,
    muted: false,
    volume: 1,
    textTracks: [],
    playCalls: 0,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type) || [];
      const idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    },
    dispatchEvent() {
      return true;
    },
    async play() {
      this.playCalls += 1;
      this.paused = false;
    },
    pause() {
      this.paused = true;
    },
    canPlayType() {
      return '';
    },
    removeAttribute() {},
    load() {},
    querySelectorAll() {
      return [];
    }
  };
}

async function loadVideoPlayerClass(record) {
  const errors = await import(PLAYBACK_ERRORS);
  const source = readSource();
  const body = source
    .replace(/^import[^\n]*\n/gm, '')
    .replace(/^export[^\n]*\n?/gm, '');
  const errorEl = { textContent: '', hidden: true, appendChild() {} };
  record.errorEl = errorEl;
  const document = {
    getElementById: (id) => (id === 'video-error-message' ? errorEl : null),
    createElement: () => ({ canPlayType: () => '', addEventListener() {} })
  };
  const factory = new Function(
    'Hls', 'logger', 'PlaybackEngine', 'PLAYBACK_MODES', 'PLAYBACK_ERROR_CODES', 'PlaybackError',
    'document', 'navigator', 'window', 'CustomEvent',
    body + '\nreturn VideoPlayer;'
  );
  const VideoPlayer = factory(
    makeFakeHlsClass(record),
    makeLogger(record),
    FakePlaybackEngine,
    errors.PLAYBACK_MODES,
    errors.PLAYBACK_ERROR_CODES,
    errors.PlaybackError,
    document,
    { userAgent: 'test' },
    { location: { search: '', origin: 'http://localhost' } },
    class CustomEvent {}
  );
  return { VideoPlayer, errors };
}

async function flush() {
  await new Promise((resolve) => setImmediate(resolve));
}

/**
 * Start loadSource() but do NOT parse the manifest: returns the pending
 * promise plus a settled() probe so tests can assert "still pending".
 */
async function startLoad(record, { sourceUrl = '/vod/443519?pin=0000' } = {}) {
  const { VideoPlayer, errors } = await loadVideoPlayerClass(record);
  const player = new VideoPlayer();
  const video = makeVideoElement();
  let state = 'pending';
  let outcome = null;
  const loading = player.loadSource(video, sourceUrl, {});
  loading.then(() => { state = 'resolved'; }, (error) => { state = 'rejected'; outcome = error; });
  await flush();
  const hls = record.instances[record.instances.length - 1];
  return {
    player,
    video,
    hls,
    loading,
    errors,
    settled: () => state,
    outcome: () => outcome
  };
}

function fireFatal(hls, { code = 403, details = 'manifestLoadError' } = {}) {
  hls.trigger(HLS_EVENTS.ERROR, {
    type: HLS_ERROR_TYPES.NETWORK_ERROR,
    details,
    fatal: true,
    response: { code, status: code }
  });
}

function installClock(t, initial = 1_000_000) {
  const original = Date.now;
  let value = initial;
  Date.now = () => value;
  t.after(() => {
    Date.now = original;
  });
  return {
    advance(ms) {
      value += ms;
    }
  };
}

function newRecord() {
  return { instances: [], logs: [], errorEl: null };
}

// ---------------------------------------------------------------------------
// Static contract
// ---------------------------------------------------------------------------

test('D-11 static: manifestTimeoutMs defaults to 45 000 and MANIFEST_TIMEOUT is a declared error code', async () => {
  const source = readSource();
  assert.match(source, /this\.manifestTimeoutMs\s*=\s*45000\b/);
  assert.match(source, /PLAYBACK_ERROR_CODES\.MANIFEST_TIMEOUT/);
  const errors = await import(PLAYBACK_ERRORS);
  assert.equal(errors.PLAYBACK_ERROR_CODES.MANIFEST_TIMEOUT, 'MANIFEST_TIMEOUT');
});

test('D-11 static: isStreamFailure recognises FALLBACK_EXHAUSTED / MANIFEST_TIMEOUT PlaybackErrors only', async () => {
  const { isStreamFailure, PlaybackError, PLAYBACK_ERROR_CODES } = await import(PLAYBACK_ERRORS);
  assert.equal(isStreamFailure(new PlaybackError('x', { code: PLAYBACK_ERROR_CODES.FALLBACK_EXHAUSTED })), true);
  assert.equal(isStreamFailure(new PlaybackError('x', { code: PLAYBACK_ERROR_CODES.MANIFEST_TIMEOUT })), true);
  assert.equal(isStreamFailure(new PlaybackError('x', { code: PLAYBACK_ERROR_CODES.NATIVE_START_FAILURE })), false);
  assert.equal(isStreamFailure(new Error('This is not a series')), false);
  assert.equal(isStreamFailure(null), false);
  assert.equal(isStreamFailure({ code: 'FALLBACK_EXHAUSTED' }), true, 'duck-typed code is enough (errors may cross module boundaries)');
});

// ---------------------------------------------------------------------------
// Behaviour
// ---------------------------------------------------------------------------

test('D-11: a fatal 403 during the first manifest load keeps loadSource pending and resolves on the refreshed MANIFEST_PARSED', async (t) => {
  installClock(t);
  const record = newRecord();
  const { player, hls, loading, settled } = await startLoad(record);

  fireFatal(hls, { code: 403 });
  await flush();
  assert.equal(settled(), 'pending', 'a refreshable 403 must not reject the manifest wait');
  assert.equal(player.isRefreshingToken, true, 'the 403 handler started a refresh');
  assert.equal(hls.loadedSources.length, 2, 'refresh reloaded the manifest with _refresh');
  assert.match(hls.loadedSources[1], /_refresh=\d+/);
  assert.equal(hls.startLoadCalls, 0, 'no blind startLoad recovery on a 403');

  hls.trigger(HLS_EVENTS.MANIFEST_PARSED, {});
  await loading;
  await flush();
  assert.equal(settled(), 'resolved');
  assert.ok(player.manifestLoadTime, 'manifestLoadTime is set once the refreshed manifest parses');
  assert.equal(player.isRefreshingToken, false);
  assert.equal(player.awaitingFragmentAfterRefresh, true, 'token is still unconfirmed until a fragment loads');
  const failLogs = record.logs.filter((l) => l.level === 'error' && /Failed to load video source/.test(l.message));
  assert.equal(failLogs.length, 0, 'no failure is logged for a recovered load');
  assert.equal(record.errorEl.hidden, true, 'no error pill for a recovered load');
});

test('D-11: a fatal 403 when the refresh window is already full trips the cap and rejects loadSource', async (t) => {
  const clock = installClock(t);
  const record = newRecord();
  const { player, hls, settled, outcome } = await startLoad(record);
  // Three refreshes already burned in this window (as after several
  // mid-playback 403s); the settle window has long closed.
  player.tokenRefreshTimestamps = [1_000_000 - 30_000, 1_000_000 - 20_000, 1_000_000 - 10_000];
  clock.advance(1);

  fireFatal(hls, { code: 403 });
  await flush();
  assert.equal(settled(), 'rejected');
  assert.equal(player.tokenRefreshCapExceeded, true);
  assert.equal(hls.stopLoadCalls, 1);
  assert.equal(hls.loadedSources.length, 1, 'no 4th reload');
  const error = outcome();
  assert.equal(error.name, 'PlaybackError');
  assert.equal(error.code, 'FALLBACK_EXHAUSTED');
  assert.match(record.errorEl.textContent, /another device may be streaming on this account/,
    'loadSource must not overwrite the cap pill with a generic message');
});

test('D-11: a fatal non-403 error still rejects immediately with the hls error data', async (t) => {
  installClock(t);
  const record = newRecord();
  const { hls, settled, outcome } = await startLoad(record);
  fireFatal(hls, { code: 500 });
  await flush();
  assert.equal(settled(), 'rejected');
  assert.equal(outcome().response.code, 500);
  assert.equal(outcome().details, 'manifestLoadError');
  assert.equal(record.errorEl.hidden, false, 'generic failure shows the error pill');
  assert.match(record.errorEl.textContent, /HTTP 500/);
});

test('D-11: the manifest wait rejects with MANIFEST_TIMEOUT after manifestTimeoutMs', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  installClock(t);
  const record = newRecord();
  const { player, hls, settled, outcome, errors } = await startLoad(record);
  assert.equal(player.manifestTimeoutMs, 45000);

  // A refreshable 403 mid-way must not shorten or cancel the overall timeout.
  fireFatal(hls, { code: 403 });
  await flush();
  t.mock.timers.tick(9_000);
  await flush();
  assert.equal(settled(), 'pending');

  // The refresh's own 10 s timeout fires: on a first load that is terminal.
  t.mock.timers.tick(1_000);
  await flush();
  await flush();
  assert.equal(settled(), 'rejected', 'a failed refresh settles the first-load wait');
  assert.equal(hls.startLoadCalls, 0, 'hls is left stopped: the user retries via Play, no silent background recovery');

  // Pure timeout, no errors at all.
  const record2 = newRecord();
  const second = await startLoad(record2);
  t.mock.timers.tick(44_999);
  await flush();
  assert.equal(second.settled(), 'pending');
  t.mock.timers.tick(1);
  await flush();
  await flush();
  assert.equal(second.settled(), 'rejected');
  const error = second.outcome();
  assert.ok(error instanceof errors.PlaybackError);
  assert.equal(error.code, errors.PLAYBACK_ERROR_CODES.MANIFEST_TIMEOUT);
  assert.match(error.message, /45000 ms/);
});

test('D-11: the refreshed manifest being rejected (403) fails the first-load wait without a silent startLoad', async (t) => {
  const clock = installClock(t);
  const record = newRecord();
  const { player, hls, settled, outcome } = await startLoad(record);
  fireFatal(hls, { code: 403 });
  await flush();
  assert.equal(settled(), 'pending');

  // The freshly minted token is rejected too (a 403 while the refresh is in
  // flight is ignored by the 403 handler and fails the refresh itself).
  clock.advance(300);
  fireFatal(hls, { code: 403, details: 'manifestLoadError' });
  await flush();
  await flush();
  assert.equal(settled(), 'rejected');
  assert.match(outcome().message, /Manifest refresh failed: manifestLoadError/);
  assert.equal(player.isRefreshingToken, false);
  assert.equal(hls.startLoadCalls, 0, 'first load: no background retry after the refresh failed');
  assert.equal(hls.loadedSources.length, 2, 'no further reload either');
  assert.equal(player.tokenRefreshTimestamps.length, 1, 'the failed attempt still counts against the window');
});

test('D-11: a non-403 fatal on the refreshed manifest rejects at once with the hls error data', async (t) => {
  const clock = installClock(t);
  const record = newRecord();
  const { player, hls, settled, outcome } = await startLoad(record);
  fireFatal(hls, { code: 403 });
  await flush();
  clock.advance(300);
  fireFatal(hls, { code: 502, details: 'manifestLoadError' });
  await flush();
  await flush();
  assert.equal(settled(), 'rejected');
  assert.equal(outcome().response.code, 502);
  assert.equal(player.isRefreshingToken, false);
  assert.equal(player.tokenRefreshTimestamps.length, 1);
});

test('D-11: non-fatal 403s while the refresh is in flight neither reject the wait nor start a second refresh', async (t) => {
  installClock(t);
  const record = newRecord();
  const { player, hls, loading, settled } = await startLoad(record);
  fireFatal(hls, { code: 403 });
  await flush();
  // Fragment-level 403s from the stale token draining out of hls.js.
  hls.trigger(HLS_EVENTS.ERROR, {
    type: HLS_ERROR_TYPES.NETWORK_ERROR,
    details: 'fragLoadError',
    fatal: false,
    response: { code: 403, status: 403 }
  });
  hls.trigger(HLS_EVENTS.ERROR, {
    type: HLS_ERROR_TYPES.NETWORK_ERROR,
    details: 'fragLoadError',
    fatal: false,
    response: { code: 403, status: 403 }
  });
  await flush();
  assert.equal(settled(), 'pending');
  assert.equal(hls.loadedSources.length, 2, 'only one refresh in flight');
  assert.equal(player.isRefreshingToken, true);
  hls.trigger(HLS_EVENTS.MANIFEST_PARSED, {});
  await loading;
  assert.equal(settled(), 'resolved');
});

test('C1: cancelPendingManifestWait rejects the manifest wait with LOAD_SUPERSEDED', async () => {
  const record = newRecord();
  const { VideoPlayer, errors } = await loadVideoPlayerClass(record);
  const player = new VideoPlayer();
  const HlsCtor = makeFakeHlsClass(record);
  const hls = new HlsCtor();
  const wait = player.waitForInitialManifest(hls);
  let state = 'pending';
  let outcome = null;
  wait.then(() => { state = 'resolved'; }, (error) => { state = 'rejected'; outcome = error; });
  await flush();
  player.cancelPendingManifestWait(hls);
  await assert.rejects(wait, (error) => {
    assert.equal(error.name, 'PlaybackError');
    assert.equal(error.code, errors.PLAYBACK_ERROR_CODES.LOAD_SUPERSEDED);
    assert.match(error.message, /session replaced/);
    return true;
  });
  assert.equal(state, 'rejected');
  assert.equal(outcome.code, errors.PLAYBACK_ERROR_CODES.LOAD_SUPERSEDED);
});

test('D-11: a superseded loadSource is cancelled silently — its timeout never fires a late rejection', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  installClock(t);
  const record = newRecord();
  const first = await startLoad(record);
  fireFatal(first.hls, { code: 403 });
  await flush();
  assert.equal(first.settled(), 'pending');

  // 5 s in, the user opens another title while the first is still waiting
  // on its token (its refresh has 5 s left too). The old 45 s timer would
  // fire 40 s from now; the new one has its full 45 s.
  t.mock.timers.tick(5_000);
  await flush();
  assert.equal(first.settled(), 'pending');
  const video2 = makeVideoElement();
  let secondState = 'pending';
  const second = first.player.loadSource(video2, '/vod/999', {});
  second.then(() => { secondState = 'resolved'; }, () => { secondState = 'rejected'; });
  await flush();
  await flush();
  const hls2 = record.instances[record.instances.length - 1];
  assert.notEqual(hls2, first.hls);
  assert.equal(first.hls.destroyed, true);
  assert.equal(first.settled(), 'rejected', 'superseded loadSource must settle so callers can unlock');
  assert.equal(first.outcome().code, first.errors.PLAYBACK_ERROR_CODES.LOAD_SUPERSEDED);
  assert.equal(record.errorEl.hidden, true, 'LOAD_SUPERSEDED must not show an error pill');

  // 42 s later: old manifest timer (47 s) and old refresh timer (10 s) have
  // both elapsed; the new manifest timer (42 s) has not.
  t.mock.timers.tick(42_000);
  await flush();
  await flush();
  assert.equal(first.settled(), 'rejected', 'the replaced wait must never surface a late error toast');
  assert.equal(first.outcome().code, first.errors.PLAYBACK_ERROR_CODES.LOAD_SUPERSEDED);
  assert.equal(record.errorEl.hidden, true);
  assert.equal(first.hls.startLoadCalls, 0, 'stale refresh continuation must not touch the old instance');
  assert.equal(secondState, 'pending', 'the new wait is unaffected by the old timer');

  hls2.trigger(HLS_EVENTS.MANIFEST_PARSED, {});
  await second;
  assert.equal(secondState, 'resolved');
});

test('D-11: a fatal 403 inside the settle window (recheck scheduled) keeps waiting and recovers when the recheck refreshes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = installClock(t);
  const record = newRecord();
  const { player, hls, loading, settled } = await startLoad(record);
  // First 403 → refresh → refreshed manifest parses (settle window opens).
  fireFatal(hls, { code: 403 });
  await flush();
  hls.trigger(HLS_EVENTS.MANIFEST_PARSED, {});
  await loading;
  assert.equal(settled(), 'resolved');

  // Same title, second load right away (e.g. Retry): a stale-echo 403 inside
  // the 2 s settle window is debounced and a recheck is scheduled.
  const video2 = makeVideoElement();
  const p = player.loadSource(video2, '/vod/443519?pin=0000', {});
  let state = 'pending';
  p.then(() => { state = 'resolved'; }, () => { state = 'rejected'; });
  await flush();
  const hls2 = record.instances[record.instances.length - 1];
  // loadSource() → destroy() reset the settle state, so simulate a completed
  // refresh 500 ms ago on this session to enter the settle window.
  player.lastTokenRefreshCompletedAt = Date.now() - 500;
  fireFatal(hls2, { code: 403 });
  await flush();
  assert.equal(state, 'pending', 'debounced 403 keeps the wait alive');
  assert.ok(player.settleRecheckTimer, 'a recheck is scheduled');

  clock.advance(1500);
  t.mock.timers.tick(1500);
  await flush();
  assert.equal(hls2.loadedSources.length, 2, 'recheck refreshed the manifest');
  hls2.trigger(HLS_EVENTS.MANIFEST_PARSED, {});
  await p;
  assert.equal(state, 'resolved');
});

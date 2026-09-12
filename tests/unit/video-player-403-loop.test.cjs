const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Task F — stop the endless 403 token-refresh loop in the HLS player.
// video-player.js cannot be imported directly in Node (logger touches `window`
// at module load, hls.js needs a DOM), so we do two things:
//   1. static source-text contract checks (same pattern as player-ui-fixes),
//   2. behavioural checks: strip the ESM import/export lines and evaluate the
//      class with a fake Hls / logger / PlaybackEngine, then drive events.

const VIDEO_PLAYER = path.resolve(__dirname, '../../src/services/video-player.js');

function readSource() {
  return fs.readFileSync(VIDEO_PLAYER, 'utf8');
}

function extractMethod(source, methodName) {
  const asyncStart = source.indexOf('\n  async ' + methodName + '(');
  const syncStart = source.indexOf('\n  ' + methodName + '(');
  const start = asyncStart !== -1 ? asyncStart + 1 : (syncStart !== -1 ? syncStart + 1 : -1);
  if (start === -1) return null;
  const paren = source.indexOf('(', start);
  let parenDepth = 0;
  let closeParen = -1;
  for (let i = paren; i < source.length; i += 1) {
    if (source[i] === '(') parenDepth += 1;
    if (source[i] === ')') {
      parenDepth -= 1;
      if (parenDepth === 0) {
        closeParen = i;
        break;
      }
    }
  }
  if (closeParen === -1) return null;
  const brace = source.indexOf('{', closeParen);
  if (brace === -1) return null;
  let depth = 0;
  for (let i = brace; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Behavioural harness
// ---------------------------------------------------------------------------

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
  const channel = {
    trace: make('trace'),
    debug: make('debug'),
    info: make('info'),
    warn: make('warn'),
    error: make('error')
  };
  return {
    video: channel,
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
    dispatch(type) {
      for (const fn of [...(listeners.get(type) || [])]) fn({ type });
    },
    listenerCount(type) {
      return (listeners.get(type) || []).length;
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

function loadVideoPlayerClass(record) {
  const source = readSource();
  const body = source
    .replace(/^import[^\n]*\n/gm, '')
    .replace(/^export[^\n]*\n?/gm, '');
  const errorEl = { textContent: '', hidden: true, calls: [] };
  record.errorEl = errorEl;
  const document = {
    getElementById: (id) => (id === 'video-error-message' ? errorEl : null),
    createElement: () => ({ canPlayType: () => '' })
  };
  // Minimal stand-ins for the playback-errors imports (D-11 added
  // PlaybackError / PLAYBACK_ERROR_CODES to video-player.js).
  class FakePlaybackError extends Error {
    constructor(message, options = {}) {
      super(message);
      this.name = 'PlaybackError';
      this.code = options.code;
      this.details = options.details;
    }
  }
  const factory = new Function(
    'Hls', 'logger', 'PlaybackEngine', 'PLAYBACK_MODES', 'PLAYBACK_ERROR_CODES', 'PlaybackError',
    'document', 'navigator', 'window', 'CustomEvent',
    body + '\nreturn VideoPlayer;'
  );
  return factory(
    makeFakeHlsClass(record),
    makeLogger(record),
    FakePlaybackEngine,
    { NATIVE: 'native', FALLBACK: 'fallback', FAILED: 'failed' },
    { FALLBACK_EXHAUSTED: 'FALLBACK_EXHAUSTED', MANIFEST_TIMEOUT: 'MANIFEST_TIMEOUT' },
    FakePlaybackError,
    document,
    { userAgent: 'test' },
    { location: { search: '', origin: 'http://localhost' } },
    class CustomEvent {}
  );
}

async function bootPlayer(record, { sourceUrl = '/vod/123?x=1', startPosition = 0 } = {}) {
  const VideoPlayer = loadVideoPlayerClass(record);
  const player = new VideoPlayer();
  const video = makeVideoElement();
  const loading = player.loadSource(video, sourceUrl, { startPosition });
  // Flush microtasks so the FakeHls exists, then finish the initial manifest load.
  await new Promise((resolve) => setImmediate(resolve));
  const hls = record.instances[record.instances.length - 1];
  hls.trigger(HLS_EVENTS.MANIFEST_PARSED, {});
  await loading;
  return { player, video, hls };
}

// The initial loadSource() also goes through hls.loadSource(); refreshes are
// everything after that first entry.
function refreshUrls(hls) {
  return hls.loadedSources.slice(1);
}

function fire403(hls, { fatal = false } = {}) {
  hls.trigger(HLS_EVENTS.ERROR, {
    type: HLS_ERROR_TYPES.NETWORK_ERROR,
    details: 'fragLoadError',
    fatal,
    response: { code: 403, status: 403 }
  });
}

async function flush() {
  await new Promise((resolve) => setImmediate(resolve));
}

// A fake clock that stays installed for the whole test: the player reads
// Date.now() inside awaited continuations, so a call-scoped stub would leak
// the real epoch into `lastTokenRefreshCompletedAt` and break the 2 s debounce.
function installClock(t, initial = 1_000_000) {
  const original = Date.now;
  let value = initial;
  Date.now = () => value;
  t.after(() => {
    Date.now = original;
  });
  return {
    set(next) {
      value = next;
    },
    advance(ms) {
      value += ms;
    },
    get now() {
      return value;
    }
  };
}

function newRecord() {
  return { instances: [], logs: [], errorEl: null };
}

// ---------------------------------------------------------------------------
// F2 static contract
// ---------------------------------------------------------------------------

test('F1: sliding-window constants exist (3 refreshes per 90 000 ms) and 2 s post-refresh debounce', () => {
  const source = readSource();
  assert.match(source, /maxTokenRefreshesPerWindow\s*=\s*3\b/);
  assert.match(source, /tokenRefreshWindowMs\s*=\s*90000\b/);
  assert.match(source, /tokenRefreshSettleMs\s*=\s*2000\b/);
  assert.doesNotMatch(source, /maxTokenRefreshAttempts\s*=\s*10/);
});

test('F1: refresh counter is not reset on MANIFEST_PARSED', () => {
  const source = readSource();
  const fallback = extractMethod(source, 'loadFallbackSource');
  const refresh = extractMethod(source, 'refreshManifestWithNewToken');
  assert.ok(fallback && refresh, 'loadFallbackSource / refreshManifestWithNewToken must exist');
  assert.doesNotMatch(fallback, /tokenRefreshAttempts\s*=\s*0/);
  assert.doesNotMatch(fallback, /tokenRefreshTimestamps\s*=\s*\[\]/);
  assert.doesNotMatch(refresh, /tokenRefreshAttempts\s*=\s*0/);
  assert.doesNotMatch(refresh, /tokenRefreshTimestamps\s*=\s*\[\]/);
});

test('F1: counter reset lives on FRAG_LOADED / FRAG_BUFFERED only', () => {
  const source = readSource();
  const handlers = extractMethod(source, 'setupHlsEventHandlers');
  assert.ok(handlers, 'setupHlsEventHandlers must exist');
  assert.match(handlers, /Hls\.Events\.FRAG_LOADED/);
  assert.match(handlers, /Hls\.Events\.FRAG_BUFFERED/);
  const reset = extractMethod(source, 'confirmTokenRefresh');
  assert.ok(reset, 'confirmTokenRefresh must exist');
  assert.match(reset, /tokenRefreshTimestamps\s*=\s*\[\]/);
  assert.match(handlers, /confirmTokenRefresh\s*\(/);
});

test('F1: cap-exceeded path stops loading and shows a player error naming cause and remedy', () => {
  const source = readSource();
  const cap = extractMethod(source, 'handleTokenRefreshCapExceeded');
  assert.ok(cap, 'handleTokenRefreshCapExceeded must exist');
  assert.match(cap, /stopLoad\(\)/);
  assert.match(cap, /showPlayerError\s*\(/);
  assert.match(cap, /logger\.video\.error\(/);
  assert.match(source, /another device may be streaming on this account/);
  assert.match(source, /Close other players and press Retry/);
  assert.ok(extractMethod(source, 'retryLastSource'), 'retryLastSource must exist');
});

test('F1: lastKnownPosition is tracked from timeupdate and used for the restore', () => {
  const source = readSource();
  assert.match(source, /lastKnownPosition\s*=\s*0/);
  assert.match(source, /addEventListener\('timeupdate'/);
  const refresh = extractMethod(source, 'refreshManifestWithNewToken');
  assert.match(refresh, /Math\.max\([^)]*lastKnownPosition/);
});

test('F1: per-refresh warn is downgraded to info after the first refresh in a window', () => {
  const source = readSource();
  const trigger = extractMethod(source, 'logTokenRefreshTrigger');
  assert.ok(trigger, 'logTokenRefreshTrigger must exist');
  assert.match(trigger, /warn/);
  assert.match(trigger, /info/);
});

// ---------------------------------------------------------------------------
// F2 behavioural
// ---------------------------------------------------------------------------

test('behaviour: a single 403 refreshes with _refresh=<now> and restores the best known position', async (t) => {
  const clock = installClock(t);
  const record = newRecord();
  const { player, video, hls } = await bootPlayer(record);
  video.currentTime = 100;
  video.dispatch('timeupdate');
  assert.equal(player.lastKnownPosition, 100);

  // hls reset the media clock before the 403 surfaced.
  video.currentTime = 0;
  fire403(hls);
  await flush();
  assert.equal(refreshUrls(hls).length, 1);
  assert.match(refreshUrls(hls)[0], /^\/vod\/123\?x=1&_refresh=1000000$/);
  assert.equal(player.isRefreshingToken, true);

  hls.trigger(HLS_EVENTS.MANIFEST_PARSED, {});
  await flush();
  await flush();
  assert.equal(player.isRefreshingToken, false);
  assert.equal(video.currentTime, 100, 'restore must use lastKnownPosition when currentTime is 0');
  assert.equal(player.tokenRefreshTimestamps.length, 1, 'MANIFEST_PARSED must not clear the window counter');

  clock.advance(3000);
  hls.trigger(HLS_EVENTS.FRAG_LOADED, { frag: { url: 'seg.ts' } });
  assert.equal(player.tokenRefreshTimestamps.length, 0, 'FRAG_LOADED after refresh proves the token and resets the window');
});

test('behaviour: FRAG_BUFFERED also confirms the refresh; fragments before any refresh are ignored', async (t) => {
  installClock(t);
  const record = newRecord();
  const { player, hls } = await bootPlayer(record);
  hls.trigger(HLS_EVENTS.FRAG_LOADED, { frag: { url: 'seg.ts' } });
  assert.equal(player.awaitingFragmentAfterRefresh, false);

  fire403(hls);
  await flush();
  hls.trigger(HLS_EVENTS.MANIFEST_PARSED, {});
  await flush();
  await flush();
  assert.equal(player.tokenRefreshTimestamps.length, 1);
  hls.trigger(HLS_EVENTS.FRAG_BUFFERED, {});
  assert.equal(player.tokenRefreshTimestamps.length, 0);
});

// Drive one full refresh cycle: 403 -> reload -> MANIFEST_PARSED 500 ms later.
async function completeRefresh(clock, hls) {
  fire403(hls);
  await flush();
  clock.advance(500);
  hls.trigger(HLS_EVENTS.MANIFEST_PARSED, {});
  await flush();
  await flush();
}

test('behaviour: 403s within 2 s after a refresh completed are ignored', async (t) => {
  const clock = installClock(t);
  const record = newRecord();
  const { hls } = await bootPlayer(record);
  await completeRefresh(clock, hls);
  assert.equal(refreshUrls(hls).length, 1);

  // Old fragment queue draining: 1.5 s later another 403 lands.
  clock.advance(1500);
  fire403(hls);
  await flush();
  assert.equal(refreshUrls(hls).length, 1, 'debounced 403 must not trigger a refresh');

  // Past the 2 s settle window it is a real failure again.
  clock.advance(600);
  fire403(hls);
  await flush();
  assert.equal(refreshUrls(hls).length, 2);
  // Settle the pending refresh so its 10 s timeout does not outlive the test.
  hls.trigger(HLS_EVENTS.MANIFEST_PARSED, {});
  await flush();
});

test('behaviour: the 4th refresh inside 90 s trips the cap: stopLoad + error message, no more reloads', async (t) => {
  const clock = installClock(t);
  const record = newRecord();
  const { player, hls, video } = await bootPlayer(record);
  video.currentTime = 42;
  video.dispatch('timeupdate');

  for (let i = 0; i < 3; i += 1) {
    await completeRefresh(clock, hls);
    clock.advance(10_000);
  }
  assert.equal(refreshUrls(hls).length, 3);
  assert.equal(player.tokenRefreshTimestamps.length, 3, 'MANIFEST_PARSED alone must never reset the window');

  fire403(hls);
  await flush();
  assert.equal(refreshUrls(hls).length, 3, 'cap must block the 4th reload');
  assert.equal(hls.stopLoadCalls, 1);
  assert.equal(player.tokenRefreshCapExceeded, true);
  assert.equal(record.errorEl.hidden, false);
  assert.match(record.errorEl.textContent, /another device may be streaming on this account/);
  assert.match(record.errorEl.textContent, /Close other players and press Retry/);
  assert.equal(video.currentTime, 42, 'video position must be kept');

  const errorLogs = record.logs.filter((l) => l.level === 'error' && /repeatedly/i.test(l.message));
  assert.equal(errorLogs.length, 1, 'cap path logs error exactly once');

  // Further 403s (fatal or not) are inert: no startLoad recovery loop either.
  clock.advance(1000);
  fire403(hls, { fatal: true });
  clock.advance(1000);
  fire403(hls);
  await flush();
  assert.equal(refreshUrls(hls).length, 3);
  assert.equal(hls.startLoadCalls, 0);
  assert.equal(hls.stopLoadCalls, 1, 'cap handling runs once');

  // Log levels: first refresh in the window is warn, the rest are info.
  const triggerLogs = record.logs.filter((l) => /refreshing manifest with new token/.test(l.message));
  assert.equal(triggerLogs.length, 3);
  assert.equal(triggerLogs[0].level, 'warn');
  assert.ok(triggerLogs.slice(1).every((l) => l.level === 'info'), 'later refresh triggers must be info');
});

test('behaviour: refreshes older than 90 s fall out of the window', async (t) => {
  const clock = installClock(t);
  const record = newRecord();
  const { player, hls } = await bootPlayer(record);
  for (let i = 0; i < 3; i += 1) {
    await completeRefresh(clock, hls);
    clock.advance(5_000);
  }
  assert.equal(refreshUrls(hls).length, 3);
  clock.set(1_000_000 + 90_001 + 10_000);
  fire403(hls);
  await flush();
  assert.equal(refreshUrls(hls).length, 4, 'oldest entries expired, refresh allowed again');
  assert.equal(player.tokenRefreshCapExceeded, false);
  hls.trigger(HLS_EVENTS.MANIFEST_PARSED, {});
  await flush();
});

test('behaviour: a fatal error during the reload resumes loading so the next 403 stays bounded', async (t) => {
  const clock = installClock(t);
  const record = newRecord();
  const { player, hls } = await bootPlayer(record);
  fire403(hls);
  await flush();
  assert.equal(player.isRefreshingToken, true);
  // The refreshed manifest itself is rejected.
  clock.advance(300);
  fire403(hls, { fatal: true });
  await flush();
  await flush();
  assert.equal(player.isRefreshingToken, false);
  assert.equal(hls.startLoadCalls, 1, 'hls must be restarted after a failed reload');
  assert.equal(refreshUrls(hls).length, 1);
  assert.equal(player.tokenRefreshTimestamps.length, 1, 'the failed attempt still counts');
});

test('behaviour: retryLastSource reloads the base URL with a fresh _refresh and clears the cap', async (t) => {
  const clock = installClock(t);
  const record = newRecord();
  const { player, hls, video } = await bootPlayer(record);
  video.currentTime = 30;
  video.dispatch('timeupdate');
  for (let i = 0; i < 4; i += 1) {
    await completeRefresh(clock, hls);
    clock.advance(3_000);
  }
  assert.equal(player.tokenRefreshCapExceeded, true);

  clock.set(2_000_000);
  const retry = player.retryLastSource();
  await flush();
  const freshHls = record.instances[record.instances.length - 1];
  assert.notEqual(freshHls, hls, 'retry must build a fresh Hls instance');
  freshHls.trigger(HLS_EVENTS.MANIFEST_PARSED, {});
  assert.equal(await retry, true);
  assert.equal(player.tokenRefreshCapExceeded, false);
  assert.equal(player.tokenRefreshTimestamps.length, 0);
  assert.match(player.currentSource, /^\/vod\/123\?x=1&_refresh=2000000$/);
  assert.equal(video.currentTime, 30, 'retry resumes from the last known position');
  assert.equal(record.errorEl.hidden, true);
});

test('behaviour: stripRefreshParam handles _refresh in any query position', async (t) => {
  installClock(t);
  const record = newRecord();
  const { player } = await bootPlayer(record);
  assert.equal(player.stripRefreshParam('/vod/1?_refresh=5'), '/vod/1');
  assert.equal(player.stripRefreshParam('/vod/1?_refresh=5&x=1'), '/vod/1?x=1');
  assert.equal(player.stripRefreshParam('/vod/1?x=1&_refresh=5'), '/vod/1?x=1');
  assert.equal(player.stripRefreshParam('/vod/1?x=1&_refresh=5&y=2'), '/vod/1?x=1&y=2');
  assert.equal(player.stripRefreshParam('/vod/1'), '/vod/1');
});

// ---------------------------------------------------------------------------
// Fix round 1 (review findings)
// ---------------------------------------------------------------------------

// Bring the window to 3 completed refreshes; returns with the clock at the
// moment the 3rd refresh completed.
async function fillWindow(clock, hls) {
  for (let i = 0; i < 3; i += 1) {
    if (i > 0) clock.advance(10_000);
    await completeRefresh(clock, hls);
  }
}

test('Important 1: a 403 inside the 2 s settle window never trips the cap, one after it does', async (t) => {
  const clock = installClock(t);
  const record = newRecord();
  const { player, hls } = await bootPlayer(record);
  await fillWindow(clock, hls);
  assert.equal(player.tokenRefreshTimestamps.length, 3);

  // Stale echo 0.5 s after the 3rd refresh completed: must be treated like a
  // refresh in flight, not as proof the 3rd token failed.
  clock.advance(500);
  fire403(hls);
  await flush();
  assert.equal(hls.stopLoadCalls, 0, 'settle-window 403 must not stopLoad');
  assert.equal(player.tokenRefreshCapExceeded, false);
  assert.equal(record.errorEl.hidden, true, 'no pill inside the settle window');

  // 2.5 s after completion the window is still full and the 403 is real.
  clock.advance(2000);
  fire403(hls);
  await flush();
  assert.equal(hls.stopLoadCalls, 1);
  assert.equal(player.tokenRefreshCapExceeded, true);
  assert.equal(record.errorEl.hidden, false);
  assert.equal(refreshUrls(hls).length, 3, 'no 4th reload');
});

test('Important 2a: a fatal 403 ignored for the settle reason is re-evaluated once the window closes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = installClock(t);
  const record = newRecord();
  const { player, hls } = await bootPlayer(record);
  await completeRefresh(clock, hls);
  assert.equal(refreshUrls(hls).length, 1);

  // hls.js gave up on the fragment inside the settle window: hls is stopped.
  clock.advance(500);
  fire403(hls, { fatal: true });
  await flush();
  assert.equal(refreshUrls(hls).length, 1, 'still debounced');
  assert.equal(hls.startLoadCalls, 0);
  assert.ok(player.settleRecheckTimer, 'a single re-evaluation must be scheduled');

  // A second fatal 403 in the same window does not schedule another timer.
  const firstTimer = player.settleRecheckTimer;
  clock.advance(200);
  fire403(hls, { fatal: true });
  await flush();
  assert.equal(player.settleRecheckTimer, firstTimer);

  // Settle window closes (1.5 s after the first ignored 403): refresh allowed.
  clock.advance(1300);
  t.mock.timers.tick(1500);
  await flush();
  assert.equal(refreshUrls(hls).length, 2, 're-evaluation must refresh when allowed');
  assert.equal(player.settleRecheckTimer, null);
  assert.equal(player.isRefreshingToken, true);
  hls.trigger(HLS_EVENTS.MANIFEST_PARSED, {});
  await flush();
  await flush();
});

test('Important 2a: the re-evaluation trips the cap when the window is full, and is cleared by destroy()', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = installClock(t);
  const record = newRecord();
  const { player, hls } = await bootPlayer(record);
  await fillWindow(clock, hls);

  clock.advance(500);
  fire403(hls, { fatal: true });
  await flush();
  assert.equal(player.tokenRefreshCapExceeded, false);
  assert.ok(player.settleRecheckTimer);

  clock.advance(1500);
  t.mock.timers.tick(1500);
  await flush();
  assert.equal(player.tokenRefreshCapExceeded, true, 'window still full after settle: cap');
  assert.equal(hls.stopLoadCalls, 1);
  assert.equal(record.errorEl.hidden, false);
  assert.equal(player.settleRecheckTimer, null);

  // destroy() clears any pending re-evaluation.
  const record2 = newRecord();
  const { player: player2, hls: hls2 } = await bootPlayer(record2);
  await completeRefresh(clock, hls2);
  clock.advance(500);
  fire403(hls2, { fatal: true });
  await flush();
  assert.ok(player2.settleRecheckTimer);
  await player2.destroy();
  assert.equal(player2.settleRecheckTimer, null);
  t.mock.timers.tick(5000);
  await flush();
  assert.equal(hls2.startLoadCalls, 0);
  assert.equal(refreshUrls(hls2).length, 1);
});

test('Important 2b: a 10 s manifest-refresh timeout resumes loading instead of stalling', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = installClock(t);
  const record = newRecord();
  const { player, hls } = await bootPlayer(record);
  fire403(hls);
  await flush();
  assert.equal(player.isRefreshingToken, true);

  clock.advance(10_000);
  t.mock.timers.tick(10_000);
  await flush();
  await flush();
  assert.equal(player.isRefreshingToken, false);
  assert.equal(hls.startLoadCalls, 1, 'timeout must startLoad like a fatal reload error');
  assert.equal(player.tokenRefreshTimestamps.length, 1, 'the timed-out attempt still counts');
  assert.equal(player.tokenRefreshCapExceeded, false);
});

test('Important 2b: a timeout with a full window trips the cap', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = installClock(t);
  const record = newRecord();
  const { player, hls } = await bootPlayer(record);
  // Two completed refreshes, then a third that never parses.
  await completeRefresh(clock, hls);
  clock.advance(10_000);
  await completeRefresh(clock, hls);
  clock.advance(10_000);
  fire403(hls);
  await flush();
  assert.equal(refreshUrls(hls).length, 3);

  clock.advance(10_000);
  t.mock.timers.tick(10_000);
  await flush();
  await flush();
  assert.equal(player.tokenRefreshCapExceeded, true);
  assert.equal(hls.stopLoadCalls, 1);
  assert.equal(hls.startLoadCalls, 0);
  assert.equal(record.errorEl.hidden, false);
});

test('Minor a: a refresh continuation from a destroyed session cannot touch the new session', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = installClock(t);
  const record = newRecord();
  const { player, video, hls } = await bootPlayer(record);
  fire403(hls);
  await flush();
  assert.equal(player.isRefreshingToken, true);

  // User opens another title while the refresh is still waiting.
  const loading = player.loadSource(video, '/vod/999', { startPosition: 0 });
  await flush();
  const freshHls = record.instances[record.instances.length - 1];
  assert.notEqual(freshHls, hls);
  freshHls.trigger(HLS_EVENTS.MANIFEST_PARSED, {});
  await loading;
  assert.equal(player.isRefreshingToken, false);

  // The new session starts its own refresh 5 s later...
  clock.advance(5000);
  t.mock.timers.tick(5000);
  fire403(freshHls);
  await flush();
  assert.equal(player.isRefreshingToken, true);
  const logsBefore = record.logs.length;

  // ...and the old refresh's 10 s timeout fires (the new one has 5 s left).
  clock.advance(5000);
  t.mock.timers.tick(5000);
  await flush();
  await flush();
  assert.equal(player.isRefreshingToken, true, 'stale finally must not flip isRefreshingToken');
  assert.equal(hls.startLoadCalls, 0, 'stale catch must not restart the old instance');
  assert.equal(freshHls.startLoadCalls, 0, 'stale catch must not restart the new instance');
  const staleErrors = record.logs.slice(logsBefore).filter((l) => l.level === 'error' && /Failed to refresh manifest/.test(l.message));
  assert.equal(staleErrors.length, 0, 'stale refresh must not log against the new source');
  assert.equal(player.tokenRefreshCapExceeded, false);

  freshHls.trigger(HLS_EVENTS.MANIFEST_PARSED, {});
  await flush();
  await flush();
  assert.equal(player.isRefreshingToken, false);
});

test('Minor b/c: cap clears awaitingFragmentAfterRefresh and logs ignored 403s once afterwards', async (t) => {
  const clock = installClock(t);
  const record = newRecord();
  const { player, hls } = await bootPlayer(record);
  await fillWindow(clock, hls);
  assert.equal(player.awaitingFragmentAfterRefresh, true);
  clock.advance(3000);
  fire403(hls);
  await flush();
  assert.equal(player.tokenRefreshCapExceeded, true);
  assert.equal(player.awaitingFragmentAfterRefresh, false);

  const before = record.logs.length;
  for (let i = 0; i < 5; i += 1) {
    clock.advance(1000);
    fire403(hls, { fatal: i % 2 === 0 });
  }
  await flush();
  const ignoredLogs = record.logs.slice(before).filter((l) => /Ignoring/.test(l.message));
  assert.equal(ignoredLogs.length, 1, 'post-cap 403s produce at most one log line');
});

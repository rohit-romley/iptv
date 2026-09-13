const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  fetchManifestWithRetry,
  fetchWithTimeout,
  streamBaseOf,
  DEFAULT_UPSTREAM_TIMEOUT_MS,
  isAuthRejectionStatus
} = require('../../services/vod-manifest-fetch.js');

const SERVER_JS = path.resolve(__dirname, '../../server.js');

/**
 * Minimal fetch Response stand-in.
 * @param {number} status
 */
function response(status) {
  return { status, ok: status >= 200 && status < 300, headers: new Map() };
}

/**
 * Build a scripted fetch: each call consumes the next outcome. An outcome is
 * a number (HTTP status), an Error (network failure), or `{ hangMs }` (the
 * upstream stalls; resolves 200 after hangMs regardless of the abort signal,
 * mirroring the CDN's 30 s stale-token stall).
 * @param {Array<number|Error|{ hangMs: number }>} outcomes
 */
function scriptedFetch(outcomes) {
  const calls = [];
  const fetchImpl = (url, init) => {
    calls.push({ url, init });
    const outcome = outcomes.shift();
    if (outcome instanceof Error) return Promise.reject(outcome);
    if (typeof outcome === 'object' && outcome !== null && 'hangMs' in outcome) {
      return new Promise((resolve) => setTimeout(() => resolve(response(200)), outcome.hangMs));
    }
    return Promise.resolve(response(outcome));
  };
  return { fetchImpl, calls };
}

/**
 * Common harness: `buildUrl` records the options it was called with and mints
 * a new token per call so attempt 2 yields a different URL than attempt 1.
 */
function harness(outcomes, overrides = {}) {
  const { fetchImpl, calls } = scriptedFetch(outcomes);
  const buildCalls = [];
  const logs = [];
  let invalidations = 0;
  const run = (options = {}) => fetchManifestWithRetry({
    fetchImpl,
    buildUrl: async (opts) => {
      buildCalls.push(opts);
      return `http://cdn/vod/movie.m3u8?token=tok${buildCalls.length}`;
    },
    invalidate: () => { invalidations += 1; },
    log: (line) => logs.push(line),
    tag: '[VOD]',
    headers: { 'User-Agent': 'Tvip/5.0.98 s605' },
    agentFor: (url) => (url.startsWith('https') ? 'https-agent' : undefined),
    ...overrides,
    ...options
  });
  return { run, calls, buildCalls, logs, invalidations: () => invalidations };
}

test('defaults: 8 s upstream timeout; 401/403/no-status are token problems, 404/5xx are not', () => {
  assert.equal(DEFAULT_UPSTREAM_TIMEOUT_MS, 8000);
  assert.equal(isAuthRejectionStatus(401), true);
  assert.equal(isAuthRejectionStatus(403), true);
  assert.equal(isAuthRejectionStatus(null), true);
  assert.equal(isAuthRejectionStatus(undefined), true);
  assert.equal(isAuthRejectionStatus(200), false);
  assert.equal(isAuthRejectionStatus(206), false);
  assert.equal(isAuthRejectionStatus(404), false);
  assert.equal(isAuthRejectionStatus(500), false);
});

test('200 on attempt 1: no retry, no invalidation, refresh:false, STB headers + agent passed through', async () => {
  const h = harness([200]);
  const result = await h.run();
  assert.equal(result.response.status, 200);
  assert.equal(result.attempts, 1);
  assert.equal(result.refreshed, false);
  assert.equal(result.streamUrl, 'http://cdn/vod/movie.m3u8?token=tok1');
  assert.deepEqual(h.buildCalls, [{ refresh: false, refetchFileList: false }]);
  assert.equal(h.invalidations(), 0);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].init.headers['User-Agent'], 'Tvip/5.0.98 s605');
  assert.equal(h.calls[0].init.agent, undefined, 'http URL → no https agent');
  assert.ok(h.calls[0].init.signal, 'an AbortSignal is always attached');
  assert.deepEqual(h.logs, []);
});

test('https URLs get the agent from agentFor', async () => {
  const h = harness([200], {
    buildUrl: async () => 'https://cdn/vod/movie.m3u8?token=t'
  });
  await h.run();
  assert.equal(h.calls[0].init.agent, 'https-agent');
});

for (const status of [403, 401]) {
  test(`${status} on attempt 1: invalidate, log, retry once with refresh:true and return attempt 2`, async () => {
    const h = harness([status, 200]);
    const result = await h.run();
    assert.equal(result.response.status, 200);
    assert.equal(result.attempts, 2);
    assert.equal(result.refreshed, true);
    assert.equal(result.streamUrl, 'http://cdn/vod/movie.m3u8?token=tok2', 'the URL actually fetched on attempt 2');
    assert.deepEqual(h.buildCalls, [
      { refresh: false, refetchFileList: false },
      { refresh: true, refetchFileList: false }
    ]);
    assert.equal(h.invalidations(), 1);
    assert.equal(h.calls[1].url, 'http://cdn/vod/movie.m3u8?token=tok2');
    assert.deepEqual(h.logs, [`[VOD] upstream ${status} → re-minting token and retrying`]);
  });
}

test('timeout on attempt 1 is treated as a stale token: abort fires, then retry with refresh:true', async () => {
  const h = harness([{ hangMs: 200 }, 200]);
  const started = Date.now();
  const result = await h.run({ timeoutMs: 20 });
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 150, `did not wait for the stalled upstream (${elapsed} ms)`);
  assert.equal(result.attempts, 2);
  assert.equal(result.refreshed, true);
  assert.equal(result.response.status, 200);
  assert.equal(h.calls[0].init.signal.aborted, true, 'attempt 1 signal was aborted');
  assert.equal(h.calls[1].init.signal.aborted, false, 'attempt 2 has its own live signal');
  assert.equal(h.invalidations(), 1);
  assert.deepEqual(h.logs, ['[VOD] upstream timeout → re-minting token and retrying']);
  assert.deepEqual(h.buildCalls[1], { refresh: true, refetchFileList: false });
});

test('network error on attempt 1: invalidate and retry with refresh:true', async () => {
  const h = harness([Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }), 200]);
  const result = await h.run();
  assert.equal(result.attempts, 2);
  assert.equal(result.refreshed, true);
  assert.equal(h.invalidations(), 1);
  assert.deepEqual(h.logs, ['[VOD] upstream network error → re-minting token and retrying']);
});

for (const status of [404, 500, 502]) {
  test(`${status} on attempt 1 is returned as-is (not a token problem, no retry)`, async () => {
    const h = harness([status, 200]);
    const result = await h.run();
    assert.equal(result.response.status, status);
    assert.equal(result.attempts, 1);
    assert.equal(result.refreshed, false);
    assert.equal(h.calls.length, 1);
    assert.equal(h.invalidations(), 0);
    assert.deepEqual(h.logs, []);
  });
}

test('attempt 2 result is returned whatever it is: no third attempt on a second 403 (but it is invalidated)', async () => {
  const h = harness([403, 403, 200]);
  const result = await h.run();
  assert.equal(result.response.status, 403);
  assert.equal(result.attempts, 2);
  assert.equal(result.refreshed, true);
  assert.equal(h.calls.length, 2, 'no third attempt');
  assert.equal(h.invalidations(), 2, 'attempt 2 rejection also drops the dead URL');
});

test('attempt 2 404 is returned as-is', async () => {
  const h = harness([403, 404]);
  const result = await h.run();
  assert.equal(result.response.status, 404);
  assert.equal(result.attempts, 2);
  assert.equal(h.calls.length, 2);
});

test('attempt 2 timeout rejects with a tagged error (route maps it to 5xx)', async () => {
  const h = harness([{ hangMs: 200 }, { hangMs: 200 }]);
  await assert.rejects(() => h.run({ timeoutMs: 20 }), (err) => {
    assert.equal(err.code, 'UPSTREAM_TIMEOUT');
    assert.equal(err.name, 'AbortError');
    return true;
  });
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[1].init.signal.aborted, true);
});

test('attempt 2 network error is rethrown', async () => {
  const h = harness([403, new Error('ECONNREFUSED')]);
  await assert.rejects(() => h.run(), /ECONNREFUSED/);
  assert.equal(h.calls.length, 2);
});

test('a request that already carries _refresh starts at refresh:true and may still retry once', async () => {
  const h = harness([403, 200]);
  const result = await h.run({ startRefreshed: true });
  assert.deepEqual(h.buildCalls, [
    { refresh: true, refetchFileList: false },
    { refresh: true, refetchFileList: false }
  ]);
  assert.equal(result.attempts, 2);
  assert.equal(result.refreshed, true);

  const ok = harness([200]);
  const single = await ok.run({ startRefreshed: true });
  assert.equal(single.attempts, 1);
  assert.equal(single.refreshed, true, 'refreshed reports the refresh actually used for the returned URL');
});

test('the timeout timer is cleared once the upstream answers (no dangling abort)', async () => {
  const h = harness([200]);
  const result = await h.run({ timeoutMs: 20 });
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(h.calls[0].init.signal.aborted, false);
  assert.equal(result.attempts, 1);
});

test('buildUrl failures (e.g. PIN_REQUIRED) propagate untouched without any fetch', async () => {
  const h = harness([200], {
    buildUrl: async () => { const err = new Error('No file entries'); err.code = 'PIN_REQUIRED'; throw err; }
  });
  await assert.rejects(() => h.run(), { code: 'PIN_REQUIRED' });
  assert.equal(h.calls.length, 0);
});

test('buildUrl throw on attempt 1 is not retried (no invalidate, buildUrl once)', async () => {
  let buildUrlCalls = 0;
  const h = harness([200], {
    buildUrl: async () => {
      buildUrlCalls += 1;
      const err = new Error('portal error');
      err.code = 'PIN_REQUIRED';
      throw err;
    }
  });
  await assert.rejects(() => h.run(), { code: 'PIN_REQUIRED' });
  assert.equal(buildUrlCalls, 1, 'buildUrl must not be invoked again after a portal/build failure');
  assert.equal(h.invalidations(), 0);
  assert.equal(h.calls.length, 0);
});

test('fetchImpl AbortError (node-fetch v2 shape) is normalized to UPSTREAM_TIMEOUT', async () => {
  const abortErr = Object.assign(new Error('The user aborted a request.'), { name: 'AbortError' });
  const h = harness([abortErr, abortErr]);
  await assert.rejects(() => h.run(), (err) => {
    assert.equal(err.name, 'AbortError');
    assert.equal(err.code, 'UPSTREAM_TIMEOUT');
    return true;
  });
  assert.equal(h.calls.length, 2);
});

test('fetchWithTimeout: fetch AbortError without code becomes UPSTREAM_TIMEOUT', async () => {
  const abortErr = Object.assign(new Error('The user aborted a request.'), { name: 'AbortError' });
  const fetchImpl = () => Promise.reject(abortErr);
  await assert.rejects(
    () => fetchWithTimeout(fetchImpl, 'http://cdn/x.m3u8', {}, 50),
    (err) => {
      assert.equal(err.name, 'AbortError');
      assert.equal(err.code, 'UPSTREAM_TIMEOUT');
      return true;
    }
  );
});

test('streamBaseOf derives the rewrite base from the final URL (query stripped, dir kept)', () => {
  assert.equal(
    streamBaseOf('http://89.187.182.205/vod3/abc/index.m3u8?token=76fd9c4b'),
    'http://89.187.182.205/vod3/abc/'
  );
  assert.equal(streamBaseOf('https://cdn.example.com:8443/a/b/c.m3u8'), 'https://cdn.example.com:8443/a/b/');
  assert.equal(streamBaseOf('http://cdn/top.m3u8'), 'http://cdn/');
});

// ---------------------------------------------------------------------------
// server.js wiring (source-text assertions; server.js is not started)
// ---------------------------------------------------------------------------

const source = fs.readFileSync(SERVER_JS, 'utf8');

function fnSlice(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `${name} must exist in server.js`);
  return source.slice(start, source.indexOf('\n}\n', start));
}

function routeBody(marker) {
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `${marker} route must exist`);
  return source.slice(start, source.indexOf('\n});', start));
}

test('server.js: streamToken is assigned in exactly one place — inside setStreamToken', () => {
  const assignments = [...source.matchAll(/(?<![\w$])(?<!let )(?<!var )(?<!const )streamToken\s*=(?!=)/g)];
  assert.equal(assignments.length, 1, `expected a single assignment site, found ${assignments.length}`);
  const setter = fnSlice('setStreamToken');
  const setterStart = source.indexOf(setter);
  const idx = assignments[0].index;
  assert.ok(idx > setterStart && idx < setterStart + setter.length, 'the only assignment lives in setStreamToken');
  assert.match(setter, /streamTokenTime\s*=\s*Date\.now\(\)/);
  assert.match(setter, /vodLinkCache\.dropAllStreams\(\)/);
  assert.match(setter, /\[TOKEN\] Got stream token/);
  // Every former assignment site now goes through the setter.
  assert.match(fnSlice('getStreamToken'), /setStreamToken\(tokenMatch\[1\],/);
  assert.match(fnSlice('createLiveStreamUrl'), /setStreamToken\(tokenMatch\[1\],/);
});

test('server.js: fetchVodManifest delegates to fetchManifestWithRetry with the STB UA, https agent and timeout', () => {
  assert.match(source, /require\('\.\/services\/vod-manifest-fetch'\)/);
  const helper = fnSlice('fetchVodManifest');
  assert.match(helper, /fetchManifestWithRetry\(\{/);
  assert.match(helper, /fetchImpl:\s*fetch/);
  assert.match(helper, /'User-Agent':\s*CONFIG\.userAgent/);
  assert.match(helper, /startsWith\('https'\)\s*\?\s*httpsAgent\s*:\s*undefined/);
  assert.match(helper, /timeoutMs:/);
  assert.match(helper, /startRefreshed:/);
  assert.match(helper, /isUpstreamAuthRejection\(/);
  assert.doesNotMatch(helper, /await fetch\(/, 'no bare upstream fetch in the wrapper');
});

test('server.js: every VOD manifest route builds its URL via fetchVodManifest and rewrites with the final URL base', () => {
  for (const marker of ["app.get('/vod/:id'", "app.get('/vod-native/:id.m3u8'"]) {
    const body = routeBody(marker);
    assert.doesNotMatch(body, /const streamUrl = await create(Vod|Episode)StreamUrl/,
      `${marker}: URL creation must happen inside the retry helper (buildUrl), not before it`);
    assert.doesNotMatch(body, /await fetch\(streamUrl/, `${marker}: no bare upstream fetch`);
    assert.match(body, /sendVodManifest\(res, streamResponse, streamUrl/, `${marker}: rewrite base from the URL actually fetched`);
    assert.doesNotMatch(body, /new URL\(streamUrl\)/, `${marker}: no pre-fetch base computation`);
    assert.match(body, /err\.code === 'UPSTREAM_TIMEOUT'[\s\S]*status\(504\)/, `${marker}: a second timeout is a 504`);
  }
  const sender = fnSlice('sendVodManifest');
  assert.match(sender, /rewriteHlsManifest\([\s\S]*streamBaseOf\(streamUrl\)/, 'manifest rewrite base derives from the final URL');
  const vodBody = routeBody("app.get('/vod/:id'");
  assert.ok((vodBody.match(/fetchVodManifest\(/g) || []).length >= 2, 'movie and episode branches both use the helper');
  assert.match(vodBody, /createEpisodeStreamUrl\(movieId, seasonId, episodeId, pin, \{ refresh: [\w.]+, refetchFileList/);
  assert.match(vodBody, /createVodStreamUrl\(movieId, pin, \{ refresh: [\w.]+, refetchFileList/);
});

test('server.js: createVodStreamUrl/createEpisodeStreamUrl forward refetchFileList to the link cache', () => {
  for (const name of ['createVodStreamUrl', 'createEpisodeStreamUrl']) {
    const fn = fnSlice(name);
    assert.match(fn, /refetchFileList = false/, `${name} accepts refetchFileList`);
    assert.match(fn, /vodLinkCache\.resolve\(key, \{[\s\S]*refetchFileList[\s\S]*\}\)/, `${name} forwards it`);
  }
});

// ---------------------------------------------------------------------------
// setStreamToken behaviour (requires server.js; it does not listen unless main)
// ---------------------------------------------------------------------------

test('setStreamToken drops cached VOD stream URLs only when the token value changes', async () => {
  // server.js builds the rating-cache singleton at require time: isolate its DB.
  process.env.DB_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vod-manifest-fetch-'));
  process.on('exit', () => {
    try { fs.rmSync(process.env.DB_DIR, { recursive: true, force: true }); } catch (_) { /* best effort */ }
  });
  const server = require('../../server.js');
  const { setStreamToken, vodLinkCache } = server;
  assert.equal(typeof setStreamToken, 'function');
  const key = 'movie:443519:0000';
  const seed = () => vodLinkCache.resolve(key, {
    refresh: true,
    fetchVodUrl: async () => 'http://cdn/vod/movie.m3u8',
    mintToken: async () => 'seed'
  });

  await seed();
  assert.equal(vodLinkCache.hasStream(key), true);
  setStreamToken('aaaa1111', 'test');
  assert.equal(vodLinkCache.hasStream(key), false, 'a new token kills every cached tokenized URL');

  await seed();
  assert.equal(vodLinkCache.hasStream(key), true);
  setStreamToken('aaaa1111', 'test');
  assert.equal(vodLinkCache.hasStream(key), true, 'the same token again is not a change');

  setStreamToken('bbbb2222', 'live');
  assert.equal(vodLinkCache.hasStream(key), false);
});

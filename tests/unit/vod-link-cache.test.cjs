const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createVodLinkCache,
  movieKey,
  episodeKey,
  hasRefreshParam,
  appendToken,
  DEFAULT_STREAM_TTL_MS,
  DEFAULT_FILE_LIST_TTL_MS
} = require('../../services/vod-link-cache.js');

function harness(overrides = {}) {
  let current = 1_000_000;
  const logs = [];
  const calls = { fileList: 0, token: 0 };
  let tokenSeq = 0;
  const cache = createVodLinkCache({
    now: () => current,
    log: (line) => logs.push(line),
    ...overrides
  });
  const deps = (vodUrl = 'http://cdn/movie.m3u8') => ({
    fetchVodUrl: async () => { calls.fileList += 1; return vodUrl; },
    mintToken: async () => { calls.token += 1; tokenSeq += 1; return `tok${tokenSeq}`; }
  });
  return {
    cache,
    deps,
    calls,
    logs,
    advance: (ms) => { current += ms; }
  };
}

test('defaults: 200 s stream TTL (below 240 s token TTL) and 10 min file-list TTL', () => {
  assert.equal(DEFAULT_STREAM_TTL_MS, 200 * 1000);
  assert.equal(DEFAULT_FILE_LIST_TTL_MS, 10 * 60 * 1000);
});

test('keys include the pin', () => {
  assert.equal(movieKey('443424', '0000'), 'movie:443424:0000');
  assert.equal(episodeKey('418973', '123332', '2592607', '1234'), 'episode:418973:123332:2592607:1234');
});

test('hasRefreshParam is true for any _refresh value (Task F contract)', () => {
  assert.equal(hasRefreshParam({ pin: '0000', _refresh: '1757630000000' }), true);
  assert.equal(hasRefreshParam({ _refresh: '' }), true);
  assert.equal(hasRefreshParam({ pin: '0000' }), false);
  assert.equal(hasRefreshParam(undefined), false);
});

test('appendToken keeps an existing token and picks the right separator', () => {
  assert.equal(appendToken('http://cdn/a.m3u8', 'abc'), 'http://cdn/a.m3u8?token=abc');
  assert.equal(appendToken('http://cdn/a.m3u8?x=1', 'abc'), 'http://cdn/a.m3u8?x=1&token=abc');
  assert.equal(appendToken('http://cdn/a.m3u8?token=old', 'abc'), 'http://cdn/a.m3u8?token=old');
});

test('miss then hit: second request within TTL reuses the URL with no portal calls', async () => {
  const h = harness();
  const key = movieKey('443424', '0000');
  const first = await h.cache.resolve(key, h.deps());
  assert.equal(first, 'http://cdn/movie.m3u8?token=tok1');
  assert.deepEqual(h.calls, { fileList: 1, token: 1 });

  h.advance(5_000);
  const second = await h.cache.resolve(key, h.deps());
  assert.equal(second, first);
  assert.deepEqual(h.calls, { fileList: 1, token: 1 });
  assert.ok(h.logs.some((l) => l === '[VOD CACHE] hit movie:443424:0000'), h.logs.join('\n'));
});

test('stream URL expires after the stream TTL but the file list is still reused', async () => {
  const h = harness();
  const key = movieKey('443424', '0000');
  await h.cache.resolve(key, h.deps());
  h.advance(DEFAULT_STREAM_TTL_MS + 1);
  const again = await h.cache.resolve(key, h.deps());
  assert.equal(again, 'http://cdn/movie.m3u8?token=tok2');
  // Only create_link was needed: file list came from the 10 min cache.
  assert.deepEqual(h.calls, { fileList: 1, token: 2 });
});

test('file list is refetched once its own TTL passes', async () => {
  const h = harness();
  const key = movieKey('443424', '0000');
  await h.cache.resolve(key, h.deps());
  h.advance(DEFAULT_FILE_LIST_TTL_MS + 1);
  await h.cache.resolve(key, h.deps());
  assert.deepEqual(h.calls, { fileList: 2, token: 2 });
});

test('refresh bypasses a fresh cached URL and mints a new token (1 portal call)', async () => {
  const h = harness();
  const key = movieKey('443424', '0000');
  const first = await h.cache.resolve(key, h.deps());
  const refreshed = await h.cache.resolve(key, { ...h.deps(), refresh: true });
  assert.notEqual(refreshed, first);
  assert.equal(refreshed, 'http://cdn/movie.m3u8?token=tok2');
  assert.deepEqual(h.calls, { fileList: 1, token: 2 });
  assert.ok(h.logs.some((l) => l === '[VOD CACHE] refresh movie:443424:0000'), h.logs.join('\n'));
});

test('concurrent requests for the same key share one in-flight creation', async () => {
  const h = harness();
  const key = movieKey('443424', '0000');
  const [a, b, c] = await Promise.all([
    h.cache.resolve(key, h.deps()),
    h.cache.resolve(key, h.deps()),
    h.cache.resolve(key, h.deps())
  ]);
  assert.equal(a, b);
  assert.equal(b, c);
  assert.deepEqual(h.calls, { fileList: 1, token: 1 });
});

test('minting a token for one key drops every other cached stream URL', async () => {
  const h = harness();
  const a = movieKey('443424', '0000');
  const b = movieKey('438453', '0000');
  await h.cache.resolve(a, h.deps('http://cdn/a.m3u8'));
  await h.cache.resolve(b, h.deps('http://cdn/b.m3u8'));
  assert.equal(h.cache.getCachedStreamUrl(a), null);
  assert.equal(h.cache.getCachedStreamUrl(b), 'http://cdn/b.m3u8?token=tok2');
  // The file list for `a` is still cached, so re-creating `a` is 1 portal call.
  await h.cache.resolve(a, h.deps('http://cdn/a.m3u8'));
  assert.deepEqual(h.calls, { fileList: 2, token: 3 });
  assert.equal(h.cache.getCachedStreamUrl(b), null);
});

test('dropAllStreams (external token mint, e.g. live TV) clears stream URLs only', async () => {
  const h = harness();
  const key = movieKey('443424', '0000');
  await h.cache.resolve(key, h.deps());
  h.cache.dropAllStreams();
  assert.equal(h.cache.getCachedStreamUrl(key), null);
  await h.cache.resolve(key, h.deps());
  assert.deepEqual(h.calls, { fileList: 1, token: 2 });
});

test('invalidateStream(key) after an upstream 401/403: next resolve mints again (file list still cached)', async () => {
  const h = harness();
  const key = movieKey('443424', '0000');
  const first = await h.cache.resolve(key, h.deps());
  assert.equal(first, 'http://cdn/movie.m3u8?token=tok1');

  // Upstream CDN rejected the tokenized URL (token killed by another client).
  h.cache.invalidateStream(key);
  assert.equal(h.cache.getCachedStreamUrl(key), null);

  // Still within the stream TTL, yet the dead URL must not be served again.
  h.advance(1_000);
  const again = await h.cache.resolve(key, h.deps());
  assert.equal(again, 'http://cdn/movie.m3u8?token=tok2');
  assert.notEqual(again, first);
  // Only create_link ran: the file list came from its own 10 min cache.
  assert.deepEqual(h.calls, { fileList: 1, token: 2 });
});

test('invalidateStream only drops the given key', async () => {
  const h = harness();
  const a = movieKey('1', '0000');
  const b = episodeKey('2', '3', '4', '0000');
  await h.cache.resolve(a, h.deps('http://cdn/a.m3u8'));
  // Minting for `b` drops `a` (single live token); re-resolve `a` so both are cached
  // is impossible by design, so assert on `b` alone after invalidating `a`.
  await h.cache.resolve(b, h.deps('http://cdn/b.m3u8'));
  h.cache.invalidateStream(a);
  assert.equal(h.cache.getCachedStreamUrl(b), 'http://cdn/b.m3u8?token=tok2');
  h.cache.invalidateStream('movie:does-not-exist:0000');
  assert.equal(h.cache.getCachedStreamUrl(b), 'http://cdn/b.m3u8?token=tok2');
});

test('hasStream(key) is TTL-aware and reflects invalidation', async () => {
  const h = harness();
  const key = movieKey('443424', '0000');
  assert.equal(h.cache.hasStream(key), false);
  await h.cache.resolve(key, h.deps());
  assert.equal(h.cache.hasStream(key), true);
  h.advance(DEFAULT_STREAM_TTL_MS + 1);
  assert.equal(h.cache.hasStream(key), false);
  await h.cache.resolve(key, h.deps());
  assert.equal(h.cache.hasStream(key), true);
  h.cache.dropAllStreams();
  assert.equal(h.cache.hasStream(key), false);
});

test('refresh + refetchFileList bypasses the file-list cache too (moved file after a 404)', async () => {
  const h = harness();
  const key = movieKey('443424', '0000');
  let vodUrl = 'http://cdn/old-path/movie.m3u8';
  const deps = () => ({
    fetchVodUrl: async () => { h.calls.fileList += 1; return vodUrl; },
    mintToken: async () => { h.calls.token += 1; return `tok${h.calls.token}`; }
  });
  const first = await h.cache.resolve(key, deps());
  assert.equal(first, 'http://cdn/old-path/movie.m3u8?token=tok1');

  // The CDN moved the file: a plain refresh would reuse the stale file-list URL.
  vodUrl = 'http://cdn/new-path/movie.m3u8';
  const plainRefresh = await h.cache.resolve(key, { ...deps(), refresh: true });
  assert.equal(plainRefresh, 'http://cdn/old-path/movie.m3u8?token=tok2');
  assert.deepEqual(h.calls, { fileList: 1, token: 2 });

  const fullRefresh = await h.cache.resolve(key, { ...deps(), refresh: true, refetchFileList: true });
  assert.equal(fullRefresh, 'http://cdn/new-path/movie.m3u8?token=tok3');
  assert.deepEqual(h.calls, { fileList: 2, token: 3 });
  // The refetched file-list result replaces the cached one for later refreshes.
  const later = await h.cache.resolve(key, { ...deps(), refresh: true });
  assert.equal(later, 'http://cdn/new-path/movie.m3u8?token=tok4');
  assert.deepEqual(h.calls, { fileList: 2, token: 4 });
});

test('refetchFileList without refresh still serves a valid cached stream URL', async () => {
  const h = harness();
  const key = movieKey('443424', '0000');
  const first = await h.cache.resolve(key, h.deps());
  const again = await h.cache.resolve(key, { ...h.deps(), refetchFileList: true });
  assert.equal(again, first);
  assert.deepEqual(h.calls, { fileList: 1, token: 1 });
});

test('errors are not cached and the in-flight slot is released', async () => {
  const h = harness();
  const key = movieKey('999', '0000');
  const failing = {
    fetchVodUrl: async () => { const err = new Error('No file entries'); err.code = 'PIN_REQUIRED'; throw err; },
    mintToken: async () => 'never'
  };
  await assert.rejects(() => h.cache.resolve(key, failing), { code: 'PIN_REQUIRED' });
  assert.equal(h.cache.getCachedStreamUrl(key), null);
  const ok = await h.cache.resolve(key, h.deps());
  assert.equal(ok, 'http://cdn/movie.m3u8?token=tok1');
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  TitleMetaCache,
  titleKey,
  seasonKey,
  FOUND_TTL_MS,
  NOT_FOUND_TTL_MS
} = require('../../services/title-meta-cache.js');

const tempDirs = [];

function tempDbPath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'title-meta-'));
  tempDirs.push(dir);
  return path.join(dir, 'meta.db');
}

test.after(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function harness() {
  let current = 1_700_000_000_000;
  const cache = new TitleMetaCache(tempDbPath(), { now: () => current });
  return {
    cache,
    advance: (ms) => { current += ms; },
    now: () => current
  };
}

test('TTLs: found rows live 7 days, not-found rows 1 day', () => {
  assert.equal(FOUND_TTL_MS, 7 * 24 * 60 * 60 * 1000);
  assert.equal(NOT_FOUND_TTL_MS, 24 * 60 * 60 * 1000);
});

test('keys are title:<vodId> and season:<vodId>:<n>', () => {
  assert.equal(titleKey('100611'), 'title:100611');
  assert.equal(titleKey(100611), 'title:100611');
  assert.equal(seasonKey('100611', 1), 'season:100611:1');
});

test('creates the title_meta table in WAL mode', () => {
  const { cache } = harness();
  const cols = cache.db.prepare('PRAGMA table_info(title_meta)').all().map((c) => c.name);
  assert.deepEqual(cols, ['key', 'vod_id', 'tmdb_id', 'found', 'payload', 'fetched_at']);
  assert.equal(cache.db.pragma('journal_mode', { simple: true }), 'wal');
  cache.close();
});

test('set + get round-trips a found payload and reports fresh', () => {
  const h = harness();
  const payload = { found: true, tmdbId: 1396, title: 'Breaking Bad' };
  h.cache.set(titleKey('42'), { vodId: '42', tmdbId: 1396, found: true, payload });
  const row = h.cache.get(titleKey('42'));
  assert.equal(row.found, true);
  assert.equal(row.tmdbId, 1396);
  assert.equal(row.vodId, '42');
  assert.equal(row.fresh, true);
  assert.deepEqual(row.payload, payload);
  assert.equal(row.fetchedAt, h.now());
  h.cache.close();
});

test('getFresh returns the payload within TTL and null once expired (found: 7d)', () => {
  const h = harness();
  h.cache.set(titleKey('1'), { vodId: '1', tmdbId: 7, found: true, payload: { found: true } });
  h.advance(FOUND_TTL_MS - 1);
  assert.deepEqual(h.cache.getFresh(titleKey('1')), { found: true });
  h.advance(2);
  assert.equal(h.cache.getFresh(titleKey('1')), null);
  // Stale row is still readable for stale-on-error serving.
  const stale = h.cache.get(titleKey('1'));
  assert.equal(stale.fresh, false);
  assert.deepEqual(stale.payload, { found: true });
  h.cache.close();
});

test('not-found rows expire after 1 day', () => {
  const h = harness();
  h.cache.set(titleKey('2'), { vodId: '2', tmdbId: null, found: false, payload: { found: false, reason: 'no_match' } });
  h.advance(NOT_FOUND_TTL_MS - 1);
  assert.deepEqual(h.cache.getFresh(titleKey('2')), { found: false, reason: 'no_match' });
  h.advance(2);
  assert.equal(h.cache.getFresh(titleKey('2')), null);
  h.cache.close();
});

test('set overwrites an existing key (upsert) and get returns null for unknown keys', () => {
  const h = harness();
  h.cache.set(titleKey('3'), { vodId: '3', tmdbId: 1, found: true, payload: { v: 1 } });
  h.advance(10);
  h.cache.set(titleKey('3'), { vodId: '3', tmdbId: 2, found: true, payload: { v: 2 } });
  const row = h.cache.get(titleKey('3'));
  assert.equal(row.tmdbId, 2);
  assert.deepEqual(row.payload, { v: 2 });
  assert.equal(h.cache.get('title:nope'), null);
  assert.equal(h.cache.getFresh('title:nope'), null);
  h.cache.close();
});

test('season rows are stored under their own key and carry the tmdb id', () => {
  const h = harness();
  h.cache.set(seasonKey('9', 2), { vodId: '9', tmdbId: 1396, found: true, payload: { seasonNumber: 2 } });
  assert.deepEqual(h.cache.getFresh(seasonKey('9', 2)), { seasonNumber: 2 });
  assert.equal(h.cache.getFresh(seasonKey('9', 1)), null);
  assert.equal(h.cache.get(seasonKey('9', 2)).tmdbId, 1396);
  h.cache.close();
});

test('a closed / failed database degrades to null reads and false writes', () => {
  const h = harness();
  h.cache.close();
  assert.equal(h.cache.get(titleKey('1')), null);
  assert.equal(h.cache.set(titleKey('1'), { vodId: '1', found: true, payload: {} }), false);
});

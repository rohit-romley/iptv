const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('syncWatchEvents drops titles not in client history and clears rec_cache', () => {
  const { CatalogCache } = require('../../services/catalog-cache');
  const dbPath = path.join(os.tmpdir(), `iptv-watch-${Date.now()}.db`);
  const cache = new CatalogCache(dbPath);

  cache.upsertWatchEvents([
    { id: '1', name: 'Keep', timestamp: 1 },
    { id: '2', name: 'Kill', timestamp: 2 }
  ]);
  cache.setRecCache('sig', 'v1', { groups: [] });
  assert.equal(cache.getWatchEvents().length, 2);

  cache.syncWatchEvents([{ id: '1', name: 'Keep', timestamp: 1 }]);
  const left = cache.getWatchEvents();
  assert.equal(left.length, 1);
  assert.equal(String(left[0].vod_id), '1');
  assert.equal(cache.getRecCache('sig', 'v1'), null);

  cache.close();
  fs.unlinkSync(dbPath);
});

test('removeWatchEventsByNameLike deletes Kill and invalidates rec_cache', () => {
  const { CatalogCache } = require('../../services/catalog-cache');
  const dbPath = path.join(os.tmpdir(), `iptv-kill-${Date.now()}.db`);
  const cache = new CatalogCache(dbPath);

  cache.upsertWatchEvents([{ id: '99', name: 'Kill (English)', timestamp: 3 }]);
  cache.setRecCache('sig', 'v1', { groups: [{ id: 'because-watched-99' }] });
  assert.ok(cache.removeWatchEventsByNameLike('kill') >= 1);
  assert.equal(cache.getWatchEvents().length, 0);
  assert.equal(cache.getRecCache('sig', 'v1'), null);

  cache.close();
  fs.unlinkSync(dbPath);
});

test('POST /api/vod/watch-events/remove is registered before category route', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../server.js'), 'utf8');
  const removeIdx = source.indexOf("app.post('/api/vod/watch-events/remove'");
  const catIdx = source.indexOf("app.get('/api/vod/:categoryId'");
  assert.ok(removeIdx !== -1);
  assert.ok(removeIdx < catIdx);
});

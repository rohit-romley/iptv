const test = require('node:test');
const assert = require('node:assert/strict');

function createLocalStorage() {
  const data = new Map();
  return {
    getItem(key) {
      return data.has(key) ? data.get(key) : null;
    },
    setItem(key, value) {
      data.set(String(key), String(value));
    },
    removeItem(key) {
      data.delete(String(key));
    },
    clear() {
      data.clear();
    }
  };
}

function installBrowserStubs() {
  global.window = {
    location: { protocol: 'http:', origin: 'http://127.0.0.1', href: 'http://127.0.0.1/' },
    addEventListener() {}
  };
  global.document = {
    addEventListener() {},
    createElement() {
      return { canPlayType() { return ''; } };
    }
  };
  global.navigator = { userAgent: 'node-test' };
  global.localStorage = createLocalStorage();
}

// Gap fix: setCachedVodMovies must run pruneVodMoviesCache before persisting.
test('setCachedVodMovies caps the persisted cache to 20 entries', async () => {
  installBrowserStubs();
  const { storageService, STORAGE_KEYS } = await import('../../src/services/storage.js');

  const seed = {};
  for (let i = 0; i < 25; i += 1) {
    seed[`oldcat:${i}:added`] = {
      data: [{ id: `old-${i}`, name: `Old ${i}` }],
      pagination: null,
      timestamp: 1000 + i
    };
  }
  global.localStorage.setItem(STORAGE_KEYS.VOD_MOVIES_CACHE, JSON.stringify(seed));

  assert.equal(storageService.setCachedVodMovies('newcat', [{ id: 'new-1', name: 'New' }], null, 'added'), true);

  const persisted = JSON.parse(global.localStorage.getItem(STORAGE_KEYS.VOD_MOVIES_CACHE));
  assert.ok(Object.keys(persisted).length <= 20, `cache capped, got ${Object.keys(persisted).length}`);
  assert.ok(persisted['newcat:added'], 'just-written newest entry is kept');
});

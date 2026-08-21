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
  const localStorage = createLocalStorage();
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
  global.localStorage = localStorage;
  return localStorage;
}

test('watch history and My List persist across reloads using storageService', async () => {
  installBrowserStubs();
  const { storageService } = await import('../../src/services/storage.js');

  const vodItem = {
    id: '1001',
    type: 'vod',
    name: 'Nebula Nights',
    screenshot_uri: '/screenshots/nebula-nights.jpg',
    year: '2023',
    category_name: 'Sci-Fi'
  };

  assert.equal(storageService.addToWatchHistory(vodItem), true);
  assert.equal(storageService.addToMyList(vodItem), true);
  assert.equal(storageService.isInMyList('1001', 'vod'), true);

  const history = storageService.getWatchHistory();
  const list = storageService.getMyList();
  assert.equal(history[0].id, '1001');
  assert.equal(history[0].name, 'Nebula Nights');
  assert.equal(list[0].id, '1001');

  const rawHistory = JSON.parse(global.localStorage.getItem('iptv_watch_history'));
  const rawList = JSON.parse(global.localStorage.getItem('iptv_my_list'));
  assert.equal(rawHistory[0].id, '1001');
  assert.equal(rawList[0].name, 'Nebula Nights');
});

test('playback position persist survives a get after set', async () => {
  installBrowserStubs();
  const { storageService } = await import('../../src/services/storage.js');

  assert.equal(storageService.setPlaybackPosition('1001', 'vod', 142, 600), true);
  const saved = storageService.getPlaybackPosition('1001', 'vod');
  assert.equal(saved.position, 142);
  assert.equal(saved.duration, 600);

  const raw = JSON.parse(global.localStorage.getItem('iptv_playback_positions'));
  assert.equal(raw.vod_1001.position, 142);
});

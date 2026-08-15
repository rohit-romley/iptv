const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { loadCjsWithMocks } = require('../helpers/load-cjs-with-mocks.cjs');

const PRELOAD_PATH = path.resolve(__dirname, '../../electron/preload.js');

test('preload exposes expected native playback API contract', () => {
  let exposedApi = null;
  const invokeCalls = [];
  const onCalls = [];

  const mockContextBridge = {
    exposeInMainWorld(name, api) {
      assert.equal(name, 'electronAPI');
      exposedApi = api;
    }
  };

  const mockIpcRenderer = {
    invoke(channel, ...args) {
      invokeCalls.push({ channel, args });
      return Promise.resolve({ ok: true, channel, args });
    },
    on(channel, listener) {
      onCalls.push({ channel, listenerType: typeof listener });
      return () => {};
    }
  };

  loadCjsWithMocks(PRELOAD_PATH, {
    electron: {
      contextBridge: mockContextBridge,
      ipcRenderer: mockIpcRenderer
    }
  });

  assert.ok(exposedApi, 'preload must expose window.electronAPI');

  const requiredMethods = [
    'getPort',
    'getStatus',
    'startNativePlayback',
    'stopNativePlayback',
    'getPlaybackState',
    'onPlaybackEvent'
  ];

  for (const method of requiredMethods) {
    assert.equal(
      typeof exposedApi[method],
      'function',
      `electronAPI.${method} must be a function`
    );
  }

  exposedApi.startNativePlayback({ url: 'http://example.com/master.m3u8' });
  exposedApi.stopNativePlayback();
  exposedApi.getPlaybackState();
  exposedApi.onPlaybackEvent(() => {});

  const invokedChannels = invokeCalls.map((x) => x.channel);
  assert.deepEqual(
    invokedChannels,
    ['playback:start', 'playback:stop', 'playback:state'],
    'preload invoke channels must match contract'
  );

  assert.deepEqual(
    onCalls,
    [{ channel: 'playback:event', listenerType: 'function' }],
    'preload must subscribe to playback:event channel'
  );
});

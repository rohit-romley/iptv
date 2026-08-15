const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const { loadCjsWithMocks } = require('../helpers/load-cjs-with-mocks.cjs');

const NATIVE_PLAYBACK_PATH = path.resolve(__dirname, '../../electron/native-playback.js');

function createProcWithoutPipedStreams() {
  const proc = new EventEmitter();
  proc.stdout = null;
  proc.stderr = null;
  proc.pid = 12345;
  proc.kill = () => {
    proc.emit('exit', 0, 'SIGTERM');
    return true;
  };
  return proc;
}

test('native playback handles missing stdout/stderr streams without throwing TypeError', async () => {
  let spawnedProc = null;
  const baseSpawn = () => {
    spawnedProc = createProcWithoutPipedStreams();
    return spawnedProc;
  };
  const timers = [];
  const mockSetTimeout = (cb) => {
    timers.push(cb);
    return timers.length;
  };

  const mod = loadCjsWithMocks(NATIVE_PLAYBACK_PATH, {
    child_process: { spawn: baseSpawn }
  });

  const spawnWrapper = (...args) => baseSpawn(...args);
  const manager = new mod.NativePlaybackManager({
    spawn: spawnWrapper,
    setTimeout: mockSetTimeout,
    clearTimeout: () => {}
  });

  const startPromise = manager.start({ url: 'http://example.com/master.m3u8', retries: 0 });
  await new Promise((resolve) => setImmediate(resolve));

  assert.ok(spawnedProc, 'expected native process to be spawned');
  spawnedProc.emit('error', new Error('simulated spawn failure'));

  await assert.rejects(
    startPromise,
    (err) => (
      err &&
      typeof err.code === 'string' &&
      !String(err.message || '').includes("reading 'on'")
    ),
    'expected typed native error instead of null stream TypeError'
  );
});

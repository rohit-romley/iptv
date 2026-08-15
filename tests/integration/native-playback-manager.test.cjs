const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');

const { loadCjsWithMocks } = require('../helpers/load-cjs-with-mocks.cjs');

const NATIVE_MANAGER_PATH = path.resolve(
  __dirname,
  '../../electron/native-playback-manager.js'
);

function createFakeProcess() {
  const proc = new EventEmitter();
  proc.stdout = new EventEmitter();
  proc.stderr = new EventEmitter();
  proc.killCalls = 0;
  proc.kill = () => {
    proc.killCalls += 1;
    proc.emit('exit', 0, 'SIGTERM');
    return true;
  };
  return proc;
}

function loadManagerWithMocks() {
  if (!fs.existsSync(NATIVE_MANAGER_PATH)) {
    assert.fail(
      `Expected native playback manager module at ${NATIVE_MANAGER_PATH}. ` +
      'Worker B should add this module.'
    );
  }

  let spawned = null;
  const spawnCalls = [];
  const timerCallbacks = [];

  const mockSpawn = (...args) => {
    spawnCalls.push(args);
    spawned = createFakeProcess();
    return spawned;
  };

  const mockSetTimeout = (cb) => {
    timerCallbacks.push(cb);
    return timerCallbacks.length;
  };

  const mockClearTimeout = () => {};

  const mod = loadCjsWithMocks(NATIVE_MANAGER_PATH, {
    'node:child_process': { spawn: mockSpawn }
  });

  assert.equal(typeof mod.NativePlaybackManager, 'function', 'Expected NativePlaybackManager export');
  assert.equal(typeof mod.mapNativeError, 'function', 'Expected mapNativeError export');

  const manager = new mod.NativePlaybackManager({
    spawn: mockSpawn,
    setTimeout: mockSetTimeout,
    clearTimeout: mockClearTimeout
  });

  return { manager, mod, spawnCalls, timerCallbacks, getSpawned: () => spawned };
}

test('native manager maps timeout/early-exit to typed errors', async () => {
  const { mod } = loadManagerWithMocks();
  const timeoutMapped = mod.mapNativeError({ reason: 'timeout' });
  const earlyExitMapped = mod.mapNativeError({ reason: 'early_exit', code: 1 });

  for (const mapped of [timeoutMapped, earlyExitMapped]) {
    assert.equal(typeof mapped, 'object', 'mapNativeError must return an object');
    assert.equal(typeof mapped.code, 'string', 'mapped error must include typed string code');
  }
});

test('native manager start/timeout/early-exit behavior', async () => {
  const { manager, spawnCalls, timerCallbacks, getSpawned } = loadManagerWithMocks();

  const startPromise = manager.start({
    url: 'http://example.com/master.m3u8',
    headers: { Authorization: 'Bearer token' }
  });

  assert.equal(spawnCalls.length, 1, 'start() must spawn exactly one native process');
  assert.ok(timerCallbacks.length >= 1, 'start() must register startup timeout');

  // Trigger timeout path.
  timerCallbacks[0]();

  await assert.rejects(
    startPromise,
    (err) => Boolean(err && typeof err.code === 'string'),
    'start() timeout must reject with typed error code'
  );

  // Early-exit mapping path.
  const secondStart = manager.start({ url: 'http://example.com/another.m3u8' });
  const proc = getSpawned();
  proc.emit('exit', 1);

  await assert.rejects(
    secondStart,
    (err) => Boolean(err && typeof err.code === 'string'),
    'early process exit must reject with typed error code'
  );
});

test('native manager stop is crash-safe and idempotent', async () => {
  const { manager, getSpawned } = loadManagerWithMocks();
  const startPromise = manager.start({ url: 'http://example.com/master.m3u8' });
  const proc = getSpawned();

  // Simulate ready event if implementation waits for it.
  proc.stdout.emit('data', Buffer.from('ready\n'));
  await Promise.race([startPromise.catch(() => undefined), Promise.resolve()]);

  await manager.stop();
  await manager.stop();
});

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { spawn } = require('node:child_process');
const path = require('node:path');

const {
  isHealthyProxyBody,
  probeHealth,
  resolveDevBackend
} = require('../../services/dev-listen.js');

function listen(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

test('isHealthyProxyBody requires status ok', () => {
  assert.equal(isHealthyProxyBody({ status: 'ok' }), true);
  assert.equal(isHealthyProxyBody({ status: 'ok', authToken: 'none' }), true);
  assert.equal(isHealthyProxyBody({ status: 'down' }), false);
  assert.equal(isHealthyProxyBody({ ok: true }), false);
  assert.equal(isHealthyProxyBody(null), false);
});

test('probeHealth reports free, healthy, and unhealthy occupants', async () => {
  const ephemeral = await listen((_req, res) => res.end('x'));
  const freePort = ephemeral.address().port;
  await new Promise((resolve) => ephemeral.close(resolve));
  const free = await probeHealth(freePort, { timeoutMs: 400 });
  assert.equal(free.inUse, false);
  assert.equal(free.healthy, false);

  const healthyServer = await listen((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ status: 'ok', authToken: 'none' }));
  });
  const healthyPort = healthyServer.address().port;
  const healthy = await probeHealth(healthyPort, { timeoutMs: 500 });
  healthyServer.close();
  assert.equal(healthy.inUse, true);
  assert.equal(healthy.healthy, true);

  const otherServer = await listen((req, res) => {
    res.statusCode = 404;
    res.end('nope');
  });
  const otherPort = otherServer.address().port;
  const other = await probeHealth(otherPort, { timeoutMs: 500 });
  otherServer.close();
  assert.equal(other.inUse, true);
  assert.equal(other.healthy, false);
});

test('resolveDevBackend reuses a healthy port and skips an unhealthy occupant', async () => {
  const reused = await resolveDevBackend({
    preferredPort: 3001,
    probe: async (port) => (
      port === 3001
        ? { inUse: true, healthy: true }
        : { inUse: false, healthy: false }
    )
  });
  assert.deepEqual(reused, { port: 3001, action: 'reuse' });

  const skipped = await resolveDevBackend({
    preferredPort: 3001,
    probe: async (port) => (
      port === 3001
        ? { inUse: true, healthy: false, timedOut: true }
        : { inUse: false, healthy: false }
    )
  });
  assert.deepEqual(skipped, { port: 3002, action: 'listen' });
});

test('startServer without callback exits 1 on EADDRINUSE (not 0)', async () => {
  const blocker = await listen((_req, res) => {
    res.statusCode = 404;
    res.end('busy');
  });
  const port = blocker.address().port;
  const child = spawn(process.execPath, [
    '-e',
    `const { startServer } = require(${JSON.stringify(path.join(__dirname, '../../server.js'))});
     startServer(${port});`
  ], {
    cwd: path.join(__dirname, '../..'),
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      CATALOG_SYNC_ON_START: 'false'
    }
  });

  const code = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('child did not exit'));
    }, 8000);
    child.on('exit', (exitCode) => {
      clearTimeout(timer);
      resolve(exitCode);
    });
    child.on('error', reject);
  });
  blocker.close();
  assert.equal(code, 1);
});

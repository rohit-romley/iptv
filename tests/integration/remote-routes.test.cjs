const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

process.env.NODE_ENV = process.env.NODE_ENV || 'production';

const { startServer } = require('../../server.js');

function request(port, method, path, body = null) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request({
      host: '127.0.0.1',
      port,
      method,
      path,
      headers: payload ? {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      } : {}
    }, (res) => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8')
        });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function startTestServer() {
  return new Promise((resolve, reject) => {
    const server = startServer(0, (err, listeningServer) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(listeningServer);
    });
    server.on('error', reject);
  });
}

test('GET /remote serves the app shell', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());

  const port = server.address().port;
  const response = await request(port, 'GET', '/remote');

  assert.equal(response.status, 200);
  assert.match(response.headers['content-type'], /text\/html/);
  assert.match(response.body, /IPTV Web Player/);
});

test('remote command routes enqueue and poll commands', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());

  const port = server.address().port;
  const created = await request(port, 'POST', '/api/remote/command', {
    type: 'play-live',
    payload: { id: '55', name: 'News', token: 'must-not-leak' }
  });

  assert.equal(created.status, 201);
  const createdBody = JSON.parse(created.body);
  assert.equal(createdBody.command.type, 'play-live');
  assert.deepEqual(createdBody.command.payload, { id: '55', name: 'News' });

  const polled = await request(port, 'GET', '/api/remote/events?after=0');
  assert.equal(polled.status, 200);
  const polledBody = JSON.parse(polled.body);
  assert.ok(polledBody.latestSeq >= createdBody.command.seq);
  assert.ok(polledBody.commands.some(command => command.seq === createdBody.command.seq));
});

test('remote command route rejects unsupported commands', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());

  const port = server.address().port;
  const response = await request(port, 'POST', '/api/remote/command', {
    type: 'unsupported',
    payload: { id: '55' }
  });

  assert.equal(response.status, 400);
  assert.match(response.body, /Unsupported remote command/);
});

test('remote status routes store and return current playback state', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());

  const port = server.address().port;
  const updated = await request(port, 'POST', '/api/remote/status', {
    state: 'playing',
    title: 'Movie A',
    subtitle: '2026',
    type: 'vod',
    currentTime: 15,
    duration: 120
  });

  assert.equal(updated.status, 200);
  const fetched = await request(port, 'GET', '/api/remote/status');
  assert.equal(fetched.status, 200);
  const body = JSON.parse(fetched.body);
  assert.equal(body.status.state, 'playing');
  assert.equal(body.status.title, 'Movie A');
  assert.equal(body.status.currentTime, 15);
});

test('tv debug routes store logs and serve debug viewer', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());

  const port = server.address().port;

  const viewer = await request(port, 'GET', '/tv-debug');
  assert.equal(viewer.status, 200);
  assert.match(viewer.headers['content-type'], /text\/html/);
  assert.match(viewer.body, /TV Debug Logs/);

  const created = await request(port, 'POST', '/api/tv-debug/log', {
    event: 'video-waiting',
    level: 'warn',
    details: {
      currentTime: 0,
      nested: { value: 'x'.repeat(2000) }
    },
    userAgent: 'SamsungBrowser/Test'
  });

  assert.equal(created.status, 201);
  const createdBody = JSON.parse(created.body);
  assert.equal(createdBody.entry.event, 'video-waiting');
  assert.equal(createdBody.entry.level, 'warn');
  assert.equal(createdBody.entry.details.currentTime, 0);
  assert.equal(createdBody.entry.details.nested.value.length, 1000);

  const fetched = await request(port, 'GET', '/api/tv-debug/logs?after=0');
  assert.equal(fetched.status, 200);
  const fetchedBody = JSON.parse(fetched.body);
  assert.ok(fetchedBody.logs.some(entry => entry.id === createdBody.entry.id));
});

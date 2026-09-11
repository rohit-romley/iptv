const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('404 / missing remote events stops after a few failures', async () => {
  const { nextRemotePollDecision, REMOTE_EVENTS_MAX_NOT_FOUND, REMOTE_POLL_INTERVAL_MS } = await import('../../src/utils/remote-poll.js');

  assert.equal(REMOTE_EVENTS_MAX_NOT_FOUND, 3);
  assert.equal(REMOTE_POLL_INTERVAL_MS, 3000);

  let failCount = 0;
  let last;
  for (let i = 0; i < REMOTE_EVENTS_MAX_NOT_FOUND; i += 1) {
    last = nextRemotePollDecision(404, failCount);
    failCount = last.failCount;
  }
  assert.equal(last.stop, true);
  assert.ok(last.delayMs > REMOTE_POLL_INTERVAL_MS);

  const recovered = nextRemotePollDecision(200, failCount);
  assert.equal(recovered.stop, false);
  assert.equal(recovered.failCount, 0);
  assert.equal(recovered.delayMs, REMOTE_POLL_INTERVAL_MS);
});

test('ok remote events reset the failure streak', async () => {
  const { nextRemotePollDecision } = await import('../../src/utils/remote-poll.js');
  const after404 = nextRemotePollDecision(404, 0);
  assert.equal(after404.stop, false);
  const afterOk = nextRemotePollDecision(200, after404.failCount);
  assert.equal(afterOk.failCount, 0);
  assert.equal(afterOk.stop, false);
});

test('tv receiver uses remote poll backoff and quiets tv-debug 404s', () => {
  const mainSource = fs.readFileSync(path.resolve(__dirname, '../../src/main.js'), 'utf8');
  assert.match(mainSource, /nextRemotePollDecision/);
  assert.match(mainSource, /REMOTE_EVENTS_MAX_NOT_FOUND|decision\.stop/);
  assert.match(mainSource, /tvDebugUnavailable/);
});

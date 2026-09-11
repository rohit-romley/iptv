const test = require('node:test');
const assert = require('node:assert/strict');

const { createPortalScheduler } = require('../../services/portal-scheduler.js');

// Fake clock: `sleep(ms)` advances the clock instead of waiting on timers so
// the spacing math is deterministic.
function fakeClock(start = 10_000) {
  let current = start;
  const sleeps = [];
  return {
    now: () => current,
    advance: (ms) => { current += ms; },
    sleep: async (ms) => { sleeps.push(ms); current += ms; },
    sleeps
  };
}

test('first portal request is not delayed', async () => {
  const clock = fakeClock();
  const scheduler = createPortalScheduler({ minSpacingMs: 500, now: clock.now, sleep: clock.sleep });
  const startedAt = await scheduler.acquire();
  assert.equal(startedAt, 10_000);
  assert.deepEqual(clock.sleeps, []);
});

test('a request shortly after the previous one waits only the remaining gap', async () => {
  const clock = fakeClock();
  const scheduler = createPortalScheduler({ minSpacingMs: 500, now: clock.now, sleep: clock.sleep });
  await scheduler.acquire();
  clock.advance(120);
  const startedAt = await scheduler.acquire();
  assert.deepEqual(clock.sleeps, [380]);
  assert.equal(startedAt, 10_500);
});

test('a request long after the previous one does not sleep at all', async () => {
  const clock = fakeClock();
  const scheduler = createPortalScheduler({ minSpacingMs: 500, now: clock.now, sleep: clock.sleep });
  await scheduler.acquire();
  clock.advance(3_000);
  await scheduler.acquire();
  assert.deepEqual(clock.sleeps, []);
});

test('concurrent callers are serialized with >= minSpacing between starts', async () => {
  const clock = fakeClock();
  const scheduler = createPortalScheduler({ minSpacingMs: 500, now: clock.now, sleep: clock.sleep });
  const starts = await Promise.all([
    scheduler.acquire(),
    scheduler.acquire(),
    scheduler.acquire()
  ]);
  assert.deepEqual(starts, [10_000, 10_500, 11_000]);
  for (let i = 1; i < starts.length; i++) {
    assert.ok(starts[i] - starts[i - 1] >= 500);
  }
});

test('real timers: two back-to-back acquires are spaced by minSpacing', async () => {
  const scheduler = createPortalScheduler({ minSpacingMs: 40 });
  const first = await scheduler.acquire();
  const second = await scheduler.acquire();
  assert.ok(second - first >= 35, `expected >= 35ms gap, got ${second - first}`);
});

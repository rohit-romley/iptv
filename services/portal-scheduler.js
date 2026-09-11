/**
 * Portal request scheduler.
 *
 * The Stalker portal wants >= 500 ms between requests. The old code slept an
 * unconditional 500 ms before every attempt, which cost ~1.5 s per VOD play
 * even when the previous portal call was seconds ago. This gate waits only for
 * the remaining part of the spacing window, measured from when the previous
 * request was *started*, and serializes concurrent callers so two players
 * cannot fire at the portal at the same instant.
 */

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * @param {object} [options]
 * @param {number} [options.minSpacingMs=500]
 * @param {() => number} [options.now]
 * @param {(ms: number) => Promise<void>} [options.sleep]
 */
function createPortalScheduler({ minSpacingMs = 500, now = Date.now, sleep = defaultSleep } = {}) {
  let lastStartAt = null;
  // Promise chain that serializes callers. Each acquire() waits for the
  // previous slot to be granted before computing its own wait.
  let tail = Promise.resolve();

  /**
   * Resolves when the caller may start its portal request.
   * @returns {Promise<number>} timestamp the slot was granted
   */
  function acquire() {
    const slot = tail.then(async () => {
      // Loop: setTimeout can fire ~1 ms early, so re-check until the gap
      // is really satisfied (spacing is a hard minimum).
      while (lastStartAt !== null) {
        const wait = lastStartAt + minSpacingMs - now();
        if (wait <= 0) break;
        await sleep(wait);
      }
      lastStartAt = now();
      return lastStartAt;
    });
    tail = slot.then(() => undefined, () => undefined);
    return slot;
  }

  return {
    acquire,
    getLastStartAt: () => lastStartAt
  };
}

module.exports = { createPortalScheduler };

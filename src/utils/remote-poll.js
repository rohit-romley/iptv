/**
 * TV remote event poll policy.
 * Stop after a few 404/405/501 responses so a missing backend
 * does not hammer the console forever.
 *
 * Base interval is 3000ms (not sub-second): idle polls are almost always
 * empty (`after=<seq>` with no new commands), so a 900ms loop burns
 * ~96k req/day on an always-on TV for no benefit.
 */

export const REMOTE_POLL_INTERVAL_MS = 3000;
export const REMOTE_EVENTS_MAX_NOT_FOUND = 3;

const MISSING_STATUSES = new Set([404, 405, 501]);

/**
 * @param {number} status HTTP status, or 0 for a network/parse failure
 * @param {number} failCount consecutive missing-endpoint failures so far
 * @returns {{ failCount: number, stop: boolean, delayMs: number }}
 */
export function nextRemotePollDecision(status, failCount) {
  const prior = Number.isFinite(Number(failCount)) ? Math.max(0, Number(failCount)) : 0;
  const code = Number(status);

  if (code >= 200 && code < 300) {
    return { failCount: 0, stop: false, delayMs: REMOTE_POLL_INTERVAL_MS };
  }

  if (MISSING_STATUSES.has(code)) {
    const next = prior + 1;
    const delayMs = Math.min(8000, REMOTE_POLL_INTERVAL_MS * (2 ** (next - 1)));
    return {
      failCount: next,
      stop: next >= REMOTE_EVENTS_MAX_NOT_FOUND,
      delayMs
    };
  }

  const next = prior + 1;
  return {
    failCount: next,
    stop: false,
    delayMs: Math.min(8000, REMOTE_POLL_INTERVAL_MS * (2 ** Math.min(next, 3)))
  };
}

export default {
  REMOTE_POLL_INTERVAL_MS,
  REMOTE_EVENTS_MAX_NOT_FOUND,
  nextRemotePollDecision
};

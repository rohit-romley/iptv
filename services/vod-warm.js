/**
 * Background VOD list-cache warmer.
 *
 * Every run fetches the VOD categories, the portal-wide Most Watched page and
 * page 1 (`added`) of every non-skipped category through the SAME functions the
 * routes use, so results land in `vod-list-cache` and the first Home/Movies
 * paint after a cold start (or after the 5-minute TTL) is a cache HIT.
 *
 * Runs are sequential (the portal scheduler spaces the calls), per-item errors
 * are logged and swallowed, overlapping runs are skipped.
 */

const DEFAULT_INTERVAL_MS = 240000;
const DEFAULT_INITIAL_DELAY_MS = 3000;

/**
 * @param {object} deps
 * @param {() => Promise<Array<{ id: *, title?: string }>>} deps.getCategories
 * @param {() => Promise<*>} deps.getMostWatched
 * @param {(categoryId: string, page: number, sortby: string) => Promise<*>} deps.getVodList
 * @param {(category: object) => boolean} deps.isSkippedCategory
 * @param {number} [deps.intervalMs]
 * @param {number} [deps.initialDelayMs]
 * @param {{ log: Function, warn?: Function, error?: Function }} [deps.logger]
 * @param {Function} [deps.setTimeoutFn]
 * @param {Function} [deps.clearTimeoutFn]
 * @returns {{ stop: () => void, runOnce: () => Promise<{ warmed: number, failed: number, ms: number }> }}
 */
function startVodCacheWarmer({
  getCategories,
  getMostWatched,
  getVodList,
  isSkippedCategory,
  intervalMs = DEFAULT_INTERVAL_MS,
  initialDelayMs = DEFAULT_INITIAL_DELAY_MS,
  logger = console,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout
}) {
  let timer = null;
  let stopped = false;
  let inFlight = null;

  const logError = typeof logger.error === 'function' ? logger.error.bind(logger) : logger.log.bind(logger);

  async function warm() {
    const started = Date.now();
    let warmed = 0;
    let failed = 0;

    let categories = [];
    try {
      categories = await getCategories();
    } catch (err) {
      failed += 1;
      logError(`[VOD WARM] categories failed: ${err.message}`);
    }

    try {
      await getMostWatched();
    } catch (err) {
      failed += 1;
      logError(`[VOD WARM] most watched failed: ${err.message}`);
    }

    for (const category of Array.isArray(categories) ? categories : []) {
      if (!category || category.id == null) continue;
      const id = String(category.id);
      if (id === '*' || isSkippedCategory(category)) continue;
      try {
        await getVodList(id, 1, 'added');
        warmed += 1;
      } catch (err) {
        failed += 1;
        logError(`[VOD WARM] category ${id} failed: ${err.message}`);
      }
    }

    const ms = Date.now() - started;
    logger.log(`[VOD WARM] warmed ${warmed} categories in ${ms} ms (${failed} failed)`);
    return { warmed, failed, ms };
  }

  function runOnce() {
    if (inFlight) return inFlight;
    inFlight = warm().finally(() => { inFlight = null; });
    return inFlight;
  }

  function schedule(delayMs) {
    if (stopped) return;
    timer = setTimeoutFn(() => {
      timer = null;
      schedule(intervalMs);
      if (inFlight) {
        logger.log('[VOD WARM] previous run still in progress, skipping tick');
        return;
      }
      return runOnce();
    }, delayMs);
  }

  function stop() {
    stopped = true;
    if (timer != null) {
      clearTimeoutFn(timer);
      timer = null;
    }
  }

  schedule(initialDelayMs);

  return { stop, runOnce };
}

module.exports = {
  DEFAULT_INTERVAL_MS,
  DEFAULT_INITIAL_DELAY_MS,
  startVodCacheWarmer
};

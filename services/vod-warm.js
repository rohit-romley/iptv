/**
 * Background VOD list-cache warmer.
 *
 * Every run fetches the VOD categories, then FORCE-refreshes the portal-wide
 * Most Watched page and page 1 (`added`) of every non-skipped category so the
 * entries in `vod-list-cache` are re-stamped on every run and never age past
 * the fresh TTL (5 min) before the next run (interval 240 s). Users therefore
 * always get `X-Cache: HIT` for Home/Movies rows after the first warm.
 *
 * The forced deps (`refreshVodList`, `refreshMostWatched`) are preferred; if
 * they are absent the warmer falls back to the cached getters
 * (`getVodList`, `getMostWatched`) — that older mode only fills cold entries
 * and does not keep them fresh.
 *
 * Runs are sequential (the portal scheduler spaces the calls ≥500 ms, so 88
 * categories take ≈60–75 s), per-item errors are logged and swallowed,
 * overlapping runs are skipped.
 */

const DEFAULT_INTERVAL_MS = 240000;
const DEFAULT_INITIAL_DELAY_MS = 3000;

/**
 * @param {object} deps
 * @param {() => Promise<Array<{ id: *, title?: string }>>} deps.getCategories
 * @param {(categoryId: string, page: number, sortby: string) => Promise<*>} [deps.refreshVodList]
 *   forced (bypass-cache) refetch of one list page; preferred over `getVodList`
 * @param {() => Promise<*>} [deps.refreshMostWatched]
 *   forced refetch of Most Watched page 1; preferred over `getMostWatched`
 * @param {(categoryId: string, page: number, sortby: string) => Promise<*>} [deps.getVodList]
 *   cached list fetch (fallback when `refreshVodList` is absent)
 * @param {() => Promise<*>} [deps.getMostWatched]
 *   cached Most Watched fetch (fallback when `refreshMostWatched` is absent)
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
  refreshVodList,
  refreshMostWatched,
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

  /** Forced refresh when available, cached getter otherwise. */
  const warmList = typeof refreshVodList === 'function' ? refreshVodList : getVodList;
  const warmMostWatched = typeof refreshMostWatched === 'function' ? refreshMostWatched : getMostWatched;
  if (typeof warmList !== 'function') {
    throw new TypeError('startVodCacheWarmer: refreshVodList or getVodList is required');
  }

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

    if (typeof warmMostWatched === 'function') {
      try {
        await warmMostWatched();
      } catch (err) {
        failed += 1;
        logError(`[VOD WARM] most watched failed: ${err.message}`);
      }
    }

    for (const category of Array.isArray(categories) ? categories : []) {
      if (!category || category.id == null) continue;
      const id = String(category.id);
      if (id === '*' || isSkippedCategory(category)) continue;
      try {
        await warmList(id, 1, 'added');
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

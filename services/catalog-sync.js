/**
 * Incremental EN/HI VOD catalog sync (newest-first via sortby=added).
 *
 * Cold start: page each category to the end.
 * Later: stop at the first page where every id is already known.
 * Full reconcile: page to end (manual or weekly via last_full_sync_at).
 */

const catalogCache = require('./catalog-cache');
const { filterEnHiCategories, isCamCategory } = require('./catalog-lang');
const { cleanTitleForApi } = require('./title-clean');
const { extractYearFromPortalItem } = require('./title-matcher');

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** @type {{ running: boolean, lastResult: object|null, lastError: string|null, startedAt: number|null }} */
const syncStatus = {
  running: false,
  lastResult: null,
  lastError: null,
  startedAt: null
};

function mapPortalItem(item, category) {
  const rawName = item && item.name != null ? String(item.name) : '';
  const year = extractYearFromPortalItem(item);
  return {
    id: String(item.id),
    raw_name: rawName,
    cleaned_title: cleanTitleForApi(rawName),
    year,
    category_id: category.id,
    category_title: category.title,
    language: category.language,
    kind: category.kind,
    added: item.added != null ? String(item.added) : null,
    screenshot: item.screenshot_uri || item.screenshot || null,
    director: item.director || null,
    actors: item.actors || null
  };
}

function countCategoryItems(cache, categoryId) {
  try {
    if (cache.db) {
      return cache.db.prepare(
        'SELECT COUNT(*) AS c FROM vod_items WHERE category_id = ?'
      ).get(categoryId).c;
    }
  } catch (_) {
    // fall through
  }
  return 0;
}

/**
 * Sync one EN/HI category.
 * @param {{ getVodList: Function, cache?: object }} deps
 * @param {{ id: string, title: string, language: string, kind: string }} category
 * @param {{ full?: boolean }} [opts]
 */
async function syncCategory(deps, category, opts = {}) {
  const cache = deps.cache || catalogCache;
  const getVodList = deps.getVodList;
  const full = !!opts.full;

  if (isCamCategory(category && category.title)) {
    return {
      categoryId: category.id,
      title: category.title,
      language: category.language,
      mode: 'skipped_cam',
      pagesFetched: 0,
      upserted: 0,
      stoppedEarly: true,
      itemCount: countCategoryItems(cache, category.id)
    };
  }

  const prior = cache.getSyncState(category.id);
  const isCold = !prior || !prior.last_sync_at;
  const pageToEnd = full || isCold;

  let page = 1;
  let pagesFetched = 0;
  let upserted = 0;
  let stoppedEarly = false;
  let newestAdded = prior && prior.newest_added ? prior.newest_added : null;
  let pageCount = 1;
  let lastPageWritten = 0;

  while (page <= pageCount) {
    const result = await getVodList(category.id, page, null, 'added');
    const movies = Array.isArray(result && result.movies) ? result.movies : [];
    pageCount = Math.max(1, Number(result && result.page_count) || 1);
    pagesFetched += 1;
    lastPageWritten = page;

    if (movies.length === 0) break;

    const ids = movies.map((m) => String(m.id));
    const knownBefore = cache.knownIds(ids);
    const allKnownBefore = ids.length > 0 && ids.every((id) => knownBefore.has(id));

    if (!pageToEnd && allKnownBefore) {
      const mapped = movies.map((m) => mapPortalItem(m, category));
      upserted += cache.upsertItems(mapped);
      if (page === 1 && mapped[0] && mapped[0].added) newestAdded = mapped[0].added;
      stoppedEarly = true;
      break;
    }

    const mapped = movies.map((m) => mapPortalItem(m, category));
    upserted += cache.upsertItems(mapped);
    if (page === 1 && mapped[0] && mapped[0].added) newestAdded = mapped[0].added;

    page += 1;
  }

  const now = Date.now();
  const categoryCount = countCategoryItems(cache, category.id);

  cache.setSyncState({
    category_id: category.id,
    category_title: category.title,
    language: category.language,
    last_sync_at: now,
    last_full_sync_at: pageToEnd ? now : ((prior && prior.last_full_sync_at) || null),
    newest_added: newestAdded,
    item_count: categoryCount,
    last_page: lastPageWritten
  });

  return {
    categoryId: category.id,
    title: category.title,
    language: category.language,
    mode: pageToEnd ? (full ? 'full' : 'cold') : 'incremental',
    pagesFetched,
    upserted,
    stoppedEarly,
    itemCount: categoryCount
  };
}

/**
 * @param {{ getCategories: Function, getVodList: Function, cache?: object }} deps
 * @param {{ full?: boolean, forceWeeklyFull?: boolean }} [options]
 */
async function syncCatalog(deps, options = {}) {
  if (syncStatus.running) {
    return { ok: false, skipped: true, reason: 'sync_in_progress', status: getSyncStatus() };
  }

  syncStatus.running = true;
  syncStatus.startedAt = Date.now();
  syncStatus.lastError = null;

  const cache = deps.cache || catalogCache;
  const forceFull = !!options.full;
  const categories = filterEnHiCategories(await deps.getCategories('vod'));

  const results = [];
  try {
    for (const category of categories) {
      if (isCamCategory(category.title)) continue;
      const prior = cache.getSyncState(category.id);
      const staleFull = prior && prior.last_full_sync_at
        && (Date.now() - Number(prior.last_full_sync_at) >= WEEK_MS);
      const full = forceFull || (options.forceWeeklyFull !== false && !!staleFull);

      console.log(
        `[CATALOG SYNC] ${category.language.toUpperCase()} ${category.title} ` +
        `(${full ? 'full' : 'incremental'})`
      );

      const result = await syncCategory(deps, category, { full });
      results.push(result);
    }

    const summary = {
      ok: true,
      categories: results.length,
      upserted: results.reduce((sum, r) => sum + (r.upserted || 0), 0),
      pagesFetched: results.reduce((sum, r) => sum + (r.pagesFetched || 0), 0),
      results,
      stats: cache.getStats(),
      catalogSyncVersion: cache.getCatalogSyncVersion()
    };
    syncStatus.lastResult = summary;
    return summary;
  } catch (err) {
    syncStatus.lastError = err.message || String(err);
    throw err;
  } finally {
    syncStatus.running = false;
    syncStatus.startedAt = null;
  }
}

function getSyncStatus() {
  return {
    running: syncStatus.running,
    startedAt: syncStatus.startedAt,
    lastError: syncStatus.lastError,
    lastResult: syncStatus.lastResult
      ? {
          ok: syncStatus.lastResult.ok,
          categories: syncStatus.lastResult.categories,
          upserted: syncStatus.lastResult.upserted,
          pagesFetched: syncStatus.lastResult.pagesFetched,
          catalogSyncVersion: syncStatus.lastResult.catalogSyncVersion
        }
      : null
  };
}

/**
 * Optional background scheduler. Portal 500ms delay already applies via apiRequest.
 * @param {{ getCategories: Function, getVodList: Function }} deps
 * @param {{ enabled?: boolean, startDelayMs?: number, intervalMs?: number }} [opts]
 */
function startCatalogSyncScheduler(deps, opts = {}) {
  const enabled = opts.enabled != null
    ? !!opts.enabled
    : String(process.env.CATALOG_SYNC_ON_START || 'true').toLowerCase() !== 'false';

  if (!enabled) {
    console.log('[CATALOG SYNC] Background sync disabled');
    return { stop() {} };
  }

  const startDelayMs = opts.startDelayMs != null
    ? Number(opts.startDelayMs)
    : Number(process.env.CATALOG_SYNC_START_DELAY_MS || 45000);
  const intervalMs = opts.intervalMs != null
    ? Number(opts.intervalMs)
    : Number(process.env.CATALOG_SYNC_INTERVAL_MS || 6 * 60 * 60 * 1000);

  let timer = null;
  let stopped = false;

  const run = async (label) => {
    if (stopped || syncStatus.running) return;
    try {
      console.log(`[CATALOG SYNC] Background run (${label}) starting...`);
      await syncCatalog(deps, { forceWeeklyFull: true });
      console.log('[CATALOG SYNC] Background run complete');
    } catch (err) {
      console.error('[CATALOG SYNC] Background run failed:', err.message);
    }
  };

  const startTimer = setTimeout(() => {
    run('startup');
    timer = setInterval(() => run('interval'), intervalMs);
    if (timer && typeof timer.unref === 'function') timer.unref();
  }, startDelayMs);
  if (typeof startTimer.unref === 'function') startTimer.unref();

  console.log(
    `[CATALOG SYNC] Scheduler armed (start in ${startDelayMs}ms, every ${intervalMs}ms)`
  );

  return {
    stop() {
      stopped = true;
      clearTimeout(startTimer);
      if (timer) clearInterval(timer);
    }
  };
}

module.exports = {
  WEEK_MS,
  mapPortalItem,
  syncCategory,
  syncCatalog,
  getSyncStatus,
  startCatalogSyncScheduler,
  filterEnHiCategories
};

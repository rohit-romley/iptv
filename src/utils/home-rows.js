/**
 * Home row model + reconciliation plan (G1).
 *
 * Pure helpers consumed by IPTVApp#syncHomeRows: the DOM work happens in
 * main.js through the `ops` callbacks so the plan itself can be unit tested.
 */

import { orderVodHomeGroups } from '../services/continue-watching.js';
import { VOD_ROW_VISIBLE_LIMIT } from './vod-cache.js';

export const HOME_EAGER_ROW_COUNT = 6;
export const HOME_SKELETON_ROW_COUNT = 4;
export const HOME_SKELETON_CARD_COUNT = 8;
export const HOME_ROWS_FLUSH_DEBOUNCE_MS = 80;

const DRILL_DOWN_VIEW_MODES = new Set(['seasons', 'episodes']);

/**
 * Stable key for one row's visible content. A change in signature means the
 * row's slides must be re-rendered; a pending (placeholder) row is always
 * 'pending' so its skeleton is never diffed against tile ids.
 */
export function homeRowSignature(group, limit = VOD_ROW_VISIBLE_LIMIT) {
  if (!group) return '';
  if (group.pending) return 'pending';
  const items = Array.isArray(group.items) ? group.items : [];
  return items
    .slice(0, limit)
    .map((item) => {
      const id = item && item.id != null ? item.id : '';
      const progress = item && item.progressPct != null ? `@${item.progressPct}` : '';
      return `${id}${progress}`;
    })
    .join(',');
}

/**
 * True when a home-row model must not paint: it belongs to an older
 * loadVodHomeRows call, or the UI is no longer showing VOD rows.
 */
export function isStaleHomeLoad(model, {
  homeLoadId,
  currentTab = 'vod',
  layout = 'rows',
  viewMode = 'movies'
} = {}) {
  if (!model || model.loadId !== homeLoadId) return true;
  if (currentTab !== 'vod') return true;
  if (layout !== 'rows') return true;
  if (DRILL_DOWN_VIEW_MODES.has(viewMode)) return true;
  return false;
}

/** Ordered groups worth a row: pending placeholders or rows with items. */
export function visibleHomeGroups(model) {
  if (!model || !model.groups) return [];
  return orderVodHomeGroups(model.groups)
    .filter((group) => group && (group.pending || (Array.isArray(group.items) && group.items.length > 0)));
}

/**
 * Diff the rows currently in the DOM against the target groups.
 *
 * @param {Array<{id: string, sig: string, pending?: boolean}>} existingRows in DOM order
 * @param {Array<object>} groups target groups in display order
 * @returns {{
 *   order: string[], insert: Array<{id: string, index: number}>, replace: string[],
 *   patch: string[], remove: string[], unchanged: string[], reordered: boolean, changed: boolean
 * }}
 *  - insert: row does not exist yet
 *  - replace: row exists but flips between placeholder and loaded (no Swiper to update)
 *  - patch: loaded row whose visible slides changed (update the Swiper in place)
 *  - remove: row no longer in the model
 */
export function planHomeRowSync(existingRows, groups, { signature = homeRowSignature } = {}) {
  const existing = new Map();
  (existingRows || []).forEach((row) => {
    if (row && row.id != null) existing.set(String(row.id), row);
  });

  const order = [];
  const insert = [];
  const replace = [];
  const patch = [];
  const unchanged = [];
  const seen = new Set();

  (groups || []).forEach((group) => {
    if (!group || group.id == null) return;
    const id = String(group.id);
    if (seen.has(id)) return;
    seen.add(id);
    const index = order.length;
    order.push(id);

    const row = existing.get(id);
    if (!row) {
      insert.push({ id, index });
      return;
    }
    const sig = signature(group);
    if (row.sig === sig) {
      unchanged.push(id);
      return;
    }
    const wasPending = Boolean(row.pending) || row.sig === 'pending';
    if (wasPending || group.pending) {
      replace.push(id);
    } else {
      patch.push(id);
    }
  });

  const remove = [];
  existing.forEach((row, id) => {
    if (!seen.has(id)) remove.push(id);
  });

  // Reordered when the kept rows appear in a different relative order.
  const keptExisting = (existingRows || [])
    .map((row) => String(row && row.id))
    .filter((id) => seen.has(id));
  const keptTarget = order.filter((id) => existing.has(id));
  const reordered = keptExisting.some((id, index) => keptTarget[index] !== id);

  const changed = insert.length > 0 || replace.length > 0 || patch.length > 0 || remove.length > 0 || reordered;
  return { order, insert, replace, patch, remove, unchanged, reordered, changed };
}

/**
 * Execute a plan through caller-provided DOM operations, in a safe order:
 * remove → replace → patch → insert → reorder.
 */
export function applyHomeRowPlan(plan, ops = {}) {
  if (!plan) return false;
  const call = (name, ...args) => {
    if (typeof ops[name] === 'function') ops[name](...args);
  };
  plan.remove.forEach((id) => call('remove', id));
  plan.replace.forEach((id) => call('replace', id));
  plan.patch.forEach((id) => call('patch', id));
  // Inserts carry their target index (ascending), so kept rows that are
  // already in relative order need no move; only a real reorder walks `order`.
  plan.insert.forEach(({ id, index }) => call('insert', id, index));
  if (plan.reordered) {
    call('reorder', plan.order);
  }
  return plan.changed;
}

function defaultFrameScheduler() {
  if (typeof requestAnimationFrame === 'function') {
    return (cb) => requestAnimationFrame(cb);
  }
  if (typeof queueMicrotask === 'function') {
    return (cb) => { queueMicrotask(cb); return 0; };
  }
  return (cb) => setTimeout(cb, 0);
}

/**
 * Frame-coalesced flush for landing rows: every request paints on the next
 * frame (rows resolving inside the same frame share one flush), never waiting
 * for the rest of the eager set.
 *
 * @param {{ schedule?: (cb: () => void) => any, onFlush: (ids: string[]) => void }} options
 */
export function createHomeRowFlusher({ schedule = defaultFrameScheduler(), onFlush } = {}) {
  const dirty = [];
  const seen = new Set();
  let scheduled = false;
  let generation = 0;

  const run = () => {
    if (!scheduled) return;
    scheduled = false;
    if (dirty.length === 0) return;
    const ids = dirty.splice(0, dirty.length);
    seen.clear();
    if (typeof onFlush === 'function') onFlush(ids);
  };

  return {
    request(id) {
      const key = String(id == null ? '' : id);
      if (!seen.has(key)) {
        seen.add(key);
        dirty.push(key);
      }
      if (scheduled) return;
      scheduled = true;
      const myGeneration = generation;
      schedule(() => {
        if (myGeneration !== generation) return; // cancelled
        run();
      });
    },
    flushNow() {
      if (dirty.length === 0) {
        scheduled = false;
        return;
      }
      scheduled = true;
      run();
    },
    cancel() {
      generation += 1;
      scheduled = false;
      dirty.length = 0;
      seen.clear();
    },
    pending() {
      return dirty.length > 0;
    }
  };
}

export default {
  HOME_EAGER_ROW_COUNT,
  createHomeRowFlusher,
  HOME_SKELETON_ROW_COUNT,
  HOME_SKELETON_CARD_COUNT,
  HOME_ROWS_FLUSH_DEBOUNCE_MS,
  homeRowSignature,
  isStaleHomeLoad,
  visibleHomeGroups,
  planHomeRowSync,
  applyHomeRowPlan
};

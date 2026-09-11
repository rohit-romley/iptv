/**
 * Live TV paging helpers (G8).
 *
 * - enterLiveTab: reuse the pages already in memory instead of re-paging
 *   from page 1 on every tab visit.
 * - planLiveRowsAppend / applyLiveRowsPlan: append only the channels that
 *   are not rendered yet, creating a genre row only when a new genre appears.
 */

/** More than one page in memory → keep it. */
export function shouldReuseLoadedChannels({ channelCount = 0, limit = 50, page = 1 } = {}) {
  const count = Number(channelCount) || 0;
  const pageSize = Number(limit) || 50;
  const currentPage = Number(page) || 1;
  return count > pageSize && currentPage > 1;
}

/**
 * Decide how to enter the Live tab.
 * Reused pages are never reset; a stale cache only triggers a background
 * network refresh of page 1 (channels.js swaps the first page in place).
 */
export async function enterLiveTab({ channelState, channels = [], cacheStale = false } = {}) {
  const pagination = channelState.getPaginationState();
  const reuse = shouldReuseLoadedChannels({
    channelCount: Array.isArray(channels) ? channels.length : 0,
    limit: pagination.limit,
    page: pagination.page
  });

  if (reuse) {
    let refreshing = false;
    if (cacheStale && !pagination.loading) {
      refreshing = true;
      Promise.resolve(channelState.loadPage(1, false)).catch(() => {});
    }
    return {
      reused: true,
      refreshing,
      hasMore: Boolean(pagination.hasMore),
      nextPage: (Number(pagination.page) || 1) + 1
    };
  }

  const result = await channelState.loadPage(1);
  const after = channelState.getPaginationState();
  return {
    reused: false,
    refreshing: false,
    hasMore: Boolean(after.hasMore),
    nextPage: (Number(after.page) || 1) + 1,
    result
  };
}

function categoryTitleMap(categories) {
  const map = {};
  (categories || []).forEach((category) => {
    if (category && category.id != null) map[String(category.id)] = category.title;
  });
  return map;
}

/**
 * Work out which channels still need slides.
 *
 * @param {object} args
 * @param {Array} args.channels every channel loaded so far (store order)
 * @param {Array} args.categories live genres (id/title)
 * @param {Set<string>} args.renderedIds channel ids already on screen
 * @param {Set<string>} args.existingRowIds genre row ids already on screen
 * @returns {{ create: Array<{id,title,items}>, append: Array<{rowId, items}>, renderedIds: Set<string>, changed: boolean }}
 */
export function planLiveRowsAppend({ channels = [], categories = [], renderedIds = new Set(), existingRowIds = new Set() } = {}) {
  const titles = categoryTitleMap(categories);
  const nextRendered = new Set(renderedIds);
  const createById = new Map();
  const appendById = new Map();

  (channels || []).forEach((channel) => {
    if (!channel || channel.id == null) return;
    const channelId = String(channel.id);
    if (nextRendered.has(channelId)) return;
    nextRendered.add(channelId);

    const rowId = String(channel.tv_genre_id || 'other');
    if (existingRowIds.has(rowId) || appendById.has(rowId)) {
      if (!appendById.has(rowId)) appendById.set(rowId, []);
      appendById.get(rowId).push(channel);
      return;
    }
    if (!createById.has(rowId)) {
      createById.set(rowId, { id: rowId, title: titles[rowId] || 'Other', items: [] });
    }
    createById.get(rowId).items.push(channel);
  });

  const create = Array.from(createById.values());
  const append = Array.from(appendById.entries()).map(([rowId, items]) => ({ rowId, items }));
  return {
    create,
    append,
    renderedIds: nextRendered,
    changed: create.length > 0 || append.length > 0
  };
}

/** Execute a plan: `createRow(row)` for new genres, `appendSlides(rowId, items)` for existing ones. */
export function applyLiveRowsPlan(plan, ops = {}) {
  if (!plan) return false;
  if (typeof ops.appendSlides === 'function') {
    plan.append.forEach(({ rowId, items }) => ops.appendSlides(rowId, items));
  }
  if (typeof ops.createRow === 'function') {
    plan.create.forEach((row) => ops.createRow(row));
  }
  return plan.changed;
}

export default {
  shouldReuseLoadedChannels,
  enterLiveTab,
  planLiveRowsAppend,
  applyLiveRowsPlan
};

/**
 * Build the My List browse view from persisted localStorage items.
 * Uses existing VOD tile fields only — no invented Stalker portal fields.
 */

function isMyListVodItem(item) {
  if (!item || item.id == null || item.id === '') return false;
  const type = String(item.type || 'vod').toLowerCase();
  return type === 'vod' || type === 'movie' || type === 'series';
}

export function buildMyListView(list) {
  const items = (Array.isArray(list) ? list : []).filter(isMyListVodItem);
  const row = items.length > 0
    ? { id: 'my-list', title: 'My List', items }
    : null;

  return {
    items,
    statusText: items.length ? `${items.length} in My List` : 'My List is empty',
    groups: row ? { mylist: row } : {},
    row
  };
}

export default { buildMyListView };

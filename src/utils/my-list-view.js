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
  const hasItems = items.length > 0;
  const row = hasItems
    ? { id: 'my-list', title: 'My List', layout: 'grid', items }
    : null;

  return {
    layout: hasItems ? 'grid' : 'empty',
    hideHero: true,
    items,
    statusText: hasItems ? `${items.length} in My List` : 'My List is empty',
    groups: row ? { mylist: row } : {},
    row
  };
}

export default { buildMyListView };

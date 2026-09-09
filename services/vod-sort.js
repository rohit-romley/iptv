/**
 * Stalker VOD list sort keys.
 * Unknown values fall back to newest-first (`added`) so the portal
 * does not silently treat junk keys as oldest-first.
 */

const ALLOWED_VOD_SORTBY = ['added', 'top', 'rating', 'name'];

function resolveVodSortby(value) {
  const key = String(value || '').trim().toLowerCase();
  return ALLOWED_VOD_SORTBY.includes(key) ? key : 'added';
}

function sortVodList(data, sortby) {
  const rows = Array.isArray(data) ? data.slice() : [];
  if (rows.length === 0) return rows;
  if (resolveVodSortby(sortby) !== 'added') return rows;
  return rows.sort((a, b) => String(b.added || '').localeCompare(String(a.added || '')));
}

module.exports = {
  ALLOWED_VOD_SORTBY,
  resolveVodSortby,
  sortVodList
};

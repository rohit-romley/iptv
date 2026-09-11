/**
 * Netflix "Top 10" row helpers — pure. The row renderer adds `is-top10` to
 * `.content-row` and emits `rankBadgeHtml(item.rank)` as the first child of
 * each `.swiper-slide`; src/styles/top10.css draws the huge outlined numeral
 * to the left of the poster.
 */

export const TOP10_ROW_SIZE = 10;

/** First 10 items as shallow copies with a 1-based `rank`; input untouched. */
export function top10RowItems(items) {
  if (!Array.isArray(items)) return [];
  return items.slice(0, TOP10_ROW_SIZE).map((item, index) => ({ ...item, rank: index + 1 }));
}

/**
 * '<span class="top10-rank" aria-label="Rank 3">3</span>'; ranks of 10 or
 * more add `top10-rank-two-digit`. Anything that is not a positive integer
 * renders nothing.
 */
export function rankBadgeHtml(rank) {
  const value = typeof rank === 'string' && rank.trim() !== '' ? Number(rank) : rank;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) return '';
  const className = value >= 10 ? 'top10-rank top10-rank-two-digit' : 'top10-rank';
  return `<span class="${className}" aria-label="Rank ${value}">${value}</span>`;
}

export default { top10RowItems, rankBadgeHtml, TOP10_ROW_SIZE };

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Task E: Netflix "Top 10" row helpers (pure) + top10.css contract.

const TOP10_CSS = path.resolve(__dirname, '../../src/styles/top10.css');

test('top10RowItems: first 10 shallow copies with a 1-based rank', async () => {
  const { top10RowItems } = await import('../../src/utils/top10.js');
  const items = Array.from({ length: 14 }, (_, i) => ({ id: `m${i + 1}`, name: `Movie ${i + 1}` }));
  const top = top10RowItems(items);
  assert.equal(top.length, 10);
  assert.deepEqual(top.map((t) => t.rank), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual(top.map((t) => t.id), items.slice(0, 10).map((i) => i.id));
  assert.equal(top[0].name, 'Movie 1');
  assert.notEqual(top[0], items[0], 'shallow copy');
  assert.equal(items[0].rank, undefined, 'input untouched');

  assert.deepEqual(top10RowItems([{ id: 'a' }, { id: 'b' }]).map((t) => t.rank), [1, 2], 'fewer than 10 keeps them all');
  assert.deepEqual(top10RowItems([]), []);
  assert.deepEqual(top10RowItems(null), []);
  assert.deepEqual(top10RowItems(undefined), []);
});

test('rankBadgeHtml: aria-labelled numeral, two-digit modifier for 10', async () => {
  const { rankBadgeHtml } = await import('../../src/utils/top10.js');
  assert.equal(rankBadgeHtml(3), '<span class="top10-rank" aria-label="Rank 3">3</span>');
  assert.equal(rankBadgeHtml(1), '<span class="top10-rank" aria-label="Rank 1">1</span>');
  assert.equal(rankBadgeHtml(10), '<span class="top10-rank top10-rank-two-digit" aria-label="Rank 10">10</span>');
  assert.equal(rankBadgeHtml('7'), '<span class="top10-rank" aria-label="Rank 7">7</span>', 'numeric strings are accepted');
  assert.equal(rankBadgeHtml(0), '');
  assert.equal(rankBadgeHtml(-1), '');
  assert.equal(rankBadgeHtml(2.5), '');
  assert.equal(rankBadgeHtml(NaN), '');
  assert.equal(rankBadgeHtml(null), '');
  assert.equal(rankBadgeHtml(undefined), '');
});

test('top10.css: slide padding, outlined dark numerals, two-digit size and mobile sizes', () => {
  const css = fs.readFileSync(TOP10_CSS, 'utf8');
  assert.match(css, /\.content-row\.is-top10 \.swiper-slide\s*\{[^}]*padding-left:\s*56px/);
  assert.match(css, /\.top10-rank\s*\{[^}]*position:\s*absolute/);
  assert.match(css, /font-size:\s*96px/);
  assert.match(css, /font-weight:\s*900/);
  assert.match(css, /color:\s*#141414/);
  assert.match(css, /-webkit-text-stroke:\s*3px #7a7a7a/);
  assert.match(css, /line-height:\s*1\b/);
  assert.match(css, /\.top10-rank-two-digit\s*\{[^}]*font-size:\s*72px/);
  assert.match(css, /@media \(max-width: 768px\)[\s\S]*padding-left:\s*32px/);
  assert.match(css, /@media \(max-width: 768px\)[\s\S]*font-size:\s*48px/);
  assert.doesNotMatch(css, /:has\(/, 'Chrome 56 safe: no :has()');
});

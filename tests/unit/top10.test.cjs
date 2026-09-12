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
  // role="img": a bare <span> is a generic element and ARIA 1.2 does not let
  // assistive tech announce aria-label on those.
  assert.equal(rankBadgeHtml(3), '<span class="top10-rank" role="img" aria-label="Rank 3">3</span>');
  assert.equal(rankBadgeHtml(1), '<span class="top10-rank" role="img" aria-label="Rank 1">1</span>');
  assert.equal(rankBadgeHtml(10), '<span class="top10-rank top10-rank-two-digit" role="img" aria-label="Rank 10">10</span>');
  assert.equal(rankBadgeHtml('7'), '<span class="top10-rank" role="img" aria-label="Rank 7">7</span>', 'numeric strings are accepted');
  assert.equal(rankBadgeHtml(' 7 '), rankBadgeHtml(7));
  assert.equal(rankBadgeHtml('7x'), '', 'non-numeric strings render nothing');
  assert.equal(rankBadgeHtml(''), '');
  assert.equal(rankBadgeHtml(Infinity), '');
  assert.equal(rankBadgeHtml(true), '');
  assert.equal(rankBadgeHtml({}), '');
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

test('top10.css: numeral bottom offset tracks a fixed-height info block, taller with has-meta', () => {
  const css = fs.readFileSync(TOP10_CSS, 'utf8');
  const rem = (selectorRe) => {
    const block = css.match(new RegExp(`${selectorRe}\\s*\\{[^}]*\\}`));
    assert.ok(block, `rule ${selectorRe} present`);
    const bottom = block[0].match(/bottom:\s*calc\((\d+(?:\.\d+)?)rem\s*-\s*[\d.]+em\)/);
    assert.ok(bottom, `${selectorRe} bottom is calc(<rem> - <em>) so the numeral baseline meets the poster edge`);
    return Number(bottom[1]);
  };
  // Desktop: the offsets must equal the pinned info-block heights.
  const nameLine = css.match(/\.content-row\.is-top10 \.content-card-name\s*\{[^}]*line-height:\s*([\d.]+)rem/);
  const metaLine = css.match(/\.content-row\.is-top10 \.content-card-meta\s*\{[^}]*height:\s*([\d.]+)rem/);
  assert.ok(nameLine && metaLine, 'Top 10 rows pin the name line-height and the meta height so the poster edge is predictable');
  const infoPadding = 1; // .content-card-info: 0.5rem top + 0.5rem bottom (components.css)
  const plain = rem('\\.content-row\\.is-top10 \\.top10-rank');
  const withMeta = rem('\\.content-row\\.is-top10\\.has-meta \\.top10-rank');
  assert.equal(plain, infoPadding + Number(nameLine[1]));
  assert.equal(withMeta, infoPadding + Number(nameLine[1]) + Number(metaLine[1]));
  assert.ok(withMeta > plain, 'has-meta lifts the numeral above the second line');
  // Mobile keeps the same relationship.
  const mobile = css.slice(css.indexOf('@media (max-width: 768px)'));
  const mobilePlain = mobile.match(/\.content-row\.is-top10 \.top10-rank\s*\{[^}]*bottom:\s*calc\((\d+(?:\.\d+)?)rem/);
  const mobileMeta = mobile.match(/\.content-row\.is-top10\.has-meta \.top10-rank\s*\{[^}]*bottom:\s*calc\((\d+(?:\.\d+)?)rem/);
  assert.ok(mobilePlain && mobileMeta);
  assert.ok(Number(mobileMeta[1]) > Number(mobilePlain[1]));
});

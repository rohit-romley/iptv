const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Task E: Netflix-like landscape live channel tiles (pure helpers + live.css).

const LIVE_CSS = path.resolve(__dirname, '../../src/styles/live.css');

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

test('channelInitials: first letter of the first two words, uppercase, 1–2 chars, "?" when empty', async () => {
  const { channelInitials } = await import('../../src/utils/live-tiles.js');
  assert.equal(channelInitials('CNN NEWS'), 'CN');
  assert.equal(channelInitials('BBC WORLD NEWS'), 'BW');
  assert.equal(channelInitials('4K Sports'), '4S');
  assert.equal(channelInitials('star plus'), 'SP');
  assert.equal(channelInitials('US: CNN'), 'UC', 'punctuation separates words');
  assert.equal(channelInitials('  Zee   TV  '), 'ZT', 'extra whitespace is ignored');
  // Single word: two leading characters so the tile still shows two bold letters.
  assert.equal(channelInitials('HBO'), 'HB');
  assert.equal(channelInitials('M'), 'M', 'one character name → one initial');
  assert.equal(channelInitials(''), '?');
  assert.equal(channelInitials('   '), '?');
  assert.equal(channelInitials(null), '?');
  assert.equal(channelInitials(undefined), '?');
  assert.equal(channelInitials('***'), '?', 'no letters or digits → "?"');
  for (const name of ['CNN NEWS', 'BBC WORLD NEWS', '4K Sports', 'HBO']) {
    const initials = channelInitials(name);
    assert.ok(initials.length >= 1 && initials.length <= 2, `${name} → ${initials}`);
    assert.equal(initials, initials.toUpperCase());
  }
});

test('channelHue: deterministic 0–359 integer derived from the name', async () => {
  const { channelHue } = await import('../../src/utils/live-tiles.js');
  const a = channelHue('CNN NEWS');
  assert.equal(a, channelHue('CNN NEWS'), 'same name → same hue');
  assert.ok(Number.isInteger(a) && a >= 0 && a <= 359);
  const names = ['CNN NEWS', 'BBC WORLD NEWS', '4K Sports', 'HBO', 'Star Plus', 'Zee TV', 'Sony SAB', 'Colors HD'];
  const hues = names.map(channelHue);
  for (const hue of hues) {
    assert.ok(Number.isInteger(hue) && hue >= 0 && hue <= 359, `hue ${hue} in range`);
  }
  assert.ok(new Set(hues).size >= 6, 'different names spread across the wheel');
  assert.notEqual(channelHue('CNN NEWS'), channelHue('CNN NEWS HD'), 'small differences still change the hue');
  assert.ok(Number.isInteger(channelHue('')) && channelHue('') >= 0 && channelHue('') <= 359);
  assert.equal(channelHue(null), channelHue(''), 'nullish behaves like the empty name');
});

test('channelTileHtml: card/inner classes, hue variable, initials, LIVE pill, number and info', async () => {
  const { channelTileHtml, channelHue } = await import('../../src/utils/live-tiles.js');
  const channel = { id: 42, name: 'CNN NEWS', number: '123', logo: 'http://portal/logo.png', tv_genre_id: '5', cmd: 'ffrt http://x' };
  const html = channelTileHtml(channel, { logoUrl: '/api/image?u=logo.png', escapeHtml, meta: 'News · English' });

  assert.match(html, /^<div class="content-card is-channel" data-id="42">/);
  assert.match(html, new RegExp(`<div class="content-card-inner channel-tile" style="--channel-hue: ${channelHue('CNN NEWS')}">`));
  assert.match(html, /<img class="channel-logo" src="\/api\/image\?u=logo\.png" alt="" loading="lazy" decoding="async" onerror="this\.remove\(\)">/);
  assert.match(html, /<div class="channel-initials" aria-hidden="true">CN<\/div>/);
  assert.match(html, /<span class="live-pill">LIVE<\/span>/);
  assert.match(html, /<span class="channel-number">123<\/span>/);
  assert.match(html, /<div class="content-card-info"><div class="content-card-name">CNN NEWS<\/div><div class="content-card-meta">News · English<\/div><\/div>/);
  assert.ok(html.indexOf('channel-logo') < html.indexOf('channel-initials'), 'img precedes initials so the sibling selector can hide them');
  assert.doesNotMatch(html, /is-playing/);
  assert.ok(html.trim().endsWith('</div></div>'));
});

test('channelTileHtml: omits img without logoUrl, omits number/meta when absent, escapes text, flags is-playing', async () => {
  const { channelTileHtml } = await import('../../src/utils/live-tiles.js');
  const channel = { id: 'ch<1>', name: 'Tom & "Jerry" <TV>', logo: '' };
  const html = channelTileHtml(channel, { escapeHtml, isPlaying: true });

  assert.doesNotMatch(html, /<img/, 'no logo → no img (initials are the visible fallback)');
  assert.doesNotMatch(html, /channel-number/, 'no number → no badge');
  assert.doesNotMatch(html, /content-card-meta/, 'no meta → no second line');
  assert.match(html, /^<div class="content-card is-channel is-playing" data-id="ch&lt;1&gt;"/);
  assert.match(html, /aria-current="true"/);
  assert.match(html, /<div class="content-card-name">Tom &amp; &quot;Jerry&quot; &lt;TV&gt;<\/div>/);
  assert.match(html, /<div class="channel-initials" aria-hidden="true">TJ<\/div>/);
  assert.doesNotMatch(html, /<TV>/, 'raw markup from the portal never leaks');

  // Attribute-unsafe logo URLs are escaped too, and a missing escapeHtml falls back to a local escaper.
  const unsafe = channelTileHtml({ id: 1, name: 'X' }, { logoUrl: 'http://a/b.png?x=1&y="2"' });
  assert.match(unsafe, /src="http:\/\/a\/b\.png\?x=1&amp;y=&quot;2&quot;"/);
  assert.match(channelTileHtml({ id: 1, name: '<b>' }, {}), /content-card-name">&lt;b&gt;</);
});

test('live.css: .is-channel tiles override the fixed poster widths and hover scale, hide initials behind a logo', () => {
  const css = fs.readFileSync(LIVE_CSS, 'utf8');
  assert.match(css, /\.content-card\.is-channel\s*\{[^}]*width:\s*220px/);
  assert.match(css, /@media \(max-width: 768px\)[\s\S]*\.content-card\.is-channel\s*\{[^}]*width:\s*150px/);
  assert.match(css, /\.content-card\.is-channel:hover\s*\{[^}]*transform:\s*scale\(1\.08\)/);
  assert.match(css, /padding-bottom:\s*56\.25%/, '16:9 via padding-bottom fallback (no aspect-ratio-only sizing)');
  assert.match(css, /\.channel-logo\s*\+\s*\.channel-initials\s*\{[^}]*display:\s*none/);
  assert.match(css, /hsl\(var\(--channel-hue/);
  assert.match(css, /\.live-pill/);
  assert.match(css, /object-fit:\s*contain/);
  assert.match(css, /padding:\s*14%/);
  assert.match(css, /font-size:\s*28px/);
  assert.doesNotMatch(css, /:has\(/, 'Chrome 56 safe: no :has()');
});

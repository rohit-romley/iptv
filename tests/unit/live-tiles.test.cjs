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

test('channelInitials: uppercase expansions and astral characters still yield 1–2 code points', async () => {
  const { channelInitials } = await import('../../src/utils/live-tiles.js');
  // 'ß'.toUpperCase() is 'SS' — must be clamped after uppercasing, not before.
  assert.equal(channelInitials('ßtar'), 'SS');
  assert.equal(channelInitials('ßtar plus'), 'SP');
  assert.equal(channelInitials('straße'), 'ST');
  // Astral code points count as one character each (no surrogate splitting).
  assert.equal(Array.from(channelInitials('𝔘nicode TV')).length, 2);
  assert.equal(channelInitials('𝔘nicode TV'), '𝔘T');
  for (const name of ['ßtar', 'ßtar plus', 'ﬁlm', 'ǆemal tv', '𝔘nicode', 'ǰ']) {
    const initials = channelInitials(name);
    const length = Array.from(initials).length;
    assert.ok(length >= 1 && length <= 2, `${name} → ${JSON.stringify(initials)} (${length})`);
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

test('channelTileHtml: attributes are always quote-safe even when the caller escaper is not', async () => {
  const { channelTileHtml } = await import('../../src/utils/live-tiles.js');
  // The app's escapeHtml (textContent → innerHTML) leaves quotes alone.
  const domLikeEscape = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const html = channelTileHtml(
    { id: '7" onclick="alert(1)', name: 'Say "hi" <TV>' },
    { logoUrl: 'http://a/l.png?q="x"&r=\'y\'', escapeHtml: domLikeEscape }
  );
  assert.match(html, /^<div class="content-card is-channel" data-id="7&quot; onclick=&quot;alert\(1\)">/);
  assert.doesNotMatch(html, /data-id="7" onclick=/, 'data-id can never close its own quote');
  assert.match(html, /src="http:\/\/a\/l\.png\?q=&quot;x&quot;&amp;r=&#39;y&#39;"/);
  // Text nodes still go through the caller's escaper (no double escaping).
  assert.match(html, /<div class="content-card-name">Say "hi" &lt;TV&gt;<\/div>/);
  // Every attribute value is quote-free once rendered.
  for (const match of html.matchAll(/="([^"]*)"/g)) {
    assert.doesNotMatch(match[1], /["<>]/, `attribute value ${match[1]} is escaped`);
  }
  const numberHtml = channelTileHtml({ id: 1, name: 'X', number: '1" x' }, { escapeHtml: domLikeEscape });
  assert.match(numberHtml, /<span class="channel-number">1" x<\/span>/, 'text nodes keep the caller escaper');
  assert.match(numberHtml, /style="--channel-hue: \d{1,3}"/, 'hue is always a bare integer');
});

test('channelTileHtml: only http(s) and relative logo URLs render an <img>', async () => {
  const { channelTileHtml } = await import('../../src/utils/live-tiles.js');
  const render = (logoUrl) => channelTileHtml({ id: 1, name: 'CNN NEWS' }, { logoUrl });

  for (const ok of ['http://a/l.png', 'https://a/l.png', 'HTTPS://A/L.PNG', '/api/image?u=x', './l.png', '../l.png', 'logos/cnn.png', '//cdn/l.png', '  https://a/l.png  ']) {
    assert.match(render(ok), /<img class="channel-logo" src="/, `${ok} renders an img`);
  }
  assert.match(render('  https://a/l.png  '), /src="https:\/\/a\/l\.png"/, 'trimmed');

  const blocked = [
    'data:image/svg+xml;base64,AAAA',
    'data:x" onerror="alert(1)',
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    ' javascript:alert(1)',
    'java\nscript:alert(1)',
    'java\tscript:alert(1)',
    'vbscript:msgbox',
    'file:///etc/passwd',
    'blob:https://a/uuid',
    'http://a/l.png\u0000',
    'http://a/l\u007f.png'
  ];
  for (const bad of blocked) {
    const html = render(bad);
    assert.doesNotMatch(html, /<img/, `${JSON.stringify(bad)} is dropped`);
    assert.doesNotMatch(html, /alert\(1\)/);
    assert.match(html, /<div class="channel-initials" aria-hidden="true">CN<\/div>/, 'initials remain the fallback');
  }
  assert.doesNotMatch(render(''), /<img/);
  assert.doesNotMatch(render(null), /<img/);
  assert.doesNotMatch(render(undefined), /<img/);
  assert.doesNotMatch(render(42), /<img/, 'non-strings are not URLs');
});

test('live.css: .is-channel tiles override the fixed poster widths and hover scale, hide initials behind a logo', () => {
  const css = fs.readFileSync(LIVE_CSS, 'utf8');
  assert.match(css, /\.content-card\.is-channel\s*\{[^}]*width:\s*220px/);
  assert.match(css, /@media \(max-width: 768px\)[\s\S]*\.content-card\.is-channel\s*\{[^}]*width:\s*150px/);
  assert.match(css, /\.content-card\.is-channel:hover\s*\{[^}]*transform:\s*scale\(1\.08\)/);
  assert.match(css, /padding-bottom:\s*56\.25%/, '16:9 via padding-bottom fallback (no aspect-ratio-only sizing)');
  // The hide rule must out-rank `.content-card.is-channel .channel-initials`
  // (0,3,0), which is what actually positions/shows the initials.
  assert.match(css, /\.content-card\.is-channel \.channel-logo\s*\+\s*\.channel-initials\s*\{[^}]*display:\s*none/);
  assert.match(css, /\.channel-logo\s*\{[^}]*aspect-ratio:\s*auto/, 'logo does not inherit the 2:3 poster ratio');
  assert.match(css, /hsl\(var\(--channel-hue/);
  assert.match(css, /\.live-pill/);
  assert.match(css, /object-fit:\s*contain/);
  assert.match(css, /padding:\s*14%/);
  assert.match(css, /font-size:\s*28px/);
  assert.doesNotMatch(css, /:has\(/, 'Chrome 56 safe: no :has()');
});

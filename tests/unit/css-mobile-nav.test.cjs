const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Task H (CSS): text asserts on the stylesheet sources. `mediaBlock` inspects only
// the FIRST `@media (max-width: 768px)` block of a file and the checks are
// presence/absence text asserts (they cannot detect a later same-file override).
// These guard the key
// selectors / values for mobile nav (H4), mobile hero (H5), tiles (H6), the
// resume card (H7) and the phone transport row (H8) plus the desktop rules
// that must stay untouched.

const STYLES = path.join(__dirname, '..', '..', 'src', 'styles');
const read = (name) => fs
  .readFileSync(path.join(STYLES, name), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '');

/** Body of the first `@media (<query>) { ... }` block in `css` (brace matched). */
function mediaBlock(css, query) {
  const start = css.indexOf(`@media (${query})`);
  assert.notEqual(start, -1, `missing @media (${query})`);
  const open = css.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) return css.slice(open + 1, i);
    }
  }
  throw new Error(`unterminated @media (${query})`);
}

/** All rule bodies whose selector list contains `selector` exactly (top-level scan of `css`). */
function ruleBodies(css, selector) {
  const bodies = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = re.exec(css)) !== null) {
    const selectors = match[1].split(',').map((s) => s.trim());
    if (selectors.includes(selector)) bodies.push(match[2]);
  }
  return bodies;
}

const has = (bodies, decl) => bodies.some((body) => body.replace(/\s+/g, ' ').includes(decl));

test('H4: mobile nav keeps the tabs as a scrollable second row', () => {
  const mobile = mediaBlock(read('responsive.css'), 'max-width: 768px');
  const center = ruleBodies(mobile, '.top-nav-center');
  assert.ok(center.length > 0, '.top-nav-center rule present in the <=768 block');
  assert.equal(has(center, 'display: none'), false, 'tabs must not be hidden on mobile');
  assert.ok(has(center, 'display: flex'));
  assert.ok(has(center, 'overflow-x: auto'));
  assert.ok(has(center, 'scrollbar-width: none'));
  assert.ok(has(center, 'flex: 0 0 100%'));
  assert.ok(mobile.includes('.top-nav-center::-webkit-scrollbar'));

  const tab = ruleBodies(mobile, '.top-nav-tab');
  assert.ok(has(tab, 'min-height: 44px'), 'tabs are >= 44px touch targets');

  const nav = ruleBodies(mobile, '.top-nav');
  assert.ok(has(nav, 'flex-wrap: wrap'));
  assert.ok(has(nav, 'height: var(--mobile-nav-height)'));
  assert.ok(mobile.includes('--mobile-nav-height: 104px'));

  // Offsets follow the taller nav.
  assert.ok(has(ruleBodies(mobile, '.main'), 'padding-top: var(--mobile-nav-height)'));
  assert.ok(has(ruleBodies(mobile, '.sidebar'), 'top: var(--mobile-nav-height)'));
  assert.ok(has(ruleBodies(mobile, '.sidebar'), 'height: calc(100vh - var(--mobile-nav-height))'));
  assert.ok(has(ruleBodies(mobile, '.content-rows.hero-hidden'), 'padding-top: calc(var(--mobile-nav-height) + 1rem)'));
});

test('H5: mobile hero is content-sized and rows no longer pull up over it', () => {
  const mobile = mediaBlock(read('responsive.css'), 'max-width: 768px');
  const heroContent = ruleBodies(mobile, '.hero-content');
  assert.ok(has(heroContent, 'min-height: 0'));
  const banner = ruleBodies(mobile, '.hero-banner');
  assert.ok(has(banner, 'min-height: 0'));
  assert.ok(has(banner, 'max-height: none'));
  assert.ok(has(ruleBodies(mobile, '.hero-backdrop'), 'height: var(--mobile-hero-media-height)'));
  assert.ok(mobile.includes('--mobile-hero-media-height: min(56.25vw, 60vh)'));
  const rows = ruleBodies(mobile, '.content-rows');
  assert.ok(has(rows, 'margin-top: 0'));
  assert.equal(has(rows, 'margin-top: -8%'), false);
});

test('desktop hero / row stacking is unchanged', () => {
  const components = read('components.css');
  const layout = read('layout.css');
  assert.ok(has(ruleBodies(components, '.hero-content'), 'min-height: 80vh'));
  assert.ok(has(ruleBodies(components, '.hero-content'), 'z-index: 10'));
  assert.ok(has(ruleBodies(components, '.hero-content'), 'pointer-events: none'));
  assert.ok(has(ruleBodies(components, '.hero-banner'), 'z-index: 1'));
  assert.ok(has(ruleBodies(layout, '.content-rows'), 'margin-top: -60px'));
  assert.ok(has(ruleBodies(layout, '.content-rows'), 'z-index: 5'));
  assert.ok(has(ruleBodies(layout, '.content-row'), 'z-index: 1'));
  assert.ok(has(ruleBodies(layout, '.content-row:hover'), 'z-index: 40'));
  assert.ok(has(ruleBodies(components, '.content-card:hover'), 'transform: scale(1.15)'));
  // Desktop nav still 68px / tabs inline.
  assert.ok(has(ruleBodies(layout, '.top-nav'), 'height: 68px'));
  assert.ok(has(ruleBodies(layout, '.top-nav-center'), 'display: flex'));
});

test('H6: tiles - progress bar, season/episode guards, channel logos, portrait search', () => {
  const components = read('components.css');
  const video = read('video.css');

  const progress = ruleBodies(components, '.content-card-progress');
  assert.ok(has(progress, 'height: 4px'));
  assert.ok(has(progress, 'width: 100%'));
  const span = ruleBodies(components, '.content-card-progress > span');
  assert.ok(has(span, 'background: var(--accent)'));
  assert.ok(has(ruleBodies(components, '.content-card-progress:empty'), 'display: none'));
  assert.equal(components.includes('.content-card-progress-bar'), false, 'dead alias selector removed');

  const guarded = ruleBodies(components, '.content-card.is-season .content-card-preview');
  assert.ok(has(guarded, 'display: none'));
  assert.ok(components.includes('.content-card.is-episode .content-card-preview'));
  assert.ok(components.includes('.content-card.is-season .content-card-series-badge'));
  assert.ok(components.includes('.content-card.is-episode .content-card-series-badge'));

  const channel = ruleBodies(components, '.content-card.is-channel .content-card-inner > img');
  assert.ok(has(channel, 'object-fit: contain'));
  assert.ok(has(channel, 'padding: 14%'));
  assert.ok(has(channel, 'background: #141414'));

  const searchImage = ruleBodies(video, '.search-result-image');
  assert.ok(has(searchImage, 'aspect-ratio: 2 / 3'));
  assert.equal(has(searchImage, 'aspect-ratio: 16 / 9'), false);
  assert.ok(has(ruleBodies(video, '.search-result-image img'), 'object-fit: cover'));
});

test('H7: resume card styles replace the mini video rules', () => {
  const video = read('video.css');
  const mobile = mediaBlock(read('responsive.css'), 'max-width: 768px');

  assert.equal(ruleBodies(video, '.mini-player video').length, 0, 'old .mini-player video rule removed');
  const card = ruleBodies(video, '.mini-player.is-resume-card');
  assert.ok(has(card, 'width: 360px'));
  assert.ok(has(card, 'backdrop-filter: blur(14px)'));
  assert.ok(has(ruleBodies(video, '.mini-player.is-resume-card.active'), 'display: flex'));
  const poster = ruleBodies(video, '.mini-player-poster');
  assert.ok(has(poster, 'width: 64px'));
  assert.ok(has(poster, 'height: 96px'));
  assert.ok(has(ruleBodies(video, '.mini-player-title'), 'text-overflow: ellipsis'));
  assert.ok(has(ruleBodies(video, '.mini-player-progress'), 'height: 3px'));
  assert.ok(has(ruleBodies(video, '.mini-player-progress > span'), 'background: var(--netflix-red)'));
  const close = ruleBodies(video, '.mini-player.is-resume-card .mini-player-close');
  assert.ok(has(close, 'width: 32px'));
  assert.ok(has(close, 'height: 32px'));
  assert.ok(video.includes('.mini-player.is-resume-card:hover'));

  const mobileCard = ruleBodies(mobile, '.mini-player.is-resume-card');
  assert.ok(has(mobileCard, 'left: 8px'));
  assert.ok(has(mobileCard, 'right: 8px'));
  assert.ok(has(mobileCard, 'width: auto'));
});

test('H8: transport row wraps and shrinks at <=480px', () => {
  const phone = mediaBlock(read('video.css'), 'max-width: 480px');
  assert.ok(has(ruleBodies(phone, '.video-transport-row'), 'flex-wrap: wrap'));
  const btn = ruleBodies(phone, '.video-transport-btn');
  assert.ok(has(btn, 'width: 34px'));
  assert.ok(has(btn, 'height: 34px'));
});

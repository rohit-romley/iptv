const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// QA Wave 4, Agent V: text asserts over the player stylesheets.
//   D-2  the #video-overlay player is full-bleed (no 90 % / 1600px letterbox),
//        video letterboxes inside it with object-fit: contain.
//   D-4  top + bottom scrims sit behind title/close and transport, do not take
//        clicks, and fade out with the chrome under .video-overlay.chrome-idle.
// Same helper style as css-mobile-nav.test.cjs (comment-stripped source text,
// first @media block only, presence/absence text asserts).

const STYLES = path.join(__dirname, '..', '..', 'src', 'styles');
const read = (name) => fs
  .readFileSync(path.join(STYLES, name), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '');

/**
 * Concatenated bodies of EVERY `@media (<query>) { ... }` block in `css`
 * (brace matched). video.css has several `max-width: 768px` blocks (search
 * overlay, transport, next-episode) so the first one alone is not enough.
 */
function mediaBlock(css, query) {
  const needle = `@media (${query})`;
  const bodies = [];
  let start = css.indexOf(needle);
  assert.notEqual(start, -1, `missing ${needle}`);
  while (start !== -1) {
    const open = css.indexOf('{', start);
    let depth = 0;
    let end = -1;
    for (let i = open; i < css.length; i += 1) {
      if (css[i] === '{') depth += 1;
      if (css[i] === '}') {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end === -1) throw new Error(`unterminated ${needle}`);
    bodies.push(css.slice(open + 1, end));
    start = css.indexOf(needle, end);
  }
  return bodies.join('\n');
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

/** Only the top-level (outside any @media) part of a stylesheet. */
function topLevel(css) {
  let out = '';
  let depth = 0;
  let inMedia = false;
  for (let i = 0; i < css.length; i += 1) {
    if (!inMedia && css.startsWith('@media', i)) inMedia = true;
    if (inMedia) {
      if (css[i] === '{') depth += 1;
      if (css[i] === '}') {
        depth -= 1;
        if (depth === 0) inMedia = false;
      }
      continue;
    }
    out += css[i];
  }
  return out;
}

test('D-2: active overlay player is full-bleed, video letterboxes with object-fit: contain', () => {
  const video = topLevel(read('video.css'));

  const active = ruleBodies(video, '.video-overlay.active .video-overlay-player');
  assert.ok(active.length > 0, '.video-overlay.active .video-overlay-player rule present');
  assert.ok(has(active, 'width: 100%'));
  assert.ok(has(active, 'height: 100%'));
  assert.ok(has(active, 'max-width: none'));
  assert.ok(has(active, 'aspect-ratio: auto'));

  // The old letterbox values must be gone from every .video-overlay-player rule.
  const base = ruleBodies(video, '.video-overlay-player');
  assert.ok(base.length > 0);
  assert.equal(has(base, 'width: 90%'), false, 'no 90% letterbox width');
  assert.equal(has(base, 'max-width: 1600px'), false, 'no 1600px cap');
  assert.equal(has(base, 'aspect-ratio: 16 / 9'), false, 'no forced 16:9 box');
  assert.ok(has(base, 'position: relative'), 'still the positioning root for transport/next-up');
  assert.ok(has(base, 'background: #000'));

  const videoEl = ruleBodies(video, '.video-overlay-player video');
  assert.ok(has(videoEl, 'width: 100%'));
  assert.ok(has(videoEl, 'height: 100%'));
  assert.ok(has(videoEl, 'object-fit: contain'));

  // Overlay itself covers the viewport.
  const overlay = ruleBodies(video, '.video-overlay');
  assert.ok(has(overlay, 'position: fixed'));
  assert.ok(has(overlay, 'inset: 0'));

  // Fullscreen / remote fallback stay consistent with the full-bleed player.
  assert.ok(has(ruleBodies(video, '.video-overlay.remote-fullscreen-fallback .video-overlay-player'), 'height: 100%'));
  assert.ok(has(ruleBodies(video, '.video-overlay.remote-fullscreen-fallback .video-overlay-player'), 'aspect-ratio: auto'));
});

test('D-2: chrome offsets follow the viewport-sized player (title/close ~24px, controls ~28px from the bottom)', () => {
  const video = topLevel(read('video.css'));

  const controls = ruleBodies(video, '.video-overlay-controls');
  assert.ok(has(controls, 'position: absolute'));
  assert.ok(has(controls, 'top: 1.5rem'));
  assert.ok(has(controls, 'left: 1.5rem'));

  const close = ruleBodies(video, '.video-overlay-close');
  assert.ok(has(close, 'position: absolute'));
  assert.ok(has(close, 'top: 1.5rem'));
  assert.ok(has(close, 'right: 1.5rem'));

  const transport = ruleBodies(video, '.video-transport');
  assert.ok(has(transport, 'position: absolute'));
  assert.ok(has(transport, 'bottom: 0'));
  assert.ok(has(transport, 'padding: 1rem 2rem 1.75rem'));
  // The scrim now provides the gradient; the transport itself is transparent.
  assert.ok(has(transport, 'background: none'));
  assert.equal(has(transport, 'background: linear-gradient'), false);
});

test('D-2: mini player is not affected by the full-bleed rules', () => {
  const video = read('video.css');
  const mini = ruleBodies(video, '.mini-player');
  assert.ok(has(mini, 'position: fixed'));
  assert.ok(has(mini, 'width: 320px'));
  assert.ok(has(mini, 'aspect-ratio: 16 / 9'));
  // No full-bleed selector reaches into the mini player.
  assert.equal(/\.mini-player[^{,]*\.video-overlay-player/.test(video), false);
  assert.equal(/\.video-overlay-player[^{,]*\.mini-player/.test(video), false);
});

test('D-2: mobile (<=768px) is full-bleed with >=40px transport buttons', () => {
  const responsive = mediaBlock(read('responsive.css'), 'max-width: 768px');
  const player = ruleBodies(responsive, '.video-overlay-player');
  assert.ok(has(player, 'width: 100%'));
  assert.ok(has(player, 'height: 100%'));
  assert.ok(has(player, 'padding: 0'));
  const close = ruleBodies(responsive, '.video-overlay-close');
  assert.ok(has(close, 'width: 40px'));
  assert.ok(has(close, 'height: 40px'));

  const videoMobile = mediaBlock(read('video.css'), 'max-width: 768px');
  const btn = ruleBodies(videoMobile, '.video-transport-btn');
  assert.ok(has(btn, 'width: 40px'));
  assert.ok(has(btn, 'height: 40px'));
  assert.ok(has(ruleBodies(videoMobile, '.video-transport'), 'padding: 0.75rem 1rem 1.25rem'));
});

test('D-4: top + bottom scrims behind chrome, click-through, fade with .chrome-idle', () => {
  const chrome = topLevel(read('player-chrome.css'));

  const bottom = ruleBodies(chrome, '.video-overlay-player::after');
  assert.ok(bottom.length > 0, 'bottom scrim pseudo-element present');
  assert.ok(has(bottom, 'position: absolute'));
  assert.ok(has(bottom, 'bottom: 0'));
  assert.ok(has(bottom, 'height: 200px'));
  assert.ok(has(bottom, 'background: linear-gradient(to top, rgba(0, 0, 0, 0.75), rgba(0, 0, 0, 0))'));
  assert.ok(has(bottom, 'pointer-events: none'));
  assert.ok(has(bottom, 'z-index: 1'), 'above the <video>, below transport (2002) / spinner / flash (2003) / next-up (2004)');
  assert.ok(has(bottom, 'transition: opacity 0.3s ease'));

  const top = ruleBodies(chrome, '.video-overlay-player::before');
  assert.ok(top.length > 0, 'top scrim pseudo-element present');
  assert.ok(has(top, 'position: absolute'));
  assert.ok(has(top, 'top: 0'));
  assert.ok(has(top, 'height: 120px'));
  assert.ok(has(top, 'background: linear-gradient(to bottom, rgba(0, 0, 0, 0.6), rgba(0, 0, 0, 0))'));
  assert.ok(has(top, 'pointer-events: none'));
  assert.ok(has(top, 'z-index: 1'));

  // Both fade out with the chrome.
  const idleTop = ruleBodies(chrome, '.video-overlay.chrome-idle .video-overlay-player::before');
  const idleBottom = ruleBodies(chrome, '.video-overlay.chrome-idle .video-overlay-player::after');
  assert.ok(has(idleTop, 'opacity: 0'));
  assert.ok(has(idleBottom, 'opacity: 0'));

  // Elements that must stay above the scrims keep their z-indexes.
  assert.ok(has(ruleBodies(chrome, '.player-flash'), 'z-index: 2003'));
  assert.ok(has(ruleBodies(chrome, '.player-spinner'), 'z-index: 2003'));
  assert.ok(has(ruleBodies(chrome, '.player-next-up'), 'z-index: 2004'));
  const video = topLevel(read('video.css'));
  assert.ok(has(ruleBodies(video, '.video-transport'), 'z-index: 2002'));
  assert.ok(has(ruleBodies(video, '.video-overlay-controls'), 'z-index: 2001'));
  assert.ok(has(ruleBodies(video, '.video-overlay-close'), 'z-index: 2001'));

  // Chrome 56 safe: no :has() and no `inset` in the scrim rules.
  assert.doesNotMatch(chrome, /:has\(/);
  assert.equal(has(bottom, 'inset:'), false);
  assert.equal(has(top, 'inset:'), false);
});

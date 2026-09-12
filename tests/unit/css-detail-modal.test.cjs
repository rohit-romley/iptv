const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Wave 4 (Agent U): text asserts on src/styles/detail-modal.css for the
// in-hero trailer (D-8) and the title skeleton (D-7). Same approach as
// css-mobile-nav.test.cjs — presence checks on rule bodies, no layout engine.

const CSS_PATH = path.join(__dirname, '..', '..', 'src', 'styles', 'detail-modal.css');
const css = fs.readFileSync(CSS_PATH, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** All rule bodies whose selector list contains `selector` exactly. */
function ruleBodies(source, selector) {
  const bodies = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = re.exec(source)) !== null) {
    const selectors = match[1].split(',').map((s) => s.trim());
    if (selectors.includes(selector)) bodies.push(match[2]);
  }
  return bodies;
}

const has = (bodies, decl) => bodies.some((body) => body.replace(/\s+/g, ' ').includes(decl));

test('D-8: the trailer frame covers the hero box and sits under the hero content', () => {
  const frame = ruleBodies(css, '.dm-trailer-frame');
  assert.ok(frame.length > 0);
  assert.ok(has(frame, 'position: absolute'));
  assert.ok(has(frame, 'top: 0'));
  assert.ok(has(frame, 'right: 0'));
  assert.ok(has(frame, 'bottom: 0'));
  assert.ok(has(frame, 'left: 0'));
  assert.ok(has(frame, 'z-index: 1'));
  assert.equal(has(frame, 'margin: 0 48px 32px'), false, 'no longer a block below More Like This');
  assert.ok(has(ruleBodies(css, '.dm-trailer-frame[hidden]'), 'display: none'));

  const iframe = ruleBodies(css, '.dm-trailer-frame iframe');
  assert.ok(has(iframe, 'width: 100%'));
  assert.ok(has(iframe, 'height: 100%'));

  // Hero content (title + buttons) stays above the video.
  assert.ok(has(ruleBodies(css, '.dm-hero-content'), 'z-index: 2'));
});

test('D-8: while playing, the backdrop and shade hide and a click-through scrim keeps the title legible', () => {
  const hidden = ruleBodies(css, '.dm-hero.is-trailer-playing .dm-hero-img');
  assert.ok(has(hidden, 'visibility: hidden'));
  assert.ok(has(ruleBodies(css, '.dm-hero.is-trailer-playing .dm-hero-shade'), 'visibility: hidden'));

  const scrim = ruleBodies(css, '.dm-trailer-scrim');
  assert.ok(scrim.length > 0);
  assert.ok(has(scrim, 'pointer-events: none'));
  assert.ok(has(scrim, 'position: absolute'));
  assert.ok(has(scrim, 'linear-gradient('));

  // The content wrapper lets clicks reach the player; only the controls catch them.
  assert.ok(has(ruleBodies(css, '.dm-hero.is-trailer-playing .dm-hero-content'), 'pointer-events: none'));
  assert.ok(has(ruleBodies(css, '.dm-hero.is-trailer-playing .dm-actions > *'), 'pointer-events: auto'));
});

test('D-7: the title skeleton is a visible bar that reserves the heading height', () => {
  const skeleton = ruleBodies(css, '.dm-title.is-skeleton');
  assert.ok(skeleton.length > 0);
  assert.ok(has(skeleton, 'color: transparent'));
  assert.ok(has(skeleton, 'border-radius:'));
  assert.ok(has(skeleton, 'background:'));
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const MAIN_JS_PATH = path.resolve(__dirname, '../../src/main.js');
const SUBTITLE_MANAGER_PATH = path.resolve(__dirname, '../../src/services/subtitle-manager.js');
const VIDEO_CSS_PATH = path.resolve(__dirname, '../../src/styles/video.css');

function extractMethod(source, methodName) {
  const start = source.indexOf('\n  ' + methodName + '(');
  if (start === -1) return null;
  const brace = source.indexOf('{', start);
  if (brace === -1) return null;
  let depth = 0;
  for (let i = brace; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  return null;
}

test('Escape closes the open subtitle modal without closing the player', () => {
  const source = fs.readFileSync(MAIN_JS_PATH, 'utf8');
  const handler = extractMethod(source, 'handleAppKeydown');
  assert.ok(handler, 'handleAppKeydown must exist');
  assert.match(handler, /subtitleModal/, 'Escape path must check the subtitle modal');
  assert.match(handler, /closeSubtitleModal\s*\(\s*\)/, 'open modal must close via the subtitle manager');
  const modalIdx = handler.indexOf('subtitleModal');
  const closePlayerIdx = handler.indexOf('closeVideoOverlay');
  assert.ok(
    modalIdx !== -1 && closePlayerIdx !== -1 && modalIdx < closePlayerIdx,
    'modal check must run before player close so the keypress is consumed'
  );
  assert.match(handler, /return;/, 'consumed Escape must return before the action switch');
  // Existing Escape behavior preserved when the modal is not open.
  assert.match(handler, /resolveKeyboardShortcut/);
  assert.match(handler, /close-player/);
  assert.match(handler, /closeVideoOverlay\s*\(\s*\)/);
});

test('Closing the player also closes the subtitle modal so it never strands', () => {
  const source = fs.readFileSync(MAIN_JS_PATH, 'utf8');
  const close = extractMethod(source, 'closeVideoOverlay');
  assert.ok(close, 'closeVideoOverlay must exist');
  assert.match(close, /closeSubtitleModal\s*\(\s*\)/, 'player teardown must close the subtitle modal');
});

test('Subtitle manager persists appearance and applies cue CSS variables', () => {
  const source = fs.readFileSync(SUBTITLE_MANAGER_PATH, 'utf8');
  assert.match(source, /iptv_subtitle_size/);
  assert.match(source, /iptv_subtitle_bg/);
  assert.match(source, /--cue-size/);
  assert.match(source, /--cue-bg/);
  assert.match(source, /subtitleSize|subtitle-size/i);
  assert.match(source, /subtitleBg|subtitle-bg/i);
});

test('Subtitle search results escape release names in innerHTML', () => {
  const source = fs.readFileSync(SUBTITLE_MANAGER_PATH, 'utf8');
  assert.match(source, /escapeHtml/);
  const display = extractMethod(source, 'displayResults');
  assert.ok(display, 'displayResults must exist');
  assert.match(display, /escapeHtml\s*\(\s*result\.release/);
  const loading = extractMethod(source, 'showLoading');
  assert.ok(loading, 'showLoading must exist');
  assert.match(loading, /escapeHtml\s*\(\s*message\s*\)/);
  const error = extractMethod(source, 'showError');
  assert.ok(error, 'showError must exist');
  assert.match(error, /escapeHtml\s*\(\s*message\s*\)/);
});

test('video.css styles cues and keeps search under the nav', () => {
  const css = fs.readFileSync(VIDEO_CSS_PATH, 'utf8');
  assert.match(css, /video::cue/);
  assert.match(css, /var\(--cue-size/);
  assert.match(css, /var\(--cue-bg/);

  const overlayStart = css.indexOf('.search-overlay {');
  assert.notEqual(overlayStart, -1, '.search-overlay rule must exist');
  const overlayBlock = css.slice(overlayStart, css.indexOf('}', overlayStart) + 1);
  assert.doesNotMatch(overlayBlock, /inset:\s*0/);
  assert.match(overlayBlock, /top:\s*var\(--nav-height/);
  assert.match(overlayBlock, /z-index:\s*900/);
});

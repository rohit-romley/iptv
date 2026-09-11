const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const MAIN_JS_PATH = path.resolve(__dirname, '../../src/main.js');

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

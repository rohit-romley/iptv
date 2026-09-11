const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const MAIN_JS_PATH = path.resolve(__dirname, '../../src/main.js');

function keyEvent(key, target = { tagName: 'BODY' }) {
  return { key, target, preventDefault() {}, stopPropagation() {} };
}

function searchInputTarget() {
  return { tagName: 'INPUT', type: 'text', isContentEditable: false };
}

test('Esc closes player, then detail, then search, and prevents browser back', async () => {
  const { resolveKeyboardShortcut } = await import('../../src/utils/keyboard-shortcuts.js');

  const player = resolveKeyboardShortcut(keyEvent('Escape'), {
    playerOpen: true,
    detailOpen: true,
    searchOpen: true,
    isLive: false
  });
  assert.equal(player.type, 'close-player');
  assert.equal(player.preventDefault, true);

  const detail = resolveKeyboardShortcut(keyEvent('Escape'), {
    playerOpen: false,
    detailOpen: true,
    searchOpen: true,
    isLive: false
  });
  assert.equal(detail.type, 'close-detail');
  assert.equal(detail.preventDefault, true);

  const search = resolveKeyboardShortcut(keyEvent('Escape'), {
    playerOpen: false,
    detailOpen: false,
    searchOpen: true,
    isLive: false
  });
  assert.equal(search.type, 'close-search');
  assert.equal(search.preventDefault, true);
});

test('Esc still closes search while typing in the search input', async () => {
  const { resolveKeyboardShortcut } = await import('../../src/utils/keyboard-shortcuts.js');
  const action = resolveKeyboardShortcut(keyEvent('Escape', searchInputTarget()), {
    playerOpen: false,
    detailOpen: false,
    searchOpen: true,
    isLive: false
  });
  assert.equal(action.type, 'close-search');
  assert.equal(action.preventDefault, true);
});

test('Space toggles play/pause when player is open and prevents page scroll', async () => {
  const { resolveKeyboardShortcut } = await import('../../src/utils/keyboard-shortcuts.js');
  const action = resolveKeyboardShortcut(keyEvent(' '), {
    playerOpen: true,
    detailOpen: false,
    searchOpen: false,
    isLive: false
  });
  assert.equal(action.type, 'toggle-play');
  assert.equal(action.preventDefault, true);
});

test('Space is not stolen while typing in search or when player is closed', async () => {
  const { resolveKeyboardShortcut } = await import('../../src/utils/keyboard-shortcuts.js');

  const typing = resolveKeyboardShortcut(keyEvent(' ', searchInputTarget()), {
    playerOpen: true,
    detailOpen: false,
    searchOpen: true,
    isLive: false
  });
  assert.equal(typing.type, 'none');
  assert.notEqual(typing.preventDefault, true);

  const idle = resolveKeyboardShortcut(keyEvent(' '), {
    playerOpen: false,
    detailOpen: false,
    searchOpen: false,
    isLive: false
  });
  assert.equal(idle.type, 'none');
  assert.notEqual(idle.preventDefault, true);
});

test('arrow keys seek ~10s on VOD player but never seek live', async () => {
  const { resolveKeyboardShortcut, SEEK_SECONDS } = await import('../../src/utils/keyboard-shortcuts.js');
  assert.equal(SEEK_SECONDS, 10);

  const ui = { playerOpen: true, detailOpen: false, searchOpen: false, isLive: false };
  const left = resolveKeyboardShortcut(keyEvent('ArrowLeft'), ui);
  assert.equal(left.type, 'seek');
  assert.equal(left.delta, -10);
  assert.equal(left.preventDefault, true);

  const right = resolveKeyboardShortcut(keyEvent('ArrowRight'), ui);
  assert.equal(right.type, 'seek');
  assert.equal(right.delta, 10);
  assert.equal(right.preventDefault, true);

  const liveLeft = resolveKeyboardShortcut(keyEvent('ArrowLeft'), { ...ui, isLive: true });
  assert.equal(liveLeft.type, 'none');
  const liveRight = resolveKeyboardShortcut(keyEvent('ArrowRight'), { ...ui, isLive: true });
  assert.equal(liveRight.type, 'none');
});

test('ArrowLeft on an open VOD player requests seek(current-10) clamped >= 0', async () => {
  const { resolveKeyboardShortcut, SEEK_SECONDS } = await import('../../src/utils/keyboard-shortcuts.js');
  const ui = { playerOpen: true, detailOpen: false, searchOpen: false, isLive: false };

  function requestedSeekTime(action, currentTime, duration = 600) {
    assert.equal(action.type, 'seek');
    assert.equal(action.delta, -SEEK_SECONDS);
    assert.equal(action.preventDefault, true);
    let next = Math.max(0, Number(currentTime) + Number(action.delta));
    if (Number.isFinite(duration) && duration > 0) {
      next = Math.min(duration, next);
    }
    return next;
  }

  const events = [
    keyEvent('ArrowLeft'),
    keyEvent('Left'),
    { key: 'Unidentified', code: 'ArrowLeft', keyCode: 37, target: { tagName: 'BODY' }, preventDefault() {}, stopPropagation() {} }
  ];

  for (const event of events) {
    const action = resolveKeyboardShortcut(event, ui);
    assert.equal(requestedSeekTime(action, 99), 89);
    assert.equal(requestedSeekTime(action, 4), 0);
    assert.equal(requestedSeekTime(action, 0), 0);
  }

  assert.equal(resolveKeyboardShortcut(keyEvent('Left'), { ...ui, isLive: true }).type, 'none');
  assert.equal(resolveKeyboardShortcut(keyEvent('Left', searchInputTarget()), { ...ui, searchOpen: true }).type, 'none');
});

test('arrow keys move the caret while typing in search instead of seeking', async () => {
  const { resolveKeyboardShortcut } = await import('../../src/utils/keyboard-shortcuts.js');
  const left = resolveKeyboardShortcut(keyEvent('ArrowLeft', searchInputTarget()), {
    playerOpen: true,
    detailOpen: false,
    searchOpen: true,
    isLive: false
  });
  assert.equal(left.type, 'none');

  const right = resolveKeyboardShortcut(keyEvent('ArrowRight', searchInputTarget()), {
    playerOpen: true,
    detailOpen: false,
    searchOpen: true,
    isLive: false
  });
  assert.equal(right.type, 'none');
});

test('F toggles fullscreen on the open player but not while typing or with modifiers', async () => {
  const { resolveKeyboardShortcut } = await import('../../src/utils/keyboard-shortcuts.js');
  const ui = { playerOpen: true, detailOpen: false, searchOpen: false, isLive: false };

  const toggle = resolveKeyboardShortcut(keyEvent('f'), ui);
  assert.equal(toggle.type, 'toggle-fullscreen');
  assert.equal(toggle.preventDefault, true);
  assert.equal(resolveKeyboardShortcut(keyEvent('F'), ui).type, 'toggle-fullscreen');

  const find = resolveKeyboardShortcut({ ...keyEvent('f'), metaKey: true }, ui);
  assert.equal(find.type, 'none');

  const typing = resolveKeyboardShortcut(keyEvent('f', searchInputTarget()), { ...ui, searchOpen: true });
  assert.equal(typing.type, 'none');

  const idle = resolveKeyboardShortcut(keyEvent('f'), { ...ui, playerOpen: false });
  assert.equal(idle.type, 'none');
});

test('Esc exits fullscreen instead of closing the player', async () => {
  const { resolveKeyboardShortcut } = await import('../../src/utils/keyboard-shortcuts.js');
  const ui = { playerOpen: true, detailOpen: false, searchOpen: false, isLive: false };

  const exit = resolveKeyboardShortcut(keyEvent('Escape'), { ...ui, isFullscreen: true });
  assert.equal(exit.type, 'exit-fullscreen');
  assert.equal(exit.preventDefault, true);

  const afterBrowserExit = resolveKeyboardShortcut(keyEvent('Escape'), { ...ui, suppressPlayerClose: true });
  assert.equal(afterBrowserExit.type, 'none');

  const close = resolveKeyboardShortcut(keyEvent('Escape'), ui);
  assert.equal(close.type, 'close-player');
});

test('app keydown dispatcher uses the keyboard shortcut resolver', () => {
  const source = fs.readFileSync(MAIN_JS_PATH, 'utf8');
  assert.match(source, /resolveKeyboardShortcut/);
  assert.match(source, /handleAppKeydown|keydown/);
  const handler = extractMethod(source, 'handleAppKeydown') || extractMethod(source, 'handleKeyboardShortcut');
  assert.ok(handler, 'A keydown dispatcher method must apply resolveKeyboardShortcut');
  assert.match(handler, /resolveKeyboardShortcut/);
  assert.match(handler, /closeVideoOverlay|close-player/);
  assert.match(handler, /toggleOverlayPlayback|toggle-play/);
  assert.match(handler, /toggleVideoFullscreen|toggle-fullscreen/);
  assert.match(handler, /exitRemoteFullscreen|exit-fullscreen/);
  assert.match(handler, /seek/);
  assert.match(source, /videoFullscreen:\s*qs\('#video-fullscreen'\)/);
  assert.match(source, /toggleVideoFullscreen/);
});

function extractMethod(source, methodName) {
  const asyncStart = source.indexOf('\n  async ' + methodName + '(');
  const syncStart = source.indexOf('\n  ' + methodName + '(');
  const start = asyncStart !== -1 ? asyncStart + 1 : (syncStart !== -1 ? syncStart + 1 : -1);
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

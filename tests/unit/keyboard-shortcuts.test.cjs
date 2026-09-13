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

test('ArrowUp/ArrowDown adjust volume by 0.1 on the open player (also on live), never while typing', async () => {
  const { resolveKeyboardShortcut, VOLUME_STEP } = await import('../../src/utils/keyboard-shortcuts.js');
  assert.equal(VOLUME_STEP, 0.1);
  const ui = { playerOpen: true, detailOpen: false, searchOpen: false, isLive: false };

  const up = resolveKeyboardShortcut(keyEvent('ArrowUp'), ui);
  assert.equal(up.type, 'volume-up');
  assert.equal(up.delta, VOLUME_STEP);
  assert.equal(up.preventDefault, true);

  const down = resolveKeyboardShortcut(keyEvent('ArrowDown'), ui);
  assert.equal(down.type, 'volume-down');
  assert.equal(down.delta, -VOLUME_STEP);
  assert.equal(down.preventDefault, true);

  // Legacy key names / keyCodes (TVIP Chrome 56 remotes).
  assert.equal(resolveKeyboardShortcut(keyEvent('Up'), ui).type, 'volume-up');
  assert.equal(resolveKeyboardShortcut({ key: 'Unidentified', keyCode: 40, target: { tagName: 'BODY' } }, ui).type, 'volume-down');

  // Volume is fine on live streams (unlike seeking).
  assert.equal(resolveKeyboardShortcut(keyEvent('ArrowUp'), { ...ui, isLive: true }).type, 'volume-up');
  // Closed player → the page keeps its arrows; typing keeps the caret.
  assert.equal(resolveKeyboardShortcut(keyEvent('ArrowUp'), { ...ui, playerOpen: false }).type, 'none');
  assert.equal(resolveKeyboardShortcut(keyEvent('ArrowDown', searchInputTarget()), { ...ui, searchOpen: true }).type, 'none');
});

test('resolveVolumeTarget clamps to [0, 1], steps on a clean grid and treats muted as 0', async () => {
  const { resolveVolumeTarget } = await import('../../src/utils/keyboard-shortcuts.js');
  assert.equal(resolveVolumeTarget(0.5, 0.1), 0.6);
  assert.equal(resolveVolumeTarget(0.1, 0.2), 0.3, 'no 0.30000000000000004 drift');
  assert.equal(resolveVolumeTarget(1, 0.1), 1);
  assert.equal(resolveVolumeTarget(0.05, -0.1), 0);
  assert.equal(resolveVolumeTarget(0, -0.1), 0);
  // Raising from muted restores audio at one step (main.js unmutes when > 0).
  assert.equal(resolveVolumeTarget(0.8, 0.1, { muted: true }), 0.1);
  assert.equal(resolveVolumeTarget(NaN, 0.1), 0.1);
});

test('digits 0–9 seek to percent on open VOD player; live and typing stay none', async () => {
  const { resolveKeyboardShortcut } = await import('../../src/utils/keyboard-shortcuts.js');
  const ui = { playerOpen: true, detailOpen: false, searchOpen: false, isLive: false };

  const one = resolveKeyboardShortcut(keyEvent('1'), ui);
  assert.equal(one.type, 'seek-percent');
  assert.equal(one.percent, 10);
  assert.equal(one.preventDefault, true);

  const zero = resolveKeyboardShortcut(keyEvent('0'), ui);
  assert.equal(zero.type, 'seek-percent');
  assert.equal(zero.percent, 0);
  assert.equal(zero.preventDefault, true);

  const nine = resolveKeyboardShortcut(keyEvent('9'), ui);
  assert.equal(nine.type, 'seek-percent');
  assert.equal(nine.percent, 90);
  assert.equal(nine.preventDefault, true);

  const typing = resolveKeyboardShortcut(keyEvent('5', searchInputTarget()), ui);
  assert.equal(typing.type, 'none');

  const live = resolveKeyboardShortcut(keyEvent('3'), { ...ui, isLive: true });
  assert.equal(live.type, 'none');

  const closed = resolveKeyboardShortcut(keyEvent('2'), { ...ui, playerOpen: false });
  assert.equal(closed.type, 'none');
});

test('N requests next episode on open VOD player; live and closed stay none', async () => {
  const { resolveKeyboardShortcut } = await import('../../src/utils/keyboard-shortcuts.js');
  const ui = { playerOpen: true, detailOpen: false, searchOpen: false, isLive: false };

  for (const key of ['n', 'N']) {
    const action = resolveKeyboardShortcut(keyEvent(key), ui);
    assert.equal(action.type, 'next-episode');
    assert.equal(action.preventDefault, true);
  }

  assert.equal(resolveKeyboardShortcut(keyEvent('n'), { ...ui, isLive: true }).type, 'none');
  assert.equal(resolveKeyboardShortcut(keyEvent('N'), { ...ui, playerOpen: false }).type, 'none');
  assert.equal(resolveKeyboardShortcut(keyEvent('n', searchInputTarget()), ui).type, 'none');
});

test('? toggles help only when player is open', async () => {
  const { resolveKeyboardShortcut } = await import('../../src/utils/keyboard-shortcuts.js');
  const ui = { playerOpen: true, detailOpen: false, searchOpen: false, isLive: false };

  const help = resolveKeyboardShortcut(keyEvent('?'), ui);
  assert.equal(help.type, 'toggle-help');
  assert.equal(help.preventDefault, true);

  assert.equal(resolveKeyboardShortcut(keyEvent('?'), { ...ui, playerOpen: false }).type, 'none');
  assert.equal(resolveKeyboardShortcut(keyEvent('?', searchInputTarget()), ui).type, 'none');
});

test('K toggles play/pause and J/L seek ±10 s on the open player; J/L never seek live', async () => {
  const { resolveKeyboardShortcut, SEEK_SECONDS } = await import('../../src/utils/keyboard-shortcuts.js');
  const ui = { playerOpen: true, detailOpen: false, searchOpen: false, isLive: false };

  for (const key of ['k', 'K']) {
    const action = resolveKeyboardShortcut(keyEvent(key), ui);
    assert.equal(action.type, 'toggle-play');
    assert.equal(action.preventDefault, true);
  }
  assert.equal(resolveKeyboardShortcut(keyEvent('k'), { ...ui, playerOpen: false }).type, 'none');
  assert.equal(resolveKeyboardShortcut(keyEvent('k', searchInputTarget()), { ...ui, searchOpen: true }).type, 'none');
  assert.equal(resolveKeyboardShortcut({ ...keyEvent('k'), metaKey: true }, ui).type, 'none');

  const back = resolveKeyboardShortcut(keyEvent('j'), ui);
  assert.equal(back.type, 'seek');
  assert.equal(back.delta, -SEEK_SECONDS);
  const forward = resolveKeyboardShortcut(keyEvent('L'), ui);
  assert.equal(forward.type, 'seek');
  assert.equal(forward.delta, SEEK_SECONDS);
  assert.equal(resolveKeyboardShortcut(keyEvent('j'), { ...ui, isLive: true }).type, 'none');
  assert.equal(resolveKeyboardShortcut(keyEvent('l', searchInputTarget()), { ...ui, searchOpen: true }).type, 'none');
  assert.equal(resolveKeyboardShortcut({ ...keyEvent('l'), ctrlKey: true }, ui).type, 'none');
});

test('app keydown dispatcher wires volume keys, play/pause flash and the search overlay keys', () => {
  const source = fs.readFileSync(MAIN_JS_PATH, 'utf8');
  const handler = extractMethod(source, 'handleAppKeydown');
  assert.ok(handler);
  assert.match(handler, /case 'volume-up':\s*\n\s*case 'volume-down':\s*\n\s*this\.adjustOverlayVolume\(action\.delta\)/);
  assert.match(handler, /handleSearchOverlayKeydown\(event\)/, 'ArrowDown/Up/Enter reach the search overlay while it is on top');
  assert.match(handler, /searchOpen && !playerOpen && !detailOpen && !isEscapeKey/, 'search keys never steal from the player / sheet above, Esc falls through');
  const volume = extractMethod(source, 'adjustOverlayVolume');
  assert.ok(volume, 'adjustOverlayVolume must exist');
  assert.match(volume, /resolveVolumeTarget\(/);
  assert.match(volume, /unmute\(\)/);
  assert.match(volume, /flash\(next === 0 \? 'mute' : 'unmute'\)/);
  const seek = extractMethod(source, 'seekOverlayBy');
  assert.match(seek, /flash\(delta < 0 \? 'back' : 'forward'\)/, 'skip keys / buttons flash the ±10 glyph');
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

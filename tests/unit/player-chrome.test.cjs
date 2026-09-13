const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Task B: Netflix-style player chrome (auto-hide, click toggle, flash,
// spinner, seek tooltip, speed menu, live pill, next-up countdown).

const CSS_PATH = path.resolve(__dirname, '../../src/styles/player-chrome.css');

// ---------------------------------------------------------------------------
// Minimal hand-rolled DOM + timers (no jsdom).
// ---------------------------------------------------------------------------

function matches(el, selector) {
  if (selector.startsWith('.')) return el.classes.has(selector.slice(1));
  if (selector.startsWith('#')) return el.id === selector.slice(1);
  return el.tagName === selector.toUpperCase();
}

function findAll(root, selector, out = []) {
  for (const child of root.children) {
    if (matches(child, selector)) out.push(child);
    findAll(child, selector, out);
  }
  return out;
}

function fakeElement(tag = 'div') {
  const classes = new Set();
  const listeners = new Map();
  const attrs = new Map();
  const el = {
    tagName: String(tag).toUpperCase(),
    id: '',
    children: [],
    parentNode: null,
    style: {},
    textContent: '',
    innerHTML: '',
    hidden: false,
    classes,
    classList: {
      add: (...names) => names.forEach((n) => classes.add(n)),
      remove: (...names) => names.forEach((n) => classes.delete(n)),
      contains: (n) => classes.has(n),
      toggle(name, force) {
        const on = force === undefined ? !classes.has(name) : Boolean(force);
        if (on) classes.add(name); else classes.delete(name);
        return on;
      }
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      const set = listeners.get(type);
      if (set) set.delete(fn);
    },
    listenerCount() {
      let n = 0;
      for (const set of listeners.values()) n += set.size;
      return n;
    },
    dispatch(type, extra = {}) {
      const ev = {
        type,
        target: el,
        currentTarget: el,
        defaultPrevented: false,
        propagationStopped: false,
        immediatePropagationStopped: false,
        preventDefault() { ev.defaultPrevented = true; },
        stopPropagation() { ev.propagationStopped = true; },
        stopImmediatePropagation() { ev.immediatePropagationStopped = true; },
        ...extra
      };
      for (const fn of [...(listeners.get(type) || [])]) fn(ev);
      return ev;
    },
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = el;
      el.children.push(child);
      return child;
    },
    insertBefore(child, ref) {
      if (child.parentNode) child.parentNode.removeChild(child);
      const idx = ref ? el.children.indexOf(ref) : -1;
      child.parentNode = el;
      if (idx === -1) el.children.push(child); else el.children.splice(idx, 0, child);
      return child;
    },
    removeChild(child) {
      const idx = el.children.indexOf(child);
      if (idx !== -1) el.children.splice(idx, 1);
      child.parentNode = null;
      return child;
    },
    remove() {
      if (el.parentNode) el.parentNode.removeChild(el);
    },
    setAttribute(name, value) { attrs.set(name, String(value)); },
    getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null; },
    removeAttribute(name) { attrs.delete(name); },
    contains(node) {
      let cursor = node;
      while (cursor) {
        if (cursor === el) return true;
        cursor = cursor.parentNode;
      }
      return false;
    },
    querySelector(selector) { return findAll(el, selector)[0] || null; },
    querySelectorAll(selector) { return findAll(el, selector); },
    getBoundingClientRect() { return { left: 100, width: 200, top: 0, height: 18 }; },
    focus() { el.focused = true; }
  };
  return el;
}

function fakeTimers() {
  let now = 0;
  let seq = 0;
  const pending = new Map();
  return {
    setTimeout(fn, ms) {
      seq += 1;
      pending.set(seq, { fn, at: now + (Number(ms) || 0) });
      return seq;
    },
    clearTimeout(id) { pending.delete(id); },
    advance(ms) {
      const target = now + ms;
      for (;;) {
        let next = null;
        for (const [id, entry] of pending) {
          if (entry.at <= target && (!next || entry.at < next.entry.at)) next = { id, entry };
        }
        if (!next) break;
        pending.delete(next.id);
        now = next.entry.at;
        next.entry.fn();
      }
      now = target;
    },
    pendingCount() { return pending.size; }
  };
}

function fakeStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(String(key), String(value)),
    removeItem: (key) => data.delete(key),
    data
  };
}

function formatTime(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

async function setup({ storage = fakeStorage(), idleMs = 3000 } = {}) {
  const { createPlayerChrome } = await import('../../src/ui/player-chrome.js');
  const timers = fakeTimers();

  const overlay = fakeElement('div');
  overlay.id = 'video-overlay';
  const closeBtn = fakeElement('button');
  closeBtn.classList.add('video-overlay-close');
  overlay.appendChild(closeBtn);
  const topControls = fakeElement('div');
  topControls.classList.add('video-overlay-controls');
  overlay.appendChild(topControls);

  const player = fakeElement('div');
  player.classList.add('video-overlay-player');
  overlay.appendChild(player);

  const video = fakeElement('video');
  video.paused = false;
  video.ended = false;
  video.duration = 1000;
  video.playbackRate = 1;
  video.volume = 1;
  video.muted = false;
  player.appendChild(video);

  const transport = fakeElement('div');
  transport.id = 'video-transport';
  player.appendChild(transport);
  const progress = fakeElement('div');
  progress.classList.add('video-transport-progress');
  transport.appendChild(progress);
  const seekInput = fakeElement('input');
  seekInput.id = 'video-seek';
  progress.appendChild(seekInput);

  const controlsRow = fakeElement('div');
  controlsRow.classList.add('video-transport-row');
  transport.appendChild(controlsRow);
  const skipBack = fakeElement('button');
  skipBack.id = 'video-skip-back';
  controlsRow.appendChild(skipBack);
  const timeGroup = fakeElement('div');
  timeGroup.classList.add('video-time-group');
  controlsRow.appendChild(timeGroup);
  const fullscreenButton = fakeElement('button');
  fullscreenButton.id = 'video-fullscreen';
  controlsRow.appendChild(fullscreenButton);
  const volumeInput = fakeElement('input');
  volumeInput.id = 'video-volume';
  volumeInput.value = '1';
  controlsRow.appendChild(volumeInput);

  const documentRef = fakeElement('#document');
  documentRef.createElement = (tag) => fakeElement(tag);
  documentRef.createElementNS = (_ns, tag) => fakeElement(tag);

  const calls = { togglePlay: 0, toggleFullscreen: 0, nextEpisode: 0, seekBy: [], seekPercent: [] };
  const chrome = createPlayerChrome({
    overlay,
    video,
    transport,
    seekInput,
    controlsRow,
    fullscreenButton,
    onTogglePlay: () => {
      calls.togglePlay += 1;
      video.paused = !video.paused;
    },
    onToggleFullscreen: () => { calls.toggleFullscreen += 1; },
    onNextEpisode: () => { calls.nextEpisode += 1; },
    onSeekBy: (delta) => { calls.seekBy.push(delta); },
    onSeekPercent: (percent) => { calls.seekPercent.push(percent); },
    formatTime,
    storage,
    idleMs,
    documentRef,
    windowRef: timers
  });

  return {
    chrome, timers, overlay, player, topControls, video, transport, seekInput, controlsRow, timeGroup,
    fullscreenButton, documentRef, storage, calls
  };
}

// ---------------------------------------------------------------------------
// 1. Idle auto-hide
// ---------------------------------------------------------------------------

test('idle: chrome-idle is added after idleMs while playing and cleared by activity', async () => {
  const { overlay, timers } = await setup();
  assert.equal(overlay.classList.contains('chrome-idle'), false);
  timers.advance(2999);
  assert.equal(overlay.classList.contains('chrome-idle'), false);
  timers.advance(1);
  assert.equal(overlay.classList.contains('chrome-idle'), true);

  overlay.dispatch('mousemove');
  assert.equal(overlay.classList.contains('chrome-idle'), false, 'activity wakes the chrome');
  timers.advance(2000);
  overlay.dispatch('keydown', { key: 'ArrowRight' });
  timers.advance(2000);
  assert.equal(overlay.classList.contains('chrome-idle'), false, 'timer restarts on every activity');
  timers.advance(1000);
  assert.equal(overlay.classList.contains('chrome-idle'), true);
});

test('idle: never idles while paused or ended; setPaused controls it explicitly', async () => {
  const { chrome, overlay, video, timers } = await setup();
  video.paused = true;
  timers.advance(10000);
  assert.equal(overlay.classList.contains('chrome-idle'), false, 'paused video keeps controls');

  video.paused = false;
  video.dispatch('play');
  timers.advance(3000);
  assert.equal(overlay.classList.contains('chrome-idle'), true);

  video.paused = true;
  video.dispatch('pause');
  assert.equal(overlay.classList.contains('chrome-idle'), false, 'pause event shows controls');
  timers.advance(10000);
  assert.equal(overlay.classList.contains('chrome-idle'), false);

  video.paused = false;
  video.dispatch('play');
  timers.advance(3000);
  assert.equal(overlay.classList.contains('chrome-idle'), true);
  chrome.setPaused(true);
  assert.equal(overlay.classList.contains('chrome-idle'), false);
  timers.advance(10000);
  assert.equal(overlay.classList.contains('chrome-idle'), false);
  chrome.setPaused(false);
  timers.advance(3000);
  assert.equal(overlay.classList.contains('chrome-idle'), true);

  video.ended = true;
  video.dispatch('ended');
  assert.equal(overlay.classList.contains('chrome-idle'), false);
  timers.advance(10000);
  assert.equal(overlay.classList.contains('chrome-idle'), false, 'ended video keeps controls');
});

test('idle: pointer resting over the transport never idles; wake() restarts the timer', async () => {
  const { chrome, overlay, transport, timers } = await setup();
  transport.dispatch('mouseenter');
  timers.advance(10000);
  assert.equal(overlay.classList.contains('chrome-idle'), false);
  transport.dispatch('mouseleave');
  timers.advance(3000);
  assert.equal(overlay.classList.contains('chrome-idle'), true);

  chrome.wake();
  assert.equal(overlay.classList.contains('chrome-idle'), false);
  timers.advance(3000);
  assert.equal(overlay.classList.contains('chrome-idle'), true);
});

test('idle: pointer resting over the top controls bar never idles either', async () => {
  const { overlay, topControls, timers } = await setup();
  topControls.dispatch('mouseenter');
  timers.advance(10000);
  assert.equal(overlay.classList.contains('chrome-idle'), false, 'hovering the CC bar keeps the chrome');
  topControls.dispatch('mouseleave');
  timers.advance(3000);
  assert.equal(overlay.classList.contains('chrome-idle'), true);
});

test('idle: a touch tap on idle chrome only wakes it; the click it produces does not toggle playback', async () => {
  const { overlay, video, timers, calls } = await setup();
  timers.advance(3000);
  assert.equal(overlay.classList.contains('chrome-idle'), true);

  // Tap → touchstart wakes, then the browser fires the synthesized click on the video.
  overlay.dispatch('touchstart');
  assert.equal(overlay.classList.contains('chrome-idle'), false, 'tap reveals the chrome');
  video.dispatch('click');
  timers.advance(500);
  assert.equal(calls.togglePlay, 0, 'the wake tap must not act');
  assert.equal(calls.toggleFullscreen, 0);

  // Chrome is awake now: the next tap behaves like a normal click.
  overlay.dispatch('touchstart');
  video.dispatch('click');
  timers.advance(250);
  assert.equal(calls.togglePlay, 1, 'tap on visible chrome toggles as usual');
});

test('idle: the touch-wake click suppression expires so a later click still toggles', async () => {
  const { overlay, video, timers, calls } = await setup();
  timers.advance(3000);
  overlay.dispatch('touchstart');
  // No click followed (e.g. the touch became a scroll); the guard must not linger.
  timers.advance(700);
  video.dispatch('click');
  timers.advance(250);
  assert.equal(calls.togglePlay, 1);
});

// ---------------------------------------------------------------------------
// 2/3. Click toggle + flash
// ---------------------------------------------------------------------------

test('click: a single click on the video toggles play after 250 ms and flashes; double click goes fullscreen', async () => {
  const { overlay, video, timers, calls } = await setup();
  video.dispatch('click');
  assert.equal(calls.togglePlay, 0, 'single click is deferred to detect a double click');
  timers.advance(250);
  assert.equal(calls.togglePlay, 1);
  const flash = overlay.querySelector('.player-flash');
  assert.ok(flash, 'flash element is created lazily inside the overlay');
  // Toggle paused the (playing) video → video.paused is now true → glyph 'play'.
  assert.equal(flash.getAttribute('data-kind'), 'play');
  assert.equal(flash.classList.contains('is-animating'), true);
  timers.advance(600);
  assert.equal(flash.classList.contains('is-animating'), false);

  video.dispatch('click');
  timers.advance(100);
  video.dispatch('click');
  assert.equal(calls.toggleFullscreen, 1);
  timers.advance(500);
  assert.equal(calls.togglePlay, 1, 'double click cancels the pending single-click toggle');
});

test('click: clicks whose target is not the video are ignored', async () => {
  const { video, transport, timers, calls } = await setup();
  video.dispatch('click', { target: transport });
  timers.advance(500);
  assert.equal(calls.togglePlay, 0);
});

test('flash: known kinds set data-kind and re-arm the animation; unknown kinds are ignored', async () => {
  const { chrome, overlay, timers } = await setup();
  chrome.flash('forward');
  const flash = overlay.querySelector('.player-flash');
  assert.equal(flash.getAttribute('data-kind'), 'forward');
  assert.match(flash.innerHTML, /10»/);
  chrome.flash('mute');
  assert.equal(flash.getAttribute('data-kind'), 'mute');
  assert.match(flash.innerHTML, /<svg/);
  timers.advance(600);
  assert.equal(flash.classList.contains('is-animating'), false);
  chrome.flash('nope');
  assert.equal(flash.getAttribute('data-kind'), 'mute');
  assert.equal(overlay.querySelectorAll('.player-flash').length, 1, 'one flash element is reused');
});

// ---------------------------------------------------------------------------
// 4. Buffering spinner
// ---------------------------------------------------------------------------

test('spinner: shows 300 ms after waiting if still not playing; hides on playing; setBuffering forces', async () => {
  const { chrome, overlay, video, timers } = await setup();
  video.dispatch('waiting');
  timers.advance(299);
  const early = overlay.querySelector('.player-spinner');
  assert.equal(Boolean(early && early.classList.contains('is-visible')), false);
  timers.advance(1);
  const spinner = overlay.querySelector('.player-spinner');
  assert.ok(spinner);
  assert.equal(spinner.classList.contains('is-visible'), true);
  video.dispatch('playing');
  assert.equal(spinner.classList.contains('is-visible'), false);

  video.dispatch('seeking');
  timers.advance(100);
  video.dispatch('seeked');
  timers.advance(500);
  assert.equal(spinner.classList.contains('is-visible'), false, 'quick recovery never shows the ring');

  chrome.setBuffering(true);
  assert.equal(spinner.classList.contains('is-visible'), true);
  chrome.setBuffering(false);
  assert.equal(spinner.classList.contains('is-visible'), false);
});

test('spinner: stalled also arms the ring and canplay clears it', async () => {
  const { overlay, video, timers } = await setup();
  video.dispatch('stalled');
  timers.advance(300);
  const spinner = overlay.querySelector('.player-spinner');
  assert.ok(spinner);
  assert.equal(spinner.classList.contains('is-visible'), true);
  video.dispatch('canplay');
  assert.equal(spinner.classList.contains('is-visible'), false);
});

// ---------------------------------------------------------------------------
// 5. Seek tooltip
// ---------------------------------------------------------------------------

test('seek tooltip: follows the pointer, clamps to 0–1, hides on mouseleave and is skipped when live', async () => {
  const { chrome, transport, seekInput, video } = await setup();
  seekInput.dispatch('mousemove', { clientX: 150 });
  const tip = transport.querySelector('.video-seek-tooltip');
  assert.ok(tip, 'tooltip is created lazily inside the transport');
  assert.equal(tip.style.left, '25%');
  assert.equal(tip.textContent, '4:10');
  assert.equal(tip.classList.contains('is-visible'), true);

  seekInput.dispatch('mousemove', { clientX: 900 });
  assert.equal(tip.style.left, '100%');
  assert.equal(tip.textContent, '16:40');
  seekInput.dispatch('mousemove', { clientX: -50 });
  assert.equal(tip.style.left, '0%');
  assert.equal(tip.textContent, '0:00');

  video.duration = Infinity;
  seekInput.dispatch('mousemove', { clientX: 200 });
  assert.equal(tip.textContent, '0:00', 'non-finite duration is treated as 0');

  seekInput.dispatch('mouseleave');
  assert.equal(tip.classList.contains('is-visible'), false);

  chrome.setLive(true);
  seekInput.dispatch('mousemove', { clientX: 150 });
  assert.equal(tip.classList.contains('is-visible'), false, 'live mode has no seek tooltip');
});

// ---------------------------------------------------------------------------
// 6. Speed menu
// ---------------------------------------------------------------------------

test('speed: button is inserted before fullscreen, menu selects/persists the rate, stored rate applies on loadedmetadata', async () => {
  const storage = fakeStorage();
  const { controlsRow, fullscreenButton, video, overlay, timers } = await setup({ storage });
  const button = controlsRow.querySelector('#video-speed');
  assert.ok(button, 'speed button exists');
  assert.equal(button.tagName, 'BUTTON');
  assert.equal(button.type, 'button');
  assert.equal(button.classList.contains('video-transport-btn'), true);
  assert.equal(button.classList.contains('video-speed-btn'), true);
  assert.equal(button.getAttribute('aria-haspopup'), 'true');
  assert.equal(button.getAttribute('aria-expanded'), 'false');
  assert.equal(button.getAttribute('title'), 'Playback speed');
  assert.equal(button.textContent, '1×');
  assert.equal(controlsRow.children.indexOf(button), controlsRow.children.indexOf(fullscreenButton) - 2,
    'button (then its menu) sit directly before the fullscreen button');

  const menu = controlsRow.querySelector('.video-speed-menu');
  assert.ok(menu);
  assert.equal(menu.getAttribute('role'), 'menu');
  const items = menu.querySelectorAll('button');
  assert.deepEqual(items.map((i) => i.textContent), ['0.5×', '0.75×', '1×', '1.25×', '1.5×', '2×']);
  assert.ok(items.every((i) => i.getAttribute('role') === 'menuitemradio'));
  assert.equal(items[2].getAttribute('aria-checked'), 'true');

  // Open: menu visible, never idles while open.
  button.dispatch('click');
  assert.equal(menu.classList.contains('is-open'), true);
  assert.equal(menu.hidden, false);
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  timers.advance(10000);
  assert.equal(overlay.classList.contains('chrome-idle'), false, 'open menu keeps the chrome awake');

  // Select 1.5×.
  items[4].dispatch('click');
  assert.equal(video.playbackRate, 1.5);
  assert.equal(button.textContent, '1.5×');
  assert.equal(storage.getItem('iptv_playback_rate'), '1.5');
  assert.equal(items[4].getAttribute('aria-checked'), 'true');
  assert.equal(items[2].getAttribute('aria-checked'), 'false');
  assert.equal(menu.classList.contains('is-open'), false, 'selecting closes the menu');
  assert.equal(button.getAttribute('aria-expanded'), 'false');
  timers.advance(3000);
  assert.equal(overlay.classList.contains('chrome-idle'), true, 'idle resumes after the menu closes');

  // A fresh chrome restores the stored rate.
  const second = await setup({ storage });
  assert.equal(second.controlsRow.querySelector('#video-speed').textContent, '1.5×');
  second.video.playbackRate = 1;
  second.video.dispatch('loadedmetadata');
  assert.equal(second.video.playbackRate, 1.5);
});

test('speed: Esc closes the menu without reaching the overlay; clicking outside closes it too', async () => {
  const { controlsRow, documentRef } = await setup();
  const button = controlsRow.querySelector('#video-speed');
  const menu = controlsRow.querySelector('.video-speed-menu');
  assert.equal(documentRef.listenerCount(), 0, 'no document listeners while the menu is closed');

  button.dispatch('click');
  assert.ok(documentRef.listenerCount() > 0, 'document listeners are attached only while open');
  const esc = documentRef.dispatch('keydown', { key: 'Escape' });
  assert.equal(esc.propagationStopped, true, 'the overlay Esc handler must not also close the player');
  assert.equal(menu.classList.contains('is-open'), false);
  assert.equal(documentRef.listenerCount(), 0);

  button.dispatch('click');
  documentRef.dispatch('click', { target: button });
  assert.equal(menu.classList.contains('is-open'), true, 'clicking the toggle itself does not count as outside');
  documentRef.dispatch('click', { target: menu.querySelector('button') });
  assert.equal(menu.classList.contains('is-open'), true, 'clicks inside the menu are not outside');
  documentRef.dispatch('click', { target: controlsRow });
  assert.equal(menu.classList.contains('is-open'), false);
  assert.equal(documentRef.listenerCount(), 0);
});

test('speed: invalid stored rates are ignored', async () => {
  const { controlsRow, video } = await setup({ storage: fakeStorage({ iptv_playback_rate: '9' }) });
  assert.equal(controlsRow.querySelector('#video-speed').textContent, '1×');
  video.dispatch('loadedmetadata');
  assert.equal(video.playbackRate, 1);
});

test('speed: stored rate is not applied to a live stream; ratechange keeps the label honest', async () => {
  const { chrome, controlsRow, video } = await setup({ storage: fakeStorage({ iptv_playback_rate: '2' }) });
  const button = controlsRow.querySelector('#video-speed');
  chrome.setLive(true);
  video.dispatch('loadedmetadata');
  assert.equal(video.playbackRate, 1, 'live playback stays at 1×');

  chrome.setLive(false);
  video.playbackRate = 1.25;
  video.dispatch('ratechange');
  assert.equal(button.textContent, '1.25×');
  assert.equal(controlsRow.querySelector('.video-speed-menu').querySelectorAll('button')[3].getAttribute('aria-checked'), 'true');
});

test('speed: legacy keyCode 27 (remotes without event.key) also closes the menu', async () => {
  const { controlsRow, documentRef } = await setup();
  const button = controlsRow.querySelector('#video-speed');
  const menu = controlsRow.querySelector('.video-speed-menu');
  button.dispatch('click');
  assert.equal(menu.classList.contains('is-open'), true);
  const esc = documentRef.dispatch('keydown', { keyCode: 27 });
  assert.equal(esc.propagationStopped, true);
  assert.equal(menu.classList.contains('is-open'), false);
});

// ---------------------------------------------------------------------------
// 7. Live
// ---------------------------------------------------------------------------

test('live: setLive toggles is-live and lazily creates the LIVE pill inside the time group', async () => {
  const { chrome, overlay, timeGroup } = await setup();
  assert.equal(overlay.classList.contains('is-live'), false);
  chrome.setLive(true);
  assert.equal(overlay.classList.contains('is-live'), true);
  const pill = timeGroup.querySelector('.player-live-pill');
  assert.ok(pill, 'pill lives inside .video-time-group');
  assert.ok(pill.querySelector('.player-live-dot'));
  assert.equal(pill.querySelector('.player-live-label').textContent, 'LIVE');
  chrome.setLive(false);
  assert.equal(overlay.classList.contains('is-live'), false);
  chrome.setLive(true);
  assert.equal(timeGroup.querySelectorAll('.player-live-pill').length, 1, 'pill is created once');
});

// ---------------------------------------------------------------------------
// 8. Next-up countdown
// ---------------------------------------------------------------------------

test('next-up: counts down every second and fires onNextEpisode at zero', async () => {
  const { chrome, overlay, timers, calls } = await setup();
  chrome.showNextUpCountdown({ title: 'S1 · E2 · The one after', seconds: 3 });
  const card = overlay.querySelector('.player-next-up');
  assert.ok(card);
  assert.equal(card.querySelector('.player-next-up-kicker').textContent, 'Next episode');
  assert.equal(card.querySelector('.player-next-up-title').textContent, 'S1 · E2 · The one after');
  const text = card.querySelector('.player-next-up-text');
  assert.equal(text.textContent, 'Playing in 3…');
  assert.ok(card.querySelector('.player-next-up-play'));
  assert.ok(card.querySelector('.player-next-up-cancel'));
  assert.equal(card.querySelector('.player-next-up-play').textContent, 'Play now');
  assert.equal(card.querySelector('.player-next-up-cancel').textContent, 'Watch credits');

  timers.advance(1000);
  assert.equal(text.textContent, 'Playing in 2…');
  timers.advance(1000);
  assert.equal(text.textContent, 'Playing in 1…');
  assert.equal(calls.nextEpisode, 0);
  timers.advance(1000);
  assert.equal(calls.nextEpisode, 1);
  assert.equal(overlay.querySelector('.player-next-up'), null, 'card is removed when it fires');
  timers.advance(5000);
  assert.equal(calls.nextEpisode, 1, 'fires exactly once');
});

test('next-up: cancel(), the Cancel button and hideNextUpCountdown stop it; Play now fires immediately; one at a time', async () => {
  const { chrome, overlay, timers, calls } = await setup();
  const handle = chrome.showNextUpCountdown({ title: 'A', seconds: 5 });
  timers.advance(1000);
  handle.cancel();
  assert.equal(overlay.querySelector('.player-next-up'), null);
  timers.advance(10000);
  assert.equal(calls.nextEpisode, 0);

  chrome.showNextUpCountdown({ title: 'B', seconds: 5 });
  overlay.querySelector('.player-next-up-cancel').dispatch('click');
  assert.equal(overlay.querySelector('.player-next-up'), null);
  timers.advance(10000);
  assert.equal(calls.nextEpisode, 0);

  chrome.showNextUpCountdown({ title: 'C', seconds: 5 });
  overlay.querySelector('.player-next-up-play').dispatch('click');
  assert.equal(calls.nextEpisode, 1);
  assert.equal(overlay.querySelector('.player-next-up'), null);
  timers.advance(10000);
  assert.equal(calls.nextEpisode, 1);

  chrome.showNextUpCountdown({ title: 'D', seconds: 5 });
  chrome.showNextUpCountdown({ title: 'E', seconds: 5 });
  const cards = overlay.querySelectorAll('.player-next-up');
  assert.equal(cards.length, 1, 'only one card at a time');
  assert.equal(cards[0].querySelector('.player-next-up-title').textContent, 'E');
  chrome.hideNextUpCountdown();
  assert.equal(overlay.querySelector('.player-next-up'), null);
  timers.advance(10000);
  assert.equal(calls.nextEpisode, 1);

  chrome.showNextUpCountdown({ title: 'F' });
  assert.equal(overlay.querySelector('.player-next-up-text').textContent, 'Playing in 10…', 'default is 10 s');
});

test('next-up: seconds 0 is honoured (min 1 s) rather than falling back to 10; non-finite falls back', async () => {
  const { chrome, overlay, timers, calls } = await setup();
  chrome.showNextUpCountdown({ title: 'Zero', seconds: 0 });
  assert.equal(overlay.querySelector('.player-next-up-text').textContent, 'Playing in 1…');
  timers.advance(1000);
  assert.equal(calls.nextEpisode, 1);

  chrome.showNextUpCountdown({ title: 'NaN', seconds: Number.NaN });
  assert.equal(overlay.querySelector('.player-next-up-text').textContent, 'Playing in 10…');
  chrome.hideNextUpCountdown();
});

test('next-up: card is anchored to the player box and only the title is a live region', async () => {
  const { chrome, overlay, player } = await setup();
  chrome.showNextUpCountdown({ title: 'Anchored', seconds: 5 });
  const card = overlay.querySelector('.player-next-up');
  assert.equal(card.parentNode, player, 'card lives inside .video-overlay-player so it tracks the video, not the viewport');
  assert.equal(card.getAttribute('aria-live'), null, 'the ticking countdown must not be announced every second');
  assert.equal(card.querySelector('.player-next-up-title').getAttribute('aria-live'), 'polite');
  chrome.hideNextUpCountdown();
});

// ---------------------------------------------------------------------------
// 10. Volume persist, skip zones, pause card, help (Task 10 QoL)
// ---------------------------------------------------------------------------

test('volume: stored iptv_playback_volume 0.4 is applied on create', async () => {
  const storage = fakeStorage({ iptv_playback_volume: '0.4', iptv_playback_muted: '0' });
  const { video, overlay } = await setup({ storage });
  assert.equal(video.volume, 0.4);
  assert.equal(video.muted, false);
  assert.equal(overlay.querySelector('#video-volume').value, '0.4');
});

test('volume: volumechange writes iptv_playback_volume and iptv_playback_muted', async () => {
  const storage = fakeStorage();
  const { video } = await setup({ storage });
  video.volume = 0.55;
  video.muted = true;
  video.dispatch('volumechange');
  assert.equal(storage.getItem('iptv_playback_volume'), '0.55');
  assert.equal(storage.getItem('iptv_playback_muted'), '1');

  video.volume = 2.5;
  video.muted = false;
  video.dispatch('volumechange');
  assert.equal(storage.getItem('iptv_playback_volume'), '1');
  assert.equal(storage.getItem('iptv_playback_muted'), '0');
});

test('skip: click left third calls onSeekBy(-10) and flashes back', async () => {
  const { overlay, video, timers, calls } = await setup();
  // fake getBoundingClientRect is left 100, width 200 → left third is clientX < ~167
  video.dispatch('click', { clientX: 120 });
  timers.advance(250);
  assert.deepEqual(calls.seekBy, [-10]);
  assert.equal(calls.togglePlay, 0, 'left third must not toggle play');
  const flash = overlay.querySelector('.player-flash');
  assert.ok(flash);
  assert.equal(flash.getAttribute('data-kind'), 'back');
});

test('skip: click center calls onTogglePlay after the double-click timer', async () => {
  const { video, timers, calls } = await setup();
  video.dispatch('click', { clientX: 200 });
  assert.equal(calls.togglePlay, 0);
  assert.deepEqual(calls.seekBy, []);
  timers.advance(250);
  assert.equal(calls.togglePlay, 1);
  assert.deepEqual(calls.seekBy, []);
});

test('skip: click right third calls onSeekBy(10); live mode no-ops skip zones', async () => {
  const { chrome, overlay, video, timers, calls } = await setup();
  video.dispatch('click', { clientX: 280 });
  timers.advance(250);
  assert.deepEqual(calls.seekBy, [10]);
  assert.equal(overlay.querySelector('.player-flash').getAttribute('data-kind'), 'forward');
  assert.equal(calls.togglePlay, 0);

  chrome.setLive(true);
  video.dispatch('click', { clientX: 120 });
  timers.advance(250);
  assert.equal(calls.seekBy.length, 1, 'live left-third must not seek');
});

test('skip: a left/right tap on already-awake chrome skips instead of toggling play', async () => {
  const { overlay, video, timers, calls } = await setup();
  overlay.dispatch('touchstart', { clientX: 120 });
  video.dispatch('click', { clientX: 120 });
  timers.advance(250);
  assert.deepEqual(calls.seekBy, [-10]);
  assert.equal(calls.togglePlay, 0);
});

test('pause card: setTitleCard then setPaused(true) shows the title; play hides it', async () => {
  const { chrome, overlay } = await setup();
  chrome.setTitleCard({ title: 'The Diplomat', subtitle: 'S1 · E3', remaining: '32:10 left' });
  assert.equal(overlay.querySelector('.player-pause-card'), null, 'card is lazy and hidden while playing');

  chrome.setPaused(true);
  const card = overlay.querySelector('.player-pause-card');
  assert.ok(card, 'pause card is created inside the overlay');
  assert.equal(card.classList.contains('is-visible'), true);
  assert.equal(card.querySelector('.player-pause-card-title').textContent, 'The Diplomat');
  assert.equal(card.querySelector('.player-pause-card-subtitle').textContent, 'S1 · E3');
  assert.equal(card.querySelector('.player-pause-card-remaining').textContent, '32:10 left');

  chrome.setPaused(false);
  assert.equal(card.classList.contains('is-visible'), false);
});

test('next-up: cancel button label is Watch credits', async () => {
  const { chrome, overlay } = await setup();
  chrome.showNextUpCountdown({ title: 'E2', seconds: 5 });
  assert.equal(overlay.querySelector('.player-next-up-cancel').textContent, 'Watch credits');
  chrome.hideNextUpCountdown();
});

test('help: toggleHelp adds #player-help; hideHelp and isHelpOpen follow', async () => {
  const { chrome, overlay } = await setup();
  assert.equal(typeof chrome.toggleHelp, 'function');
  assert.equal(typeof chrome.hideHelp, 'function');
  assert.equal(typeof chrome.isHelpOpen, 'function');
  assert.equal(chrome.isHelpOpen(), false);

  chrome.toggleHelp();
  const help = overlay.querySelector('#player-help');
  assert.ok(help, 'toggleHelp adds #player-help');
  assert.equal(help.id, 'player-help');
  assert.equal(chrome.isHelpOpen(), true);
  const listed = help.querySelectorAll('kbd').map((el) => el.textContent).join(' ');
  assert.match(listed, /Space/);
  assert.match(listed, /0–9|0-9/);
  assert.match(listed, /Esc/);

  chrome.hideHelp();
  assert.equal(chrome.isHelpOpen(), false);
});

test('help: Esc on the overlay closes help first', async () => {
  const { chrome, overlay } = await setup();
  chrome.toggleHelp();
  assert.equal(chrome.isHelpOpen(), true);
  const esc = overlay.dispatch('keydown', { key: 'Escape' });
  assert.equal(chrome.isHelpOpen(), false);
  assert.equal(esc.propagationStopped, true);
});

// ---------------------------------------------------------------------------
// 9. destroy()
// ---------------------------------------------------------------------------

test('destroy: removes every listener, timer and created element', async () => {
  const { chrome, overlay, video, transport, seekInput, controlsRow, documentRef, timers, timeGroup } = await setup();
  chrome.flash('play');
  video.dispatch('waiting');
  seekInput.dispatch('mousemove', { clientX: 120 });
  chrome.setLive(true);
  chrome.setLive(false);
  chrome.showNextUpCountdown({ title: 'X', seconds: 9 });
  chrome.setTitleCard({ title: 'Destroyed' });
  chrome.setPaused(true);
  chrome.toggleHelp();
  controlsRow.querySelector('#video-speed').dispatch('click');
  video.dispatch('click');
  assert.ok(timers.pendingCount() > 0);

  chrome.destroy();

  assert.equal(timers.pendingCount(), 0, 'all timers cleared');
  assert.equal(overlay.listenerCount(), 0);
  assert.equal(video.listenerCount(), 0);
  assert.equal(transport.listenerCount(), 0);
  assert.equal(seekInput.listenerCount(), 0);
  assert.equal(documentRef.listenerCount(), 0);
  assert.equal(overlay.querySelector('.player-flash'), null);
  assert.equal(overlay.querySelector('.player-spinner'), null);
  assert.equal(overlay.querySelector('.video-seek-tooltip'), null);
  assert.equal(overlay.querySelector('.player-next-up'), null);
  assert.equal(overlay.querySelector('.player-pause-card'), null);
  assert.equal(overlay.querySelector('#player-help'), null);
  assert.equal(controlsRow.querySelector('#video-speed'), null);
  assert.equal(controlsRow.querySelector('.video-speed-menu'), null);
  assert.equal(timeGroup.querySelector('.player-live-pill'), null);
  assert.equal(overlay.classList.contains('chrome-idle'), false);
});

test('destroy: removes is-live and the public API becomes a no-op on a dead instance', async () => {
  const { chrome, overlay, video, timers, timeGroup, calls } = await setup();
  chrome.setLive(true);
  chrome.destroy();
  assert.equal(overlay.classList.contains('is-live'), false, 'is-live is cleared like chrome-idle');

  chrome.flash('play');
  chrome.setBuffering(true);
  chrome.setLive(true);
  chrome.setPaused(false);
  chrome.wake();
  const handle = chrome.showNextUpCountdown({ title: 'Ghost', seconds: 2 });
  assert.equal(typeof handle.cancel, 'function');
  handle.cancel();

  assert.equal(overlay.querySelector('.player-flash'), null);
  assert.equal(overlay.querySelector('.player-spinner'), null);
  assert.equal(overlay.querySelector('.player-next-up'), null);
  assert.equal(timeGroup.querySelector('.player-live-pill'), null);
  assert.equal(overlay.classList.contains('is-live'), false);
  assert.equal(timers.pendingCount(), 0, 'no timers are created after destroy');
  timers.advance(10000);
  assert.equal(calls.nextEpisode, 0);
  assert.equal(overlay.classList.contains('chrome-idle'), false);
  video.dispatch('play');
  assert.equal(video.listenerCount(), 0);
});

// ---------------------------------------------------------------------------
// CSS contract
// ---------------------------------------------------------------------------

test('css: player-chrome.css hides chrome + cursor when idle and hides seek/skip/speed when live', () => {
  const css = fs.readFileSync(CSS_PATH, 'utf8');
  assert.match(css, /\.video-overlay\.chrome-idle[^{]*\{[^}]*cursor:\s*none/);
  assert.match(css, /\.video-overlay\.chrome-idle \.video-transport/);
  assert.match(css, /\.video-overlay\.chrome-idle \.video-overlay-controls/);
  assert.match(css, /\.video-overlay\.chrome-idle \.video-overlay-close/);
  assert.match(css, /pointer-events:\s*none/);
  assert.match(css, /\.video-overlay\.is-live \.video-transport-progress/);
  assert.match(css, /\.video-overlay\.is-live #video-skip-back/);
  assert.match(css, /\.video-overlay\.is-live #video-skip-forward/);
  assert.match(css, /\.video-overlay\.is-live \.video-speed-btn/);
  assert.match(css, /\.player-live-pill/);
  assert.match(css, /\.player-flash/);
  assert.match(css, /@keyframes player-flash/);
  assert.match(css, /\.player-spinner/);
  assert.match(css, /\.video-seek-tooltip/);
  assert.match(css, /\.video-speed-menu/);
  assert.match(css, /\.player-next-up/);
  assert.match(css, /\.player-pause-card/);
  assert.match(css, /#player-help|\.player-help/);
  assert.match(css, /max-width:\s*420px/);
  assert.doesNotMatch(css, /:has\(/, 'Chrome 56 safe: no :has()');
});

/** Split a stylesheet into { selector, body } rule pairs (no nesting beyond @media). */
function cssRules(css) {
  const rules = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let match;
  while ((match = re.exec(stripped)) !== null) {
    rules.push({ selector: match[1].trim(), body: match[2] });
  }
  return rules;
}

test('css: idle state makes every descendant of the hidden containers non-interactive', () => {
  const css = fs.readFileSync(CSS_PATH, 'utf8');
  // video.css sets pointer-events:auto on .subtitle-btn / .video-next-episode; the
  // descendant selectors must win so invisible controls cannot be clicked or tapped.
  const rule = cssRules(css).find((r) => r.selector.includes('.video-overlay.chrome-idle .video-transport *'));
  assert.ok(rule, 'descendant pointer-events rule exists for .video-transport *');
  assert.match(rule.selector, /\.video-overlay\.chrome-idle \.video-overlay-controls \*/);
  assert.match(rule.body, /pointer-events:\s*none/);
});

test('css: no selector list mixes :hover with :focus-visible (Chrome 56 drops the whole rule)', () => {
  const css = fs.readFileSync(CSS_PATH, 'utf8');
  const offenders = cssRules(css)
    .filter((r) => r.selector.includes(':focus-visible') && r.selector.includes(':hover'))
    .map((r) => r.selector);
  assert.deepEqual(offenders, []);
});

test('css: speed menu reveal uses an animation (a transition cannot run across display:none)', () => {
  const css = fs.readFileSync(CSS_PATH, 'utf8');
  const menuRules = cssRules(css).filter((r) => /^\.video-speed-menu(\.is-open)?$/.test(r.selector));
  assert.ok(menuRules.length >= 2);
  assert.ok(menuRules.every((r) => !/transition:/.test(r.body)), 'no dead transition on the popover');
  assert.match(css, /\.video-speed-menu\.is-open\s*\{[^}]*animation:\s*player-speed-menu-in/);
  assert.match(css, /@keyframes player-speed-menu-in/);
});

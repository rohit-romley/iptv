const test = require('node:test');
const assert = require('node:assert/strict');

// Task C: Netflix-style detail modal contract. No jsdom — a tiny fake DOM
// (createElement / textContent / append / querySelector / events) is enough
// because the module builds its markup with DOM APIs, never innerHTML.

const COMPOUND_RE = /([a-zA-Z][\w-]*)|\.([\w-]+)|#([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]/g;

function parseCompound(text) {
  const out = { tag: null, classes: [], id: null, attrs: [] };
  let match;
  COMPOUND_RE.lastIndex = 0;
  while ((match = COMPOUND_RE.exec(text)) !== null) {
    if (match[1]) out.tag = match[1].toUpperCase();
    else if (match[2]) out.classes.push(match[2]);
    else if (match[3]) out.id = match[3];
    else if (match[4]) out.attrs.push({ name: match[4], value: match[5] });
  }
  return out;
}

function matchesCompound(el, compound) {
  if (compound.tag && el.tagName !== compound.tag) return false;
  if (compound.id && el.getAttribute('id') !== compound.id) return false;
  if (!compound.classes.every((cls) => el.classList.contains(cls))) return false;
  return compound.attrs.every((attr) => {
    if (!el.hasAttribute(attr.name)) return false;
    return attr.value === undefined || el.getAttribute(attr.name) === attr.value;
  });
}

function matchesSelector(el, selector) {
  return String(selector).split(',').some((single) => {
    const parts = single.trim().split(/\s+/).map(parseCompound);
    if (!matchesCompound(el, parts[parts.length - 1])) return false;
    let ancestor = el.parentNode;
    for (let i = parts.length - 2; i >= 0; i -= 1) {
      while (ancestor && !(ancestor instanceof FakeElement && matchesCompound(ancestor, parts[i]))) {
        ancestor = ancestor.parentNode;
      }
      if (!ancestor) return false;
      ancestor = ancestor.parentNode;
    }
    return true;
  });
}

class FakeClassList {
  constructor(el) { this.el = el; this.set = new Set(); }
  add(...names) { names.forEach((n) => this.set.add(n)); this.sync(); }
  remove(...names) { names.forEach((n) => this.set.delete(n)); this.sync(); }
  toggle(name, force) {
    const on = force === undefined ? !this.set.has(name) : !!force;
    if (on) this.set.add(name); else this.set.delete(name);
    this.sync();
    return on;
  }
  contains(name) { return this.set.has(name); }
  sync() { this.el.attributes.class = Array.from(this.set).join(' '); }
}

class FakeElement {
  constructor(doc, tagName) {
    this.ownerDocument = doc;
    this.tagName = String(tagName).toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.attributes = {};
    this.classList = new FakeClassList(this);
    this.listeners = {};
    this.style = {};
    this.hidden = false;
    this.disabled = false;
    this.scrollIntoViewCalls = 0;
    this._text = '';
  }
  get textContent() {
    return this._text + this.children.map((c) => c.textContent).join('');
  }
  set textContent(value) {
    this.children.forEach((c) => { c.parentNode = null; });
    this.children = [];
    this._text = value == null ? '' : String(value);
  }
  get className() { return this.attributes.class || ''; }
  set className(value) {
    this.classList.set = new Set(String(value).split(/\s+/).filter(Boolean));
    this.classList.sync();
  }
  get id() { return this.attributes.id || ''; }
  set id(value) { this.attributes.id = String(value); }
  get firstElementChild() { return this.children[0] || null; }
  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  append(...nodes) { nodes.forEach((n) => this.appendChild(n)); }
  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx !== -1) { this.children.splice(idx, 1); child.parentNode = null; }
    return child;
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  setAttribute(name, value) { this.attributes[name] = String(value); if (name === 'class') this.className = value; }
  getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null; }
  hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name); }
  removeAttribute(name) { delete this.attributes[name]; }
  matches(selector) { return matchesSelector(this, selector); }
  closest(selector) {
    let node = this;
    while (node instanceof FakeElement) {
      if (node.matches(selector)) return node;
      node = node.parentNode;
    }
    return null;
  }
  contains(node) {
    let cur = node;
    while (cur) { if (cur === this) return true; cur = cur.parentNode; }
    return false;
  }
  descendants(out = []) {
    this.children.forEach((c) => { out.push(c); c.descendants(out); });
    return out;
  }
  querySelectorAll(selector) { return this.descendants().filter((el) => el.matches(selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter((f) => f !== fn); }
  dispatchEvent(event) {
    if (!event.target) event.target = this;
    let node = this;
    while (node && !event._stopped) {
      event.currentTarget = node;
      (node.listeners[event.type] || []).slice().forEach((fn) => { if (!event._stoppedNow) fn(event); });
      node = node.parentNode;
    }
    if (!event._stopped) this.ownerDocument.dispatchEvent(event, true);
    return !event.defaultPrevented;
  }
  click() { this.dispatchEvent(makeEvent('click')); }
  focus() { this.ownerDocument.activeElement = this; }
  blur() { if (this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = this.ownerDocument.body; }
  scrollIntoView(options) { this.scrollIntoViewCalls += 1; this.scrollIntoViewOpts = options; }
}

function makeEvent(type, extra = {}) {
  return {
    type,
    defaultPrevented: false,
    _stopped: false,
    _stoppedNow: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this._stopped = true; },
    stopImmediatePropagation() { this._stopped = true; this._stoppedNow = true; },
    ...extra
  };
}

class FakeDocument {
  constructor() {
    this.listeners = {};
    this.body = new FakeElement(this, 'body');
    this.activeElement = this.body;
  }
  createElement(tag) { return new FakeElement(this, tag); }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter((f) => f !== fn); }
  dispatchEvent(event, fromTree = false) {
    if (!fromTree && !event.target) event.target = this.body;
    event.currentTarget = this;
    (this.listeners[event.type] || []).slice().forEach((fn) => { if (!event._stopped || fromTree === false) fn(event); });
    return !event.defaultPrevented;
  }
}

const flush = () => new Promise((resolve) => setImmediate(resolve));
const settle = async (rounds = 6) => { for (let i = 0; i < rounds; i += 1) await flush(); };

const MOVIE = {
  id: '100', name: 'Dune (English) (4K)', description: 'Paul Atreides…', year: '2021',
  category_name: 'ENGLISH | LATEST MOVIES 4K', actors: 'Timothée Chalamet, Zendaya', director: 'Denis Villeneuve',
  screenshot_uri: '/stalker_portal/screenshots/dune.jpg', time: '155'
};
const SERIES = {
  id: '200', name: 'Wentworth (English)', description: 'Prison drama.', year: '2013',
  category_name: 'ENGLISH | SERIES', screenshot_uri: '/stalker_portal/screenshots/w.jpg'
};
const MOVIE_META = {
  found: true, tmdbId: 1, kind: 'movie', title: 'Dune', tagline: 'Beyond fear, destiny awaits.', overview: 'TMDB overview.',
  backdrop: '/api/image?url=https%3A%2F%2Fimage.tmdb.org%2Fbd.jpg', poster: '/api/image?url=poster', genres: ['Sci-Fi', 'Adventure'],
  runtime: 155, year: '2021', certification: 'PG-13', voteAverage: 7.8, cast: [{ name: 'Timothée Chalamet' }, { name: 'Rebecca Ferguson' }],
  director: 'Denis Villeneuve', trailerKey: 'n9xhJrPXop4',
  similar: [
    { id: '301', name: 'Arrival (English)', screenshot_uri: '/s/arrival.jpg', year: '2016', category_id: '1', category_title: 'ENGLISH | LATEST MOVIES', kind: 'movie' },
    { id: '302', name: 'Foundation (English)', screenshot_uri: '/s/foundation.jpg', year: '2021', category_id: '42', category_title: 'ENGLISH | SERIES', kind: 'series' }
  ]
};
const SERIES_META = {
  found: true, tmdbId: 2, kind: 'series', title: 'Wentworth', overview: 'TMDB series overview.', backdrop: '/api/image?url=bd',
  genres: ['Drama', 'Crime'], runtime: 47, year: '2013', certification: 'TV-MA', voteAverage: 8.1, cast: [{ name: 'Danielle Cormack' }],
  creators: ['Lara Radulovich'], numberOfSeasons: 2, trailerKey: null, similar: []
};

function makeHarness(overrides = {}) {
  const doc = new FakeDocument();
  const root = doc.createElement('div');
  root.setAttribute('id', 'detail-overlay');
  root.hidden = true;
  doc.body.appendChild(root);
  const opener = doc.createElement('button');
  doc.body.appendChild(opener);
  opener.focus();

  const calls = [];
  const impl = {
    fetchMeta: async () => null,
    fetchSeasonMeta: async () => null,
    fetchSeasons: async () => { throw new Error('This is not a series'); },
    fetchEpisodes: async () => [],
    isSeriesHint: () => false,
    getMovieProgress: () => null,
    getEpisodeProgress: () => ({}),
    isInMyList: () => false,
    toggleMyList: () => true,
    isWatched: () => false,
    toggleWatched: () => true,
    onPlay: () => undefined,
    onPlayEpisode: () => undefined,
    onOpenTitle: () => undefined,
    onClose: () => undefined,
    showToast: () => undefined,
    ...overrides
  };
  // Every callback (default or override) is recorded as [name, ...args].
  const callbacks = {};
  Object.keys(impl).forEach((name) => {
    callbacks[name] = (...args) => { calls.push([name, ...args]); return impl[name](...args); };
  });
  return { doc, root, opener, calls, callbacks };
}

async function createModal(harness) {
  const { createDetailModal } = await import('../../src/ui/detail-modal.js');
  return createDetailModal({
    root: harness.root,
    documentRef: harness.doc,
    escapeHtml: (s) => String(s),
    imageUrl: (url) => `/api/image?url=${encodeURIComponent(url)}`,
    callbacks: harness.callbacks
  });
}

const callNames = (calls, name) => calls.filter((c) => c[0] === name);

test('open() renders portal data synchronously, locks scroll, focuses the panel and calls fetchMeta', async () => {
  const h = makeHarness();
  const modal = await createModal(h);
  assert.equal(modal.isOpen(), false);

  modal.open(MOVIE);
  assert.equal(modal.isOpen(), true);
  assert.equal(h.root.hidden, false);
  assert.ok(h.doc.body.classList.contains('dm-open'));
  const panel = h.root.querySelector('.dm-panel');
  assert.ok(panel, 'panel rendered');
  assert.equal(panel.getAttribute('role'), 'dialog');
  assert.equal(panel.getAttribute('aria-modal'), 'true');
  assert.equal(panel.getAttribute('aria-labelledby'), 'dm-title');
  assert.equal(h.doc.activeElement, panel, 'panel takes focus');
  assert.ok(h.root.querySelector('.dm-backdrop'));
  assert.ok(h.root.querySelector('.dm-close'));

  assert.equal(h.root.querySelector('#dm-title').textContent, 'Dune', 'language/quality tags stripped');
  assert.equal(h.root.querySelector('.dm-overview').textContent, 'Paul Atreides…');
  const metaItems = h.root.querySelectorAll('.dm-meta .dm-meta-item').map((el) => el.textContent);
  assert.deepEqual(metaItems, ['2021', '2h 35m']);
  const chips = h.root.querySelectorAll('.dm-meta .dm-chip').map((el) => el.textContent);
  assert.deepEqual(chips, ['4K', 'English']);
  const side = h.root.querySelectorAll('.dm-side .dm-side-row').map((row) => (
    [row.querySelector('.dm-side-label').textContent, row.querySelector('.dm-side-value').textContent]
  ));
  assert.deepEqual(side, [
    ['Cast:', 'Timothée Chalamet, Zendaya'],
    ['Director:', 'Denis Villeneuve'],
    ['Category:', 'ENGLISH | LATEST MOVIES 4K']
  ]);
  const hero = h.root.querySelector('.dm-hero-img');
  assert.equal(hero.src, '/api/image?url=%2Fstalker_portal%2Fscreenshots%2Fdune.jpg', 'portal poster proxied');
  assert.ok(hero.classList.contains('is-portrait'));
  assert.equal(h.root.querySelector('.dm-play').textContent, '▶ Play');
  assert.equal(h.root.querySelector('.dm-play').disabled, false, 'movies are playable immediately');
  assert.equal(h.root.querySelector('.dm-list').getAttribute('aria-pressed'), 'false');
  assert.equal(h.root.querySelector('.dm-trailer').hidden, true);
  assert.equal(h.root.querySelector('.dm-episodes').hidden, true);
  assert.equal(h.root.querySelector('.dm-similar').hidden, true);

  const meta = callNames(h.calls, 'fetchMeta');
  assert.equal(meta.length, 1);
  assert.equal(meta[0][1], MOVIE);
  assert.equal(meta[0][2], 'auto');
});

test('TMDB patch applies backdrop, genres, tagline, meta line, cast, trailer and More Like This', async () => {
  const h = makeHarness({ fetchMeta: async () => MOVIE_META, getMovieProgress: () => ({ position: 600, duration: 9300 }) });
  const modal = await createModal(h);
  modal.open(MOVIE);
  await settle();

  const hero = h.root.querySelector('.dm-hero-img');
  assert.equal(hero.src, MOVIE_META.backdrop, 'proxy URLs from /meta are used as-is');
  assert.equal(hero.classList.contains('is-portrait'), false);
  assert.equal(h.root.querySelector('#dm-title').textContent, 'Dune');
  assert.equal(h.root.querySelector('.dm-tagline').textContent, 'Beyond fear, destiny awaits.');
  assert.equal(h.root.querySelector('.dm-overview').textContent, 'TMDB overview.');
  assert.deepEqual(h.root.querySelectorAll('.dm-genre').map((el) => el.textContent), ['Sci-Fi', 'Adventure']);
  assert.deepEqual(
    h.root.querySelectorAll('.dm-meta .dm-meta-item').map((el) => el.textContent),
    ['2021', '2h 35m', '⭐ 7.8', 'PG-13']
  );
  assert.equal(h.root.querySelector('.dm-side-value').textContent, 'Timothée Chalamet, Rebecca Ferguson');
  assert.equal(h.root.querySelector('.dm-trailer').hidden, false);

  const similar = h.root.querySelector('.dm-similar');
  assert.equal(similar.hidden, false);
  const cards = similar.querySelectorAll('.dm-similar-card');
  assert.equal(cards.length, 2);
  assert.equal(cards[0].getAttribute('data-id'), '301');
  assert.equal(cards[0].querySelector('.dm-similar-title').textContent, 'Arrival');
  assert.equal(cards[1].querySelector('.dm-similar-meta').textContent, '2021 · Series');
  assert.equal(cards[0].querySelector('img').src, '/api/image?url=%2Fs%2Farrival.jpg');
  cards[1].click();
  const opened = callNames(h.calls, 'onOpenTitle');
  assert.equal(opened.length, 1);
  assert.equal(opened[0][1].id, '302');

  // Movie progress: Resume label + bar + time left.
  const play = h.root.querySelector('.dm-play');
  assert.equal(play.textContent, '▶ Resume');
  const progress = h.root.querySelector('.dm-progress');
  assert.equal(progress.hidden, false);
  assert.equal(progress.querySelector('.dm-progress-bar span').style.width, '6%');
  assert.equal(progress.querySelector('.dm-progress-left').textContent, '2h 25m left');
  play.click();
  const plays = callNames(h.calls, 'onPlay');
  assert.equal(plays.length, 1);
  assert.equal(plays[0][1], MOVIE);
  assert.deepEqual(plays[0][2], { resume: true });

  // Trailer: youtube-nocookie embed, cleared on close.
  h.root.querySelector('.dm-trailer').click();
  const frame = h.root.querySelector('.dm-trailer-frame');
  assert.equal(frame.hidden, false);
  assert.equal(frame.querySelector('iframe').src, 'https://www.youtube-nocookie.com/embed/n9xhJrPXop4?autoplay=1&rel=0');
  modal.close();
  assert.equal(frame.querySelector('iframe').src, 'about:blank');
  assert.equal(frame.hidden, true);
});

test('D-8: the trailer plays inside .dm-hero, toggles via the button and stops on close / open-other / Escape', async () => {
  const h = makeHarness({ fetchMeta: async () => MOVIE_META });
  const modal = await createModal(h);
  assert.equal(typeof modal.isTrailerPlaying, 'function');
  assert.equal(typeof modal.handleEscape, 'function');
  modal.open(MOVIE);
  await settle();

  const hero = h.root.querySelector('.dm-hero');
  const frame = hero.querySelector('.dm-trailer-frame');
  assert.ok(frame, 'the trailer frame is mounted inside the hero');
  assert.equal(frame.parentNode, hero);
  assert.equal(h.root.querySelector('.dm-body .dm-trailer-frame'), null);
  assert.ok(frame.querySelector('.dm-trailer-scrim'), 'legibility scrim sits above the video');
  const iframe = frame.querySelector('iframe');
  assert.equal(iframe.getAttribute('title'), 'Trailer');
  assert.equal(iframe.getAttribute('allow'), 'autoplay; encrypted-media; fullscreen');
  assert.equal(iframe.getAttribute('referrerpolicy'), 'strict-origin-when-cross-origin');
  assert.equal(hero.classList.contains('is-trailer-playing'), false);
  assert.equal(modal.isTrailerPlaying(), false);

  const button = h.root.querySelector('.dm-trailer');
  assert.equal(button.textContent, '▶︎ Trailer');
  assert.equal(button.getAttribute('aria-pressed'), 'false');

  // Start: iframe src, hero state class, button toggles, panel/overlay scrolled to the top.
  h.root.scrollTop = 640;
  h.root.querySelector('.dm-panel').scrollTop = 320;
  button.click();
  assert.equal(modal.isTrailerPlaying(), true);
  assert.equal(frame.hidden, false);
  assert.equal(iframe.src, 'https://www.youtube-nocookie.com/embed/n9xhJrPXop4?autoplay=1&rel=0');
  assert.ok(hero.classList.contains('is-trailer-playing'));
  assert.equal(button.textContent, '■ Stop trailer');
  assert.equal(button.getAttribute('aria-pressed'), 'true');
  assert.equal(h.root.scrollTop, 0, 'overlay scroller reset');
  assert.equal(h.root.querySelector('.dm-panel').scrollTop, 0, 'panel scroller reset');
  assert.equal(h.root.querySelector('.dm-hero-img').src, MOVIE_META.backdrop, 'backdrop kept for restore');

  // Toggle off via the same button.
  button.click();
  assert.equal(modal.isTrailerPlaying(), false);
  assert.equal(frame.hidden, true);
  assert.equal(iframe.src, 'about:blank');
  assert.equal(hero.classList.contains('is-trailer-playing'), false);
  assert.equal(button.textContent, '▶︎ Trailer');
  assert.equal(button.getAttribute('aria-pressed'), 'false');

  // Escape while playing stops the trailer only; the second Escape closes.
  button.click();
  assert.equal(modal.isTrailerPlaying(), true);
  const escOne = makeEvent('keydown', { key: 'Escape', target: h.root.querySelector('.dm-panel') });
  h.doc.dispatchEvent(escOne);
  assert.equal(escOne._stopped, true, 'consumed before the app handler');
  assert.equal(escOne.defaultPrevented, true);
  assert.equal(modal.isTrailerPlaying(), false);
  assert.equal(modal.isOpen(), true, 'modal stays open');
  assert.equal(h.doc.activeElement, button, 'focus returns to the trailer button');
  assert.equal(callNames(h.calls, 'onClose').length, 0);
  const escTwo = makeEvent('keydown', { key: 'Escape', target: h.root.querySelector('.dm-panel') });
  h.doc.dispatchEvent(escTwo);
  assert.equal(modal.isOpen(), false);
  assert.equal(callNames(h.calls, 'onClose').length, 1);

  // handleEscape() mirrors the key handler for callers that route Escape themselves.
  modal.open(MOVIE);
  await settle();
  h.root.querySelector('.dm-trailer').click();
  assert.equal(modal.handleEscape(), true);
  assert.equal(modal.isTrailerPlaying(), false);
  assert.equal(modal.isOpen(), true);
  assert.equal(modal.handleEscape(), true);
  assert.equal(modal.isOpen(), false);
  assert.equal(modal.handleEscape(), false, 'nothing to consume when closed');

  // Opening another title (More like this) while playing stops the trailer.
  modal.open(MOVIE);
  await settle();
  h.root.querySelector('.dm-trailer').click();
  assert.equal(modal.isTrailerPlaying(), true);
  modal.open(SERIES);
  assert.equal(modal.isTrailerPlaying(), false);
  assert.equal(frame.hidden, true);
  assert.equal(iframe.src, 'about:blank');
  assert.equal(hero.classList.contains('is-trailer-playing'), false);
  assert.equal(h.root.querySelector('.dm-trailer').hidden, true, 'no trailer key yet for the new title');
  assert.equal(h.root.querySelector('.dm-trailer').getAttribute('aria-pressed'), 'false');

  // close() while playing clears the frame too.
  modal.close();
  modal.open(MOVIE);
  await settle();
  h.root.querySelector('.dm-trailer').click();
  modal.close();
  assert.equal(modal.isTrailerPlaying(), false);
  assert.equal(iframe.src, 'about:blank');
  assert.equal(hero.classList.contains('is-trailer-playing'), false);
});

test('D-7: an unresolved item renders a title skeleton, fills it from meta, guards list/watched and names the played item', async () => {
  const UNRESOLVED = { id: '100', name: '', __unresolved: true, type: 'vod' };
  const META = { ...MOVIE_META, backdrop: null, poster: '/api/image?url=poster' };
  let resolveMeta;
  const h = makeHarness({
    fetchMeta: () => new Promise((resolve) => { resolveMeta = resolve; }),
    isInMyList: () => true,
    isWatched: () => true
  });
  const modal = await createModal(h);
  modal.open(UNRESOLVED);

  const title = h.root.querySelector('#dm-title');
  assert.notEqual(title.textContent, '', 'title box keeps its height');
  assert.equal(title.textContent.trim(), '');
  assert.ok(title.classList.contains('is-skeleton'));
  const list = h.root.querySelector('.dm-list');
  const watched = h.root.querySelector('.dm-watched');
  assert.equal(list.disabled, true);
  assert.equal(watched.disabled, true);
  assert.equal(list.getAttribute('title'), 'Loading title…');
  assert.equal(watched.getAttribute('title'), 'Loading title…');
  assert.equal(list.getAttribute('aria-pressed'), 'false', 'no list state claimed while unresolved');
  assert.equal(watched.getAttribute('aria-pressed'), 'false');
  list.click();
  watched.click();
  assert.equal(callNames(h.calls, 'toggleMyList').length, 0);
  assert.equal(callNames(h.calls, 'toggleWatched').length, 0);
  assert.equal(callNames(h.calls, 'showToast').length, 0);
  assert.equal(h.root.querySelector('.dm-hero-img').classList.contains('is-empty'), true, 'no poster yet');

  // Play still works before meta arrives (playback only needs the id).
  const play = h.root.querySelector('.dm-play');
  assert.equal(play.disabled, false);
  play.click();
  let plays = callNames(h.calls, 'onPlay');
  assert.equal(plays.length, 1);
  assert.equal(plays[0][1].id, '100');
  assert.equal(plays[0][1].name, '');

  // Meta arrives: title, hero poster, and the played item carries the TMDB name.
  resolveMeta(META);
  await settle();
  assert.equal(title.textContent, 'Dune');
  assert.equal(title.classList.contains('is-skeleton'), false);
  const hero = h.root.querySelector('.dm-hero-img');
  assert.equal(hero.src, '/api/image?url=poster', 'meta.poster fills the hero when there is no backdrop');
  assert.ok(hero.classList.contains('is-portrait'));
  play.click();
  plays = callNames(h.calls, 'onPlay');
  assert.equal(plays.length, 2);
  assert.equal(plays[1][1].id, '100');
  assert.equal(plays[1][1].name, 'Dune');
  assert.equal(plays[1][1].__unresolved, true, 'other fields pass through untouched');
  assert.equal(list.disabled, true, 'still unresolved: list/watched stay guarded');

  // main.js re-opens with the resolved record: same overlay stays up, guards lift, state reads through.
  const onCloseBefore = callNames(h.calls, 'onClose').length;
  modal.open({ ...MOVIE, id: '100' });
  assert.equal(modal.isOpen(), true);
  assert.equal(h.root.hidden, false);
  assert.equal(callNames(h.calls, 'onClose').length, onCloseBefore, 'no close/reopen flash');
  assert.equal(title.textContent, 'Dune');
  assert.equal(list.disabled, false);
  assert.equal(watched.disabled, false);
  assert.equal(list.getAttribute('aria-pressed'), 'true');
  assert.equal(list.getAttribute('title'), 'Remove from My List');
  assert.equal(watched.getAttribute('title'), 'Mark as unwatched');
  list.click();
  assert.equal(callNames(h.calls, 'toggleMyList').length, 1);
  play.click();
  plays = callNames(h.calls, 'onPlay');
  assert.equal(plays[2][1].name, 'Dune (English) (4K)', 'resolved portal item is passed through as-is');
});

test('D-7: a "Loading…" placeholder name is treated as empty and meta failure falls back to a readable title', async () => {
  const h = makeHarness({ fetchMeta: async () => ({ found: false }) });
  const modal = await createModal(h);
  modal.open({ id: '7', name: 'Loading…', __unresolved: true });
  const title = h.root.querySelector('#dm-title');
  assert.ok(title.classList.contains('is-skeleton'));
  assert.equal(title.textContent.trim(), '');
  await settle();
  assert.equal(title.classList.contains('is-skeleton'), false);
  assert.equal(title.textContent, 'Unknown title');

  // Whitespace-only names count as empty too; a rejected fetch also settles the skeleton.
  const failing = makeHarness({ fetchMeta: async () => { throw new Error('offline'); } });
  const m2 = await createModal(failing);
  const warn = console.warn;
  console.warn = () => {};
  try {
    m2.open({ id: '8', name: '   ' });
    assert.ok(failing.root.querySelector('#dm-title').classList.contains('is-skeleton'));
    await settle();
  } finally {
    console.warn = warn;
  }
  assert.equal(failing.root.querySelector('#dm-title').textContent, 'Unknown title');
  assert.equal(failing.root.querySelector('.dm-list').disabled, false, 'plain empty name without __unresolved is not guarded');
});

test('D-7: series play passes the meta-named item to onPlayEpisode when the portal name is empty', async () => {
  const h = makeHarness({
    fetchMeta: async () => SERIES_META,
    isSeriesHint: () => true,
    fetchSeasons: async () => [{ id: 's1', season_number: 1 }],
    fetchEpisodes: async () => [{ id: 'e1', number: 1, name: 'Episode 1' }]
  });
  const modal = await createModal(h);
  modal.open({ id: '200', name: '', __unresolved: true, category_name: 'ENGLISH | SERIES' });
  await settle();
  assert.equal(h.root.querySelector('#dm-title').textContent, 'Wentworth');
  h.root.querySelector('.dm-play').click();
  const plays = callNames(h.calls, 'onPlayEpisode');
  assert.equal(plays.length, 1);
  assert.equal(plays[0][1].name, 'Wentworth');
  assert.equal(plays[0][3].id, 'e1');
});

test('episode progress sliver: shown whenever the entry is in progress, never thinner than 2%', async () => {
  const h = makeHarness({
    isSeriesHint: () => true,
    fetchSeasons: async () => [{ id: 's1', season_number: 1 }],
    fetchEpisodes: async () => [
      { id: 'e1', number: 1, name: 'Episode 1' },
      { id: 'e2', number: 2, name: 'Episode 2' },
      { id: 'e3', number: 3, name: 'Episode 3' },
      { id: 'e4', number: 4, name: 'Episode 4' }
    ],
    getEpisodeProgress: () => ({
      e1: { position: 12.98, duration: 3276, timestamp: 9, season_number: 1, episode_number: 1 },
      e2: { position: 3, duration: 60, timestamp: 1, season_number: 1, episode_number: 2 },
      e3: { position: 900, duration: 3000, timestamp: 2, season_number: 1, episode_number: 3 },
      e4: { position: 2990, duration: 3000, timestamp: 3, season_number: 1, episode_number: 4 }
    })
  });
  const modal = await createModal(h);
  modal.open(SERIES);
  await settle();
  const rows = h.root.querySelectorAll('.dm-episode');
  const bars = rows.map((row) => row.querySelector('.dm-ep-progress'));
  assert.equal(h.root.querySelector('.dm-play').textContent, '▶ Resume S1:E1');
  assert.equal(bars[0].hidden, false, '13 s in shows a sliver, matching the Resume label');
  assert.equal(bars[0].querySelector('span').style.width, '2%');
  assert.equal(bars[1].hidden, true, 'under the 5 s threshold: not in progress, no bar');
  assert.equal(bars[2].hidden, false);
  assert.equal(bars[2].querySelector('span').style.width, '30%');
  assert.equal(bars[3].hidden, false, 'completed episodes keep their full bar');
  assert.equal(bars[3].querySelector('span').style.width, '100%');
});

test('movie progress bar uses the same 2% minimum as the episode sliver', async () => {
  const h = makeHarness({ getMovieProgress: () => ({ position: 20, duration: 7200 }) });
  const modal = await createModal(h);
  modal.open(MOVIE);
  const progress = h.root.querySelector('.dm-progress');
  assert.equal(progress.hidden, false);
  assert.equal(h.root.querySelector('.dm-play').textContent, '▶ Resume');
  assert.equal(progress.querySelector('.dm-progress-bar span').style.width, '2%');
});

test('TMDB title only replaces the portal title when the first word matches', async () => {
  const h = makeHarness({ fetchMeta: async () => ({ ...MOVIE_META, title: 'Completely Different' }) });
  const modal = await createModal(h);
  modal.open(MOVIE);
  await settle();
  assert.equal(h.root.querySelector('#dm-title').textContent, 'Dune');
});

test('series path: fetchSeasons → fetchEpisodes + fetchSeasonMeta, rows rendered, Play routes to next-up', async () => {
  const seasons = [{ id: 's2', name: 'Season 2', season_number: 2 }, { id: 's1', name: 'Season 1', season_number: 1 }];
  const episodes = {
    s1: [{ id: 'e1', number: 1, name: 'Episode 1. 2013-05-01' }, { id: 'e2', number: 2, name: 'Episode 2' }],
    s2: [{ id: 'e3', number: 1, name: 'Episode 1' }]
  };
  const h = makeHarness({
    fetchMeta: async () => SERIES_META,
    isSeriesHint: () => true,
    fetchSeasons: async () => seasons,
    fetchEpisodes: async (item, season) => episodes[season.id],
    fetchSeasonMeta: async (item, n) => (n === 1
      ? { found: true, seasonNumber: 1, episodes: [{ number: 1, name: 'Pilot', overview: 'Bea arrives.', still: '/api/image?url=still1', runtime: 58 }] }
      : null),
    getEpisodeProgress: () => ({ e1: { position: 2900, duration: 3000, timestamp: 1, season_number: 1, episode_number: 1 }, e2: { position: 900, duration: 3000, timestamp: 2, season_number: 1, episode_number: 2 } })
  });
  const modal = await createModal(h);
  modal.open(SERIES);

  const play = h.root.querySelector('.dm-play');
  assert.equal(play.disabled, true, 'busy until episodes are known');
  assert.equal(play.getAttribute('aria-busy'), 'true');
  assert.equal(play.textContent, '▶ Play');
  assert.equal(callNames(h.calls, 'fetchSeasons').length, 1, 'series hint starts fetchSeasons immediately');
  await settle();

  const section = h.root.querySelector('.dm-episodes');
  assert.equal(section.hidden, false);
  const select = section.querySelector('.dm-season-select');
  assert.deepEqual(select.querySelectorAll('option').map((o) => [o.value, o.textContent]), [['1', 'Season 1'], ['2', 'Season 2']]);
  assert.equal(select.value, '1', 'next-up season selected');
  const seasonMeta = callNames(h.calls, 'fetchSeasonMeta');
  assert.equal(seasonMeta.length, 1);
  assert.equal(seasonMeta[0][2], 1);
  const eps = callNames(h.calls, 'fetchEpisodes');
  assert.equal(eps.length, 1);
  assert.equal(eps[0][2].id, 's1');

  const rows = section.querySelectorAll('.dm-episode');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].getAttribute('data-episode-id'), 'e1');
  assert.equal(rows[0].getAttribute('tabindex'), '0');
  assert.equal(rows[0].querySelector('.dm-ep-num').textContent, '1');
  assert.equal(rows[0].querySelector('.dm-ep-title').textContent, 'Pilot');
  assert.equal(rows[0].querySelector('.dm-ep-runtime').textContent, '58m');
  assert.equal(rows[0].querySelector('.dm-ep-overview').textContent, 'Bea arrives.');
  assert.equal(rows[0].querySelector('.dm-ep-still img').src, '/api/image?url=still1');
  assert.equal(rows[0].querySelector('.dm-ep-progress span').style.width, '97%');
  assert.equal(rows[1].querySelector('.dm-ep-title').textContent, 'Episode 2');
  assert.equal(rows[1].querySelector('.dm-ep-progress span').style.width, '30%');
  assert.equal(rows[1].querySelector('.dm-ep-overview').textContent, '');

  // Play → next-up = S1:E2 in progress.
  assert.equal(play.disabled, false);
  assert.equal(play.hasAttribute('aria-busy'), false);
  assert.equal(play.textContent, '▶ Resume S1:E2');
  play.click();
  let plays = callNames(h.calls, 'onPlayEpisode');
  assert.equal(plays.length, 1);
  assert.equal(plays[0][1], SERIES);
  assert.equal(plays[0][2].id, 's1');
  assert.equal(plays[0][3].id, 'e2');
  assert.deepEqual(plays[0][4], { resume: true });

  // Clicking a completed row replays from the start.
  rows[0].click();
  plays = callNames(h.calls, 'onPlayEpisode');
  assert.equal(plays.length, 2);
  assert.equal(plays[1][3].id, 'e1');
  assert.deepEqual(plays[1][4], { resume: false });

  // Season change loads season 2 (once — cached afterwards).
  select.value = '2';
  select.dispatchEvent(makeEvent('change'));
  await settle();
  assert.equal(callNames(h.calls, 'fetchEpisodes').length, 2);
  assert.equal(callNames(h.calls, 'fetchSeasonMeta')[1][2], 2);
  assert.equal(section.querySelectorAll('.dm-episode').length, 1);
  assert.equal(section.querySelector('.dm-ep-title').textContent, 'Episode 1', 'no TMDB season → portal name');
  select.value = '1';
  select.dispatchEvent(makeEvent('change'));
  await settle();
  assert.equal(callNames(h.calls, 'fetchEpisodes').length, 2, 'season 1 served from the modal cache');
  assert.equal(section.querySelectorAll('.dm-episode')[0].querySelector('.dm-ep-title').textContent, 'Pilot');
});

test('next-up spans seasons: a fully watched season advances to the first unwatched episode of the next one', async () => {
  const seasons = [{ id: 's1', name: 'Season 1', season_number: 1 }, { id: 's2', name: 'Season 2', season_number: 2 }, { id: 's3', name: 'Season 3', season_number: 3 }];
  const episodes = {
    s1: [{ id: 'e1', number: 1, name: 'Episode 1' }, { id: 'e2', number: 2, name: 'Episode 2' }],
    s2: [{ id: 'e3', number: 1, name: 'Episode 1' }, { id: 'e4', number: 2, name: 'Episode 2' }],
    s3: [{ id: 'e5', number: 1, name: 'Episode 1' }]
  };
  const done = (timestamp, season_number, episode_number) => ({ position: 2950, duration: 3000, timestamp, season_number, episode_number });
  const h = makeHarness({
    isSeriesHint: () => true,
    fetchSeasons: async () => seasons,
    fetchEpisodes: async (item, season) => episodes[season.id],
    // Most recent progress is the S1 finale, and S1 is complete.
    getEpisodeProgress: () => ({ e1: done(1, 1, 1), e2: done(2, 1, 2) })
  });
  const modal = await createModal(h);
  modal.open(SERIES);
  await settle();

  const eps = callNames(h.calls, 'fetchEpisodes').map((c) => c[2].id);
  assert.deepEqual(eps, ['s1', 's2'], 'loads the completed season, then the next one — and stops there');
  assert.deepEqual(callNames(h.calls, 'fetchSeasonMeta').map((c) => c[2]), [1, 2]);
  const section = h.root.querySelector('.dm-episodes');
  assert.equal(section.querySelector('.dm-season-select').value, '2', 'the next-up season is selected');
  assert.deepEqual(section.querySelectorAll('.dm-episode').map((row) => row.getAttribute('data-episode-id')), ['e3', 'e4']);

  const play = h.root.querySelector('.dm-play');
  assert.equal(play.disabled, false);
  assert.equal(play.textContent, '▶ Play S2:E1');
  play.click();
  const plays = callNames(h.calls, 'onPlayEpisode');
  assert.equal(plays.length, 1);
  assert.equal(plays[0][2].id, 's2');
  assert.equal(plays[0][3].id, 'e3');
  assert.deepEqual(plays[0][4], { resume: false });

  // Every season complete → chain ends on the last season, Play offers the first episode.
  const all = makeHarness({
    isSeriesHint: () => true,
    fetchSeasons: async () => seasons,
    fetchEpisodes: async (item, season) => episodes[season.id],
    getEpisodeProgress: () => ({ e1: done(1, 1, 1), e2: done(2, 1, 2), e3: done(3, 2, 1), e4: done(4, 2, 2), e5: done(5, 3, 1) })
  });
  const m2 = await createModal(all);
  m2.open(SERIES);
  await settle();
  assert.deepEqual(callNames(all.calls, 'fetchEpisodes').map((c) => c[2].id), ['s3']);
  assert.equal(all.root.querySelector('.dm-play').disabled, false, 'never left busy');
  assert.equal(all.root.querySelector('.dm-play').textContent, '▶ Play S3:E1');
});

test('resume is always a boolean and a series with no episodes never plays as a movie', async () => {
  const h = makeHarness();
  const modal = await createModal(h);
  modal.open(MOVIE);
  h.root.querySelector('.dm-play').click();
  const plays = callNames(h.calls, 'onPlay');
  assert.equal(plays.length, 1);
  assert.deepEqual(plays[0][2], { resume: false }, 'no saved progress → resume:false, not null');

  const rowHarness = makeHarness({
    isSeriesHint: () => true,
    fetchSeasons: async () => [{ id: 's1', season_number: 1 }],
    fetchEpisodes: async () => [{ id: 'e1', number: 1, name: 'Episode 1' }]
  });
  const m2 = await createModal(rowHarness);
  m2.open(SERIES);
  await settle();
  rowHarness.root.querySelector('.dm-episode').click();
  assert.deepEqual(callNames(rowHarness.calls, 'onPlayEpisode')[0][4], { resume: false });

  const empty = makeHarness({
    isSeriesHint: () => true,
    fetchSeasons: async () => [{ id: 's1', season_number: 1 }],
    fetchEpisodes: async () => []
  });
  const m3 = await createModal(empty);
  m3.open(SERIES);
  await settle();
  const play = empty.root.querySelector('.dm-play');
  assert.equal(play.disabled, false);
  play.click();
  assert.equal(callNames(empty.calls, 'onPlay').length, 0, 'series id is never handed to the movie player');
  assert.equal(callNames(empty.calls, 'onPlayEpisode').length, 0);
  const toasts = callNames(empty.calls, 'showToast');
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0][1], 'No episodes found');
});

test('fetchSeasons rejections: string / { error } payloads saying "not a series" stay silent', async () => {
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args);
  try {
    const asString = makeHarness({ isSeriesHint: () => true, fetchSeasons: async () => { throw 'This is not a series'; } });
    const m1 = await createModal(asString);
    m1.open(MOVIE);
    await settle();
    assert.equal(asString.root.querySelector('.dm-episodes').hidden, true);
    assert.equal(asString.root.querySelector('.dm-play').disabled, false);

    const asPayload = makeHarness({ isSeriesHint: () => true, fetchSeasons: async () => { throw { error: 'Item is not a series' }; } });
    const m2 = await createModal(asPayload);
    m2.open(MOVIE);
    await settle();
    assert.equal(asPayload.root.querySelector('.dm-episodes').hidden, true);
  } finally {
    console.warn = originalWarn;
  }
  assert.deepEqual(warnings, []);
});

test('a slow toggle resolving after a newer open() does not touch the new title', async () => {
  let resolveToggle;
  const h = makeHarness({
    toggleMyList: () => new Promise((resolve) => { resolveToggle = resolve; }),
    isInMyList: () => false
  });
  const modal = await createModal(h);
  modal.open(MOVIE);
  h.root.querySelector('.dm-list').click();
  modal.open(SERIES);
  resolveToggle(true);
  await settle();
  const list = h.root.querySelector('.dm-list');
  assert.equal(list.getAttribute('aria-pressed'), 'false', 'Dune being added must not mark Wentworth as listed');
  assert.equal(list.textContent, '+');
});

test('meta patch keeps the portal IMDb rating when TMDB has no vote average', async () => {
  const h = makeHarness({ fetchMeta: async () => ({ ...MOVIE_META, voteAverage: null }) });
  const modal = await createModal(h);
  modal.open({ ...MOVIE, rating_imdb: '8.1' });
  await settle();
  assert.deepEqual(
    h.root.querySelectorAll('.dm-meta .dm-meta-item').map((el) => el.textContent),
    ['2021', '2h 35m', '⭐ 8.1', 'PG-13']
  );
});

test('More Like This posters sit in a 2:3 box (.dm-similar-poster) and the trailer iframe joins the focus trap', async () => {
  const h = makeHarness({ fetchMeta: async () => MOVIE_META });
  const modal = await createModal(h);
  modal.open(MOVIE);
  await settle();
  const card = h.root.querySelector('.dm-similar-card');
  const box = card.querySelector('.dm-similar-poster');
  assert.ok(box, 'poster wrapper box exists');
  assert.equal(box.parentNode, card);
  assert.equal(box.querySelector('img').src, '/api/image?url=%2Fs%2Farrival.jpg');
  assert.deepEqual(card.children.map((c) => c.className), ['dm-similar-poster', 'dm-similar-title', 'dm-similar-meta']);

  // Hidden iframe is not a tab stop; once playing it sits between the action row and More Like This.
  const iframe = h.root.querySelector('.dm-trailer-frame iframe');
  const trailerBtn = h.root.querySelector('.dm-trailer');
  const lastCard = h.root.querySelectorAll('.dm-similar-card').pop();
  lastCard.focus();
  const wrapBefore = makeEvent('keydown', { key: 'Tab', shiftKey: false, target: lastCard });
  h.doc.dispatchEvent(wrapBefore);
  assert.equal(h.doc.activeElement, h.root.querySelector('.dm-close'));
  trailerBtn.click();
  iframe.focus();
  const back = makeEvent('keydown', { key: 'Tab', shiftKey: true, target: iframe });
  h.doc.dispatchEvent(back);
  assert.equal(back.defaultPrevented, false, 'iframe is a real stop: the browser moves focus naturally');
  lastCard.focus();
  const wrap = makeEvent('keydown', { key: 'Tab', shiftKey: false, target: lastCard });
  h.doc.dispatchEvent(wrap);
  assert.equal(wrap.defaultPrevented, true);
  assert.equal(h.doc.activeElement, h.root.querySelector('.dm-close'), 'wrap still lands on the first control while the trailer plays');
  const first = makeEvent('keydown', { key: 'Tab', shiftKey: true, target: h.root.querySelector('.dm-close') });
  h.doc.dispatchEvent(first);
  assert.equal(h.doc.activeElement, lastCard, 'Shift+Tab from the first control wraps to the last (not the iframe)');
});

test('meta.kind === "series" without a category hint still loads seasons; "not a series" falls back to movie quietly', async () => {
  const h = makeHarness({ fetchMeta: async () => SERIES_META, fetchSeasons: async () => [{ id: 's1', season_number: 1 }], fetchEpisodes: async () => [] });
  const modal = await createModal(h);
  modal.open(SERIES);
  assert.equal(callNames(h.calls, 'fetchSeasons').length, 0, 'no hint → wait for meta');
  await settle();
  assert.equal(callNames(h.calls, 'fetchSeasons').length, 1);
  assert.equal(h.root.querySelector('.dm-episodes').hidden, false);
  assert.equal(h.root.querySelector('.dm-episodes-empty').hidden, false, 'empty state shown');
  assert.equal(h.root.querySelector('.dm-play').disabled, false, 'never left busy');

  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args);
  try {
    const movieish = makeHarness({ fetchMeta: async () => ({ ...MOVIE_META, kind: 'series' }) });
    const m2 = await createModal(movieish);
    m2.open(MOVIE);
    await settle();
    assert.equal(movieish.root.querySelector('.dm-episodes').hidden, true);
    const play = movieish.root.querySelector('.dm-play');
    assert.equal(play.disabled, false);
    play.click();
    assert.equal(callNames(movieish.calls, 'onPlay').length, 1);
  } finally {
    console.error = original;
  }
  assert.deepEqual(errors, [], 'expected "This is not a series" is silent');
  modal.close();
});

test('My List and watched toggles update aria-pressed, glyph, title and toast', async () => {
  let inList = false;
  let watched = false;
  const h = makeHarness({
    isInMyList: () => inList,
    toggleMyList: () => { inList = !inList; return inList; },
    isWatched: () => watched,
    toggleWatched: () => { watched = !watched; return watched; }
  });
  const modal = await createModal(h);
  modal.open(MOVIE);
  const list = h.root.querySelector('.dm-list');
  assert.equal(list.textContent, '+');
  assert.equal(list.getAttribute('title'), 'Add to My List');
  list.click();
  assert.equal(list.getAttribute('aria-pressed'), 'true');
  assert.equal(list.textContent, '✓');
  assert.equal(list.getAttribute('title'), 'Remove from My List');
  let toasts = callNames(h.calls, 'showToast');
  assert.deepEqual(toasts[0].slice(1), ['Added to My List', { type: 'success' }]);
  list.click();
  assert.equal(list.getAttribute('aria-pressed'), 'false');
  assert.equal(list.textContent, '+');
  toasts = callNames(h.calls, 'showToast');
  assert.equal(toasts[1][1], 'Removed from My List');

  const watchedBtn = h.root.querySelector('.dm-watched');
  assert.equal(watchedBtn.getAttribute('title'), 'Mark as watched');
  watchedBtn.click();
  assert.equal(watchedBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(watchedBtn.getAttribute('title'), 'Mark as unwatched');
  assert.equal(callNames(h.calls, 'showToast')[2][1], 'Marked as watched');
  watchedBtn.click();
  assert.equal(callNames(h.calls, 'showToast')[3][1], 'Marked as unwatched');

  // refreshListState re-reads the predicates.
  inList = true;
  watched = true;
  modal.refreshListState();
  assert.equal(list.getAttribute('aria-pressed'), 'true');
  assert.equal(watchedBtn.getAttribute('aria-pressed'), 'true');
});

test('close(): via button, backdrop and Escape; restores hidden/focus, unlocks scroll, calls onClose once per open', async () => {
  const h = makeHarness();
  const modal = await createModal(h);
  modal.open(MOVIE);
  h.root.querySelector('.dm-close').click();
  assert.equal(h.root.hidden, true);
  assert.equal(modal.isOpen(), false);
  assert.equal(h.doc.body.classList.contains('dm-open'), false);
  assert.equal(h.doc.activeElement, h.opener, 'focus restored');
  assert.equal(callNames(h.calls, 'onClose').length, 1);
  modal.close();
  assert.equal(callNames(h.calls, 'onClose').length, 1, 'close is idempotent');

  modal.open(MOVIE);
  h.root.querySelector('.dm-backdrop').click();
  assert.equal(h.root.hidden, true);
  assert.equal(callNames(h.calls, 'onClose').length, 2);

  modal.open(MOVIE);
  const esc = makeEvent('keydown', { key: 'Escape', target: h.root.querySelector('.dm-panel') });
  h.doc.dispatchEvent(esc);
  assert.equal(h.root.hidden, true);
  assert.equal(esc._stopped, true, 'Escape does not reach the app handler');
  assert.equal(callNames(h.calls, 'onClose').length, 3);

  // Closed modal ignores keys.
  const stray = makeEvent('keydown', { key: 'Escape' });
  h.doc.dispatchEvent(stray);
  assert.equal(stray._stopped, false);
});

test('focus trap: Tab wraps within the panel in both directions', async () => {
  const h = makeHarness({ fetchMeta: async () => MOVIE_META });
  const modal = await createModal(h);
  modal.open(MOVIE);
  await settle();
  const panel = h.root.querySelector('.dm-panel');
  const closeBtn = h.root.querySelector('.dm-close');
  const last = h.root.querySelectorAll('.dm-similar-card').pop();

  last.focus();
  const tab = makeEvent('keydown', { key: 'Tab', shiftKey: false, target: last });
  h.doc.dispatchEvent(tab);
  assert.equal(tab.defaultPrevented, true);
  assert.equal(h.doc.activeElement, closeBtn, 'Tab on the last control wraps to the first');

  const back = makeEvent('keydown', { key: 'Tab', shiftKey: true, target: closeBtn });
  h.doc.dispatchEvent(back);
  assert.equal(h.doc.activeElement, last, 'Shift+Tab on the first wraps to the last');

  panel.focus();
  const fromPanel = makeEvent('keydown', { key: 'Tab', shiftKey: false, target: panel });
  h.doc.dispatchEvent(fromPanel);
  assert.equal(h.doc.activeElement, closeBtn, 'Tab from the panel itself goes to the first control');
});

test('race safety: a late fetchMeta result is ignored after close() or a newer open()', async () => {
  let resolveFirst;
  let calls = 0;
  const h = makeHarness({
    fetchMeta: () => {
      calls += 1;
      if (calls === 1) return new Promise((resolve) => { resolveFirst = resolve; });
      return Promise.resolve(null);
    }
  });
  const modal = await createModal(h);
  modal.open(MOVIE);
  modal.close();
  resolveFirst(MOVIE_META);
  await settle();
  assert.equal(h.root.querySelector('.dm-similar').hidden, true, 'stale similar ignored after close');
  assert.deepEqual(h.root.querySelectorAll('.dm-genre'), []);

  calls = 0;
  modal.open(MOVIE);
  const firstPanelTitle = h.root.querySelector('#dm-title').textContent;
  assert.equal(firstPanelTitle, 'Dune');
  modal.open(SERIES);
  resolveFirst(MOVIE_META);
  await settle();
  assert.equal(h.root.querySelector('#dm-title').textContent, 'Wentworth');
  assert.deepEqual(h.root.querySelectorAll('.dm-genre'), [], 'stale movie genres never applied to the series');
  assert.equal(h.root.querySelector('.dm-trailer').hidden, true);
});

test('I5: heading and similar titles strip category tails via parseDisplayTitle', async () => {
  const item = { ...MOVIE, name: 'Reacher (Hindi) - HINDI | DUBBED SERIES' };
  const h = makeHarness({
    fetchMeta: async () => ({
      ...MOVIE_META,
      title: 'Reacher',
      similar: [{
        id: '301', name: 'Arrival (English) - ENGLISH | LATEST MOVIES',
        screenshot_uri: '/s/arrival.jpg', year: '2016', kind: 'movie'
      }]
    })
  });
  const modal = await createModal(h);
  modal.open(item);
  assert.equal(h.root.querySelector('#dm-title').textContent, 'Reacher');
  await settle();
  assert.equal(h.root.querySelector('.dm-similar-title').textContent, 'Arrival');
});

test('I5: a long overview shows More, which expands to Less and back', async () => {
  const long = 'Paul Atreides arrives on Arrakis and must survive the political trap set around spice, betrayal, and the desert. '.repeat(3).trim();
  const h = makeHarness();
  const modal = await createModal(h);
  modal.open({ ...MOVIE, description: long });
  const overview = h.root.querySelector('.dm-overview');
  const more = h.root.querySelector('.dm-overview-more');
  assert.ok(more, 'More button exists');
  assert.equal(more.hidden, false);
  assert.equal(more.textContent, 'More');
  assert.equal(overview.textContent, long);
  assert.equal(overview.classList.contains('is-expanded'), false);
  more.click();
  assert.equal(more.textContent, 'Less');
  assert.equal(overview.classList.contains('is-expanded'), true);
  more.click();
  assert.equal(more.textContent, 'More');
  assert.equal(overview.classList.contains('is-expanded'), false);
});

test('I5: next-up in-progress episode is .is-current and scrolled into view', async () => {
  const h = makeHarness({
    isSeriesHint: () => true,
    fetchSeasons: async () => [{ id: 's1', season_number: 1 }],
    fetchEpisodes: async () => [
      { id: 'e1', number: 1, name: 'Episode 1' },
      { id: 'e2', number: 2, name: 'Episode 2' }
    ],
    getEpisodeProgress: () => ({
      e2: { position: 900, duration: 3000, timestamp: 2, season_number: 1, episode_number: 2 }
    })
  });
  const modal = await createModal(h);
  modal.open(SERIES);
  await settle();
  const rows = h.root.querySelectorAll('.dm-episode');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].classList.contains('is-current'), false);
  assert.equal(rows[1].classList.contains('is-current'), true);
  assert.equal(rows[1].scrollIntoViewCalls, 1);
  assert.deepEqual(rows[1].scrollIntoViewOpts, { block: 'nearest' });
});

test('I5: loading episodes renders four .dm-episode.is-skeleton rows', async () => {
  let resolveEpisodes;
  const h = makeHarness({
    isSeriesHint: () => true,
    fetchSeasons: async () => [{ id: 's1', season_number: 1 }],
    fetchEpisodes: () => new Promise((resolve) => { resolveEpisodes = resolve; })
  });
  const modal = await createModal(h);
  modal.open(SERIES);
  await settle();
  const skeletons = h.root.querySelectorAll('.dm-episode.is-skeleton');
  assert.equal(skeletons.length, 4);
  assert.equal(h.root.querySelector('.dm-episodes-empty').hidden, true);
  resolveEpisodes([{ id: 'e1', number: 1, name: 'Episode 1' }]);
  await settle();
  assert.equal(h.root.querySelectorAll('.dm-episode.is-skeleton').length, 0);
  assert.equal(h.root.querySelectorAll('.dm-episode').length, 1);
});

test('errors: rejected callbacks keep their sections hidden and open() never throws', async () => {
  const h = makeHarness({
    fetchMeta: async () => { throw new Error('boom'); },
    isSeriesHint: () => true,
    fetchSeasons: async () => { throw new Error('portal down'); },
    getMovieProgress: () => { throw new Error('storage'); },
    isInMyList: () => { throw new Error('storage'); }
  });
  const modal = await createModal(h);
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args);
  try {
    assert.doesNotThrow(() => modal.open(SERIES));
    await settle();
  } finally {
    console.warn = originalWarn;
  }
  assert.ok(warnings.length >= 2, 'unexpected failures are logged as warnings, not errors');
  assert.equal(h.root.hidden, false);
  assert.equal(h.root.querySelector('.dm-episodes').hidden, true);
  assert.equal(h.root.querySelector('.dm-similar').hidden, true);
  assert.equal(h.root.querySelector('.dm-play').disabled, false, 'Play is re-enabled when seasons fail');
  assert.equal(h.root.querySelector('#dm-title').textContent, 'Wentworth');
  assert.doesNotThrow(() => modal.open(null));
});

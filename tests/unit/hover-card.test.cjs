const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Task 6: Netflix hover-card jaw. Hand-rolled document stub (no jsdom).
// Mirrors tests/unit/toast.test.cjs and tests/unit/nav.test.cjs.

const CSS_PATH = path.join(__dirname, '..', '..', 'src', 'styles', 'hover-card.css');

const SELECTOR_RE = /([a-zA-Z][\w-]*)|\.([\w-]+)|#([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]/g;

function parseSelector(selector) {
  const out = { tag: null, classes: [], id: null, attrs: [] };
  SELECTOR_RE.lastIndex = 0;
  let match;
  while ((match = SELECTOR_RE.exec(String(selector).trim())) !== null) {
    if (match[1]) out.tag = match[1].toUpperCase();
    else if (match[2]) out.classes.push(match[2]);
    else if (match[3]) out.id = match[3];
    else if (match[4]) out.attrs.push({ name: match[4], value: match[5] });
  }
  return out;
}

function matchesSelector(el, selector) {
  const sel = parseSelector(selector);
  if (sel.tag && el.tagName !== sel.tag) return false;
  if (sel.id && el.getAttribute('id') !== sel.id) return false;
  if (!sel.classes.every((cls) => el.classList.contains(cls))) return false;
  return sel.attrs.every((attr) => {
    if (!el.hasAttribute(attr.name)) return false;
    return attr.value === undefined || el.getAttribute(attr.name) === attr.value;
  });
}

function createElementStub(tagName, doc) {
  const classes = new Set();
  const attrs = new Map();
  const listeners = new Map();
  const style = {};
  let hidden = false;
  let text = '';
  const el = {
    tagName: String(tagName).toUpperCase(),
    ownerDocument: doc,
    children: [],
    parentNode: null,
    style,
    rect: { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 },
    classList: {
      add: (...names) => names.forEach((n) => classes.add(n)),
      remove: (...names) => names.forEach((n) => classes.delete(n)),
      contains: (n) => classes.has(n),
      toggle(n, force) {
        const on = force === undefined ? !classes.has(n) : !!force;
        if (on) classes.add(n); else classes.delete(n);
        return on;
      }
    },
    get className() { return [...classes].join(' '); },
    set className(value) {
      classes.clear();
      String(value).split(/\s+/).filter(Boolean).forEach((n) => classes.add(n));
    },
    get id() { return attrs.has('id') ? attrs.get('id') : ''; },
    set id(value) { attrs.set('id', String(value)); },
    get hidden() { return hidden; },
    set hidden(value) {
      hidden = !!value;
      if (hidden) attrs.set('hidden', '');
      else attrs.delete('hidden');
    },
    get textContent() {
      if (el.children.length) return el.children.map((c) => c.textContent).join('');
      return text;
    },
    set textContent(value) {
      el.children.forEach((c) => { c.parentNode = null; });
      el.children = [];
      text = value == null ? '' : String(value);
    },
    get dataset() {
      const out = {};
      for (const [k, v] of attrs) {
        if (k.startsWith('data-')) {
          out[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v;
        }
      }
      return out;
    },
    setAttribute: (k, v) => {
      attrs.set(k, String(v));
      if (k === 'class') el.className = v;
      if (k === 'hidden') hidden = true;
    },
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
    removeAttribute: (k) => {
      attrs.delete(k);
      if (k === 'hidden') hidden = false;
      if (k === 'class') el.className = '';
    },
    hasAttribute: (k) => attrs.has(k),
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = el;
      el.children.push(child);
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
    contains(node) {
      let cur = node;
      while (cur) {
        if (cur === el) return true;
        cur = cur.parentNode;
      }
      return false;
    },
    matches(selector) { return matchesSelector(el, selector); },
    closest(selector) {
      let node = el;
      while (node) {
        if (typeof node.matches === 'function' && node.matches(selector)) return node;
        node = node.parentNode;
      }
      return null;
    },
    descendants(out = []) {
      el.children.forEach((c) => { out.push(c); c.descendants(out); });
      return out;
    },
    querySelector(selector) {
      return el.descendants().find((c) => c.matches(selector)) || null;
    },
    querySelectorAll(selector) {
      return el.descendants().filter((c) => c.matches(selector));
    },
    getBoundingClientRect() {
      const r = el.rect || {};
      const left = r.left || 0;
      const top = r.top || 0;
      const width = r.width || 0;
      const height = r.height || 0;
      return {
        left, top, width, height,
        right: r.right != null ? r.right : left + width,
        bottom: r.bottom != null ? r.bottom : top + height
      };
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      if (!listeners.has(type)) return;
      listeners.set(type, listeners.get(type).filter((f) => f !== fn));
    },
    listenerCount(type) { return (listeners.get(type) || []).length; },
    dispatch(type, event = {}) {
      const ev = {
        type,
        target: el,
        relatedTarget: null,
        defaultPrevented: false,
        _stopped: false,
        preventDefault() { ev.defaultPrevented = true; },
        stopPropagation() { ev._stopped = true; },
        ...event
      };
      for (const fn of [...(listeners.get(type) || [])]) fn(ev);
      return ev;
    },
    find(className) {
      return el.descendants().find((c) => c.classList.contains(className)) || null;
    }
  };
  return el;
}

function createDocumentStub() {
  const doc = { createElement: (tag) => createElementStub(tag, doc) };
  doc.body = doc.createElement('body');
  return doc;
}

function createClock() {
  let time = 0;
  let nextId = 1;
  const timers = new Map();
  return {
    now: () => time,
    setTimeout(fn, ms) {
      const id = nextId;
      nextId += 1;
      timers.set(id, { fn, fireAt: time + Number(ms) });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    tick(ms) {
      time += ms;
      const due = [...timers.entries()]
        .filter(([, t]) => t.fireAt <= time)
        .sort((a, b) => a[1].fireAt - b[1].fireAt);
      for (const [id, t] of due) {
        if (!timers.has(id)) continue;
        timers.delete(id);
        t.fn();
      }
    }
  };
}

function makeCard(doc, {
  id = '100',
  name = 'Dune',
  classes = [],
  alt,
  continueWatching = false,
  removeBtn = false,
  rect = { left: 40, top: 80, width: 122, height: 183 }
} = {}) {
  const card = doc.createElement('div');
  card.className = ['content-card', ...classes].filter(Boolean).join(' ');
  card.setAttribute('data-id', String(id));
  card.rect = rect;
  if (continueWatching) card.setAttribute('data-continue-watching', '');
  if (name != null && name !== false) {
    const title = doc.createElement('div');
    title.className = 'content-card-name';
    title.textContent = name;
    card.appendChild(title);
  }
  if (alt != null) {
    const img = doc.createElement('img');
    img.setAttribute('alt', alt);
    card.appendChild(img);
  }
  if (removeBtn) {
    const btn = doc.createElement('button');
    btn.className = 'content-card-preview-remove';
    card.appendChild(btn);
  }
  return card;
}

async function setup(overrides = {}) {
  const { createHoverCard } = await import('../../src/ui/hover-card.js');
  const clock = createClock();
  const doc = createDocumentStub();
  const container = doc.createElement('div');
  container.className = 'row-track';
  doc.body.appendChild(container);
  const calls = { play: [], list: [], info: [], remove: [] };
  const options = {
    root: doc.body,
    canHover: () => true,
    now: () => clock.now(),
    setTimeoutFn: (fn, ms) => clock.setTimeout(fn, ms),
    clearTimeoutFn: (id) => clock.clearTimeout(id),
    onPlay: (payload) => { calls.play.push(payload); },
    onList: (payload) => { calls.list.push(payload); },
    onInfo: (payload) => { calls.info.push(payload); },
    onRemove: (payload) => { calls.remove.push(payload); },
    ...overrides
  };
  const hc = createHoverCard(options);
  return { doc, container, hc, clock, calls };
}

test('after attach + mouseover, jaw is not visible until delay fires', async () => {
  const { container, hc, clock } = await setup();
  const card = makeCard(container.ownerDocument, { name: 'Dune' });
  container.appendChild(card);
  hc.attach(container);

  assert.equal(hc.isVisible(), false);
  const jaw = hc.getElement();
  assert.ok(jaw, 'jaw node exists after create');
  assert.equal(jaw.getAttribute('id') || jaw.id, 'hover-card');
  assert.equal(jaw.getAttribute('role'), 'dialog');
  assert.equal(jaw.querySelector('video'), null);

  container.dispatch('mouseover', { target: card.querySelector('.content-card-name') });
  clock.tick(399);
  assert.equal(hc.isVisible(), false, 'still hidden 1 ms before the 400 ms delay');
});

test('after delay, jaw is visible with the card title', async () => {
  const { container, hc, clock } = await setup();
  const card = makeCard(container.ownerDocument, { name: 'Dune' });
  container.appendChild(card);
  hc.attach(container);

  container.dispatch('mouseover', { target: card });
  clock.tick(400);
  assert.equal(hc.isVisible(), true);
  const jaw = hc.getElement();
  assert.equal(jaw.classList.contains('is-hidden'), false);
  assert.equal(jaw.hidden, false);
  assert.equal(jaw.find('hover-card-title').textContent, 'Dune');
  assert.ok(jaw.find('hover-card-play'), 'Play button');
  assert.ok(jaw.find('hover-card-list'), 'My List button');
  assert.ok(jaw.find('hover-card-info'), 'More Info button');
  assert.match(jaw.find('hover-card-play').textContent, /Play/);
  assert.equal(jaw.style.position, 'fixed');
  assert.doesNotMatch(String(jaw.style.transform || ''), /scale\(\s*1\.[2-9]/, 'jaw must not add a second zoom on top of the tile hover');
  assert.equal(jaw.querySelector('video'), null, 'never creates a <video>');
  assert.equal(jaw.querySelectorAll('video').length, 0);
});

test('canHover false → never visible', async () => {
  const { container, hc, clock } = await setup({ canHover: () => false });
  const card = makeCard(container.ownerDocument);
  container.appendChild(card);
  hc.attach(container);

  container.dispatch('mouseover', { target: card });
  clock.tick(2000);
  assert.equal(hc.isVisible(), false);
});

test('destroy unbinds listeners, cancels timers, and removes the node', async () => {
  const { container, hc, clock } = await setup();
  const card = makeCard(container.ownerDocument);
  container.appendChild(card);
  hc.attach(container);
  assert.ok(container.listenerCount('mouseover') >= 1);
  assert.ok(container.listenerCount('mouseout') >= 1);

  container.dispatch('mouseover', { target: card });
  hc.destroy();
  assert.equal(container.listenerCount('mouseover'), 0);
  assert.equal(container.listenerCount('mouseout'), 0);
  assert.equal(hc.getElement().parentNode, null, 'jaw removed from root');
  assert.equal(hc.isVisible(), false);

  container.dispatch('mouseover', { target: card });
  clock.tick(400);
  assert.equal(hc.isVisible(), false, 'post-destroy hover cannot show the jaw');
});

test('season, episode, channel and skeleton cards never open the jaw', async () => {
  const { container, hc, clock } = await setup();
  hc.attach(container);
  const ignored = ['is-season', 'is-episode', 'is-channel', 'skeleton'];
  for (const cls of ignored) {
    const card = makeCard(container.ownerDocument, { id: cls, name: cls, classes: [cls] });
    container.appendChild(card);
    container.dispatch('mouseover', { target: card });
    clock.tick(400);
    assert.equal(hc.isVisible(), false, `${cls} must not show a jaw`);
  }
});

test('title falls back to img[alt] when .content-card-name is missing', async () => {
  const { container, hc, clock } = await setup();
  const card = makeCard(container.ownerDocument, { name: false, alt: 'Arrival' });
  container.appendChild(card);
  hc.attach(container);
  container.dispatch('mouseover', { target: card });
  clock.tick(400);
  assert.equal(hc.isVisible(), true);
  assert.equal(hc.getElement().find('hover-card-title').textContent, 'Arrival');
});

test('leaving card+jaw starts a 150 ms hide; moving onto the jaw keeps it open', async () => {
  const { container, hc, clock } = await setup();
  const card = makeCard(container.ownerDocument);
  container.appendChild(card);
  hc.attach(container);
  container.dispatch('mouseover', { target: card });
  clock.tick(400);
  assert.equal(hc.isVisible(), true);

  const jaw = hc.getElement();
  container.dispatch('mouseout', { target: card, relatedTarget: jaw });
  jaw.dispatch('mouseover', { target: jaw, relatedTarget: card });
  clock.tick(200);
  assert.equal(hc.isVisible(), true, 'pointer on the jaw keeps it open');

  jaw.dispatch('mouseout', { target: jaw, relatedTarget: null });
  clock.tick(149);
  assert.equal(hc.isVisible(), true, 'hide waits 150 ms');
  clock.tick(1);
  assert.equal(hc.isVisible(), false);

  container.dispatch('mouseover', { target: card });
  clock.tick(400);
  assert.equal(hc.isVisible(), true);
  container.dispatch('mouseout', { target: card, relatedTarget: null });
  clock.tick(150);
  assert.equal(hc.isVisible(), false);
});

test('Play / List / Info / Remove call through with { id, card } and stop card clicks', async () => {
  const { container, hc, clock, calls } = await setup();
  const card = makeCard(container.ownerDocument, { id: '42', continueWatching: true });
  container.appendChild(card);
  hc.attach(container);
  container.dispatch('mouseover', { target: card });
  clock.tick(400);

  const jaw = hc.getElement();
  const remove = jaw.find('hover-card-remove');
  assert.ok(remove, 'Remove is present for continue-watching cards');
  assert.equal(remove.hidden, false);

  const playEv = jaw.find('hover-card-play').dispatch('click');
  assert.equal(playEv._stopped, true, 'Play must stopPropagation');
  assert.equal(calls.play.length, 1);
  assert.equal(calls.play[0].id, '42');
  assert.equal(calls.play[0].card, card);

  jaw.find('hover-card-list').dispatch('click');
  jaw.find('hover-card-info').dispatch('click');
  remove.dispatch('click');
  assert.equal(calls.list[0].id, '42');
  assert.equal(calls.info[0].card, card);
  assert.equal(calls.remove[0].id, '42');
});

test('Remove is omitted unless the card is continue-watching', async () => {
  const { container, hc, clock } = await setup();
  const plain = makeCard(container.ownerDocument, { id: '1' });
  container.appendChild(plain);
  hc.attach(container);
  container.dispatch('mouseover', { target: plain });
  clock.tick(400);
  const remove = hc.getElement().find('hover-card-remove');
  assert.ok(remove);
  assert.equal(remove.hidden, true);

  hc.hide();
  const cw = makeCard(container.ownerDocument, { id: '2', removeBtn: true });
  container.appendChild(cw);
  container.dispatch('mouseover', { target: cw });
  clock.tick(400);
  assert.equal(hc.getElement().find('hover-card-remove').hidden, false);
});

test('hover-card.css is a Netflix-like dark jaw (hidden by default, z-index 40)', () => {
  const css = fs.readFileSync(CSS_PATH, 'utf8');
  assert.match(css, /#hover-card|\.hover-card/);
  assert.match(css, /z-index:\s*1100/);
  assert.match(css, /border-radius:\s*4px/);
  assert.match(css, /box-shadow:/);
  assert.match(css, /pointer-events:\s*auto/);
  assert.match(css, /\[hidden\]|\.is-hidden/);
  assert.match(css, /border-radius:\s*50%/);
  assert.match(css, /#fff|#ffffff|white/i);
});

test('clicking the jaw art (not a button) fires onInfo so the poster still opens the modal', async () => {
  const { container, hc, clock, calls } = await setup();
  const card = makeCard(container.ownerDocument, { id: '77', name: 'Dune' });
  container.appendChild(card);
  hc.attach(container);
  container.dispatch('mouseover', { target: card });
  clock.tick(400);
  assert.equal(hc.isVisible(), true);

  const jaw = hc.getElement();
  const art = jaw.find('hover-card-art');
  assert.ok(art, 'jaw copies the poster into .hover-card-art');
  // Stub dispatch does not bubble; this is the event the jaw handler sees.
  const ev = jaw.dispatch('click', { target: art });
  assert.equal(ev._stopped, true, 'art click must not also fire the card handler twice');
  assert.equal(calls.info.length, 1);
  assert.equal(calls.info[0].id, '77');
  assert.equal(calls.info[0].card, card);
  assert.equal(calls.play.length, 0);
});

test('wheel on the open jaw or its row hides the jaw so horizontal scroll can pan the row', async () => {
  const { container, hc, clock } = await setup();
  const card = makeCard(container.ownerDocument);
  container.appendChild(card);
  hc.attach(container);
  container.dispatch('mouseover', { target: card });
  clock.tick(400);
  assert.equal(hc.isVisible(), true);

  hc.getElement().dispatch('wheel', { deltaX: 40, deltaY: 0 });
  assert.equal(hc.isVisible(), false, 'wheel on the jaw dismisses it');

  container.dispatch('mouseover', { target: card });
  clock.tick(400);
  assert.equal(hc.isVisible(), true);
  container.dispatch('wheel', { target: card, deltaX: 40, deltaY: 0 });
  assert.equal(hc.isVisible(), false, 'wheel on the row dismisses it');
});

test('jaw does not apply a second scale on top of the tile hover zoom', async () => {
  const { container, hc, clock } = await setup();
  const card = makeCard(container.ownerDocument);
  container.appendChild(card);
  hc.attach(container);
  container.dispatch('mouseover', { target: card });
  clock.tick(400);

  const jaw = hc.getElement();
  const transform = String(jaw.style.transform || '');
  assert.equal(hc.isVisible(), true);
  assert.doesNotMatch(transform, /scale\(\s*1\.[2-9]/);
  assert.doesNotMatch(transform, /scale\(\s*[2-9]/);
  const none = transform === '' || transform === 'none' || /scale\(\s*1(?:\.0+)?\s*\)/.test(transform);
  assert.equal(none, true, `jaw transform should be none/identity, got ${transform}`);

  const css = fs.readFileSync(CSS_PATH, 'utf8');
  const visible = css.match(/#hover-card,\s*\.hover-card\s*\{[^}]+\}/);
  assert.ok(visible);
  assert.doesNotMatch(visible[0], /scale\(\s*1\.[2-9]/, 'CSS jaw must not stack a grow scale');
});

test('jaw art and chrome do not paint over the tile watched badge', () => {
  const css = fs.readFileSync(CSS_PATH, 'utf8');
  const visible = css.match(/#hover-card,\s*\.hover-card\s*\{[^}]+\}/);
  assert.ok(visible, 'visible #hover-card rule exists');
  assert.match(visible[0], /background:\s*transparent/, 'opaque jaw chrome covers the top-right watched check');
  const art = css.match(/\.hover-card-art\s*\{[^}]+\}/);
  assert.ok(art, '.hover-card-art rule exists');
  assert.match(art[0], /opacity:\s*0/, 'duplicate poster must not hide .watched-badge');
  assert.doesNotMatch(art[0], /display:\s*none/, 'art stays in layout so Play / + / ℹ sit under the poster');
  const actions = css.match(/\.hover-card-actions\s*\{[^}]+\}/);
  assert.ok(actions);
  assert.match(actions[0], /#181818|#141414/, 'action bar keeps a dark jaw');
});

test('hover-card.css lets poster clicks and row wheel pass through the jaw art', () => {
  const css = fs.readFileSync(CSS_PATH, 'utf8');
  const visible = css.match(/#hover-card,\s*\.hover-card\s*\{[^}]+\}/);
  assert.ok(visible, 'visible #hover-card rule exists');
  assert.match(visible[0], /pointer-events:\s*none/, 'visible jaw must not steal row wheel / poster clicks');
  const art = css.match(/\.hover-card-art\s*\{[^}]+\}/);
  assert.ok(art, '.hover-card-art rule exists');
  assert.match(art[0], /pointer-events:\s*none/);
  const actions = css.match(/\.hover-card-actions\s*\{[^}]+\}/);
  assert.ok(actions, '.hover-card-actions rule exists');
  assert.match(actions[0], /pointer-events:\s*auto/);
  const btn = css.match(/\.hover-card-btn\s*\{[^}]+\}/);
  assert.ok(btn, '.hover-card-btn rule exists');
  assert.match(btn[0], /pointer-events:\s*auto/);
});

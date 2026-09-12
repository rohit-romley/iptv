const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Task D: scroll-solid nav + Categories dropdown. Hand-rolled DOM stub (no jsdom).

const STYLES = path.join(__dirname, '..', '..', 'src', 'styles');
const readCss = (name) => fs
  .readFileSync(path.join(STYLES, name), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '');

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

let focused = null;

function createElementStub(tagName, doc) {
  const classes = new Set();
  const attrs = new Map();
  const listeners = new Map();
  const style = new Map();
  const el = {
    tagName: String(tagName).toUpperCase(),
    ownerDocument: doc,
    children: [],
    parentNode: null,
    textContent: '',
    hidden: false,
    offsetLeft: 0,
    style: {
      setProperty: (k, v) => style.set(k, v),
      getPropertyValue: (k) => style.get(k) || ''
    },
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
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
    removeAttribute: (k) => attrs.delete(k),
    hasAttribute: (k) => attrs.has(k),
    get dataset() {
      const out = {};
      for (const [k, v] of attrs) {
        if (k.startsWith('data-')) out[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v;
      }
      return out;
    },
    get nextSibling() {
      if (!el.parentNode) return null;
      const siblings = el.parentNode.children;
      return siblings[siblings.indexOf(el) + 1] || null;
    },
    appendChild(child) {
      return el.insertBefore(child, null);
    },
    insertBefore(child, ref) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = el;
      const idx = ref ? el.children.indexOf(ref) : -1;
      if (idx === -1) el.children.push(child); else el.children.splice(idx, 0, child);
      return child;
    },
    removeChild(child) {
      const idx = el.children.indexOf(child);
      if (idx !== -1) el.children.splice(idx, 1);
      child.parentNode = null;
      return child;
    },
    contains(node) {
      if (node === el) return true;
      return el.children.some((c) => c.contains(node));
    },
    focus() { focused = el; },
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
      const ev = { type, target: el, defaultPrevented: false, preventDefault() { ev.defaultPrevented = true; }, ...event };
      for (const fn of [...(listeners.get(type) || [])]) fn(ev);
      return ev;
    },
    /** Depth-first descendants with the class. */
    all(className) {
      const out = [];
      const walk = (node) => {
        for (const c of node.children) {
          if (c.classList.contains(className)) out.push(c);
          walk(c);
        }
      };
      walk(el);
      return out;
    },
    find(className) { return el.all(className)[0] || null; }
  };
  return el;
}

function createDocumentStub() {
  const listeners = new Map();
  const doc = {
    createElement: (tag) => createElementStub(tag, doc),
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
      const ev = { type, defaultPrevented: false, preventDefault() { ev.defaultPrevented = true; }, ...event };
      for (const fn of [...(listeners.get(type) || [])]) fn(ev);
      return ev;
    }
  };
  doc.body = doc.createElement('body');
  return doc;
}

function createWindowStub() {
  const listeners = new Map();
  return {
    scrollY: 0,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      if (!listeners.has(type)) return;
      listeners.set(type, listeners.get(type).filter((f) => f !== fn));
    },
    listenerCount(type) { return (listeners.get(type) || []).length; },
    scrollTo(y) {
      this.scrollY = y;
      for (const fn of [...(listeners.get('scroll') || [])]) fn({ type: 'scroll' });
    }
  };
}

const CATEGORIES = [
  { id: '*', title: 'All' },
  { id: '10', title: 'ENGLISH | LATEST MOVIES 4K UHD' },
  { id: '11', title: 'ENGLISH | SERIES' },
  { id: '20', title: 'HINDI | DUBBED SERIES' },
  { id: '21', title: 'HINDI | LATEST MOVIES' },
  { id: '30', title: 'ADULT | GENERAL' },
  { id: '31', title: 'ENGLISH | CAM' },
  { id: '40', title: 'TAMIL | MOVIES' },
  { id: '41', title: 'KIDS' }
];

/** Anchor + dropdown fixture using the real formatter and predicates. */
async function setup(overrides = {}) {
  const { createCategoriesDropdown } = await import('../../src/ui/nav.js');
  const { formatCategoryRowTitle, isAdultCategory, isCamCategory } = await import('../../src/utils/catalog-filters.js');
  const doc = createDocumentStub();
  const nav = doc.createElement('nav');
  const center = doc.createElement('div');
  const anchor = doc.createElement('button');
  anchor.offsetLeft = 240;
  center.appendChild(anchor);
  nav.appendChild(center);
  doc.body.appendChild(nav);
  const selected = [];
  const dropdown = createCategoriesDropdown({
    anchor,
    categories: CATEGORIES,
    formatTitle: formatCategoryRowTitle,
    isHidden: (cat) => isAdultCategory(cat.title) || isCamCategory(cat.title),
    onSelect: (cat) => selected.push(cat),
    documentRef: doc,
    ...overrides
  });
  const menu = center.find('nav-dropdown');
  return { doc, nav, center, anchor, menu, dropdown, selected };
}

test('initScrollSolidNav toggles is-solid past the threshold and cleans up', async () => {
  const { initScrollSolidNav } = await import('../../src/ui/nav.js');
  const doc = createDocumentStub();
  const nav = doc.createElement('nav');
  const win = createWindowStub();
  win.scrollY = 40;

  const solid = initScrollSolidNav(nav, { windowRef: win, threshold: 10 });
  assert.equal(nav.classList.contains('is-solid'), true, 'initial state is applied immediately');
  assert.equal(win.listenerCount('scroll'), 1);

  win.scrollTo(10);
  assert.equal(nav.classList.contains('is-solid'), false, 'threshold is exclusive');
  win.scrollTo(11);
  assert.equal(nav.classList.contains('is-solid'), true);
  win.scrollTo(0);
  assert.equal(nav.classList.contains('is-solid'), false);

  solid.destroy();
  assert.equal(win.listenerCount('scroll'), 0);
  win.scrollTo(500);
  assert.equal(nav.classList.contains('is-solid'), false);

  // Legacy pageYOffset-only windows still work.
  const legacy = createWindowStub();
  delete legacy.scrollY;
  legacy.pageYOffset = 100;
  const nav2 = doc.createElement('nav');
  initScrollSolidNav(nav2, { windowRef: legacy });
  assert.equal(nav2.classList.contains('is-solid'), true);
});

test('dropdown renders hidden under the anchor with English / Hindi / Other groups, skipping * and hidden categories', async () => {
  const { anchor, center, menu } = await setup();
  assert.ok(menu, 'menu rendered');
  assert.equal(menu.parentNode, center);
  assert.equal(center.children.indexOf(menu), center.children.indexOf(anchor) + 1, 'inserted right after the anchor');
  assert.equal(menu.className, 'nav-dropdown');
  assert.equal(menu.getAttribute('role'), 'menu');
  assert.equal(menu.hidden, true);
  assert.equal(anchor.getAttribute('aria-expanded'), 'false');
  assert.equal(anchor.getAttribute('aria-haspopup'), 'menu');

  const groups = menu.all('nav-dropdown-group');
  assert.deepEqual(groups.map((g) => g.find('nav-dropdown-group-title').textContent), ['English', 'Hindi', 'Other']);
  const labels = (g) => g.all('nav-dropdown-item').map((b) => b.textContent);
  assert.deepEqual(labels(groups[0]), ['Latest Movies 4K UHD', 'Series'], 'language suffix dropped inside its own group');
  assert.deepEqual(labels(groups[1]), ['Dubbed Series', 'Latest Movies']);
  assert.deepEqual(labels(groups[2]), ['Movies · Tamil', 'Kids'], 'Other keeps the language for clarity');

  const items = menu.all('nav-dropdown-item');
  assert.deepEqual(items.map((b) => b.getAttribute('data-category-id')), ['10', '11', '20', '21', '40', '41']);
  for (const item of items) {
    assert.equal(item.getAttribute('role'), 'menuitem');
    assert.equal(item.getAttribute('type'), 'button');
    assert.equal(item.tagName, 'BUTTON');
  }
});

test('open / close / toggle update hidden + aria-expanded and position under the anchor', async () => {
  const { doc, anchor, menu, dropdown } = await setup();
  dropdown.open();
  assert.equal(menu.hidden, false);
  assert.equal(anchor.getAttribute('aria-expanded'), 'true');
  assert.equal(menu.style.getPropertyValue('--nav-dropdown-left'), '240px');
  assert.equal(doc.listenerCount('click'), 1, 'outside-click listener only while open');
  assert.equal(doc.listenerCount('keydown'), 1);

  dropdown.close();
  assert.equal(menu.hidden, true);
  assert.equal(anchor.getAttribute('aria-expanded'), 'false');
  assert.equal(doc.listenerCount('click'), 0);
  assert.equal(doc.listenerCount('keydown'), 0);

  dropdown.toggle();
  assert.equal(menu.hidden, false);
  dropdown.toggle();
  assert.equal(menu.hidden, true);

  // Anchor click toggles.
  anchor.dispatch('click');
  assert.equal(menu.hidden, false);
  anchor.dispatch('click');
  assert.equal(menu.hidden, true);
});

test('selecting an item calls onSelect with the category and closes', async () => {
  const { menu, dropdown, selected } = await setup();
  dropdown.open();
  const item = menu.all('nav-dropdown-item').find((b) => b.getAttribute('data-category-id') === '20');
  item.dispatch('click');
  assert.equal(selected.length, 1);
  assert.equal(selected[0].id, '20');
  assert.equal(selected[0].title, 'HINDI | DUBBED SERIES');
  assert.equal(menu.hidden, true);
});

test('keyboard: ArrowDown/Up move focus with wrap, Home/End jump, Escape closes and refocuses the anchor', async () => {
  const { doc, anchor, menu, dropdown } = await setup();
  const items = menu.all('nav-dropdown-item');

  focused = null;
  anchor.dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(menu.hidden, false, 'ArrowDown on the anchor opens');
  assert.equal(focused, items[0], 'and focuses the first item');

  menu.dispatch('keydown', { key: 'ArrowDown', target: items[0] });
  assert.equal(focused, items[1]);
  menu.dispatch('keydown', { key: 'ArrowUp', target: items[1] });
  assert.equal(focused, items[0]);
  menu.dispatch('keydown', { key: 'ArrowUp', target: items[0] });
  assert.equal(focused, items[items.length - 1], 'wraps to the last item');
  menu.dispatch('keydown', { key: 'ArrowDown', target: items[items.length - 1] });
  assert.equal(focused, items[0], 'wraps to the first item');
  menu.dispatch('keydown', { key: 'End', target: items[0] });
  assert.equal(focused, items[items.length - 1]);
  menu.dispatch('keydown', { key: 'Home', target: focused });
  assert.equal(focused, items[0]);
  const ev = menu.dispatch('keydown', { key: 'ArrowDown', target: items[0] });
  assert.equal(ev.defaultPrevented, true, 'arrow keys do not scroll the page');

  doc.dispatch('keydown', { key: 'Escape' });
  assert.equal(menu.hidden, true);
  assert.equal(focused, anchor);

  dropdown.open();
  assert.equal(menu.hidden, false);
  dropdown.close();
});

test('keyboard from a non-item target: ArrowDown → first, ArrowUp → last; Tab closes the menu (fix round 1)', async () => {
  const { anchor, menu, dropdown } = await setup();
  const items = menu.all('nav-dropdown-item');
  const groupTitle = menu.all('nav-dropdown-group-title')[0];
  dropdown.open();

  focused = null;
  menu.dispatch('keydown', { key: 'ArrowUp', target: groupTitle });
  assert.equal(focused, items[items.length - 1], 'ArrowUp from a non-item lands on the last item');
  menu.dispatch('keydown', { key: 'ArrowDown', target: groupTitle });
  assert.equal(focused, items[0], 'ArrowDown from a non-item lands on the first item');

  const ev = menu.dispatch('keydown', { key: 'Tab', target: items[0] });
  assert.equal(menu.hidden, true, 'Tab closes so focus cannot leave an open menu');
  assert.equal(ev.defaultPrevented, false, 'focus still moves naturally');
  assert.equal(anchor.getAttribute('aria-expanded'), 'false');
});

test('click outside closes; clicks inside the menu or on the anchor do not', async () => {
  const { doc, anchor, menu, dropdown } = await setup();
  dropdown.open();
  doc.dispatch('click', { target: menu.all('nav-dropdown-group-title')[0] });
  assert.equal(menu.hidden, false, 'inside click keeps it open');
  doc.dispatch('click', { target: anchor });
  assert.equal(menu.hidden, false, 'anchor click is handled by the anchor toggle, not the outside handler');
  doc.dispatch('click', { target: doc.body });
  assert.equal(menu.hidden, true);
});

test('setCategories re-renders the groups; destroy removes the menu and listeners', async () => {
  const { doc, anchor, center, menu, dropdown } = await setup();
  dropdown.open();
  dropdown.setCategories([
    { id: '99', title: 'HINDI | KIDS COLLECTION' },
    { id: '*', title: 'All' }
  ]);
  const groups = menu.all('nav-dropdown-group');
  assert.deepEqual(groups.map((g) => g.find('nav-dropdown-group-title').textContent), ['Hindi']);
  assert.deepEqual(menu.all('nav-dropdown-item').map((b) => b.textContent), ['Kids Collection']);
  assert.equal(menu.hidden, false, 'stays open across a refresh');

  dropdown.setCategories([]);
  assert.equal(menu.all('nav-dropdown-item').length, 0);
  assert.ok(menu.find('nav-dropdown-empty'), 'empty state is announced');
  assert.equal(menu.find('nav-dropdown-empty').textContent, 'No categories yet');

  dropdown.destroy();
  assert.equal(menu.parentNode, null);
  assert.equal(center.children.includes(menu), false);
  assert.equal(doc.listenerCount('click'), 0);
  assert.equal(doc.listenerCount('keydown'), 0);
  assert.equal(anchor.listenerCount('click'), 0);
  assert.equal(anchor.listenerCount('keydown'), 0);
  assert.equal(anchor.getAttribute('aria-expanded'), null);
});

test('formatTitle / isHidden are optional; raw titles are used and nothing is hidden', async () => {
  const { menu } = await setup({ formatTitle: undefined, isHidden: undefined, categories: [{ id: '1', title: 'ENGLISH | SERIES' }, { id: '2', title: 'ADULT | GENERAL' }] });
  assert.deepEqual(menu.all('nav-dropdown-item').map((b) => b.textContent), ['ENGLISH | SERIES', 'ADULT | GENERAL']);
  assert.deepEqual(menu.all('nav-dropdown-group').map((g) => g.find('nav-dropdown-group-title').textContent), ['English', 'Other']);
});

test('nav.css: transparent gradient by default, #141414 when solid, dropdown panel styles', () => {
  const css = readCss('nav.css');
  const nav = ruleBodies(css, '.top-nav');
  assert.ok(has(nav, 'background-image: linear-gradient(180deg, rgba(0, 0, 0, 0.7) 10%, rgba(0, 0, 0, 0))'));
  assert.ok(has(nav, 'background-color: transparent'));
  assert.ok(has(nav, 'transition: background-color 0.3s ease'));
  assert.ok(has(ruleBodies(css, '.top-nav.is-solid'), 'background-color: #141414'));
  const menu = ruleBodies(css, '.nav-dropdown');
  assert.ok(has(menu, 'position: absolute'));
  assert.ok(has(menu, 'top: 100%'));
  assert.ok(has(menu, 'background: rgba(20, 20, 20, 0.95)'));
  assert.ok(has(menu, 'border-top: 2px solid #555'));
  assert.ok(has(menu, 'left: var(--nav-dropdown-left, 0px)'));
  assert.ok(has(ruleBodies(css, '.nav-dropdown[hidden]'), 'display: none'));
  assert.ok(has(ruleBodies(css, '.nav-dropdown-item'), 'font-size: 13px'));
  assert.ok(css.includes('@media (max-width: 768px)'));
  assert.equal(css.includes(':has('), false, 'Chrome 56 safe');
});

test('toast.css: bottom-centre pills by default, bottom-right from 768px, 200 ms motion, coloured left borders', () => {
  const css = readCss('toast.css');
  const stack = ruleBodies(css, '.toast-stack');
  assert.ok(has(stack, 'position: fixed'));
  assert.ok(has(stack, 'align-items: center'));
  assert.ok(has(stack, 'z-index: 3000'), 'above the 2000-series player overlay');
  assert.ok(css.includes('@media (min-width: 768px)'));
  const toast = ruleBodies(css, '.toast');
  assert.ok(has(toast, 'background: rgba(20, 20, 20, 0.95)'));
  assert.ok(has(toast, 'border-left: 4px solid'));
  assert.ok(has(toast, 'animation: toast-in 0.2s ease both'));
  assert.ok(has(ruleBodies(css, '.toast.is-leaving'), 'animation: toast-out 0.2s ease both'));
  assert.ok(has(ruleBodies(css, '.toast-error'), 'border-left-color: var(--accent)'));
  assert.ok(has(ruleBodies(css, '.toast-success'), 'border-left-color: var(--success)'));
  assert.ok(css.includes('@keyframes toast-in'));
  assert.ok(css.includes('@keyframes toast-out'));
  // Chrome 56 (TVIP) has no flex `gap`: spacing must come from margins.
  assert.equal(/\bgap:/.test(css), false, 'no flex gap in toast.css');
  assert.ok(has(ruleBodies(css, '.toast + .toast'), 'margin-top: 8px'));
  assert.ok(has(ruleBodies(css, '.toast > * + *'), 'margin-left: 12px'));
});

test('nav.css: no flex gap (Chrome 56 safe)', () => {
  const css = readCss('nav.css');
  assert.equal(/\bgap:/.test(css), false);
});

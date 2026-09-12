const test = require('node:test');
const assert = require('node:assert/strict');

// Task D: toast stack. Hand-rolled document stub (no jsdom).

function createElementStub(tagName) {
  const classes = new Set();
  const attrs = new Map();
  const listeners = new Map();
  const el = {
    tagName: String(tagName).toUpperCase(),
    children: [],
    parentNode: null,
    textContent: '',
    hidden: false,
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
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      if (!listeners.has(type)) return;
      listeners.set(type, listeners.get(type).filter((f) => f !== fn));
    },
    dispatch(type, event = {}) {
      for (const fn of [...(listeners.get(type) || [])]) fn({ type, target: el, ...event });
    },
    find(className) {
      return el.children.find((c) => c.classList.contains(className)) || null;
    }
  };
  return el;
}

function createDocumentStub() {
  const body = createElementStub('body');
  return { body, createElement: createElementStub };
}

const toasts = (doc) => {
  const stack = doc.body.find('toast-stack');
  return stack ? stack.children : [];
};

test('showToast lazily creates one aria-live stack and renders the brief markup', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { showToast, dismissAllToasts } = await import('../../src/ui/toast.js');
  const doc = createDocumentStub();

  const handle = showToast('Added to My List', { type: 'success', documentRef: doc });
  const stack = doc.body.find('toast-stack');
  assert.ok(stack, 'stack appended to body');
  assert.equal(stack.getAttribute('role'), 'region');
  assert.equal(stack.getAttribute('aria-live'), 'polite');
  assert.equal(stack.getAttribute('aria-label'), 'Notifications');

  assert.equal(stack.children.length, 1);
  const toast = stack.children[0];
  assert.equal(toast.className, 'toast toast-success');
  assert.equal(toast.getAttribute('role'), 'status');
  assert.equal(toast.find('toast-msg').textContent, 'Added to My List');
  assert.equal(toast.find('toast-action'), null, 'no action button without an action');
  const close = toast.find('toast-close');
  assert.equal(close.getAttribute('aria-label'), 'Dismiss');
  assert.equal(close.textContent, '✕');
  assert.equal(close.getAttribute('type'), 'button');

  showToast('Second', { documentRef: doc });
  assert.equal(doc.body.children.length, 1, 'stack is reused');
  assert.equal(stack.children.length, 2);
  assert.equal(stack.children[1].className, 'toast toast-info', 'default type is info');
  assert.equal(typeof handle.dismiss, 'function');

  dismissAllToasts();
  t.mock.timers.tick(1000);
  assert.equal(stack.children.length, 0);
});

test('auto-dismiss after duration, exit animation removes the node 200 ms later', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { showToast } = await import('../../src/ui/toast.js');
  const doc = createDocumentStub();

  showToast('Bye', { duration: 1000, documentRef: doc });
  const [toast] = toasts(doc);
  t.mock.timers.tick(999);
  assert.equal(toast.classList.contains('is-leaving'), false);
  t.mock.timers.tick(1);
  assert.equal(toast.classList.contains('is-leaving'), true, 'leaving class starts the fade');
  assert.equal(toasts(doc).length, 1, 'node stays for the exit animation');
  t.mock.timers.tick(200);
  assert.equal(toasts(doc).length, 0);
});

test('duration 0 / Infinity keeps the toast until dismissed; dismiss is idempotent', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { showToast } = await import('../../src/ui/toast.js');
  const doc = createDocumentStub();

  const sticky = showToast('Sticky', { duration: 0, documentRef: doc });
  showToast('Forever', { duration: Infinity, documentRef: doc });
  t.mock.timers.tick(60_000);
  assert.equal(toasts(doc).length, 2);

  sticky.dismiss();
  sticky.dismiss();
  t.mock.timers.tick(200);
  assert.equal(toasts(doc).length, 1);
  assert.equal(toasts(doc)[0].find('toast-msg').textContent, 'Forever');

  // Close button dismisses.
  toasts(doc)[0].find('toast-close').dispatch('click');
  t.mock.timers.tick(200);
  assert.equal(toasts(doc).length, 0);
});

test('max 3 visible: the oldest is dismissed when a fourth arrives', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { showToast } = await import('../../src/ui/toast.js');
  const doc = createDocumentStub();

  showToast('One', { documentRef: doc });
  showToast('Two', { documentRef: doc });
  showToast('Three', { documentRef: doc });
  showToast('Four', { documentRef: doc });
  const visible = toasts(doc).filter((el) => !el.classList.contains('is-leaving'));
  assert.deepEqual(visible.map((el) => el.find('toast-msg').textContent), ['Two', 'Three', 'Four']);
  assert.equal(toasts(doc)[0].classList.contains('is-leaving'), true);
  t.mock.timers.tick(200);
  assert.deepEqual(toasts(doc).map((el) => el.find('toast-msg').textContent), ['Two', 'Three', 'Four']);
});

test('action button runs onClick then dismisses the toast', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { showToast } = await import('../../src/ui/toast.js');
  const doc = createDocumentStub();
  let clicks = 0;

  showToast('Removed from Continue Watching', {
    type: 'info',
    action: { label: 'Undo', onClick: () => { clicks += 1; } },
    documentRef: doc
  });
  const [toast] = toasts(doc);
  const action = toast.find('toast-action');
  assert.ok(action);
  assert.equal(action.textContent, 'Undo');
  assert.equal(action.getAttribute('type'), 'button');
  // Order: msg, action, close.
  assert.deepEqual(toast.children.map((c) => c.className), ['toast-msg', 'toast-action', 'toast-close']);

  action.dispatch('click');
  assert.equal(clicks, 1);
  assert.equal(toast.classList.contains('is-leaving'), true);
  t.mock.timers.tick(200);
  assert.equal(toasts(doc).length, 0);
});

test('a throwing action.onClick still dismisses the toast (fix round 1)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { showToast } = await import('../../src/ui/toast.js');
  const doc = createDocumentStub();

  showToast('Undo me', {
    duration: 0,
    action: { label: 'Undo', onClick: () => { throw new Error('undo failed'); } },
    documentRef: doc
  });
  const [toast] = toasts(doc);
  assert.throws(() => toast.find('toast-action').dispatch('click'), /undo failed/, 'the error still surfaces to the caller');
  assert.equal(toast.classList.contains('is-leaving'), true, 'toast is not left sticky');
  t.mock.timers.tick(200);
  assert.equal(toasts(doc).length, 0);
});

test('unknown type falls back to info; message is set as text (never HTML)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { showToast } = await import('../../src/ui/toast.js');
  const doc = createDocumentStub();
  showToast('<b>x</b>', { type: 'weird', documentRef: doc });
  const [toast] = toasts(doc);
  assert.equal(toast.className, 'toast toast-info');
  assert.equal(toast.find('toast-msg').textContent, '<b>x</b>');
  assert.equal(toast.innerHTML, undefined, 'implementation must not rely on innerHTML');
});

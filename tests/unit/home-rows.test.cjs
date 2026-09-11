const test = require('node:test');
const assert = require('node:assert/strict');

// Task G fix round 1: the Home row reconciler is pure and importable.

function installBrowserStubs() {
  if (!global.localStorage) {
    const data = new Map();
    global.localStorage = {
      getItem: (key) => (data.has(key) ? data.get(key) : null),
      setItem: (key, value) => data.set(String(key), String(value)),
      removeItem: (key) => data.delete(key),
      clear: () => data.clear()
    };
  }
  if (!global.window) {
    global.window = {
      location: { protocol: 'http:', origin: 'http://127.0.0.1', href: 'http://127.0.0.1/', pathname: '/', search: '' },
      addEventListener() {}
    };
  }
  if (!global.document) {
    global.document = { addEventListener() {}, createElement() { return { canPlayType() { return ''; } }; } };
  }
  if (!global.navigator) {
    global.navigator = { userAgent: 'Mozilla/5.0 (Macintosh) Chrome/128' };
  }
}

function group(id, ids, extra = {}) {
  return { id, title: id.toUpperCase(), items: ids.map((itemId) => ({ id: itemId, name: itemId })), ...extra };
}

test('homeRowSignature keys on visible tile ids (+ CW progress) and marks pending rows', async () => {
  installBrowserStubs();
  const { homeRowSignature } = await import('../../src/utils/home-rows.js');
  assert.equal(homeRowSignature(group('a', ['1', '2'])), '1,2');
  assert.equal(homeRowSignature(group('a', ['1', '2'], { pending: true })), 'pending');
  assert.equal(homeRowSignature({ id: 'cw', items: [{ id: 'm1', progressPct: 40 }] }), 'm1@40');
  const many = group('a', Array.from({ length: 30 }, (_, i) => String(i)));
  assert.equal(homeRowSignature(many).split(',').length, 20, 'only the visible 20 tiles count');
  assert.equal(homeRowSignature(null), '');
});

test('isStaleHomeLoad rejects a stale loadId, a different tab/layout and drill-down views', async () => {
  installBrowserStubs();
  const { isStaleHomeLoad } = await import('../../src/utils/home-rows.js');
  const model = { loadId: 7, groups: {} };
  const ctx = { homeLoadId: 7, currentTab: 'vod', layout: 'rows', viewMode: 'movies' };
  assert.equal(isStaleHomeLoad(model, ctx), false);
  assert.equal(isStaleHomeLoad(model, { ...ctx, homeLoadId: 8 }), true, 'older loadId is stale');
  assert.equal(isStaleHomeLoad(null, ctx), true);
  assert.equal(isStaleHomeLoad(model, { ...ctx, currentTab: 'live' }), true);
  assert.equal(isStaleHomeLoad(model, { ...ctx, layout: 'grid' }), true);
  assert.equal(isStaleHomeLoad(model, { ...ctx, viewMode: 'seasons' }), true);
  assert.equal(isStaleHomeLoad(model, { ...ctx, viewMode: 'episodes' }), true);
});

test('planHomeRowSync: unchanged / patch / insert / remove / replace / reorder', async () => {
  installBrowserStubs();
  const { planHomeRowSync, homeRowSignature } = await import('../../src/utils/home-rows.js');

  const a = group('a', ['1', '2']);
  const b = group('b', ['3', '4']);
  const bPrime = group('b', ['3', '4', '5']);
  const c = group('c', ['6']);
  const existing = [
    { id: 'a', sig: homeRowSignature(a), pending: false },
    { id: 'b', sig: homeRowSignature(b), pending: false }
  ];

  // A,B → A,B',C
  const plan = planHomeRowSync(existing, [a, bPrime, c]);
  assert.deepEqual(plan.unchanged, ['a']);
  assert.deepEqual(plan.patch, ['b']);
  assert.deepEqual(plan.insert, [{ id: 'c', index: 2 }]);
  assert.deepEqual(plan.remove, []);
  assert.deepEqual(plan.replace, []);
  assert.deepEqual(plan.order, ['a', 'b', 'c']);
  assert.equal(plan.changed, true);

  // no-op
  const same = planHomeRowSync(existing, [a, b]);
  assert.equal(same.changed, false);
  assert.deepEqual(same.unchanged, ['a', 'b']);

  // remove
  const removed = planHomeRowSync(existing, [a]);
  assert.deepEqual(removed.remove, ['b']);
  assert.equal(removed.changed, true);

  // pending → loaded is a replace (the row has no swiper yet), not a patch
  const pendingB = [{ id: 'a', sig: homeRowSignature(a), pending: false }, { id: 'b', sig: 'pending', pending: true }];
  const landed = planHomeRowSync(pendingB, [a, b]);
  assert.deepEqual(landed.replace, ['b']);
  assert.deepEqual(landed.patch, []);

  // reorder only
  const swapped = planHomeRowSync(existing, [b, a]);
  assert.equal(swapped.reordered, true);
  assert.deepEqual(swapped.order, ['b', 'a']);
  assert.deepEqual(swapped.unchanged, ['b', 'a']);
  assert.equal(swapped.changed, true);
  assert.equal(plan.reordered, false, 'appending at the end is not a reorder');
});

test('applyHomeRowPlan with a per-row Swiper registry: A,B → A,B\',C constructs 1, updates 1, destroys 0', async () => {
  installBrowserStubs();
  const { planHomeRowSync, applyHomeRowPlan, homeRowSignature } = await import('../../src/utils/home-rows.js');
  const { createSwiperRegistry } = await import('../../src/utils/swiper-registry.js');

  const counts = { construct: 0, update: 0, destroy: 0 };
  class FakeSwiper {
    constructor(el) {
      this.el = el;
      this.destroyed = false;
      counts.construct += 1;
    }
    update() { counts.update += 1; }
    destroy() { this.destroyed = true; counts.destroy += 1; }
  }
  const registry = createSwiperRegistry({ createSwiper: (el) => new FakeSwiper(el) });

  const makeRow = (id) => {
    const container = { id: `${id}-swiper`, classList: { contains: (cls) => cls === 'swiper' } };
    return { id, classList: { contains: () => false }, querySelector: (sel) => (sel === '.swiper' ? container : null) };
  };
  const rows = new Map([['a', makeRow('a')], ['b', makeRow('b')]]);
  rows.forEach((row) => registry.initializeSwiper(row));
  assert.equal(counts.construct, 2);
  assert.equal(registry.initializeSwiper(rows.get('a')), registry.getSwiper(rows.get('a')), 'idempotent per container');
  assert.equal(counts.construct, 2);

  const a = group('a', ['1', '2']);
  const b = group('b', ['3', '4']);
  const bPrime = group('b', ['3', '4', '5']);
  const c = group('c', ['6']);
  const existing = [
    { id: 'a', sig: homeRowSignature(a), pending: false },
    { id: 'b', sig: homeRowSignature(b), pending: false }
  ];
  const plan = planHomeRowSync(existing, [a, bPrime, c]);

  const log = [];
  applyHomeRowPlan(plan, {
    remove: (id) => { log.push(`remove:${id}`); registry.destroySwiper(rows.get(id)); rows.delete(id); },
    replace: (id) => { log.push(`replace:${id}`); registry.destroySwiper(rows.get(id)); rows.set(id, makeRow(id)); registry.initializeSwiper(rows.get(id)); },
    patch: (id) => { log.push(`patch:${id}`); registry.updateSwiper(rows.get(id)); },
    insert: (id, index) => { log.push(`insert:${id}@${index}`); rows.set(id, makeRow(id)); registry.initializeSwiper(rows.get(id)); },
    reorder: (order) => { log.push(`reorder:${order.join('')}`); }
  });

  assert.deepEqual(log, ['patch:b', 'insert:c@2']);
  assert.equal(counts.construct, 3, 'exactly one new instance (C)');
  assert.equal(counts.update, 1, 'B updated in place');
  assert.equal(counts.destroy, 0);
  assert.equal(registry.getInstanceCount(), 3);

  // Removing a row destroys only that row's swiper.
  applyHomeRowPlan(planHomeRowSync([
    { id: 'a', sig: homeRowSignature(a), pending: false },
    { id: 'b', sig: homeRowSignature(bPrime), pending: false },
    { id: 'c', sig: homeRowSignature(c), pending: false }
  ], [a, c]), {
    remove: (id) => { registry.destroySwiper(rows.get(id)); rows.delete(id); },
    replace() {}, patch() {}, insert() {}, reorder() {}
  });
  assert.equal(counts.destroy, 1);
  assert.equal(registry.getInstanceCount(), 2);
});

test('visibleHomeGroups drops empty non-pending rows and keeps pending placeholders', async () => {
  installBrowserStubs();
  const { visibleHomeGroups } = await import('../../src/utils/home-rows.js');
  const model = {
    loadId: 1,
    groups: {
      x: group('x', []),
      y: group('y', [], { pending: true }),
      z: group('z', ['1'])
    }
  };
  const ids = visibleHomeGroups(model).map((g) => g.id);
  assert.ok(!ids.includes('x'));
  assert.ok(ids.includes('y'));
  assert.ok(ids.includes('z'));
});

// Fix round 3: each landed row flushes on its own frame; late rows keep their slot.
test('createHomeRowFlusher: three loads at t=0/500/1000 produce three flushes (not one), in order', async () => {
  installBrowserStubs();
  const { createHomeRowFlusher } = await import('../../src/utils/home-rows.js');

  // Fake rAF-style scheduler: callbacks run when the test advances a frame.
  let queued = [];
  const schedule = (cb) => { queued.push(cb); return queued.length; };
  const frame = () => { const batch = queued; queued = []; batch.forEach((cb) => cb()); };

  const flushes = [];
  const flusher = createHomeRowFlusher({ schedule, onFlush: (ids) => flushes.push([...ids]) });

  // t=0: row A lands
  flusher.request('a');
  assert.equal(flushes.length, 0, 'coalesced to the next frame, not synchronous');
  frame();
  assert.deepEqual(flushes, [['a']]);

  // t=500: row B lands
  flusher.request('b');
  frame();
  // t=1000: row C lands
  flusher.request('c');
  frame();
  assert.deepEqual(flushes, [['a'], ['b'], ['c']], 'one flush per landing, never waiting for the set');

  // Two rows in the same frame coalesce into one flush, order preserved.
  flusher.request('d');
  flusher.request('e');
  flusher.request('d');
  assert.equal(queued.length, 1, 'one scheduled callback per frame');
  frame();
  assert.deepEqual(flushes[3], ['d', 'e']);

  // Nothing pending → an empty frame does not flush.
  frame();
  assert.equal(flushes.length, 4);

  // cancel() drops a pending flush (tab switch).
  flusher.request('f');
  flusher.cancel();
  frame();
  assert.equal(flushes.length, 4);
  assert.equal(flusher.pending(), false);

  // flushNow() paints synchronously (cached rows on first paint).
  flusher.request('g');
  flusher.flushNow();
  assert.deepEqual(flushes[4], ['g']);
  frame();
  assert.equal(flushes.length, 5, 'the scheduled frame finds nothing left');
});

test('planHomeRowSync inserts a late row at its model position, not at the end', async () => {
  installBrowserStubs();
  const { planHomeRowSync, applyHomeRowPlan, homeRowSignature } = await import('../../src/utils/home-rows.js');
  const a = group('a', ['1']);
  const b = group('b', ['2']);
  const c = group('c', ['3']);
  const x = group('x', ['9']);
  const cw = group('continue-watching', ['7']);
  const existing = [a, b, c].map((g) => ({ id: g.id, sig: homeRowSignature(g), pending: false }));

  const middle = planHomeRowSync(existing, [a, b, x, c]);
  assert.deepEqual(middle.insert, [{ id: 'x', index: 2 }]);
  assert.equal(middle.reordered, false);

  const front = planHomeRowSync(existing, [cw, a, b, c]);
  assert.deepEqual(front.insert, [{ id: 'continue-watching', index: 0 }]);

  // Applying the plan against an ordered list lands rows where the model says.
  const dom = ['a', 'b', 'c'];
  applyHomeRowPlan(planHomeRowSync(existing, [cw, a, b, x, c]), {
    insert: (id, index) => dom.splice(index, 0, id),
    remove() {}, replace() {}, patch() {}, reorder() {}
  });
  assert.deepEqual(dom, ['continue-watching', 'a', 'b', 'x', 'c']);

  // A pending placeholder that lands is a replace in place (slot preserved).
  const pending = [
    { id: 'a', sig: homeRowSignature(a), pending: false },
    { id: 'b', sig: 'pending', pending: true },
    { id: 'c', sig: 'pending', pending: true }
  ];
  const landed = planHomeRowSync(pending, [a, b, group('c', [], { pending: true })]);
  assert.deepEqual(landed.replace, ['b']);
  assert.deepEqual(landed.insert, []);
  assert.deepEqual(landed.unchanged, ['a', 'c']);
});

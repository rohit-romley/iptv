const test = require('node:test');
const assert = require('node:assert/strict');

// Task G fix round 1: per-container Swiper registry + idempotent wheel binding.

function fakeContainer(id) {
  const listeners = new Map();
  return {
    id,
    classList: { contains: (cls) => cls === 'swiper' },
    listeners,
    addEventListener(type, handler) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(handler);
    },
    removeEventListener(type, handler) {
      if (listeners.has(type)) listeners.get(type).delete(handler);
    },
    listenerCount(type) {
      return listeners.has(type) ? listeners.get(type).size : 0;
    }
  };
}

function fakeRow(container) {
  return { classList: { contains: () => false }, querySelector: (sel) => (sel === '.swiper' ? container : null) };
}

class FakeSwiper {
  constructor(el) {
    this.el = el;
    this.destroyed = false;
    this.translate = 0;
    this.updates = 0;
    this.minTranslate = () => 0;
    this.maxTranslate = () => -500;
  }
  getTranslate() { return this.translate; }
  setTranslate(value) { this.translate = value; }
  setTransition() {}
  updateProgress() {}
  updateActiveIndex() {}
  updateSlidesClasses() {}
  update() {
    // Real Swiper snaps back to a slide boundary on update() when FreeMode
    // is not the module version; the registry must restore the translate.
    this.updates += 1;
    this.translate = 0;
  }
  destroy() { this.destroyed = true; }
}

test('initializeSwiper is idempotent per container and destroySwiper removes only that instance', async () => {
  const { createSwiperRegistry } = await import('../../src/utils/swiper-registry.js');
  let constructed = 0;
  const registry = createSwiperRegistry({
    createSwiper: (el) => { constructed += 1; return new FakeSwiper(el); }
  });
  const c1 = fakeContainer('one');
  const c2 = fakeContainer('two');
  const r1 = fakeRow(c1);

  const s1 = registry.initializeSwiper(r1);
  assert.equal(registry.initializeSwiper(r1), s1);
  assert.equal(registry.initializeSwiper(c1), s1, 'accepts the .swiper element itself');
  assert.equal(constructed, 1);

  const s2 = registry.initializeSwiper(fakeRow(c2));
  assert.equal(constructed, 2);
  assert.equal(registry.getInstanceCount(), 2);

  registry.destroySwiper(r1);
  assert.equal(s1.destroyed, true);
  assert.equal(s2.destroyed, false);
  assert.equal(registry.getInstanceCount(), 1);
  assert.equal(registry.getSwiper(r1), null);

  // A destroyed container re-inits cleanly.
  const s1b = registry.initializeSwiper(r1);
  assert.notEqual(s1b, s1);
  assert.equal(constructed, 3);

  registry.destroyAll();
  assert.equal(registry.getInstanceCount(), 0);
  assert.equal(s1b.destroyed, true);
  assert.equal(s2.destroyed, true);
});

test('updateSwiper calls update() and preserves the translate (clamped)', async () => {
  const { createSwiperRegistry } = await import('../../src/utils/swiper-registry.js');
  const registry = createSwiperRegistry({ createSwiper: (el) => new FakeSwiper(el) });
  const row = fakeRow(fakeContainer('one'));
  const swiper = registry.initializeSwiper(row);
  swiper.translate = -300;

  assert.equal(registry.updateSwiper(row), swiper);
  assert.equal(swiper.updates, 1);
  assert.equal(swiper.translate, -300, 'partially scrolled row does not jump');

  // Fewer slides after the patch: clamp to the new maxTranslate.
  swiper.maxTranslate = () => -100;
  registry.updateSwiper(row);
  assert.equal(swiper.translate, -100);

  // Unknown row: updateSwiper initialises instead of throwing.
  const other = fakeRow(fakeContainer('two'));
  const created = registry.updateSwiper(other);
  assert.ok(created);
  assert.equal(registry.getInstanceCount(), 2);
});

test('row wheel handler binds once per container and detaches cleanly', async () => {
  const { attachRowWheel, detachRowWheel } = await import('../../src/utils/swiper-row-wheel.js');
  const container = fakeContainer('one');
  const swiperA = new FakeSwiper(container);
  const swiperB = new FakeSwiper(container);

  attachRowWheel(swiperA, container);
  attachRowWheel(swiperA, container);
  assert.equal(container.listenerCount('wheel'), 1, 'idempotent for the same instance');

  attachRowWheel(swiperB, container);
  assert.equal(container.listenerCount('wheel'), 1, 'a new instance replaces the old binding');

  // The bound handler drives the current swiper.
  const handler = [...container.listeners.get('wheel')][0];
  swiperB.isBeginning = false;
  swiperB.isEnd = false;
  handler({ deltaX: 80, deltaY: 4, preventDefault() {} });
  assert.equal(swiperB.translate, -80);
  assert.equal(swiperA.translate, 0);

  detachRowWheel(container);
  assert.equal(container.listenerCount('wheel'), 0);
  detachRowWheel(container); // no throw
});

test('registry wires the wheel handler per instance and unbinds on destroy', async () => {
  const { createSwiperRegistry } = await import('../../src/utils/swiper-registry.js');
  const { attachRowWheel, detachRowWheel } = await import('../../src/utils/swiper-row-wheel.js');
  const registry = createSwiperRegistry({
    createSwiper: (el) => new FakeSwiper(el),
    attachWheel: attachRowWheel,
    detachWheel: detachRowWheel
  });
  const container = fakeContainer('one');
  const row = fakeRow(container);
  registry.initializeSwiper(row);
  registry.initializeSwiper(row);
  assert.equal(container.listenerCount('wheel'), 1);
  registry.destroySwiper(row);
  assert.equal(container.listenerCount('wheel'), 0);
});

test('row Swiper options use slidesPerView "auto" at every breakpoint so slide width follows the card CSS', async () => {
  const { buildRowSwiperOptions } = await import('../../src/utils/swiper-registry.js');
  const nextEl = { id: 'next' };
  const prevEl = { id: 'prev' };
  const container = { querySelector: (sel) => (sel === '.swiper-button-next' ? nextEl : (sel === '.swiper-button-prev' ? prevEl : null)) };

  const options = buildRowSwiperOptions(container, { modules: ['Navigation'] });
  assert.equal(options.slidesPerView, 'auto');
  assert.equal(options.spaceBetween, 10);
  assert.equal(options.navigation.nextEl, nextEl);
  assert.equal(options.navigation.prevEl, prevEl);
  assert.deepEqual(options.modules, ['Navigation']);

  const breakpoints = Object.keys(options.breakpoints).map(Number).sort((a, b) => a - b);
  assert.deepEqual(breakpoints, [320, 640, 768]);
  for (const bp of breakpoints) {
    assert.equal(options.breakpoints[bp].slidesPerView, 'auto', `breakpoint ${bp} must not force a slide count`);
  }
  assert.equal(options.breakpoints[320].spaceBetween, 8);
  assert.equal(options.breakpoints[640].spaceBetween, 10);
  assert.equal(options.breakpoints[768].spaceBetween, 10);

  // A fake Swiper constructor sees the same options through the registry factory.
  let seen = null;
  const { createSwiperRegistry } = await import('../../src/utils/swiper-registry.js');
  const registry = createSwiperRegistry({
    createSwiper: (el) => { seen = buildRowSwiperOptions(el); return { el, destroyed: false, destroy() { this.destroyed = true; } }; }
  });
  registry.initializeSwiper({ ...container, classList: { contains: (cls) => cls === 'swiper' } });
  assert.equal(seen.slidesPerView, 'auto');
  assert.equal(seen.breakpoints[320].slidesPerView, 'auto');
});

test('pageJumpTranslate moves by viewport minus peek (min 40px step)', async () => {
  const { pageJumpTranslate } = await import('../../src/utils/swiper-registry.js');
  assert.equal(pageJumpTranslate(0, 1, 1000, 80), -920);
  assert.equal(pageJumpTranslate(-920, -1, 1000, 80), 0);
  assert.equal(pageJumpTranslate(0, 1, 100, 80), -40, 'small viewport uses 40px minimum jump');
});

test('buildRowSwiperOptions navigation handlers apply a page jump with transition', async () => {
  const { buildRowSwiperOptions } = await import('../../src/utils/swiper-registry.js');
  const container = { querySelector: () => null };
  const options = buildRowSwiperOptions(container);
  assert.equal(options.freeMode, true);
  assert.equal(typeof options.on.navigationNext, 'function');
  assert.equal(typeof options.on.navigationPrev, 'function');

  let transitionMs = null;
  const swiper = {
    width: 1000,
    el: { clientWidth: 1000 },
    translate: 0,
    getTranslate() { return this.translate; },
    setTranslate(value) { this.translate = value; },
    setTransition(ms) { transitionMs = ms; },
    minTranslate: () => 0,
    maxTranslate: () => -2000,
    updateProgress() {},
    updateActiveIndex() {},
    updateSlidesClasses() {}
  };

  options.on.navigationNext(swiper);
  assert.equal(swiper.translate, -920);
  assert.equal(transitionMs, 400);

  options.on.navigationPrev(swiper);
  assert.equal(swiper.translate, 0);
});

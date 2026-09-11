const test = require('node:test');
const assert = require('node:assert/strict');

test('only a dominant horizontal swipe moves the row', async () => {
  const { mapWheelToRowDelta, ROW_MOUSEWHEEL } = await import('../../src/utils/swiper-row-wheel.js');

  assert.equal(ROW_MOUSEWHEEL.enabled, true);
  assert.equal(ROW_MOUSEWHEEL.forceToAxis, true);
  assert.equal(ROW_MOUSEWHEEL.releaseOnEdges, true);

  // Two-finger horizontal swipe (trackpad)
  assert.equal(mapWheelToRowDelta(40, 8), 40);
  assert.equal(mapWheelToRowDelta(-25, -4), -25);

  // Vertical wheel / two-finger vertical swipe — page keeps the gesture
  assert.equal(mapWheelToRowDelta(0, 80), 0);
  assert.equal(mapWheelToRowDelta(3, -60), 0);
  assert.equal(mapWheelToRowDelta(12, 40), 0);

  // Diagonal noise under the axis lock must not twitch the row
  assert.equal(mapWheelToRowDelta(6, 5), 0);
  assert.equal(mapWheelToRowDelta(-5, 0), 0);
});

test('applySwiperRowWheel ignores vertical wheel and translates on deltaX', async () => {
  const { applySwiperRowWheel } = await import('../../src/utils/swiper-row-wheel.js');

  let translate = 0;
  const swiper = {
    isBeginning: false,
    isEnd: false,
    getTranslate: () => translate,
    minTranslate: () => 0,
    maxTranslate: () => -800,
    setTransition() {},
    setTranslate(next) { translate = next; },
    updateProgress() {},
    updateActiveIndex() {}
  };

  const vertical = { deltaX: 0, deltaY: 120, prevented: false, preventDefault() { this.prevented = true; } };
  assert.equal(applySwiperRowWheel(vertical, swiper), false);
  assert.equal(vertical.prevented, false);
  assert.equal(translate, 0);

  const horizontal = { deltaX: 80, deltaY: 10, prevented: false, preventDefault() { this.prevented = true; } };
  assert.equal(applySwiperRowWheel(horizontal, swiper), true);
  assert.equal(horizontal.prevented, true);
  assert.equal(translate, -80);
});

test('releases the page at row edges so Home can keep scrolling', async () => {
  const { shouldReleaseRowWheel } = await import('../../src/utils/swiper-row-wheel.js');

  assert.equal(shouldReleaseRowWheel(-20, { atStart: true, atEnd: false }), true);
  assert.equal(shouldReleaseRowWheel(20, { atStart: true, atEnd: false }), false);
  assert.equal(shouldReleaseRowWheel(20, { atStart: false, atEnd: true }), true);
  assert.equal(shouldReleaseRowWheel(-20, { atStart: false, atEnd: true }), false);
  assert.equal(shouldReleaseRowWheel(0, { atStart: false, atEnd: false }), true);
});

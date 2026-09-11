/**
 * Wheel / trackpad mapping for Home VOD Swiper rows.
 * Only a clear horizontal swipe moves the row. Vertical wheel/trackpad
 * is left to the page. Diagonal noise is ignored via an axis lock.
 */

export const ROW_MOUSEWHEEL = {
  enabled: true,
  forceToAxis: true,
  releaseOnEdges: true,
  sensitivity: 1,
  axisLockRatio: 1.25,
  axisLockMin: 8
};

export function mapWheelToRowDelta(deltaX, deltaY, options = {}) {
  const x = Number(deltaX) || 0;
  const y = Number(deltaY) || 0;
  const absX = Math.abs(x);
  const absY = Math.abs(y);
  const forceToAxis = options.forceToAxis ?? ROW_MOUSEWHEEL.forceToAxis;
  const ratio = options.axisLockRatio ?? ROW_MOUSEWHEEL.axisLockRatio;
  const min = options.axisLockMin ?? ROW_MOUSEWHEEL.axisLockMin;

  if (absX < min) {
    return 0;
  }
  if (forceToAxis && absX < absY * ratio) {
    return 0;
  }
  if (!forceToAxis && absY > absX) {
    return 0;
  }
  return x;
}

export function shouldReleaseRowWheel(delta, { atStart = false, atEnd = false } = {}) {
  if (!delta) {
    return true;
  }
  if (delta < 0 && atStart) {
    return true;
  }
  if (delta > 0 && atEnd) {
    return true;
  }
  return false;
}

export function applySwiperRowWheel(event, swiper, options = {}) {
  if (!event || !swiper) {
    return false;
  }
  const sensitivity = options.sensitivity ?? ROW_MOUSEWHEEL.sensitivity ?? 1;
  const delta = mapWheelToRowDelta(event.deltaX, event.deltaY, options);
  const atStart = Boolean(swiper.isBeginning);
  const atEnd = Boolean(swiper.isEnd);
  if (shouldReleaseRowWheel(delta, { atStart, atEnd })) {
    return false;
  }
  if (typeof event.preventDefault === 'function') {
    event.preventDefault();
  }
  const current = typeof swiper.getTranslate === 'function' ? swiper.getTranslate() : 0;
  const min = typeof swiper.minTranslate === 'function' ? swiper.minTranslate() : 0;
  const max = typeof swiper.maxTranslate === 'function' ? swiper.maxTranslate() : 0;
  const next = current - delta * sensitivity;
  const clamped = Math.min(min, Math.max(max, next));
  if (typeof swiper.setTransition === 'function') {
    swiper.setTransition(0);
  }
  if (typeof swiper.setTranslate === 'function') {
    swiper.setTranslate(clamped);
  }
  if (typeof swiper.updateProgress === 'function') {
    swiper.updateProgress();
  }
  if (typeof swiper.updateActiveIndex === 'function') {
    swiper.updateActiveIndex();
  }
  return true;
}

const ROW_WHEEL_HANDLER = '__rowWheelHandler';

/**
 * Bind the wheel mapping to a row container. Idempotent per container: a
 * second call (same or new Swiper instance) replaces the previous binding
 * instead of stacking listeners.
 */
export function attachRowWheel(swiper, container, options = {}) {
  if (!swiper || !container || typeof container.addEventListener !== 'function') {
    return null;
  }
  detachRowWheel(container);
  const onWheel = (event) => {
    if (!swiper || swiper.destroyed) {
      return;
    }
    applySwiperRowWheel(event, swiper, options);
  };
  container.addEventListener('wheel', onWheel, { passive: false });
  container[ROW_WHEEL_HANDLER] = onWheel;
  return onWheel;
}

export function detachRowWheel(container) {
  if (!container || !container[ROW_WHEEL_HANDLER]) {
    return false;
  }
  if (typeof container.removeEventListener === 'function') {
    container.removeEventListener('wheel', container[ROW_WHEEL_HANDLER]);
  }
  container[ROW_WHEEL_HANDLER] = null;
  return true;
}

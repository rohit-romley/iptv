/**
 * Per-container Swiper registry.
 *
 * Keeps one instance per `.swiper` element so callers can init, update or
 * destroy a single row without tearing down every carousel on the page.
 * The Swiper constructor is injected, which keeps this module testable.
 */

function noop() {}

/**
 * Options for one content row carousel. `slidesPerView: 'auto'` at every
 * breakpoint so the slide width follows the `.content-card` CSS width
 * (120 px ≤480, 150 px ≤768); forcing a slide count left ~60 px gaps between
 * fixed-width tiles on phones.
 */
export function buildRowSwiperOptions(swiperContainer, { modules = [] } = {}) {
  const query = (selector) => (swiperContainer && typeof swiperContainer.querySelector === 'function'
    ? swiperContainer.querySelector(selector)
    : null);
  return {
    modules,
    slidesPerView: 'auto',
    spaceBetween: 10,
    freeMode: true,
    // Trackpad: only a dominant horizontal swipe pans the row.
    // Vertical wheel is left to the page. Do not enable Swiper FreeMode.
    preventClicks: false,
    preventClicksPropagation: false,
    threshold: 10,
    navigation: {
      nextEl: query('.swiper-button-next'),
      prevEl: query('.swiper-button-prev')
    },
    breakpoints: {
      320: { slidesPerView: 'auto', spaceBetween: 8 },
      640: { slidesPerView: 'auto', spaceBetween: 10 },
      768: { slidesPerView: 'auto', spaceBetween: 10 }
    }
  };
}

function defaultResolveContainer(el) {
  if (!el) return null;
  if (el.classList && typeof el.classList.contains === 'function' && el.classList.contains('swiper')) {
    return el;
  }
  return typeof el.querySelector === 'function' ? el.querySelector('.swiper') : null;
}

function clampTranslate(swiper, value) {
  const min = typeof swiper.minTranslate === 'function' ? Number(swiper.minTranslate()) : 0;
  const max = typeof swiper.maxTranslate === 'function' ? Number(swiper.maxTranslate()) : value;
  const hi = Number.isFinite(min) ? min : 0;
  const lo = Number.isFinite(max) ? max : value;
  return Math.min(hi, Math.max(lo, value));
}

export function createSwiperRegistry({
  createSwiper,
  attachWheel = noop,
  detachWheel = noop,
  resolveContainer = defaultResolveContainer,
  onError = noop
} = {}) {
  if (typeof createSwiper !== 'function') {
    throw new Error('createSwiperRegistry requires a createSwiper(container) factory');
  }

  const byContainer = new Map();

  function forget(container) {
    byContainer.delete(container);
  }

  function destroyInstance(container, swiper) {
    try {
      detachWheel(container);
      if (swiper && typeof swiper.destroy === 'function') {
        swiper.destroy(true, true);
      }
    } catch (error) {
      onError('destroy', error);
    } finally {
      forget(container);
    }
  }

  function getSwiper(el) {
    const container = resolveContainer(el);
    if (!container) return null;
    const swiper = byContainer.get(container);
    return swiper && !swiper.destroyed ? swiper : null;
  }

  /** Idempotent: returns the live instance for a container when there is one. */
  function initializeSwiper(el) {
    const container = resolveContainer(el);
    if (!container) return null;
    const existing = byContainer.get(container);
    if (existing && !existing.destroyed) return existing;
    if (existing) forget(container);
    try {
      const swiper = createSwiper(container);
      if (!swiper) return null;
      attachWheel(swiper, container);
      byContainer.set(container, swiper);
      return swiper;
    } catch (error) {
      onError('init', error);
      return null;
    }
  }

  /** After slides changed: swiper.update() with the scroll offset preserved. */
  function updateSwiper(el) {
    const swiper = getSwiper(el);
    if (!swiper) return initializeSwiper(el);
    try {
      const before = typeof swiper.getTranslate === 'function' ? Number(swiper.getTranslate()) : NaN;
      if (typeof swiper.update === 'function') swiper.update();
      if (Number.isFinite(before) && typeof swiper.setTranslate === 'function') {
        const next = clampTranslate(swiper, before);
        if (typeof swiper.setTransition === 'function') swiper.setTransition(0);
        swiper.setTranslate(next);
        if (typeof swiper.updateProgress === 'function') swiper.updateProgress();
        if (typeof swiper.updateActiveIndex === 'function') swiper.updateActiveIndex();
        if (typeof swiper.updateSlidesClasses === 'function') swiper.updateSlidesClasses();
      }
    } catch (error) {
      onError('update', error);
    }
    return swiper;
  }

  function destroySwiper(el) {
    const container = resolveContainer(el);
    if (!container) return false;
    const swiper = byContainer.get(container);
    if (!swiper) return false;
    destroyInstance(container, swiper);
    return true;
  }

  function destroyAll() {
    Array.from(byContainer.entries()).forEach(([container, swiper]) => destroyInstance(container, swiper));
    byContainer.clear();
  }

  /** Init every `.swiper` under `root` that has no instance yet. */
  function initializeAll(root) {
    if (!root || typeof root.querySelectorAll !== 'function') return [];
    return Array.from(root.querySelectorAll('.swiper'))
      .map((container) => initializeSwiper(container))
      .filter(Boolean);
  }

  function updateAll() {
    Array.from(byContainer.keys()).forEach((container) => updateSwiper(container));
  }

  function getInstances() {
    return Array.from(byContainer.values()).filter((swiper) => swiper && !swiper.destroyed);
  }

  function getInstanceCount() {
    return getInstances().length;
  }

  return {
    initializeSwiper,
    updateSwiper,
    destroySwiper,
    destroyAll,
    initializeAll,
    updateAll,
    getSwiper,
    getInstances,
    getInstanceCount
  };
}

export default { buildRowSwiperOptions, createSwiperRegistry };

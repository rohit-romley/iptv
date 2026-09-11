/**
 * Swiper Manager
 * Manages Swiper carousel instances, one per `.swiper` container.
 *
 * Per-row API (initializeSwiper / updateSwiper / destroySwiper) lets the Home
 * reconciler and Live TV paging touch only the row that changed;
 * initializeSwipers() / destroyAll() remain for whole-view repaints.
 */

import Swiper from 'swiper';
import { Navigation } from 'swiper/modules';
import { logger } from './logger.js';
import { attachRowWheel, detachRowWheel } from './swiper-row-wheel.js';
import { buildRowSwiperOptions, createSwiperRegistry } from './swiper-registry.js';

function createRowSwiper(swiperContainer) {
  return new Swiper(swiperContainer, buildRowSwiperOptions(swiperContainer, { modules: [Navigation] }));
}

class SwiperManager {
  constructor() {
    this.registry = createSwiperRegistry({
      createSwiper: createRowSwiper,
      attachWheel: attachRowWheel,
      detachWheel: detachRowWheel,
      onError: (phase, error) => {
        logger.warn(`Swiper ${phase} failed`, { error: error && error.message }, 'UI');
      }
    });
    logger.debug('Swiper manager initialized', {}, 'UI');
  }

  /** Idempotent per container: returns the existing instance when there is one. */
  initializeSwiper(rowEl) {
    const swiper = this.registry.initializeSwiper(rowEl);
    if (swiper) {
      logger.trace('Swiper initialized', { slides: swiper.slides ? swiper.slides.length : 0 }, 'UI');
    }
    return swiper;
  }

  /** After slides changed inside an existing row: update() with the translate preserved. */
  updateSwiper(rowEl) {
    return this.registry.updateSwiper(rowEl);
  }

  destroySwiper(rowEl) {
    return this.registry.destroySwiper(rowEl);
  }

  getSwiper(rowEl) {
    return this.registry.getSwiper(rowEl);
  }

  /** Whole-view repaint: destroy everything, then init every `.swiper` under `container`. */
  initializeSwipers(container = document) {
    const timer = logger.startTimer('initializeSwipers');
    this.destroyAll();
    const instances = this.registry.initializeAll(container);
    const duration = timer.end({ count: instances.length });
    logger.info('Swiper instances initialized', {
      count: instances.length,
      duration: `${duration.toFixed(2)}ms`
    }, 'UI');
  }

  destroyAll() {
    const count = this.registry.getInstanceCount();
    if (count === 0) {
      return;
    }
    logger.debug('Destroying Swiper instances', { count }, 'UI');
    this.registry.destroyAll();
  }

  updateAll() {
    logger.debug('Updating Swiper instances', { count: this.registry.getInstanceCount() }, 'UI');
    this.registry.updateAll();
  }

  getInstances() {
    return this.registry.getInstances();
  }

  getInstanceCount() {
    return this.registry.getInstanceCount();
  }
}

// Create singleton instance
const swiperManager = new SwiperManager();

export { swiperManager, SwiperManager };
export default swiperManager;

/**
 * Swiper Manager
 * Manages Swiper carousel instances
 */

import Swiper from 'swiper';
import { Navigation } from 'swiper/modules';
import { logger } from './logger.js';

class SwiperManager {
  constructor() {
    this.instances = [];
    logger.debug('Swiper manager initialized', {}, 'UI');
  }

  initializeSwipers(container = document) {
    logger.info('Initializing Swiper instances', {}, 'UI');
    const timer = logger.startTimer('initializeSwipers');

    // Destroy existing instances first
    this.destroyAll();

    const swiperContainers = container.querySelectorAll('.swiper');
    
    if (swiperContainers.length === 0) {
      logger.debug('No swiper containers found', {}, 'UI');
      timer.end({ count: 0 });
      return;
    }

    logger.debug('Found swiper containers', { count: swiperContainers.length }, 'UI');

    swiperContainers.forEach((swiperContainer, index) => {
      try {
        const swiper = new Swiper(swiperContainer, {
          modules: [Navigation],
          slidesPerView: 'auto',
          spaceBetween: 10,
          freeMode: true,
          // freeMode otherwise treats a tap as a drag and swallows .content-card clicks
          preventClicks: false,
          preventClicksPropagation: false,
          threshold: 10,
          navigation: {
            nextEl: swiperContainer.querySelector('.swiper-button-next'),
            prevEl: swiperContainer.querySelector('.swiper-button-prev'),
          },
          breakpoints: {
            320: {
              slidesPerView: 2,
              spaceBetween: 8,
            },
            640: {
              slidesPerView: 3,
              spaceBetween: 10,
            },
            768: {
              slidesPerView: 'auto',
              spaceBetween: 10,
            },
          },
        });

        this.instances.push(swiper);

        logger.trace('Swiper initialized', {
          index,
          slides: swiper.slides.length
        }, 'UI');

      } catch (error) {
        logger.error('Failed to initialize swiper', {
          index,
          error: {
            message: error.message,
            stack: error.stack
          }
        }, 'UI');
      }
    });

    const duration = timer.end({ count: this.instances.length });

    logger.info('Swiper instances initialized', {
      count: this.instances.length,
      duration: `${duration.toFixed(2)}ms`
    }, 'UI');
  }

  destroyAll() {
    if (this.instances.length === 0) {
      return;
    }

    logger.debug('Destroying Swiper instances', { count: this.instances.length }, 'UI');

    this.instances.forEach((swiper, index) => {
      try {
        if (swiper && swiper.destroy) {
          swiper.destroy(true, true);
          logger.trace('Swiper destroyed', { index }, 'UI');
        }
      } catch (error) {
        logger.warn('Error destroying swiper', {
          index,
          error: error.message
        }, 'UI');
      }
    });

    this.instances = [];
    logger.debug('All Swiper instances destroyed', {}, 'UI');
  }

  updateAll() {
    logger.debug('Updating Swiper instances', { count: this.instances.length }, 'UI');

    this.instances.forEach((swiper, index) => {
      try {
        if (swiper && swiper.update) {
          swiper.update();
        }
      } catch (error) {
        logger.warn('Error updating swiper', {
          index,
          error: error.message
        }, 'UI');
      }
    });
  }

  getInstances() {
    return this.instances;
  }

  getInstanceCount() {
    return this.instances.length;
  }
}

// Create singleton instance
const swiperManager = new SwiperManager();

export { swiperManager };
export default swiperManager;


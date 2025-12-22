/**
 * Image Proxy Service
 * Handles image URL proxying
 */

import { logger } from '../utils/logger.js';

class ImageProxyService {
  constructor() {
    this.baseUrl = window.location.origin;
    logger.debug('Image proxy service initialized', { baseUrl: this.baseUrl }, 'GENERAL');
  }

  getProxyUrl(imageUrl) {
    if (!imageUrl) {
      logger.trace('Empty image URL provided', {}, 'GENERAL');
      return '';
    }

    // Skip data URLs
    if (imageUrl.startsWith('data:')) {
      logger.trace('Data URL detected, skipping proxy', {}, 'GENERAL');
      return imageUrl;
    }

    // Use proxy for all other URLs (absolute or relative)
    const proxyUrl = `${this.baseUrl}/api/image?url=${encodeURIComponent(imageUrl)}`;
    
    logger.trace('Generated proxy URL', {
      original: imageUrl.substring(0, 100),
      proxy: proxyUrl.substring(0, 100)
    }, 'GENERAL');
    
    return proxyUrl;
  }

  preloadImage(imageUrl) {
    return new Promise((resolve, reject) => {
      if (!imageUrl) {
        resolve(null);
        return;
      }

      const img = new Image();
      const timer = logger.startTimer(`preloadImage: ${imageUrl.substring(0, 50)}`);

      img.onload = () => {
        const duration = timer.end({ success: true });
        logger.debug('Image preloaded', {
          url: imageUrl.substring(0, 100),
          width: img.naturalWidth,
          height: img.naturalHeight,
          duration: `${duration.toFixed(2)}ms`
        }, 'GENERAL');
        resolve(img);
      };

      img.onerror = (error) => {
        timer.end({ error: true });
        logger.warn('Image preload failed', {
          url: imageUrl.substring(0, 100),
          error: error.toString()
        }, 'GENERAL');
        reject(error);
      };

      img.src = this.getProxyUrl(imageUrl);
    });
  }

  batchPreload(imageUrls) {
    logger.info('Batch preloading images', { count: imageUrls.length }, 'GENERAL');
    const timer = logger.startTimer('batchPreload');

    const promises = imageUrls.map(url => 
      this.preloadImage(url).catch(err => {
        logger.warn('Image in batch failed', { url: url.substring(0, 100) }, 'GENERAL');
        return null;
      })
    );

    return Promise.all(promises).then(results => {
      const successful = results.filter(r => r !== null).length;
      timer.end({ total: imageUrls.length, successful });
      
      logger.info('Batch preload complete', {
        total: imageUrls.length,
        successful,
        failed: imageUrls.length - successful
      }, 'GENERAL');
      
      return results;
    });
  }
}

// Create singleton instance
const imageProxyService = new ImageProxyService();

export { imageProxyService };
export default imageProxyService;


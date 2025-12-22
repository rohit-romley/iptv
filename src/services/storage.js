/**
 * Storage Service
 * Manages localStorage operations with logging
 */

import { logger } from '../utils/logger.js';

const STORAGE_KEYS = {
  WATCH_HISTORY: 'iptv_watch_history',
  MY_LIST: 'iptv_my_list',
  PLAYBACK_POSITIONS: 'iptv_playback_positions',
  // API data caching
  CHANNELS_CACHE: 'iptv_channels_cache',
  CATEGORIES_CACHE: 'iptv_categories_cache',
  VOD_CATEGORIES_CACHE: 'iptv_vod_categories_cache',
  VOD_MOVIES_CACHE: 'iptv_vod_movies_cache'
};

class StorageService {
  constructor() {
    logger.info('Storage service initialized', {}, 'GENERAL');
  }

  // Watch History
  getWatchHistory() {
    try {
      const history = localStorage.getItem(STORAGE_KEYS.WATCH_HISTORY);
      const parsed = history ? JSON.parse(history) : [];
      logger.debug('Retrieved watch history', { count: parsed.length }, 'GENERAL');
      return parsed;
    } catch (error) {
      logger.error('Failed to get watch history', { error: error.message }, 'GENERAL');
      return [];
    }
  }

  addToWatchHistory(item) {
    try {
      logger.debug('Adding to watch history', { id: item.id, type: item.type, name: item.name }, 'GENERAL');
      
      let history = this.getWatchHistory();
      
      // Remove if already exists
      history = history.filter(h => !(h.id === item.id && h.type === item.type));
      
      // Add to beginning
      history.unshift({
        ...item,
        timestamp: Date.now()
      });
      
      // Keep only last 50
      history = history.slice(0, 50);
      
      localStorage.setItem(STORAGE_KEYS.WATCH_HISTORY, JSON.stringify(history));
      
      logger.info('Added to watch history', {
        id: item.id,
        type: item.type,
        name: item.name,
        totalItems: history.length
      }, 'GENERAL');
      
      return true;
    } catch (error) {
      logger.error('Failed to add to watch history', {
        item,
        error: error.message
      }, 'GENERAL');
      return false;
    }
  }

  clearWatchHistory() {
    try {
      localStorage.removeItem(STORAGE_KEYS.WATCH_HISTORY);
      logger.info('Watch history cleared', {}, 'GENERAL');
      return true;
    } catch (error) {
      logger.error('Failed to clear watch history', { error: error.message }, 'GENERAL');
      return false;
    }
  }

  // My List
  getMyList() {
    try {
      const list = localStorage.getItem(STORAGE_KEYS.MY_LIST);
      const parsed = list ? JSON.parse(list) : [];
      logger.debug('Retrieved my list', { count: parsed.length }, 'GENERAL');
      return parsed;
    } catch (error) {
      logger.error('Failed to get my list', { error: error.message }, 'GENERAL');
      return [];
    }
  }

  addToMyList(item) {
    try {
      logger.debug('Adding to my list', { id: item.id, type: item.type, name: item.name }, 'GENERAL');
      
      let list = this.getMyList();
      
      // Check if already in list
      if (list.find(l => l.id === item.id && l.type === item.type)) {
        logger.debug('Item already in my list', { id: item.id, type: item.type }, 'GENERAL');
        return false;
      }
      
      list.push({
        ...item,
        timestamp: Date.now()
      });
      
      localStorage.setItem(STORAGE_KEYS.MY_LIST, JSON.stringify(list));
      
      logger.info('Added to my list', {
        id: item.id,
        type: item.type,
        name: item.name,
        totalItems: list.length
      }, 'GENERAL');
      
      return true;
    } catch (error) {
      logger.error('Failed to add to my list', {
        item,
        error: error.message
      }, 'GENERAL');
      return false;
    }
  }

  removeFromMyList(id, type) {
    try {
      logger.debug('Removing from my list', { id, type }, 'GENERAL');
      
      let list = this.getMyList();
      const originalLength = list.length;
      
      list = list.filter(l => !(l.id === id && l.type === type));
      
      localStorage.setItem(STORAGE_KEYS.MY_LIST, JSON.stringify(list));
      
      const removed = originalLength !== list.length;
      
      if (removed) {
        logger.info('Removed from my list', {
          id,
          type,
          remainingItems: list.length
        }, 'GENERAL');
      } else {
        logger.warn('Item not found in my list', { id, type }, 'GENERAL');
      }
      
      return removed;
    } catch (error) {
      logger.error('Failed to remove from my list', {
        id,
        type,
        error: error.message
      }, 'GENERAL');
      return false;
    }
  }

  isInMyList(id, type) {
    const list = this.getMyList();
    return list.some(l => l.id === id && l.type === type);
  }

  clearMyList() {
    try {
      localStorage.removeItem(STORAGE_KEYS.MY_LIST);
      logger.info('My list cleared', {}, 'GENERAL');
      return true;
    } catch (error) {
      logger.error('Failed to clear my list', { error: error.message }, 'GENERAL');
      return false;
    }
  }

  // Playback Positions
  getPlaybackPosition(id, type) {
    try {
      const positions = localStorage.getItem(STORAGE_KEYS.PLAYBACK_POSITIONS);
      if (!positions) return null;
      
      const parsed = JSON.parse(positions);
      const key = `${type}_${id}`;
      const position = parsed[key] || null;
      
      if (position) {
        logger.debug('Retrieved playback position', {
          id,
          type,
          position: position.position,
          duration: position.duration
        }, 'GENERAL');
      }
      
      return position;
    } catch (error) {
      logger.error('Failed to get playback position', {
        id,
        type,
        error: error.message
      }, 'GENERAL');
      return null;
    }
  }

  setPlaybackPosition(id, type, position, duration) {
    try {
      const positions = localStorage.getItem(STORAGE_KEYS.PLAYBACK_POSITIONS);
      const parsed = positions ? JSON.parse(positions) : {};
      const key = `${type}_${id}`;
      
      parsed[key] = {
        position,
        duration,
        timestamp: Date.now()
      };
      
      localStorage.setItem(STORAGE_KEYS.PLAYBACK_POSITIONS, JSON.stringify(parsed));
      
      logger.trace('Saved playback position', {
        id,
        type,
        position,
        duration,
        percentage: duration > 0 ? ((position / duration) * 100).toFixed(1) : 0
      }, 'GENERAL');
      
      return true;
    } catch (error) {
      logger.error('Failed to set playback position', {
        id,
        type,
        position,
        duration,
        error: error.message
      }, 'GENERAL');
      return false;
    }
  }

  clearPlaybackPositions() {
    try {
      localStorage.removeItem(STORAGE_KEYS.PLAYBACK_POSITIONS);
      logger.info('Playback positions cleared', {}, 'GENERAL');
      return true;
    } catch (error) {
      logger.error('Failed to clear playback positions', { error: error.message }, 'GENERAL');
      return false;
    }
  }

  // Generic storage operations
  set(key, value) {
    try {
      const serialized = JSON.stringify(value);
      localStorage.setItem(key, serialized);
      logger.debug('Storage set', { key, size: serialized.length }, 'GENERAL');
      return true;
    } catch (error) {
      logger.error('Storage set failed', {
        key,
        error: error.message
      }, 'GENERAL');
      return false;
    }
  }

  get(key, defaultValue = null) {
    try {
      const item = localStorage.getItem(key);
      if (item === null) return defaultValue;
      
      const parsed = JSON.parse(item);
      logger.debug('Storage get', { key }, 'GENERAL');
      return parsed;
    } catch (error) {
      logger.error('Storage get failed', {
        key,
        error: error.message
      }, 'GENERAL');
      return defaultValue;
    }
  }

  remove(key) {
    try {
      localStorage.removeItem(key);
      logger.debug('Storage remove', { key }, 'GENERAL');
      return true;
    } catch (error) {
      logger.error('Storage remove failed', {
        key,
        error: error.message
      }, 'GENERAL');
      return false;
    }
  }

  clear() {
    try {
      localStorage.clear();
      logger.warn('All storage cleared', {}, 'GENERAL');
      return true;
    } catch (error) {
      logger.error('Storage clear failed', { error: error.message }, 'GENERAL');
      return false;
    }
  }

  getStats() {
    const stats = {
      watchHistory: this.getWatchHistory().length,
      myList: this.getMyList().length,
      playbackPositions: 0
    };

    try {
      const positions = localStorage.getItem(STORAGE_KEYS.PLAYBACK_POSITIONS);
      if (positions) {
        stats.playbackPositions = Object.keys(JSON.parse(positions)).length;
      }
    } catch (e) {
      // Ignore
    }

    logger.debug('Storage stats', stats, 'GENERAL');
    return stats;
  }

  // API Data Caching Methods
  // Cache TTL: 5 minutes (same as server-side cache)
  CACHE_TTL = 5 * 60 * 1000;

  getCachedChannels() {
    try {
      const cached = localStorage.getItem(STORAGE_KEYS.CHANNELS_CACHE);
      if (!cached) return null;

      const parsed = JSON.parse(cached);
      const age = Date.now() - parsed.timestamp;
      
      logger.debug('Retrieved cached channels', {
        count: parsed.data?.channels?.length || 0,
        ageMs: age,
        isStale: age > this.CACHE_TTL
      }, 'GENERAL');

      return {
        data: parsed.data,
        timestamp: parsed.timestamp,
        isStale: age > this.CACHE_TTL
      };
    } catch (error) {
      logger.error('Failed to get cached channels', { error: error.message }, 'GENERAL');
      return null;
    }
  }

  setCachedChannels(data) {
    try {
      const cache = {
        data,
        timestamp: Date.now()
      };
      localStorage.setItem(STORAGE_KEYS.CHANNELS_CACHE, JSON.stringify(cache));
      logger.debug('Cached channels', {
        count: data.channels?.length || 0
      }, 'GENERAL');
      return true;
    } catch (error) {
      logger.error('Failed to cache channels', { error: error.message }, 'GENERAL');
      return false;
    }
  }

  getCachedVodCategories() {
    try {
      const cached = localStorage.getItem(STORAGE_KEYS.VOD_CATEGORIES_CACHE);
      if (!cached) return null;

      const parsed = JSON.parse(cached);
      const age = Date.now() - parsed.timestamp;
      
      logger.debug('Retrieved cached VOD categories', {
        count: parsed.data?.length || 0,
        ageMs: age,
        isStale: age > this.CACHE_TTL
      }, 'GENERAL');

      return {
        data: parsed.data,
        timestamp: parsed.timestamp,
        isStale: age > this.CACHE_TTL
      };
    } catch (error) {
      logger.error('Failed to get cached VOD categories', { error: error.message }, 'GENERAL');
      return null;
    }
  }

  setCachedVodCategories(data) {
    try {
      const cache = {
        data,
        timestamp: Date.now()
      };
      localStorage.setItem(STORAGE_KEYS.VOD_CATEGORIES_CACHE, JSON.stringify(cache));
      logger.debug('Cached VOD categories', {
        count: data.length || 0
      }, 'GENERAL');
      return true;
    } catch (error) {
      logger.error('Failed to cache VOD categories', { error: error.message }, 'GENERAL');
      return false;
    }
  }

  getCachedVodMovies(categoryId) {
    try {
      const cached = localStorage.getItem(STORAGE_KEYS.VOD_MOVIES_CACHE);
      if (!cached) return null;

      const allCache = JSON.parse(cached);
      const categoryCache = allCache[categoryId];
      
      if (!categoryCache) return null;

      const age = Date.now() - categoryCache.timestamp;
      
      logger.debug('Retrieved cached VOD movies', {
        categoryId,
        count: categoryCache.data?.length || 0,
        ageMs: age,
        isStale: age > this.CACHE_TTL
      }, 'GENERAL');

      return {
        data: categoryCache.data,
        pagination: categoryCache.pagination,
        timestamp: categoryCache.timestamp,
        isStale: age > this.CACHE_TTL
      };
    } catch (error) {
      logger.error('Failed to get cached VOD movies', {
        categoryId,
        error: error.message
      }, 'GENERAL');
      return null;
    }
  }

  setCachedVodMovies(categoryId, data, pagination) {
    try {
      let allCache = {};
      const existing = localStorage.getItem(STORAGE_KEYS.VOD_MOVIES_CACHE);
      if (existing) {
        allCache = JSON.parse(existing);
      }

      allCache[categoryId] = {
        data,
        pagination,
        timestamp: Date.now()
      };

      localStorage.setItem(STORAGE_KEYS.VOD_MOVIES_CACHE, JSON.stringify(allCache));
      logger.debug('Cached VOD movies', {
        categoryId,
        count: data.length || 0
      }, 'GENERAL');
      return true;
    } catch (error) {
      logger.error('Failed to cache VOD movies', {
        categoryId,
        error: error.message
      }, 'GENERAL');
      return false;
    }
  }

  clearApiCache() {
    try {
      localStorage.removeItem(STORAGE_KEYS.CHANNELS_CACHE);
      localStorage.removeItem(STORAGE_KEYS.CATEGORIES_CACHE);
      localStorage.removeItem(STORAGE_KEYS.VOD_CATEGORIES_CACHE);
      localStorage.removeItem(STORAGE_KEYS.VOD_MOVIES_CACHE);
      logger.info('API cache cleared', {}, 'GENERAL');
      return true;
    } catch (error) {
      logger.error('Failed to clear API cache', { error: error.message }, 'GENERAL');
      return false;
    }
  }
}

// Create singleton instance
const storageService = new StorageService();

export { storageService, STORAGE_KEYS };
export default storageService;


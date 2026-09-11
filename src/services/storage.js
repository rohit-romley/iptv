/**
 * Storage Service
 * Manages localStorage operations with logging
 */

import { logger } from '../utils/logger.js';
import { shouldKeepHistoryItem } from '../utils/watch-status.js';
import { stripLegacyCategorySuffix } from './continue-watching.js';
import { resolveVodSortby, vodListCacheKey } from '../utils/vod-sort-ui.js';
import { pruneVodMoviesCache } from '../utils/vod-cache.js';

const STORAGE_KEYS = {
  WATCH_HISTORY: 'iptv_watch_history',
  MY_LIST: 'iptv_my_list',
  PLAYBACK_POSITIONS: 'iptv_playback_positions',
  PLAYBACK_CATALOG: 'iptv_playback_catalog',
  EPISODE_PROGRESS: 'iptv_episode_progress',
  WATCHED_OVERRIDES: 'iptv_watched_overrides',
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
      // Older records carry ` - ENGLISH | CATEGORY` in the name; clean on read.
      return Array.isArray(parsed)
        ? parsed.map((entry) => (entry && typeof entry.name === 'string'
          ? { ...entry, name: stripLegacyCategorySuffix(entry.name) || entry.name }
          : entry))
        : [];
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

  removeFromWatchHistory(id, type) {
    try {
      const history = this.getWatchHistory();
      const next = history.filter((item) => {
        if (!item || item.id == null) return false;
        if (String(item.id) !== String(id)) return true;
        if (type && item.type && String(item.type) !== String(type)) return true;
        return false;
      });
      localStorage.setItem(STORAGE_KEYS.WATCH_HISTORY, JSON.stringify(next));
      logger.info('Removed from watch history', { id, type, remaining: next.length }, 'GENERAL');
      return history.length !== next.length;
    } catch (error) {
      logger.error('Failed to remove from watch history', { id, type, error: error.message }, 'GENERAL');
      return false;
    }
  }

  /**
   * Drop click-only / short-play rows from taste history.
   * Copies catalog fields into playback catalog first so Continue Watching
   * can still use in-progress titles that are not taste-eligible.
   */
  pruneWatchHistoryToThresholds() {
    const history = this.getWatchHistory();
    const overrides = this.getWatchedOverrides();
    const removedIds = [];
    const kept = [];

    for (const item of history) {
      if (item && item.id != null && item.id !== '') {
        this.rememberPlaybackCatalog(item, { touchTimestamp: false });
      }
      const keep = shouldKeepHistoryItem({
        item,
        override: item && item.id != null ? overrides[String(item.id)] : null,
        moviePosition: item ? this.getPlaybackPosition(item.id, item.type || 'vod') : null,
        episodePositions: item ? this.getEpisodeProgressList(item.id) : []
      });
      if (keep) {
        kept.push(item);
      } else if (item && item.id != null && item.id !== '') {
        removedIds.push(String(item.id));
      }
    }

    if (removedIds.length > 0) {
      try {
        localStorage.setItem(STORAGE_KEYS.WATCH_HISTORY, JSON.stringify(kept));
        logger.info('Pruned watch history to watched thresholds', {
          removed: removedIds.length,
          kept: kept.length
        }, 'GENERAL');
      } catch (error) {
        logger.error('Failed to prune watch history', { error: error.message }, 'GENERAL');
      }
    }

    return { removed: removedIds.length, kept: kept.length, removedIds };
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

  getAllPlaybackPositions() {
    try {
      const positions = localStorage.getItem(STORAGE_KEYS.PLAYBACK_POSITIONS);
      return positions ? JSON.parse(positions) : {};
    } catch (error) {
      logger.error('Failed to read playback positions', { error: error.message }, 'GENERAL');
      return {};
    }
  }

  getPlaybackCatalogMap() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.PLAYBACK_CATALOG);
      return raw ? JSON.parse(raw) : {};
    } catch (error) {
      logger.error('Failed to read playback catalog', { error: error.message }, 'GENERAL');
      return {};
    }
  }

  rememberPlaybackCatalog(item, options = {}) {
    if (!item || item.id == null || item.id === '') return false;
    const touchTimestamp = options.touchTimestamp !== false;
    try {
      const map = this.getPlaybackCatalogMap();
      const key = String(item.id);
      const prev = map[key] && typeof map[key] === 'object' ? map[key] : {};
      map[key] = {
        ...prev,
        id: item.id,
        type: item.type || prev.type || 'vod',
        name: item.name || prev.name,
        screenshot_uri: item.screenshot_uri || prev.screenshot_uri,
        logo: item.logo || prev.logo,
        description: item.description || prev.description,
        overview: item.overview || prev.overview,
        year: item.year || prev.year,
        category_name: item.category_name || prev.category_name,
        tv_genre_id: item.tv_genre_id || prev.tv_genre_id,
        director: item.director || prev.director,
        actors: item.actors || prev.actors,
        kind: item.kind || prev.kind,
        timestamp: touchTimestamp ? Date.now() : (prev.timestamp || Date.now())
      };
      localStorage.setItem(STORAGE_KEYS.PLAYBACK_CATALOG, JSON.stringify(map));
      return true;
    } catch (error) {
      logger.error('Failed to remember playback catalog', {
        id: item.id,
        error: error.message
      }, 'GENERAL');
      return false;
    }
  }

  getPlaybackCatalogItems() {
    return Object.values(this.getPlaybackCatalogMap())
      .filter((item) => item && item.id != null && item.name)
      .map((item) => ({ ...item, name: stripLegacyCategorySuffix(item.name) || item.name }))
      .sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0));
  }

  getAllEpisodeProgress() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.EPISODE_PROGRESS);
      return raw ? JSON.parse(raw) : {};
    } catch (error) {
      logger.error('Failed to read episode progress', { error: error.message }, 'GENERAL');
      return {};
    }
  }

  getEpisodeProgressMap(seriesId) {
    if (seriesId == null || seriesId === '') return {};
    const all = this.getAllEpisodeProgress();
    const row = all[String(seriesId)];
    return row && typeof row === 'object' ? row : {};
  }

  getEpisodeProgressList(seriesId) {
    return Object.entries(this.getEpisodeProgressMap(seriesId)).map(([episodeId, data]) => ({
      episodeId,
      ...(data && typeof data === 'object' ? data : {})
    }));
  }

  setEpisodeProgress(seriesId, episodeId, position, duration, extra = {}) {
    if (seriesId == null || seriesId === '' || episodeId == null || episodeId === '') return false;
    try {
      const all = this.getAllEpisodeProgress();
      const sid = String(seriesId);
      const eid = String(episodeId);
      if (!all[sid] || typeof all[sid] !== 'object') all[sid] = {};
      const prev = all[sid][eid] && typeof all[sid][eid] === 'object' ? all[sid][eid] : {};
      // G6: keep S/E numbers so Continue Watching can label "S1 · E3 · 12 min left".
      const seasonNumber = extra.season_number != null && extra.season_number !== ''
        ? extra.season_number
        : prev.season_number;
      const episodeNumber = extra.episode_number != null && extra.episode_number !== ''
        ? extra.episode_number
        : prev.episode_number;
      all[sid][eid] = {
        position,
        duration,
        timestamp: Date.now(),
        ...(seasonNumber != null ? { season_number: seasonNumber } : {}),
        ...(episodeNumber != null ? { episode_number: episodeNumber } : {})
      };
      localStorage.setItem(STORAGE_KEYS.EPISODE_PROGRESS, JSON.stringify(all));
      return true;
    } catch (error) {
      logger.error('Failed to set episode progress', {
        seriesId,
        episodeId,
        error: error.message
      }, 'GENERAL');
      return false;
    }
  }

  getWatchedOverrides() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.WATCHED_OVERRIDES);
      return raw ? JSON.parse(raw) : {};
    } catch (error) {
      logger.error('Failed to read watched overrides', { error: error.message }, 'GENERAL');
      return {};
    }
  }

  getWatchedOverride(id) {
    if (id == null || id === '') return null;
    return this.getWatchedOverrides()[String(id)] || null;
  }

  setWatchedOverride(id, value) {
    if (id == null || id === '') return false;
    try {
      const all = this.getWatchedOverrides();
      const key = String(id);
      if (value == null) {
        delete all[key];
      } else {
        all[key] = value;
      }
      localStorage.setItem(STORAGE_KEYS.WATCHED_OVERRIDES, JSON.stringify(all));
      return true;
    } catch (error) {
      logger.error('Failed to set watched override', { id, value, error: error.message }, 'GENERAL');
      return false;
    }
  }

  /**
   * Continue Watching "✕": drop one title's resume state — the movie
   * position (`<type>_<id>`) and every episode progress entry for that
   * series id. The playback-catalog snapshot stays (harmless without progress).
   */
  clearPlaybackPosition(id, type = 'vod') {
    if (id == null || id === '') return false;
    try {
      const positions = this.getAllPlaybackPositions();
      delete positions[`${type || 'vod'}_${id}`];
      localStorage.setItem(STORAGE_KEYS.PLAYBACK_POSITIONS, JSON.stringify(positions));

      const episodes = this.getAllEpisodeProgress();
      if (episodes[String(id)]) {
        delete episodes[String(id)];
        localStorage.setItem(STORAGE_KEYS.EPISODE_PROGRESS, JSON.stringify(episodes));
      }
      logger.info('Playback position cleared', { id, type }, 'GENERAL');
      return true;
    } catch (error) {
      logger.error('Failed to clear playback position', { id, type, error: error.message }, 'GENERAL');
      return false;
    }
  }

  /** Snapshot for Undo after clearPlaybackPosition. */
  getPlaybackSnapshot(id, type = 'vod') {
    if (id == null || id === '') return null;
    const episodes = this.getEpisodeProgressMap(id);
    return {
      id,
      type: type || 'vod',
      position: this.getPlaybackPosition(id, type || 'vod'),
      episodeProgress: Object.keys(episodes).length ? { ...episodes } : null
    };
  }

  /** Restore a getPlaybackSnapshot() result verbatim (timestamps preserved). */
  restorePlaybackSnapshot(snapshot) {
    if (!snapshot || snapshot.id == null || snapshot.id === '') return false;
    try {
      if (snapshot.position) {
        const positions = this.getAllPlaybackPositions();
        positions[`${snapshot.type || 'vod'}_${snapshot.id}`] = snapshot.position;
        localStorage.setItem(STORAGE_KEYS.PLAYBACK_POSITIONS, JSON.stringify(positions));
      }
      if (snapshot.episodeProgress) {
        const episodes = this.getAllEpisodeProgress();
        episodes[String(snapshot.id)] = { ...snapshot.episodeProgress };
        localStorage.setItem(STORAGE_KEYS.EPISODE_PROGRESS, JSON.stringify(episodes));
      }
      return true;
    } catch (error) {
      logger.error('Failed to restore playback snapshot', { id: snapshot.id, error: error.message }, 'GENERAL');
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

  getCachedVodMovies(categoryId, sortby) {
    try {
      const cached = localStorage.getItem(STORAGE_KEYS.VOD_MOVIES_CACHE);
      if (!cached) return null;

      const allCache = JSON.parse(cached);
      const cacheKey = vodListCacheKey(categoryId, sortby);
      const categoryCache = allCache[cacheKey]
        || (resolveVodSortby(sortby) === 'added' ? allCache[categoryId] : null);

      if (!categoryCache) return null;

      const age = Date.now() - categoryCache.timestamp;
      
      logger.debug('Retrieved cached VOD movies', {
        categoryId,
        cacheKey,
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

  setCachedVodMovies(categoryId, data, pagination, sortby) {
    try {
      let allCache = {};
      const existing = localStorage.getItem(STORAGE_KEYS.VOD_MOVIES_CACHE);
      if (existing) {
        allCache = JSON.parse(existing);
      }

      const cacheKey = vodListCacheKey(categoryId, sortby);
      allCache[cacheKey] = {
        data,
        pagination,
        timestamp: Date.now()
      };

      // Cap the cache (agent D's prune: new object, 20 entries / 1 MiB defaults).
      allCache = pruneVodMoviesCache(allCache);

      localStorage.setItem(STORAGE_KEYS.VOD_MOVIES_CACHE, JSON.stringify(allCache));
      logger.debug('Cached VOD movies', {
        categoryId,
        cacheKey,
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

  clearCachedVodMovies(categoryId, sortby) {
    try {
      const existing = localStorage.getItem(STORAGE_KEYS.VOD_MOVIES_CACHE);
      if (!existing) return true;

      const allCache = JSON.parse(existing);
      const cacheKey = vodListCacheKey(categoryId, sortby);
      delete allCache[cacheKey];
      if (resolveVodSortby(sortby) === 'added') {
        delete allCache[categoryId];
      }

      localStorage.setItem(STORAGE_KEYS.VOD_MOVIES_CACHE, JSON.stringify(allCache));
      return true;
    } catch (error) {
      logger.error('Failed to clear cached VOD movies', {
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

  /**
   * Find a full cached VOD movie record by id, scanning every cached
   * category bucket. Returns the record or null (no portal call).
   */
  findCachedVodMovieById(vodId) {
    if (vodId == null || vodId === '') return null;
    try {
      const cached = localStorage.getItem(STORAGE_KEYS.VOD_MOVIES_CACHE);
      if (!cached) return null;
      const allCache = JSON.parse(cached);
      const target = String(vodId);
      for (const bucket of Object.values(allCache || {})) {
        const list = bucket && bucket.data;
        if (!Array.isArray(list)) continue;
        const match = list.find((movie) => movie && movie.id != null && String(movie.id) === target);
        if (match) return match;
      }
      return null;
    } catch (error) {
      logger.error('Failed to find cached VOD movie', {
        vodId,
        error: error.message
      }, 'GENERAL');
      return null;
    }
  }

  /**
   * B2: find a cached poster's image fields for a VOD id by scanning every
   * cached category bucket. Used to backfill Continue Watching tiles whose
   * playback-catalog records predate poster storage.
   */
  findCachedVodPoster(vodId) {
    const match = this.findCachedVodMovieById(vodId);
    if (match && (match.screenshot_uri || match.logo)) {
      return {
        screenshot_uri: match.screenshot_uri || match.logo || '',
        logo: match.logo || match.screenshot_uri || ''
      };
    }
    return null;
  }
}

// Create singleton instance
const storageService = new StorageService();

export { storageService, STORAGE_KEYS };
export default storageService;


/**
 * API Service
 * Handles all API requests with logging and error handling
 */

import { CONFIG } from '../config.js';
import { logger } from '../utils/logger.js';
import { buildVodMoviesUrl } from '../utils/vod-sort-ui.js';

/** Query string from an object; empty / null values are dropped. */
function buildQuery(params) {
  const search = new URLSearchParams();
  Object.entries(params || {}).forEach(([key, value]) => {
    if (value == null || value === '') return;
    search.set(key, String(value));
  });
  const text = search.toString();
  return text ? `?${text}` : '';
}

class ApiService {
  constructor() {
    this.baseUrl = window.location.origin;
    // In-flight TMDB meta requests keyed by URL: the hero and the detail
    // modal often ask for the same title within the same second.
    this.metaInFlight = new Map();
    logger.api.info('API Service initialized', { baseUrl: this.baseUrl });
  }

  /**
   * GET a JSON document, deduping identical in-flight requests by URL.
   * Resolves `null` on a non-OK response (TMDB meta is best-effort UI sugar).
   */
  fetchJsonDeduped(url) {
    const pending = this.metaInFlight.get(url);
    if (pending) return pending;
    const promise = this.request(url)
      .then(async (response) => {
        if (!response.ok) {
          logger.api.debug('Meta request not OK', { url, status: response.status });
          return null;
        }
        return response.json();
      })
      .catch((error) => {
        logger.api.warn('Meta request failed', { url, error: error.message });
        return null;
      })
      .finally(() => {
        this.metaInFlight.delete(url);
      });
    this.metaInFlight.set(url, promise);
    return promise;
  }

  /**
   * TMDB title metadata (backdrop, overview, cast, seasons, similar…).
   * @param {string|number} id portal VOD id
   * @param {{ title?: string, year?: string|number, kind?: 'auto'|'movie'|'series', category?: string }} [options]
   * @returns {Promise<object|null>} parsed JSON (`{ found:false, reason }` included) or null on non-OK
   */
  fetchTitleMeta(id, { title, year, kind = 'auto', category } = {}) {
    if (id == null || id === '') return Promise.resolve(null);
    const url = `/api/vod/${encodeURIComponent(String(id))}/meta${buildQuery({ title, year, kind: kind || 'auto', category })}`;
    return this.fetchJsonDeduped(url);
  }

  /**
   * TMDB season metadata (episode names, stills, overviews).
   * @param {string|number} id portal VOD id
   * @param {number} seasonNumber 1-based season number
   * @param {{ title?: string, year?: string|number }} [options]
   */
  fetchSeasonMeta(id, seasonNumber, { title, year } = {}) {
    if (id == null || id === '' || seasonNumber == null || seasonNumber === '') return Promise.resolve(null);
    const url = `/api/vod/${encodeURIComponent(String(id))}/meta/season/${encodeURIComponent(String(seasonNumber))}${buildQuery({ title, year })}`;
    return this.fetchJsonDeduped(url);
  }

  /**
   * One portal VOD record by id (`GET /api/vod/item/:id`) for deep links whose
   * title is not in any client cache. The server answers `{ found, item }`
   * with a portal-shaped `item` (`id, name, screenshot_uri, logo, year,
   * category_id, category_name, director, actors, kind, tmdb_id`).
   * @param {string|number} id portal VOD id
   * @returns {Promise<object|null>} the item, or null when not found / 404 / network error
   */
  async fetchVodItem(id) {
    if (id == null || String(id).trim() === '') return null;
    const url = `/api/vod/item/${encodeURIComponent(String(id).trim())}`;
    const data = await this.fetchJsonDeduped(url);
    if (!data || data.found === false || !data.item || typeof data.item !== 'object') return null;
    return data.item;
  }

  async request(url, options = {}) {
    const fullUrl = url.startsWith('http') ? url : `${this.baseUrl}${url}`;
    
    try {
      const response = await logger.logRequest(fullUrl, options, 'API');
      return response;
    } catch (error) {
      logger.api.error('Request failed', {
        url: fullUrl,
        error: {
          message: error.message,
          stack: error.stack
        }
      });
      throw error;
    }
  }

  /**
   * Extract error message from response body
   * @param {Response} response - Fetch response object
   * @returns {Promise<string>} Error message
   */
  async getErrorMessage(response) {
    let errorMessage = `HTTP ${response.status}: ${response.statusText}`;
    try {
      const errorData = await response.json();
      if (errorData.error) {
        errorMessage = errorData.error;
      }
    } catch (e) {
      // If parsing fails, use the default error message
    }
    return errorMessage;
  }

  async fetchChannels(page = 1, limit = 50) {
    logger.api.info('Fetching channels', { page, limit });
    const timer = logger.startTimer(`fetchChannels(page=${page})`);
    
    try {
      const response = await this.request(`/api/channels?page=${page}&limit=${limit}`);
      
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }
      
      const data = await response.json();
      const duration = timer.end({ 
        channelCount: data.channels?.length || 0,
        totalPages: data.pagination?.total_pages || 0
      });
      
      logger.api.debug('Channels fetched successfully', {
        page,
        channels: data.channels?.length || 0,
        categories: data.categories?.length || 0,
        duration: `${duration.toFixed(2)}ms`
      });
      
      return data;
    } catch (error) {
      timer.end({ error: true });
      logger.api.error('Failed to fetch channels', {
        page,
        limit,
        error: {
          message: error.message,
          stack: error.stack
        }
      });
      throw error;
    }
  }

  async fetchVodCategories() {
    logger.api.info('Fetching VOD categories');
    const timer = logger.startTimer('fetchVodCategories');
    
    try {
      const response = await this.request('/api/vod/categories');
      
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }
      
      const data = await response.json();
      timer.end({ categoryCount: data.categories?.length || 0 });
      
      logger.api.debug('VOD categories fetched', {
        count: data.categories?.length || 0
      });
      
      return data;
    } catch (error) {
      timer.end({ error: true });
      logger.api.error('Failed to fetch VOD categories', {
        error: {
          message: error.message,
          stack: error.stack
        }
      });
      throw error;
    }
  }

  async fetchMostWatched(page = 1) {
    logger.api.info('Fetching most watched VOD', { page });
    const timer = logger.startTimer(`fetchMostWatched(page=${page})`);

    try {
      const response = await this.request(`/api/vod/most-watched?page=${page}`);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }
      const data = await response.json();
      timer.end({ movieCount: data.movies?.length || 0 });
      return data;
    } catch (error) {
      timer.end({ error: true });
      logger.api.error('Failed to fetch most watched VOD', {
        page,
        error: {
          message: error.message,
          stack: error.stack
        }
      });
      throw error;
    }
  }

  /**
   * Drop taste watch_events and invalidate rec_cache.
   * @param {Array<string|number>} ids
   * @param {string[]} [names]
   */
  async removeWatchEvents(ids = [], names = []) {
    logger.api.info('Removing watch events', {
      idCount: Array.isArray(ids) ? ids.length : 0,
      nameCount: Array.isArray(names) ? names.length : 0
    });
    const response = await this.request('/api/vod/watch-events/remove', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ids: Array.isArray(ids) ? ids : [],
        names: Array.isArray(names) ? names : []
      })
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }
    return response.json();
  }

  /**
   * Personalized Home rows (For You / Because you watched / Trending).
   * @param {object[]} history - browser watch history
   * @param {{ skipLlm?: boolean }} [options]
   */
  async fetchRecommendations(history = [], options = {}) {
    logger.api.info('Fetching VOD recommendations', {
      historyCount: Array.isArray(history) ? history.length : 0
    });
    const timer = logger.startTimer('fetchRecommendations');

    try {
      const response = await this.request('/api/vod/recommendations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          history: Array.isArray(history) ? history : [],
          skipLlm: options.skipLlm === true
        })
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }
      const data = await response.json();
      timer.end({ groupCount: Array.isArray(data.groups) ? data.groups.length : 0 });
      return data;
    } catch (error) {
      timer.end({ error: true });
      logger.api.error('Failed to fetch VOD recommendations', {
        error: {
          message: error.message,
          stack: error.stack
        }
      });
      throw error;
    }
  }

  async fetchVodMovies(categoryId, page = 1, search = '', options = {}) {
    logger.api.info('Fetching VOD movies', { categoryId, page, search, sortby: options.sortby });
    const timer = logger.startTimer(`fetchVodMovies(cat=${categoryId}, page=${page})`);
    
    try {
      let url = buildVodMoviesUrl(categoryId, page, search, options.sortby);
      // B1: opt-in series flags (expensive portal probes — callers must ask).
      if (options.detectSeries === true) {
        url += '&detect_series=true';
      }
      
      const response = await this.request(url);
      
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }
      
      const data = await response.json();
      timer.end({ 
        movieCount: data.movies?.length || 0,
        totalPages: data.page_count || 0
      });
      
      logger.api.debug('VOD movies fetched', {
        categoryId,
        page,
        search,
        movies: data.movies?.length || 0,
        totalPages: data.page_count || 0
      });
      
      return data;
    } catch (error) {
      timer.end({ error: true });
      logger.api.error('Failed to fetch VOD movies', {
        categoryId,
        page,
        search,
        error: {
          message: error.message,
          stack: error.stack
        }
      });
      throw error;
    }
  }

  async fetchSeasons(seriesId) {
    logger.api.info('Fetching series seasons', { seriesId });
    const timer = logger.startTimer(`fetchSeasons(${seriesId})`);
    
    try {
      const response = await this.request(`/api/vod/${seriesId}/seasons`);
      
      if (!response.ok) {
        const errorMessage = await this.getErrorMessage(response);
        throw new Error(errorMessage);
      }
      
      const data = await response.json();
      timer.end({ seasonCount: data.seasons?.length || 0 });
      
      logger.api.debug('Seasons fetched', {
        seriesId,
        seasons: data.seasons?.length || 0
      });
      
      return data;
    } catch (error) {
      timer.end({ error: true });
      
      // "This is not a series" is expected behavior for movies, not an error
      const isExpectedError = error.message && error.message.includes('This is not a series');
      
      if (isExpectedError) {
        logger.api.debug('Item is not a series', { seriesId });
      } else {
        logger.api.error('Failed to fetch seasons', {
          seriesId,
          error: {
            message: error.message,
            stack: error.stack
          }
        });
      }
      
      throw error;
    }
  }

  async fetchEpisodes(seriesId, seasonId) {
    logger.api.info('Fetching season episodes', { seriesId, seasonId });
    const timer = logger.startTimer(`fetchEpisodes(${seriesId}/${seasonId})`);
    
    try {
      const response = await this.request(`/api/vod/${seriesId}/seasons/${seasonId}/episodes`);
      
      if (!response.ok) {
        const errorMessage = await this.getErrorMessage(response);
        throw new Error(errorMessage);
      }
      
      const data = await response.json();
      timer.end({ episodeCount: data.episodes?.length || 0 });
      
      logger.api.debug('Episodes fetched', {
        seriesId,
        seasonId,
        episodes: data.episodes?.length || 0
      });
      
      return data;
    } catch (error) {
      timer.end({ error: true });
      logger.api.error('Failed to fetch episodes', {
        seriesId,
        seasonId,
        error: {
          message: error.message,
          stack: error.stack
        }
      });
      throw error;
    }
  }

  async globalSearch(query, type = 'all', limit = 50) {
    logger.api.info('Performing global search', { query, type, limit });
    const timer = logger.startTimer(`globalSearch("${query}")`);
    
    try {
      const params = new URLSearchParams({
        q: query,
        type: type,
        limit: limit.toString()
      });
      
      const response = await this.request(`/api/search?${params}`);
      
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }
      
      const data = await response.json();
      timer.end({ 
        vodResults: data.vod?.length || 0,
        liveResults: data.live?.length || 0,
        total: data.total || 0
      });
      
      logger.api.debug('Global search completed', {
        query,
        vodResults: data.vod?.length || 0,
        liveResults: data.live?.length || 0,
        total: data.total || 0
      });
      
      return data;
    } catch (error) {
      timer.end({ error: true });
      logger.api.error('Global search failed', {
        query,
        type,
        error: {
          message: error.message,
          stack: error.stack
        }
      });
      throw error;
    }
  }

  getStreamUrl(channelId) {
    const url = `${this.baseUrl}/stream/${channelId}`;
    logger.api.debug('Generated stream URL', { channelId, url });
    return url;
  }

  getVodUrl(vodId, seasonId = null, episodeId = null, pin = CONFIG.API.DEFAULT_VOD_PIN) {
    let url = `${this.baseUrl}/vod/${vodId}`;
    const params = [];
    if (seasonId && episodeId) {
      params.push(`season_id=${seasonId}`);
      params.push(`episode_id=${episodeId}`);
    }
    if (pin) {
      params.push(`pin=${encodeURIComponent(pin)}`);
    }
    if (params.length > 0) {
      url += `?${params.join('&')}`;
    }
    logger.api.debug('Generated VOD URL', { vodId, seasonId, episodeId, url });
    return url;
  }

  getPlaylistUrl() {
    const url = `${this.baseUrl}/playlist.m3u`;
    logger.api.debug('Generated playlist URL', { url });
    return url;
  }

  getVodPlaylistUrl() {
    const url = `${this.baseUrl}/vod-playlist.m3u`;
    logger.api.debug('Generated VOD playlist URL', { url });
    return url;
  }
}

// Create singleton instance
const apiService = new ApiService();

export { apiService };
export default apiService;


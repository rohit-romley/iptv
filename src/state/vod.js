/**
 * VOD State Management
 * Manages VOD categories, movies, and pagination
 */

import { logger } from '../utils/logger.js';
import { resolveVodListCachePlan } from '../utils/vod-cache.js';
import { resolveVodSortby, vodListCacheKey } from '../utils/vod-sort-ui.js';
import { sortEpisodesAscending, sortSeasonsAscending } from '../utils/vod-click.js';
import { store } from './store.js';
import { apiService } from '../services/api.js';
import { storageService } from '../services/storage.js';

class VodState {
  constructor() {
    this.viewMode = 'categories'; // 'categories', 'movies', 'seasons', 'episodes'
    this.currentSeries = null;
    this.currentSeason = null;
    this.sortby = 'added';
    this.categoryCache = {}; // Cache movies by category:sort
    this.refreshingCategoryIds = new Set();
    // B1: series-probe results so movie clicks never re-hit /seasons.
    this.knownSeriesIds = new Set();
    this.knownMovieIds = new Set();

    this.pagination = this._createDefaultPagination();
    
    logger.state.info('VOD state initialized');
  }

  /**
   * Create a default pagination object with proper Set for loadingPages
   */
  _createDefaultPagination(categoryId = null) {
    return {
      categoryId,
      totalPages: 0,
      loadedPages: 0,
      totalItems: 0,
      hasMore: false,
      backgroundLoading: false,
      loadingPages: new Set()
    };
  }

  /**
   * Restore pagination from cached data, ensuring loadingPages is a proper Set
   * JSON.stringify doesn't preserve Sets, so we need to recreate them
   */
  _restorePagination(cached, categoryId = null) {
    if (!cached) {
      return this._createDefaultPagination(categoryId);
    }
    
    return {
      categoryId: cached.categoryId || categoryId,
      totalPages: cached.totalPages || 0,
      loadedPages: cached.loadedPages || 0,
      totalItems: cached.totalItems || 0,
      hasMore: cached.hasMore || false,
      backgroundLoading: false, // Always reset this on restore
      loadingPages: new Set() // Always create a fresh Set (cached Set becomes {} via JSON)
    };
  }

  async loadCategories(useCache = true) {
    logger.state.info('Loading VOD categories');

    // Try to load from cache first
    if (useCache) {
      const cached = storageService.getCachedVodCategories();
      if (cached && cached.data) {
        logger.state.info('Loading VOD categories from cache', {
          count: cached.data.length,
          isStale: cached.isStale
        });

        const categories = cached.data;

        store.setState({
          vodCategories: categories
        }, 'vodState.loadCategories.cache');

        // If cache is stale, refresh in background
        if (cached.isStale) {
          logger.state.info('VOD categories cache is stale, refreshing in background');
          this.loadCategories(false).catch(err => {
            logger.state.warn('Background refresh failed', { error: err.message });
          });
        }

        return categories;
      }
    }

    const timer = logger.startTimer('loadVodCategories');

    try {
      const data = await apiService.fetchVodCategories();
      const categories = data.categories || [];

      // Cache the categories
      storageService.setCachedVodCategories(categories);

      store.setState({
        vodCategories: categories
      }, 'vodState.loadCategories');

      timer.end({ count: categories.length });

      logger.state.info('VOD categories loaded from API', {
        count: categories.length
      });

      return categories;

    } catch (error) {
      timer.end({ error: true });
      logger.state.error('Failed to load VOD categories', {
        error: {
          message: error.message,
          stack: error.stack
        }
      });
      throw error;
    }
  }

  _resolveSortby(options = {}) {
    return resolveVodSortby(options.sortby != null ? options.sortby : this.sortby);
  }

  _cacheKey(categoryId, sortby) {
    return vodListCacheKey(categoryId, sortby);
  }

  _writeCategoryCache(categoryId, movies, pagination, timestamp = Date.now(), sortby) {
    const key = this._cacheKey(categoryId, sortby != null ? sortby : this.sortby);
    this.categoryCache[key] = {
      movies: Array.isArray(movies) ? [...movies] : [],
      pagination: { ...pagination },
      timestamp
    };
  }

  clearCategoryListCache(categoryId, sortby) {
    const resolved = this._resolveSortby({ sortby });
    const key = this._cacheKey(categoryId, resolved);
    delete this.categoryCache[key];
    delete this.categoryCache[categoryId];
    storageService.clearCachedVodMovies(categoryId, resolved);
  }

  /** B1: remember a /seasons probe outcome (series vs movie). */
  rememberSeriesProbe(vodId, isSeries) {
    if (vodId == null || vodId === '') return;
    const key = String(vodId);
    if (isSeries) {
      this.knownSeriesIds.add(key);
      this.knownMovieIds.delete(key);
    } else {
      this.knownMovieIds.add(key);
      this.knownSeriesIds.delete(key);
    }
  }

  isKnownSeries(vodId) {
    if (vodId == null || vodId === '') return false;
    return this.knownSeriesIds.has(String(vodId));
  }

  isKnownMovie(vodId) {
    if (vodId == null || vodId === '') return false;
    return this.knownMovieIds.has(String(vodId));
  }

  /** B2: find a movie tile in any in-memory category bucket. */
  findCachedMovieById(vodId) {
    if (vodId == null || vodId === '') return null;
    const target = String(vodId);
    for (const bucket of Object.values(this.categoryCache || {})) {
      const list = bucket && bucket.movies;
      if (!Array.isArray(list)) continue;
      const match = list.find((movie) => movie && movie.id != null && String(movie.id) === target);
      if (match) return match;
    }
    return null;
  }

  _scheduleCategoryRefresh(category, initialPage, options = {}) {
    const id = this._cacheKey(category.id, this._resolveSortby(options));
    if (this.refreshingCategoryIds.has(id)) {
      return;
    }

    this.refreshingCategoryIds.add(id);
    logger.state.info('VOD movies cache is stale, refreshing in background', {
      categoryId: id
    });

    this.loadMoviesInCategory(category, initialPage, false, options)
      .then((movies) => {
        this._completeCategoryRefresh(id, category, options, movies);
      })
      .catch((err) => {
        this._completeCategoryRefresh(id, category, options, null, err);
      });
  }

  _completeCategoryRefresh(categoryId, category, options, movies, error) {
    this.refreshingCategoryIds.delete(String(categoryId));

    try {
      if (error) {
        logger.state.warn('Background refresh failed', { error: error.message });
      } else if (typeof options.onRefresh === 'function') {
        options.onRefresh(category, movies);
      }
    } finally {
      if (this.refreshingCategoryIds.size === 0 && typeof options.onRefreshSettled === 'function') {
        options.onRefreshSettled();
      }
    }
  }

  async loadMoviesInCategory(category, initialPage = 1, useCache = true, options = {}) {
    const sortby = this._resolveSortby(options);
    const publish = options.preserveViewMode !== true;

    logger.state.info('Loading movies in category', {
      categoryId: category.id,
      categoryTitle: category.title,
      initialPage,
      sortby,
      preserveViewMode: options.preserveViewMode === true,
      useCache
    });

    // Home-row prefetch must not flip seasons/episodes back to movies
    const shouldSetMoviesView = options.preserveViewMode !== true;
    const cacheKey = this._cacheKey(category.id, sortby);

    const legacyMemory = sortby === 'added' ? this.categoryCache[category.id] : null;
    const plan = resolveVodListCachePlan({
      useCache,
      memoryCache: this.categoryCache[cacheKey] || legacyMemory || null,
      storageCache: useCache ? storageService.getCachedVodMovies(category.id, sortby) : null
    });

    if (plan.source === 'memory') {
      const memCached = this.categoryCache[cacheKey] || legacyMemory;
      logger.state.info('Using in-memory cached category data', {
        categoryId: category.id,
        cachedMovies: memCached.movies.length,
        cachedPages: memCached.pagination.loadedPages,
        refresh: plan.refresh
      });

      if (publish) {
        this.sortby = sortby;
        store.setState({
          vodMovies: memCached.movies,
          currentVodCategory: category
        }, 'vodState.loadMoviesInCategory.memCache');

        this.pagination = this._restorePagination(memCached.pagination, category.id);
        if (shouldSetMoviesView) {
          this.viewMode = 'movies';
        }
      }

      if (plan.refresh) {
        this._scheduleCategoryRefresh(category, initialPage, options);
      }

      return memCached.movies;
    }

    if (plan.source === 'storage') {
      const cached = storageService.getCachedVodMovies(category.id, sortby);
      logger.state.info('Using localStorage cached category data', {
        categoryId: category.id,
        cachedMovies: cached.data.length,
        isStale: cached.isStale
      });

      if (publish) {
        this.sortby = sortby;
        store.setState({
          vodMovies: cached.data,
          currentVodCategory: category
        }, 'vodState.loadMoviesInCategory.storageCache');

        this.pagination = this._restorePagination(cached.pagination, category.id);
        if (!cached.pagination) {
          this.pagination.loadedPages = 1;
          this.pagination.totalItems = cached.data.length;
        }

        this._writeCategoryCache(category.id, cached.data, this.pagination, cached.timestamp, sortby);

        if (shouldSetMoviesView) {
          this.viewMode = 'movies';
        }
      } else {
        this._writeCategoryCache(category.id, cached.data, cached.pagination || this._createDefaultPagination(category.id), cached.timestamp, sortby);
      }

      if (plan.refresh) {
        this._scheduleCategoryRefresh(category, initialPage, options);
      }

      return cached.data;
    }

    if (publish) {
      this.pagination = this._createDefaultPagination(category.id);
      if (shouldSetMoviesView) {
        this.viewMode = 'movies';
      }
    }

    const movies = await this.loadMoviePages(category, initialPage, 1, { sortby, publish });
    if (publish) {
      this.sortby = sortby;
    }

    return movies;
  }

  async loadMoviePages(category, startPage, numPages, extras = {}) {
    const sortby = this._resolveSortby(extras);
    const publish = extras.publish !== false;

    if (!publish) {
      const data = await apiService.fetchVodMovies(category.id, startPage, '', { sortby });
      const movies = data.movies || [];
      const pagination = {
        ...this._createDefaultPagination(category.id),
        totalPages: data.page_count || 0,
        totalItems: data.total_items || 0,
        loadedPages: 1,
        hasMore: 1 < (data.page_count || 0)
      };
      this._writeCategoryCache(category.id, movies, pagination, Date.now(), sortby);
      storageService.setCachedVodMovies(category.id, movies, pagination, sortby);
      return movies;
    }

    // Load first page to get pagination info
    if (this.pagination.totalPages === 0 && startPage === 1) {
      logger.state.debug('Loading first page to get pagination info', {
        categoryId: category.id
      });

      try {
        const data = await apiService.fetchVodMovies(category.id, 1, '', { sortby });
        
        this.pagination.totalPages = data.page_count || 0;
        this.pagination.totalItems = data.total_items || 0;
        this.pagination.loadedPages = 1;
        this.pagination.hasMore = this.pagination.loadedPages < this.pagination.totalPages;

        const movies = data.movies || [];

        store.setState({
          vodMovies: movies,
          currentVodCategory: category
        }, 'vodState.loadMoviePages.first');

        this._writeCategoryCache(category.id, movies, this.pagination, Date.now(), sortby);

        // Cache in localStorage
        storageService.setCachedVodMovies(category.id, movies, this.pagination, sortby);

        logger.state.info('First page loaded', {
          categoryId: category.id,
          movies: movies.length,
          totalPages: this.pagination.totalPages,
          totalItems: this.pagination.totalItems
        });

        return movies;

      } catch (error) {
        logger.state.error('Failed to load first page', {
          categoryId: category.id,
          error: {
            message: error.message,
            stack: error.stack
          }
        });
        throw error;
      }
    }

    // Load multiple pages in parallel
    const endPage = Math.min(startPage + numPages - 1, this.pagination.totalPages);
    const pagesToLoad = [];

    for (let page = startPage; page <= endPage; page++) {
      if (!this.pagination.loadingPages.has(page) && page <= this.pagination.totalPages) {
        pagesToLoad.push(page);
        this.pagination.loadingPages.add(page);
      }
    }

    if (pagesToLoad.length === 0) {
      logger.state.debug('No new pages to load', {
        categoryId: category.id,
        requestedRange: `${startPage}-${endPage}`
      });
      return store.getState().vodMovies || [];
    }

    logger.state.info('Loading multiple movie pages', {
      categoryId: category.id,
      pages: pagesToLoad,
      count: pagesToLoad.length
    });

    const timer = logger.startTimer(`loadMoviePages(${category.id}, pages: ${pagesToLoad.join(',')})`);

    try {
      const loadPromises = pagesToLoad.map(page =>
        apiService.fetchVodMovies(category.id, page, '', { sortby })
          .then(data => ({ page, data }))
          .catch(err => {
            logger.state.error('Page load failed', {
              categoryId: category.id,
              page,
              error: err.message
            });
            this.pagination.loadingPages.delete(page);
            return null;
          })
      );

      const results = await Promise.all(loadPromises);

      // Process results
      const currentMovies = store.getState().vodMovies || [];
      let allMovies = [...currentMovies];

      for (const result of results) {
        if (!result) continue;

        const { page, data } = result;

        if (data.movies && Array.isArray(data.movies)) {
          allMovies = allMovies.concat(data.movies);
        }

        this.pagination.loadedPages = Math.max(this.pagination.loadedPages, page);
        this.pagination.loadingPages.delete(page);
      }

      // Remove duplicates by ID
      const uniqueMovies = [];
      const seenIds = new Set();
      for (const movie of allMovies) {
        if (movie.id && !seenIds.has(String(movie.id))) {
          seenIds.add(String(movie.id));
          uniqueMovies.push(movie);
        }
      }

      this.pagination.hasMore = this.pagination.loadedPages < this.pagination.totalPages;

      this._writeCategoryCache(category.id, uniqueMovies, this.pagination, Date.now(), sortby);

      // Update localStorage cache
      storageService.setCachedVodMovies(category.id, uniqueMovies, this.pagination, sortby);

      store.setState({
        vodMovies: uniqueMovies
      }, 'vodState.loadMoviePages.multi');

      const duration = timer.end({
        pagesLoaded: pagesToLoad.length,
        totalMovies: uniqueMovies.length
      });

      logger.state.info('Movie pages loaded', {
        categoryId: category.id,
        pagesLoaded: pagesToLoad.length,
        totalMovies: uniqueMovies.length,
        loadedPages: this.pagination.loadedPages,
        totalPages: this.pagination.totalPages,
        duration: `${duration.toFixed(2)}ms`
      });

      return uniqueMovies;

    } catch (error) {
      timer.end({ error: true });
      logger.state.error('Failed to load movie pages', {
        categoryId: category.id,
        pages: pagesToLoad,
        error: {
          message: error.message,
          stack: error.stack
        }
      });
      throw error;
    }
  }

  async loadMore(numPagesToLoad = 10) {
    const currentCategory = store.getState().currentVodCategory;
    
    if (!currentCategory) {
      logger.state.warn('Cannot load more: no current category');
      return null;
    }

    if (!this.pagination.hasMore) {
      logger.state.debug('No more movies to load');
      return null;
    }

    if (this.pagination.backgroundLoading) {
      logger.state.warn('Background loading already in progress');
      return null;
    }

    this.pagination.backgroundLoading = true;

    try {
      const nextPage = this.pagination.loadedPages + 1;
      // Load multiple pages at once (default 10 pages to get ~100 items)
      logger.state.info('Loading more movies', {
        category: currentCategory.title,
        startPage: nextPage,
        numPages: numPagesToLoad
      });
      return await this.loadMoviePages(currentCategory, nextPage, numPagesToLoad);
    } finally {
      this.pagination.backgroundLoading = false;
    }
  }

  async searchMovies(query) {
    const currentCategory = store.getState().currentVodCategory;
    const movies = store.getState().vodMovies || [];

    if (!query || query.trim() === '') {
      logger.state.debug('Empty search query, returning all movies');
      return movies;
    }

    // Client-side filtering
    const lowerQuery = query.toLowerCase();
    const filtered = movies.filter(m =>
      (m.name || '').toLowerCase().includes(lowerQuery)
    );

    logger.state.info('Movies filtered (client-side)', {
      query,
      totalMovies: movies.length,
      filteredMovies: filtered.length
    });

    // Server-side search if category is set
    if (currentCategory) {
      try {
        const timer = logger.startTimer('searchMovies(server)');
        const data = await apiService.fetchVodMovies(currentCategory.id, 1, query, { sortby: this.sortby });
        timer.end({ results: data.movies?.length || 0 });

        logger.state.info('Movies searched (server-side)', {
          query,
          results: data.movies?.length || 0
        });

        return data.movies || [];
      } catch (error) {
        logger.state.error('Server-side search failed, using client-side results', {
          query,
          error: error.message
        });
        return filtered;
      }
    }

    return filtered;
  }

  /**
   * Fetch a series' seasons. Legacy drill-down callers flip `viewMode` to
   * 'seasons'; `{ silent: true }` (detail modal) only fetches + sorts and
   * leaves viewMode / current series / store rows untouched.
   */
  async loadSeasons(series, options = {}) {
    const silent = options.silent === true;
    logger.state.info('Loading seasons for series', {
      seriesId: series.id,
      seriesName: series.name,
      silent
    });

    try {
      const data = await apiService.fetchSeasons(series.id);
      // G5: S1-first ascending by numeric season_number.
      const seasons = sortSeasonsAscending(data.seasons || []);

      this.rememberSeriesProbe(series.id, true);
      if (silent) return seasons;

      this.currentSeries = series;
      this.viewMode = 'seasons';

      store.setState({
        vodSeasons: seasons,
        currentSeries: series
      }, 'vodState.loadSeasons');

      logger.state.info('Seasons loaded', {
        seriesId: series.id,
        seasonCount: seasons.length
      });

      return seasons;

    } catch (error) {
      // "This is not a series" is expected behavior for movies, not an error
      const isExpectedError = error.message && error.message.includes('This is not a series');
      
      if (isExpectedError) {
        this.rememberSeriesProbe(series.id, false);
        logger.state.debug('Item is not a series', { 
          seriesId: series.id,
          seriesName: series.name 
        });
      } else {
        logger.state.error('Failed to load seasons', {
          seriesId: series.id,
          error: {
            message: error.message,
            stack: error.stack
          }
        });
      }
      
      throw error;
    }
  }

  /**
   * Fetch one season's episodes. `{ silent: true, series }` (detail modal)
   * fetches for the given series without touching viewMode / current season.
   */
  async loadEpisodes(season, options = {}) {
    const silent = options.silent === true;
    const series = options.series || this.currentSeries;
    if (!series) {
      throw new Error('No current series set');
    }

    logger.state.info('Loading episodes for season', {
      seriesId: series.id,
      seasonId: season.id,
      seasonName: season.name,
      silent
    });

    try {
      const data = await apiService.fetchEpisodes(series.id, season.id);
      // B4: E1-first ascending (portal returns newest-first).
      const episodes = sortEpisodesAscending(data.episodes || []);

      if (silent) return episodes;

      this.currentSeason = season;
      this.viewMode = 'episodes';

      store.setState({
        vodEpisodes: episodes,
        currentSeason: season
      }, 'vodState.loadEpisodes');

      logger.state.info('Episodes loaded', {
        seriesId: series.id,
        seasonId: season.id,
        episodeCount: episodes.length
      });

      return episodes;

    } catch (error) {
      logger.state.error('Failed to load episodes', {
        seriesId: series.id,
        seasonId: season.id,
        error: {
          message: error.message,
          stack: error.stack
        }
      });
      throw error;
    }
  }

  /**
   * Playback context for an episode started outside the seasons/episodes
   * drill-down (detail modal). Sets what `playEpisode` /
   * `resolveNextEpisodeTarget` read (current series + season, `vodSeasons`
   * for the cross-season step, `vodEpisodes`) without changing `viewMode`,
   * so the Home rows underneath stay consistent with the DOM.
   */
  setSeriesContext(series, season = null, { seasons, episodes } = {}) {
    if (!series) return;
    this.currentSeries = series;
    this.currentSeason = season || null;
    this.rememberSeriesProbe(series.id, true);

    const patch = { currentSeries: series, currentSeason: season || null };
    if (Array.isArray(seasons)) patch.vodSeasons = sortSeasonsAscending(seasons);
    if (Array.isArray(episodes)) patch.vodEpisodes = sortEpisodesAscending(episodes);
    store.setState(patch, 'vodState.setSeriesContext');

    logger.state.debug('Series context set', {
      seriesId: series.id,
      seasonId: season ? season.id : null,
      seasons: Array.isArray(seasons) ? seasons.length : undefined,
      episodes: Array.isArray(episodes) ? episodes.length : undefined
    });
  }

  goBackToCategories() {
    this.viewMode = 'categories';
    this.currentSeries = null;
    this.currentSeason = null;

    store.setState({
      vodSeasons: [],
      vodEpisodes: [],
      currentSeries: null,
      currentSeason: null
    }, 'vodState.goBackToCategories');

    logger.state.info('Navigated back to categories');
  }

  goBackToMovies() {
    this.viewMode = 'movies';
    this.currentSeries = null;
    this.currentSeason = null;

    store.setState({
      vodSeasons: [],
      vodEpisodes: [],
      currentSeries: null,
      currentSeason: null
    }, 'vodState.goBackToMovies');

    logger.state.info('Navigated back to movies');
  }

  goBackToSeasons() {
    this.viewMode = 'seasons';
    this.currentSeason = null;

    store.setState({
      vodEpisodes: [],
      currentSeason: null
    }, 'vodState.goBackToSeasons');

    logger.state.info('Navigated back to seasons');
  }

  setViewMode(mode) {
    logger.state.info('VOD view mode changed', {
      from: this.viewMode,
      to: mode
    });
    this.viewMode = mode;
  }

  reset() {
    this.viewMode = 'categories';
    this.currentSeries = null;
    this.currentSeason = null;
    this.sortby = 'added';
    this.pagination = this._createDefaultPagination();

    store.setState({
      vodCategories: [],
      vodMovies: [],
      vodSeasons: [],
      vodEpisodes: [],
      currentVodCategory: null,
      currentSeries: null,
      currentSeason: null
    }, 'vodState.reset');

    logger.state.info('VOD state reset');
  }

  getPaginationState() {
    return { ...this.pagination };
  }

  getViewMode() {
    return this.viewMode;
  }

  getSortby() {
    return this.sortby;
  }

  getCurrentSeries() {
    return this.currentSeries;
  }

  getCurrentSeason() {
    return this.currentSeason;
  }
}

// Create singleton instance
const vodState = new VodState();

export { vodState };
export default vodState;


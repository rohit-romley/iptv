/**
 * VOD State Management
 * Manages VOD categories, movies, and pagination
 */

import { logger } from '../utils/logger.js';
import { resolveVodListCachePlan } from '../utils/vod-cache.js';
import { store } from './store.js';
import { apiService } from '../services/api.js';
import { storageService } from '../services/storage.js';

class VodState {
  constructor() {
    this.viewMode = 'categories'; // 'categories', 'movies', 'seasons', 'episodes'
    this.currentSeries = null;
    this.currentSeason = null;
    this.categoryCache = {}; // Cache movies by category
    this.refreshingCategoryIds = new Set();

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

  _writeCategoryCache(categoryId, movies, pagination, timestamp = Date.now()) {
    this.categoryCache[categoryId] = {
      movies: Array.isArray(movies) ? [...movies] : [],
      pagination: { ...pagination },
      timestamp
    };
  }

  _scheduleCategoryRefresh(category, initialPage, options = {}) {
    const id = String(category.id);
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
    logger.state.info('Loading movies in category', {
      categoryId: category.id,
      categoryTitle: category.title,
      initialPage,
      preserveViewMode: options.preserveViewMode === true,
      useCache
    });

    // Home-row prefetch must not flip seasons/episodes back to movies
    const shouldSetMoviesView = options.preserveViewMode !== true;

    const plan = resolveVodListCachePlan({
      useCache,
      memoryCache: this.categoryCache[category.id] || null,
      storageCache: useCache ? storageService.getCachedVodMovies(category.id) : null
    });

    if (plan.source === 'memory') {
      const memCached = this.categoryCache[category.id];
      logger.state.info('Using in-memory cached category data', {
        categoryId: category.id,
        cachedMovies: memCached.movies.length,
        cachedPages: memCached.pagination.loadedPages,
        refresh: plan.refresh
      });

      store.setState({
        vodMovies: memCached.movies,
        currentVodCategory: category
      }, 'vodState.loadMoviesInCategory.memCache');

      this.pagination = this._restorePagination(memCached.pagination, category.id);
      if (shouldSetMoviesView) {
        this.viewMode = 'movies';
      }

      if (plan.refresh) {
        this._scheduleCategoryRefresh(category, initialPage, options);
      }

      return memCached.movies;
    }

    if (plan.source === 'storage') {
      const cached = storageService.getCachedVodMovies(category.id);
      logger.state.info('Using localStorage cached category data', {
        categoryId: category.id,
        cachedMovies: cached.data.length,
        isStale: cached.isStale
      });

      store.setState({
        vodMovies: cached.data,
        currentVodCategory: category
      }, 'vodState.loadMoviesInCategory.storageCache');

      this.pagination = this._restorePagination(cached.pagination, category.id);
      if (!cached.pagination) {
        this.pagination.loadedPages = 1;
        this.pagination.totalItems = cached.data.length;
      }

      this._writeCategoryCache(category.id, cached.data, this.pagination, cached.timestamp);

      if (shouldSetMoviesView) {
        this.viewMode = 'movies';
      }

      if (plan.refresh) {
        this._scheduleCategoryRefresh(category, initialPage, options);
      }

      return cached.data;
    }

    this.pagination = this._createDefaultPagination(category.id);

    if (shouldSetMoviesView) {
      this.viewMode = 'movies';
    }

    const movies = await this.loadMoviePages(category, initialPage, 1);

    return movies;
  }

  async loadMoviePages(category, startPage, numPages) {
    // Load first page to get pagination info
    if (this.pagination.totalPages === 0 && startPage === 1) {
      logger.state.debug('Loading first page to get pagination info', {
        categoryId: category.id
      });

      try {
        const data = await apiService.fetchVodMovies(category.id, 1);
        
        this.pagination.totalPages = data.page_count || 0;
        this.pagination.totalItems = data.total_items || 0;
        this.pagination.loadedPages = 1;
        this.pagination.hasMore = this.pagination.loadedPages < this.pagination.totalPages;

        const movies = data.movies || [];

        store.setState({
          vodMovies: movies,
          currentVodCategory: category
        }, 'vodState.loadMoviePages.first');

        this._writeCategoryCache(category.id, movies, this.pagination);

        // Cache in localStorage
        storageService.setCachedVodMovies(category.id, movies, this.pagination);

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
        apiService.fetchVodMovies(category.id, page)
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

      this._writeCategoryCache(category.id, uniqueMovies, this.pagination);

      // Update localStorage cache
      storageService.setCachedVodMovies(category.id, uniqueMovies, this.pagination);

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
        const data = await apiService.fetchVodMovies(currentCategory.id, 1, query);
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

  async loadSeasons(series) {
    logger.state.info('Loading seasons for series', {
      seriesId: series.id,
      seriesName: series.name
    });

    try {
      const data = await apiService.fetchSeasons(series.id);
      const seasons = data.seasons || [];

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

  async loadEpisodes(season) {
    if (!this.currentSeries) {
      throw new Error('No current series set');
    }

    logger.state.info('Loading episodes for season', {
      seriesId: this.currentSeries.id,
      seasonId: season.id,
      seasonName: season.name
    });

    try {
      const data = await apiService.fetchEpisodes(this.currentSeries.id, season.id);
      const episodes = data.episodes || [];

      this.currentSeason = season;
      this.viewMode = 'episodes';

      store.setState({
        vodEpisodes: episodes,
        currentSeason: season
      }, 'vodState.loadEpisodes');

      logger.state.info('Episodes loaded', {
        seriesId: this.currentSeries.id,
        seasonId: season.id,
        episodeCount: episodes.length
      });

      return episodes;

    } catch (error) {
      logger.state.error('Failed to load episodes', {
        seriesId: this.currentSeries?.id,
        seasonId: season.id,
        error: {
          message: error.message,
          stack: error.stack
        }
      });
      throw error;
    }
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


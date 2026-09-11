/**
 * Channel State Management
 * Manages channel data and pagination
 */

import { logger } from '../utils/logger.js';
import { store } from './store.js';
import { apiService } from '../services/api.js';
import { storageService } from '../services/storage.js';

class ChannelState {
  constructor() {
    this.pagination = {
      page: 1,
      limit: 50,
      totalItems: 0,
      totalPages: 0,
      hasMore: false,
      loading: false
    };
    
    logger.state.info('Channel state initialized');
  }

  async loadPage(page = 1, useCache = true) {
    if (this.pagination.loading) {
      logger.state.warn('Load already in progress, skipping', { page });
      return;
    }

    // Try to load from cache first (only for first page)
    if (page === 1 && useCache) {
      const cached = storageService.getCachedChannels();
      if (cached && cached.data) {
        logger.state.info('Loading channels from cache', {
          count: cached.data.channels?.length || 0,
          isStale: cached.isStale
        });

        const channels = cached.data.channels || [];
        const categories = cached.data.categories || [];

        // Update pagination from cached data
        if (cached.data.pagination) {
          this.pagination.page = cached.data.pagination.page;
          this.pagination.totalItems = cached.data.pagination.total_items;
          this.pagination.totalPages = cached.data.pagination.total_pages;
          this.pagination.hasMore = cached.data.pagination.has_more;
        }

        // Update store with cached data
        store.setState({
          channels: channels,
          categories: categories
        }, 'channelState.loadPage.cache');

        // If cache is stale, refresh in background
        if (cached.isStale) {
          logger.state.info('Cache is stale, refreshing in background');
          this.loadPage(1, false).catch(err => {
            logger.state.warn('Background refresh failed', { error: err.message });
          });
        }

        return {
          channels,
          categories,
          pagination: { ...this.pagination },
          fromCache: true
        };
      }
    }

    this.pagination.loading = true;
    logger.state.info('Loading channel page from API', { page, limit: this.pagination.limit });
    const timer = logger.startTimer(`loadChannelPage(${page})`);

    try {
      const data = await apiService.fetchChannels(page, this.pagination.limit);
      
      const newChannels = data.channels || [];
      const categories = data.categories || [];
      const previousPage = Number(this.pagination.page) || 1;

      // Update pagination
      if (data.pagination) {
        this.pagination.page = data.pagination.page;
        this.pagination.totalItems = data.pagination.total_items;
        this.pagination.totalPages = data.pagination.total_pages;
        this.pagination.hasMore = data.pagination.has_more;
      }

      // Cache first page data
      if (page === 1) {
        storageService.setCachedChannels(data);
      }

      // Get current channels from store
      const currentChannels = store.getState().channels || [];

      // G8: append pages; a page-1 background refresh must not throw away
      // pages the user already auto-loaded — swap the first page in place.
      let updatedChannels;
      if (page !== 1) {
        updatedChannels = [...currentChannels, ...newChannels];
      } else if (previousPage > 1 && currentChannels.length > this.pagination.limit) {
        updatedChannels = [...newChannels, ...currentChannels.slice(this.pagination.limit)];
        this.pagination.page = previousPage;
        this.pagination.hasMore = this.pagination.totalPages
          ? previousPage < this.pagination.totalPages
          : this.pagination.hasMore;
      } else {
        updatedChannels = newChannels;
      }

      // Update store
      store.setState({
        channels: updatedChannels,
        categories: categories
      }, 'channelState.loadPage');

      const duration = timer.end({
        page,
        channelsLoaded: newChannels.length,
        totalChannels: updatedChannels.length,
        hasMore: this.pagination.hasMore
      });

      logger.state.info('Channel page loaded from API', {
        page,
        newChannels: newChannels.length,
        totalChannels: updatedChannels.length,
        totalPages: this.pagination.totalPages,
        duration: `${duration.toFixed(2)}ms`
      });

      return {
        channels: updatedChannels,
        categories,
        pagination: { ...this.pagination },
        fromCache: false
      };

    } catch (error) {
      timer.end({ error: true });
      logger.state.error('Failed to load channel page', {
        page,
        error: {
          message: error.message,
          stack: error.stack
        }
      });
      throw error;
    } finally {
      this.pagination.loading = false;
    }
  }

  async loadMore() {
    if (!this.pagination.hasMore) {
      logger.state.debug('No more channels to load');
      return null;
    }

    if (this.pagination.loading) {
      logger.state.warn('Load already in progress');
      return null;
    }

    return this.loadPage(this.pagination.page + 1);
  }

  searchChannels(query) {
    const channels = store.getState().channels || [];
    
    if (!query || query.trim() === '') {
      logger.state.debug('Empty search query, returning all channels');
      return channels;
    }

    const lowerQuery = query.toLowerCase();
    const filtered = channels.filter(ch =>
      ch.name.toLowerCase().includes(lowerQuery)
    );

    logger.state.info('Channels filtered', {
      query,
      totalChannels: channels.length,
      filteredChannels: filtered.length
    });

    return filtered;
  }

  getChannelById(id) {
    const channels = store.getState().channels || [];
    const channel = channels.find(c => String(c.id) === String(id));
    
    if (channel) {
      logger.state.debug('Channel found', { id, name: channel.name });
    } else {
      logger.state.warn('Channel not found', { id });
    }
    
    return channel;
  }

  groupByCategory() {
    const channels = store.getState().channels || [];
    const categories = store.getState().categories || [];
    
    const categoryMap = {};
    categories.forEach(c => { categoryMap[String(c.id)] = c.title; });

    const grouped = {};
    channels.forEach(ch => {
      const categoryId = String(ch.tv_genre_id || 'other');
      const categoryTitle = categoryMap[categoryId] || 'Other';
      
      if (!grouped[categoryId]) {
        grouped[categoryId] = {
          id: categoryId,
          title: categoryTitle,
          items: []
        };
      }
      grouped[categoryId].items.push(ch);
    });

    logger.state.debug('Channels grouped by category', {
      categories: Object.keys(grouped).length,
      totalChannels: channels.length
    });

    return grouped;
  }

  reset() {
    this.pagination = {
      page: 1,
      limit: 50,
      totalItems: 0,
      totalPages: 0,
      hasMore: false,
      loading: false
    };

    store.setState({
      channels: [],
      categories: [],
      currentChannel: null
    }, 'channelState.reset');

    logger.state.info('Channel state reset');
  }

  getPaginationState() {
    return { ...this.pagination };
  }
}

// Create singleton instance
const channelState = new ChannelState();

export { channelState };
export default channelState;


/**
 * Main Application Entry Point
 * Initializes all services, state, and UI components
 */

import './styles/index.css';
import { logger } from './utils/logger.js';
import { CONFIG } from './config.js';
import { store } from './state/store.js';
import { channelState } from './state/channels.js';
import { vodState } from './state/vod.js';
import { storageService } from './services/storage.js';
import { apiService } from './services/api.js';
import { imageProxyService } from './services/image-proxy.js';
import { VideoPlayer } from './services/video-player.js';
import { swiperManager } from './utils/swiper-manager.js';
import { copyToClipboard, qs, qsa, debounce } from './utils/dom.js';

// Make copyToClipboard available globally for inline onclick handlers
window.copyToClipboard = copyToClipboard;

/**
 * Application Class
 * Main application controller
 */
class IPTVApp {
  constructor() {
    this.videoPlayer = new VideoPlayer();
    this.heroVideoPlayer = new VideoPlayer();
    this.miniVideoPlayer = new VideoPlayer();
    
    this.elements = {};
    this.currentTab = 'vod'; // Default to Movies & Shows
    this.searchQuery = '';
    this.currentContentGroups = {}; // Store current content groups for lookup
    this.currentHeroContent = null; // Store current hero content
    this.currentHeroType = null; // Store hero content type ('live' or 'vod')
    
    logger.info('IPTV App initializing', {
      protocol: window.location.protocol,
      isHttps: CONFIG.IS_HTTPS,
      capabilities: CONFIG.CAPABILITIES
    }, 'GENERAL');
  }

  async init() {
    const timer = logger.startTimer('AppInitialization');

    try {
      // Cache DOM elements
      this.cacheElements();
      
      // Setup event listeners
      this.setupEventListeners();
      
      // Show HTTPS warning if needed
      if (CONFIG.IS_HTTPS && CONFIG.FEATURES.ENABLE_HTTPS_WARNING) {
        this.showHttpsWarning();
      }
      
      // Load initial data
      await this.loadInitialData();
      
      // Initialize UI
      this.initializeUI();
      
      timer.end({ success: true });
      logger.info('IPTV App initialized successfully', {}, 'GENERAL');

    } catch (error) {
      timer.end({ error: true });
      logger.error('App initialization failed', {
        error: {
          message: error.message,
          stack: error.stack
        }
      }, 'GENERAL');
      
      this.showError('Failed to initialize application. Please refresh the page.');
    }
  }

  cacheElements() {
    logger.debug('Caching DOM elements', {}, 'UI');

    this.elements = {
      // Navigation
      topNav: qs('#top-nav'),
      menuToggleBtn: qs('#menu-toggle-btn'),
      searchToggleBtn: qs('#search-toggle-btn'),
      statusText: qs('#status-text'),
      topNavTabs: qsa('.top-nav-tab'),
      
      // Sidebar
      sidebar: qs('#sidebar'),
      sidebarBackdrop: qs('#sidebar-backdrop'),
      sidebarCloseBtn: qs('#sidebar-close-btn'),
      channelList: qs('#channel-list'),
      searchInput: qs('#search-input'),
      tabButtons: qsa('.tab-btn'),
      
      // Hero
      heroBanner: qs('#hero-banner'),
      heroVideo: qs('#hero-video'),
      heroBackdrop: qs('#hero-backdrop'),
      heroTitle: qs('#hero-title'),
      heroDescription: qs('#hero-description'),
      heroPlayBtn: qs('#hero-play-btn'),
      heroInfoBtn: qs('#hero-info-btn'),
      heroVolumeBtn: qs('#hero-volume-btn'),
      
      // Content
      contentRows: qs('#content-rows'),
      
      // Video Overlay
      videoOverlay: qs('#video-overlay'),
      videoOverlayClose: qs('#video-overlay-close'),
      videoPlayerOverlay: qs('#video-player-overlay'),
      
      // Search Overlay
      searchOverlay: qs('#search-overlay'),
      searchOverlayClose: qs('#search-overlay-close'),
      searchOverlayInput: qs('#search-overlay-input'),
      searchOverlayResults: qs('#search-overlay-results'),
      
      // Mini Player
      miniPlayer: qs('#mini-player'),
      miniPlayerVideo: qs('#mini-player-video'),
      miniPlayerClose: qs('#mini-player-close'),
      
      // Cache Indicator
      cacheIndicator: qs('#cache-indicator')
    };

    logger.debug('DOM elements cached', {
      count: Object.keys(this.elements).length
    }, 'UI');
  }

  setupEventListeners() {
    logger.debug('Setting up event listeners', {}, 'UI');

    // Sidebar
    this.elements.menuToggleBtn?.addEventListener('click', () => this.openSidebar());
    this.elements.sidebarCloseBtn?.addEventListener('click', () => this.closeSidebar());
    this.elements.sidebarBackdrop?.addEventListener('click', () => this.closeSidebar());

    // Search
    this.elements.searchToggleBtn?.addEventListener('click', () => this.openSearchOverlay());
    this.elements.searchOverlayClose?.addEventListener('click', () => this.closeSearchOverlay());
    this.elements.searchInput?.addEventListener('input', debounce((e) => this.handleSearch(e), 300));
    this.elements.searchOverlayInput?.addEventListener('input', debounce((e) => this.handleSearchOverlay(e), 300));

    // Video overlay
    this.elements.videoOverlayClose?.addEventListener('click', () => this.closeVideoOverlay());

    // Mini player
    this.elements.miniPlayerClose?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.hideMiniPlayer();
    });

    // Top nav scroll
    window.addEventListener('scroll', debounce(() => this.handleScroll(), 100));

    // Tab switching
    this.elements.tabButtons.forEach(btn => {
      btn.addEventListener('click', () => this.handleTabSwitch(btn.dataset.tab));
    });

    // Top nav category tabs
    this.elements.topNavTabs.forEach(tab => {
      tab.addEventListener('click', () => this.handleCategoryTab(tab.dataset.category));
    });

    // ESC key handler
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.handleEscape();
      }
    });

    // Hero banner buttons
    this.elements.heroPlayBtn?.addEventListener('click', () => this.handleHeroPlay());
    this.elements.heroInfoBtn?.addEventListener('click', () => this.handleHeroInfo());
    this.elements.heroVolumeBtn?.addEventListener('click', () => this.handleHeroVolume());

    logger.info('Event listeners setup complete', {}, 'UI');
  }

  async loadInitialData() {
    logger.info('Loading initial data', {}, 'GENERAL');

    try {
      // Show loading indicator
      if (this.elements.statusText) {
        this.elements.statusText.textContent = 'Loading...';
      }

      // Load VOD content by default (Movies & Shows)
      const categories = await vodState.loadCategories();
      
      // Load movies from the first few categories
      if (categories && categories.length > 0) {
        const topCategories = categories.slice(0, 5); // Load first 5 categories
        const movieGroups = {};
        let loadedFromCache = false;
        
        for (const category of topCategories) {
          if (category.id === '*') continue; // Skip "All" category
          
          try {
            const movies = await vodState.loadMoviesInCategory(category, 1);
            if (movies && movies.length > 0) {
              movieGroups[category.id] = {
                id: category.id,
                title: category.title,
                items: movies
              };
              // Check if any data came from cache
              const cachedData = vodState.categoryCache[category.id];
              if (cachedData) {
                loadedFromCache = true;
              }
            }
          } catch (err) {
            logger.warn('Failed to load category movies', {
              category: category.title,
              error: err.message
            });
          }
        }
        
        // Update status
        const totalMovies = Object.values(movieGroups).reduce((sum, g) => sum + g.items.length, 0);
        if (this.elements.statusText) {
          this.elements.statusText.textContent = `${totalMovies} movies loaded`;
        }
        
        // Show cache indicator badge if data was loaded from cache
        if (loadedFromCache) {
          this.showCacheIndicator();
        }
        
        // Render categories in sidebar
        this.renderVodCategories(categories);
        
        // Update hero with first movie
        const firstGroup = Object.values(movieGroups)[0];
        if (firstGroup && firstGroup.items.length > 0) {
          this.updateHeroBanner(firstGroup.items[0], 'vod');
        }
        
        // Render content rows
        this.renderContentRows(movieGroups, 'vod');
        
        // Initialize Swipers
        setTimeout(() => swiperManager.initializeSwipers(), 100);
      }

    } catch (error) {
      logger.error('Failed to load initial data', {
        error: {
          message: error.message,
          stack: error.stack
        }
      }, 'GENERAL');
      throw error;
    }
  }

  initializeUI() {
    logger.debug('Initializing UI state', {}, 'UI');
    
    // Set the correct tab as active
    this.elements.tabButtons.forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === this.currentTab);
    });
  }

  // Sidebar methods
  openSidebar() {
    logger.ui.info('Opening sidebar');
    this.elements.sidebar?.classList.add('open');
    this.elements.sidebarBackdrop?.classList.add('active');
    document.body.style.overflow = 'hidden';
  }

  closeSidebar() {
    logger.ui.info('Closing sidebar');
    this.elements.sidebar?.classList.remove('open');
    this.elements.sidebarBackdrop?.classList.remove('active');
    document.body.style.overflow = '';
  }

  // Search methods
  openSearchOverlay() {
    logger.ui.info('Opening search overlay');
    this.elements.searchOverlay?.classList.add('active');
    
    // Clear input and show initial message
    if (this.elements.searchOverlayInput) {
      this.elements.searchOverlayInput.value = '';
    }
    if (this.elements.searchOverlayResults) {
      this.elements.searchOverlayResults.innerHTML = '<p style="text-align: center; color: var(--text-dim); margin-top: 2rem;">Start typing to search...</p>';
    }
    
    this.elements.searchOverlayInput?.focus();
    document.body.style.overflow = 'hidden';
  }

  closeSearchOverlay() {
    logger.ui.info('Closing search overlay');
    this.elements.searchOverlay?.classList.remove('active');
    document.body.style.overflow = '';
  }

  handleSearch(e) {
    const query = e.target.value.toLowerCase();
    this.searchQuery = query;
    
    logger.ui.debug('Search query changed', { query }, 'UI');

    const state = store.getState();
    const channels = state.channels || [];
    
    if (!query) {
      this.renderChannels(channels, false);
      const grouped = this.groupChannelsByCategory(channels);
      this.renderContentRows(grouped, 'live');
      setTimeout(() => swiperManager.initializeSwipers(), 100);
    } else {
      const filtered = channels.filter(ch => 
        ch.name.toLowerCase().includes(query)
      );
      this.renderChannels(filtered, true);
      this.elements.contentRows.style.display = 'none';
    }
  }

  async handleSearchOverlay(e) {
    const query = e.target.value.trim();
    
    logger.ui.debug('Search overlay query changed', { query });

    if (!this.elements.searchOverlayResults) return;

    // Clear results if query is empty
    if (!query) {
      this.elements.searchOverlayResults.innerHTML = '<p style="text-align: center; color: var(--text-dim); margin-top: 2rem;">Start typing to search...</p>';
      return;
    }

    // Show loading state
    this.elements.searchOverlayResults.innerHTML = '<p style="text-align: center; color: var(--text-dim); margin-top: 2rem;">Searching all content...</p>';

    try {
      // Perform global search across all content via API
      const searchData = await apiService.globalSearch(query, 'all', 50);
      
      // Combine VOD and Live results
      const vodResults = (searchData.vod || []).map(item => ({
        ...item,
        type: 'vod',
        icon: '🎬'
      }));
      
      const liveResults = (searchData.live || []).map(item => ({
        ...item,
        type: 'live',
        icon: '📺'
      }));
      
      const results = [...vodResults, ...liveResults];
      
      logger.ui.info('Global search completed', {
        query,
        vodCount: vodResults.length,
        liveCount: liveResults.length,
        total: results.length
      });

      // Render search results
      if (results.length === 0) {
        this.elements.searchOverlayResults.innerHTML = `
          <p style="text-align: center; color: var(--text-dim); margin-top: 2rem;">
            No results found for "${this.escapeHtml(query)}"
          </p>
        `;
        return;
      }

      const resultsHtml = results.map(item => {
        const imageUrl = item.type === 'vod' 
          ? (item.screenshot_uri || item.logo || '')
          : (item.logo || '');
        
        const proxyUrl = imageUrl ? imageProxyService.getProxyUrl(imageUrl) : '';
        
        const imageHtml = proxyUrl 
          ? `<img src="${proxyUrl}" alt="${this.escapeHtml(item.name)}" loading="lazy" onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';">`
          : '';
        
        const typeLabel = item.type === 'vod' ? 'Movie/Series' : 'Live TV';
        const metaText = item.category_name || item.tv_genre_id || typeLabel;
        
        return `
          <div class="search-result-item" data-id="${item.id}" data-type="${item.type}">
            <div class="search-result-image">
              ${imageHtml}
              <div class="search-result-placeholder" style="${proxyUrl ? 'display:none;' : ''}">${item.icon}</div>
            </div>
            <div class="search-result-info">
              <div class="search-result-name">${this.escapeHtml(item.name)}</div>
              <div class="search-result-meta">${this.escapeHtml(metaText)}</div>
            </div>
          </div>
        `;
      }).join('');

      this.elements.searchOverlayResults.innerHTML = `
        <div class="search-results-header">
          Found ${results.length} result${results.length !== 1 ? 's' : ''} 
          ${vodResults.length > 0 ? `(${vodResults.length} movies/series` : ''}${vodResults.length > 0 && liveResults.length > 0 ? ', ' : ''}${liveResults.length > 0 ? `${liveResults.length} live channels)` : vodResults.length > 0 ? ')' : ''}
        </div>
        <div class="search-results-grid">
          ${resultsHtml}
        </div>
      `;

      // Add click handlers to search results
      qsa('.search-result-item').forEach(item => {
        item.addEventListener('click', async () => {
          const id = item.dataset.id;
          const type = item.dataset.type;
          
          // Close search overlay
          this.closeSearchOverlay();
          
          if (type === 'vod') {
            const movie = results.find(r => String(r.id) === id);
            if (movie) {
              await this.handleVodItemClick(movie);
            }
          } else if (type === 'live') {
            const channel = results.find(r => String(r.id) === id);
            if (channel) {
              this.playChannel(channel);
            }
          }
        });
      });

    } catch (error) {
      logger.ui.error('Search overlay error', {
        query,
        error: error.message
      });
      this.elements.searchOverlayResults.innerHTML = `
        <p style="text-align: center; color: var(--accent); margin-top: 2rem;">
          Error searching: ${this.escapeHtml(error.message)}
        </p>
      `;
    }
  }

  // Video overlay methods
  openVideoOverlay() {
    logger.ui.info('Opening video overlay');
    this.elements.videoOverlay?.classList.add('active');
    this.elements.heroBanner?.classList.add('hidden');
    document.body.style.overflow = 'hidden';
  }

  closeVideoOverlay() {
    logger.ui.info('Closing video overlay');
    this.elements.videoOverlay?.classList.remove('active');
    this.elements.heroBanner?.classList.remove('hidden');
    document.body.style.overflow = '';
    
    if (this.videoPlayer) {
      this.videoPlayer.pause();
      this.videoPlayer.destroy();
    }
  }

  // Mini player methods
  showMiniPlayer() {
    logger.ui.info('Showing mini player');
    this.elements.miniPlayer?.classList.add('active');
  }

  hideMiniPlayer() {
    logger.ui.info('Hiding mini player');
    this.elements.miniPlayer?.classList.remove('active');
    if (this.miniVideoPlayer) {
      this.miniVideoPlayer.pause();
      this.miniVideoPlayer.destroy();
    }
  }

  // Hero banner
  updateHeroBanner(content, type) {
    if (!content) return;

    logger.ui.debug('Updating hero banner', {
      type,
      name: content.name
    });

    // Store current hero content for button handlers
    this.currentHeroContent = content;
    this.currentHeroType = type;

    const name = content.name || 'Unknown';
    const description = type === 'live' 
      ? `Watch ${name} live now`
      : (content.description || `Watch ${name} now`);

    if (this.elements.heroTitle) {
      this.elements.heroTitle.textContent = name;
    }
    if (this.elements.heroDescription) {
      this.elements.heroDescription.textContent = description;
    }

    // Set backdrop image
    const imageUrl = type === 'vod' 
      ? (content.screenshot_uri || content.logo || '')
      : (content.logo || '');
    
    if (imageUrl && this.elements.heroBackdrop) {
      const proxyUrl = imageProxyService.getProxyUrl(imageUrl);
      this.elements.heroBackdrop.style.backgroundImage = `url('${proxyUrl}')`;
      this.elements.heroBackdrop.style.opacity = '0.5';
    }

    logger.ui.debug('Hero banner updated', {
      name,
      hasImage: !!imageUrl
    });
  }

  handleHeroPlay() {
    if (!this.currentHeroContent) {
      logger.ui.warn('No hero content to play');
      return;
    }

    logger.ui.info('Hero Play button clicked', {
      type: this.currentHeroType,
      name: this.currentHeroContent.name
    });

    if (this.currentHeroType === 'vod') {
      this.playVod(this.currentHeroContent);
    } else if (this.currentHeroType === 'live') {
      this.playChannel(this.currentHeroContent);
    }
  }

  handleHeroInfo() {
    if (!this.currentHeroContent) {
      logger.ui.warn('No hero content to show info for');
      return;
    }

    logger.ui.info('Hero Info button clicked', {
      type: this.currentHeroType,
      name: this.currentHeroContent.name
    });

    // Show info modal/overlay (you can implement this later)
    const info = this.currentHeroType === 'vod'
      ? `
Title: ${this.currentHeroContent.name}
Description: ${this.currentHeroContent.description || 'No description available'}
Genre: ${this.currentHeroContent.category_name || 'N/A'}
      `.trim()
      : `
Channel: ${this.currentHeroContent.name}
Category: ${this.currentHeroContent.tv_genre_id || 'N/A'}
      `.trim();

    alert(info); // Simple alert for now, can be replaced with a modal
  }

  handleHeroVolume() {
    if (!this.elements.heroVideo) return;

    logger.ui.info('Hero Volume button clicked');

    const video = this.elements.heroVideo;
    video.muted = !video.muted;

    if (this.elements.heroVolumeBtn) {
      this.elements.heroVolumeBtn.textContent = video.muted ? '🔇' : '🔊';
    }
  }

  // Content rendering
  renderChannels(channels, isSearching) {
    if (!this.elements.channelList) return;

    logger.ui.debug('Rendering channels', {
      count: channels.length,
      isSearching
    });

    const html = channels.map(ch => `
      <div class="channel-item" data-id="${ch.id}">
        <div class="channel-icon">📺</div>
        <div class="channel-info">
          <div class="channel-name">${this.escapeHtml(ch.name)}</div>
          <div class="channel-group">${this.escapeHtml(ch.tv_genre_id || 'TV')}</div>
        </div>
      </div>
    `).join('');

    this.elements.channelList.innerHTML = html;

    // Add click handlers
    qsa('.channel-item[data-id]').forEach(item => {
      item.addEventListener('click', () => {
        const id = item.dataset.id;
        const channel = channels.find(c => String(c.id) === id);
        if (channel) this.playChannel(channel);
      });
    });
  }

  groupChannelsByCategory(channels) {
    const state = store.getState();
    const categories = state.categories || [];
    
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

    return grouped;
  }

  renderContentRows(data, type) {
    if (!this.elements.contentRows) return;
    
    // Store content groups for later lookup
    this.currentContentGroups = data;

    logger.ui.debug('Rendering content rows', {
      type,
      rowCount: Object.keys(data).length
    });

    const rowsHtml = Object.values(data).map((group, index) => {
      if (!group.items || group.items.length === 0) return '';

      const icon = type === 'vod' ? '🎬' : '📺';

      const slidesHtml = group.items.slice(0, 20).map(item => {
        // Get image URL for the item
        const imageUrl = type === 'vod' 
          ? (item.screenshot_uri || item.logo || '')
          : (item.logo || '');
        
        const proxyUrl = imageUrl ? imageProxyService.getProxyUrl(imageUrl) : '';
        
        const imageHtml = proxyUrl 
          ? `<img src="${proxyUrl}" alt="${this.escapeHtml(item.name)}" loading="lazy" onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';">`
          : '';
        
        return `
          <div class="swiper-slide">
            <div class="content-card" data-id="${item.id}">
              <div class="content-card-inner">
                ${imageHtml}
                <div class="content-card-placeholder" style="${proxyUrl ? 'display:none;' : ''}">${icon}</div>
                <div class="content-card-info">
                  <div class="content-card-name">${this.escapeHtml(item.name)}</div>
                  <div class="content-card-meta">${group.title}</div>
                </div>
              </div>
            </div>
          </div>
        `;
      }).join('');

      return `
        <div class="content-row">
          <div class="content-row-title">${this.escapeHtml(group.title)}</div>
          <div class="swiper swiper-${type}-${index}">
            <div class="swiper-wrapper">
              ${slidesHtml}
            </div>
            <div class="swiper-button-next"></div>
            <div class="swiper-button-prev"></div>
          </div>
        </div>
      `;
    }).join('');

    this.elements.contentRows.innerHTML = rowsHtml;

    // Add click handlers
    qsa('.content-card[data-id]').forEach(card => {
      card.addEventListener('click', () => {
        const id = card.dataset.id;
        const state = store.getState();
        
        if (type === 'vod') {
          // Handle VOD content (movies/shows)
          // Search across all categories since we display movies from multiple categories
          let movie = null;
          
          // First try the current vodMovies in state
          const movies = state.vodMovies || [];
          movie = movies.find(m => String(m.id) === id);
          
          // If not found, search through all content groups (for multi-category view)
          if (!movie && this.currentContentGroups) {
            const allMovies = Object.values(this.currentContentGroups).flatMap(group => group.items || []);
            movie = allMovies.find(m => String(m.id) === id);
          }
          
          if (movie) {
            this.playVod(movie);
          }
        } else {
          // Handle live TV channels
          const channels = state.channels || [];
          const channel = channels.find(c => String(c.id) === id);
          if (channel) {
            this.playChannel(channel);
          }
        }
      });
    });
  }

  renderContentGrid(category, movies, type) {
    if (!this.elements.contentRows) return;

    logger.ui.debug('Rendering content grid', {
      category: category.title,
      movieCount: movies.length,
      type
    });

    const icon = type === 'vod' ? '🎬' : '📺';
    const paginationState = vodState.getPaginationState();

    // Render movies in a grid layout
    const movieCardsHtml = movies.map(item => {
      const imageUrl = type === 'vod' 
        ? (item.screenshot_uri || item.logo || '')
        : (item.logo || '');
      
      const proxyUrl = imageUrl ? imageProxyService.getProxyUrl(imageUrl) : '';
      
      const imageHtml = proxyUrl 
        ? `<img src="${proxyUrl}" alt="${this.escapeHtml(item.name)}" loading="lazy" onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';">`
        : '';
      
      return `
        <div class="content-card" data-id="${item.id}">
          <div class="content-card-inner">
            ${imageHtml}
            <div class="content-card-placeholder" style="${proxyUrl ? 'display:none;' : ''}">${icon}</div>
            <div class="content-card-info">
              <div class="content-card-name">${this.escapeHtml(item.name)}</div>
              <div class="content-card-meta">${category.title}</div>
            </div>
          </div>
        </div>
      `;
    }).join('');

    // Show/hide load more button based on pagination
    const showLoadMore = paginationState.hasMore;
    const loadMoreBtn = showLoadMore ? `
      <div class="content-grid-footer">
        <button class="load-more-btn" id="load-more-btn">
          Load More
        </button>
      </div>
    ` : '';

    const gridHtml = `
      <div class="content-grid">
        <div class="content-grid-title">${this.escapeHtml(category.title)}</div>
        <div class="content-grid-items">
          ${movieCardsHtml}
        </div>
        ${loadMoreBtn}
      </div>
    `;

    this.elements.contentRows.innerHTML = gridHtml;

    // Add click handlers to content cards
    qsa('.content-card[data-id]').forEach(card => {
      card.addEventListener('click', async () => {
        const id = card.dataset.id;
        const movie = movies.find(m => String(m.id) === id);
        if (movie) {
          if (type === 'vod') {
            await this.handleVodItemClick(movie);
          } else {
            this.playChannel(movie);
          }
        }
      });
    });

    // Add load more button handler
    const loadMoreButton = qs('#load-more-btn');
    if (loadMoreButton) {
      loadMoreButton.addEventListener('click', async () => {
        await this.handleLoadMore(category, type);
      });
    }
  }

  async handleLoadMore(category, type) {
    const loadMoreBtn = qs('#load-more-btn');
    if (!loadMoreBtn) return;

    logger.ui.info('Load more clicked', {
      category: category.title
    });

    // Disable button and show loading state
    loadMoreBtn.disabled = true;
    loadMoreBtn.classList.add('loading');
    loadMoreBtn.textContent = 'Loading more...';

    try {
      // Load more movies (10 pages at a time, approximately 100 items)
      const allMovies = await vodState.loadMore(10);
      
      if (!allMovies || allMovies.length === 0) {
        loadMoreBtn.textContent = 'No more content';
        return;
      }

      // Update status
      const paginationState = vodState.getPaginationState();
      if (this.elements.statusText) {
        this.elements.statusText.textContent = `${allMovies.length} of ${paginationState.totalItems} movies loaded`;
      }

      // Re-render grid with all movies
      this.renderContentGrid(category, allMovies, type);

      logger.ui.info('More movies loaded', {
        totalMovies: allMovies.length,
        hasMore: paginationState.hasMore
      });

    } catch (error) {
      logger.ui.error('Failed to load more movies', {
        category: category.title,
        error: error.message
      });
      
      loadMoreBtn.disabled = false;
      loadMoreBtn.classList.remove('loading');
      loadMoreBtn.textContent = 'Load More';
      
      this.showError('Failed to load more content');
    }
  }

  // Playback
  async playChannel(channel) {
    logger.ui.info('Playing channel', {
      id: channel.id,
      name: channel.name
    });

    this.openVideoOverlay();

    if (CONFIG.IS_HTTPS) {
      this.showHttpsPlaybackMessage();
      return;
    }

    const streamUrl = apiService.getStreamUrl(channel.id);

    try {
      await this.videoPlayer.loadSource(this.elements.videoPlayerOverlay, streamUrl);
      await this.videoPlayer.play();
    } catch (error) {
      logger.ui.error('Failed to play channel', {
        channel: channel.name,
        error: error.message
      });
      this.showError('Failed to play stream');
    }
  }

  async handleVodItemClick(item) {
    logger.ui.info('VOD item clicked', {
      id: item.id,
      name: item.name
    });

    try {
      // Try to load seasons - if it succeeds, it's a series
      await this.loadSeriesSeasons(item);
    } catch (error) {
      // If it fails (not a series), it's a movie - play it directly
      if (error.message && error.message.includes('not a series')) {
        logger.ui.debug('Item is a movie, playing directly', { id: item.id });
        await this.playVod(item);
      } else {
        logger.ui.error('Failed to handle VOD item', {
          item: item.name,
          error: error.message
        });
        this.showError(`Failed to load "${item.name}": ${error.message}`);
      }
    }
  }

  async loadSeriesSeasons(series) {
    logger.ui.info('Loading series seasons', {
      seriesId: series.id,
      seriesName: series.name
    });

    try {
      const seasons = await vodState.loadSeasons(series);
      this.renderSeasonsList(series, seasons);
    } catch (error) {
      logger.ui.error('Failed to load seasons', {
        series: series.name,
        error: error.message
      });
      throw error;
    }
  }

  async loadSeasonEpisodes(season) {
    const series = vodState.getCurrentSeries();
    
    logger.ui.info('Loading season episodes', {
      seriesId: series?.id,
      seasonId: season.id,
      seasonName: season.name
    });

    try {
      const episodes = await vodState.loadEpisodes(season);
      this.renderEpisodesList(series, season, episodes);
    } catch (error) {
      logger.ui.error('Failed to load episodes', {
        season: season.name,
        error: error.message
      });
      this.showError(`Failed to load episodes: ${error.message}`);
    }
  }

  renderSeasonsList(series, seasons) {
    if (!seasons || seasons.length === 0) {
      this.elements.contentRows.innerHTML = `
        <div class="content-section">
          <div class="section-header">
            <button class="back-button" id="back-to-movies-btn">← Back to Movies</button>
            <h2>${series.name}</h2>
          </div>
          <div class="content-grid">
            <div class="empty-state">
              <p>No seasons found for this series.</p>
            </div>
          </div>
        </div>
      `;
      
      // Add back button handler even for empty state
      const backBtn = qs('#back-to-movies-btn');
      if (backBtn) {
        backBtn.addEventListener('click', () => {
          vodState.goBackToMovies();
          const currentCategory = store.getState().currentVodCategory;
          const movies = store.getState().vodMovies || [];
          if (currentCategory && movies.length > 0) {
            this.renderContentGrid(currentCategory, movies, 'vod');
          }
        });
      }
      return;
    }

    const seasonCardsHtml = seasons.map(season => `
      <div class="content-card" data-season-id="${season.id}">
        <div class="content-card-inner">
          <div class="content-card-icon-placeholder season-icon">
            <svg width="80" height="80" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="2" y="7" width="20" height="15" rx="2" ry="2"></rect>
              <polyline points="17 2 12 7 7 2"></polyline>
            </svg>
          </div>
          <div class="content-card-info">
            <div class="content-card-name">${season.name}</div>
            <div class="content-card-meta">${season.episode_count || 0} episodes</div>
          </div>
        </div>
      </div>
    `).join('');

    const gridHtml = `
      <div class="content-section">
        <div class="section-header">
          <button class="back-button" id="back-to-movies-btn">← Back to Movies</button>
          <h2>${series.name}</h2>
        </div>
        <div class="content-grid">
          <div class="content-grid-items">
            ${seasonCardsHtml}
          </div>
        </div>
      </div>
    `;

    this.elements.contentRows.innerHTML = gridHtml;

    // Add back button handler
    const backBtn = qs('#back-to-movies-btn');
    if (backBtn) {
      backBtn.addEventListener('click', () => {
        vodState.goBackToMovies();
        const currentCategory = store.getState().currentVodCategory;
        const movies = store.getState().vodMovies || [];
        if (currentCategory && movies.length > 0) {
          this.renderContentGrid(currentCategory, movies, 'vod');
        }
      });
    }

    // Add season click handlers
    qsa('.content-card[data-season-id]').forEach(card => {
      card.addEventListener('click', () => {
        const seasonId = card.dataset.seasonId;
        const season = seasons.find(s => String(s.id) === seasonId);
        if (season) {
          this.loadSeasonEpisodes(season);
        }
      });
    });
  }

  renderEpisodesList(series, season, episodes) {
    if (!episodes || episodes.length === 0) {
      this.elements.contentRows.innerHTML = `
        <div class="content-section">
          <div class="section-header">
            <button class="back-button" id="back-to-seasons-btn">← Back to Seasons</button>
            <h2>${series.name} - ${season.name}</h2>
          </div>
          <div class="content-grid">
            <div class="empty-state">
              <p>No episodes found for this season.</p>
            </div>
          </div>
        </div>
      `;
      
      // Add back button handler even for empty state
      const backBtn = qs('#back-to-seasons-btn');
      if (backBtn) {
        backBtn.addEventListener('click', () => {
          vodState.goBackToSeasons();
          const seasons = store.getState().vodSeasons || [];
          if (series && seasons.length > 0) {
            this.renderSeasonsList(series, seasons);
          }
        });
      }
      return;
    }

    const episodeCardsHtml = episodes.map(episode => `
      <div class="content-card" data-episode-id="${episode.id}">
        <div class="content-card-inner">
          <div class="content-card-icon-placeholder episode-icon">
            <svg width="80" height="80" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polygon points="5 3 19 12 5 21 5 3"></polygon>
            </svg>
            <div class="episode-number">E${episode.number}</div>
          </div>
          <div class="content-card-info">
            <div class="content-card-name">Episode ${episode.number}</div>
            <div class="content-card-meta">${episode.name || episode.ename}</div>
          </div>
        </div>
      </div>
    `).join('');

    const gridHtml = `
      <div class="content-section">
        <div class="section-header">
          <button class="back-button" id="back-to-seasons-btn">← Back to Seasons</button>
          <h2>${series.name} - ${season.name}</h2>
        </div>
        <div class="content-grid">
          <div class="content-grid-items">
            ${episodeCardsHtml}
          </div>
        </div>
      </div>
    `;

    this.elements.contentRows.innerHTML = gridHtml;

    // Add back button handler
    const backBtn = qs('#back-to-seasons-btn');
    if (backBtn) {
      backBtn.addEventListener('click', () => {
        vodState.goBackToSeasons();
        const seasons = store.getState().vodSeasons || [];
        if (series && seasons.length > 0) {
          this.renderSeasonsList(series, seasons);
        }
      });
    }

    // Add episode click handlers
    qsa('.content-card[data-episode-id]').forEach(card => {
      card.addEventListener('click', () => {
        const episodeId = card.dataset.episodeId;
        const episode = episodes.find(e => String(e.id) === episodeId);
        if (episode) {
          this.playEpisode(series, season, episode);
        }
      });
    });
  }

  async playEpisode(series, season, episode) {
    logger.ui.info('Playing episode', {
      seriesId: series.id,
      seasonId: season.id,
      episodeId: episode.id,
      episodeName: episode.name
    });

    this.openVideoOverlay();

    if (CONFIG.IS_HTTPS) {
      this.showHttpsPlaybackMessage();
      return;
    }

    // Build episode URL with query parameters
    const streamUrl = `${apiService.baseUrl}/vod/${series.id}?season_id=${season.id}&episode_id=${episode.id}`;
    
    logger.ui.debug('Loading episode stream', {
      series: series.name,
      season: season.name,
      episode: episode.name,
      url: streamUrl
    });

    try {
      await this.videoPlayer.loadSource(this.elements.videoPlayerOverlay, streamUrl);
      await this.videoPlayer.play();
      
      logger.ui.info('Episode playback started', {
        series: series.name,
        season: season.name,
        episode: episode.name
      });
    } catch (error) {
      logger.ui.error('Failed to play episode', {
        series: series.name,
        episode: episode.name,
        error: error.message
      });
      this.closeVideoOverlay();
      this.showError(`Failed to play "${episode.name}": ${error.message}`);
    }
  }

  async playVod(movie) {
    logger.ui.info('Playing VOD content', {
      id: movie.id,
      name: movie.name
    });

    this.openVideoOverlay();

    if (CONFIG.IS_HTTPS) {
      this.showHttpsPlaybackMessage();
      return;
    }

    // Get the VOD stream URL (for standalone movies)
    const streamUrl = apiService.getVodUrl(movie.id);
    
    logger.ui.debug('Loading VOD stream', {
      movie: movie.name,
      url: streamUrl
    });

    try {
      await this.videoPlayer.loadSource(this.elements.videoPlayerOverlay, streamUrl);
      await this.videoPlayer.play();
      
      logger.ui.info('VOD playback started', {
        movie: movie.name
      });
    } catch (error) {
      logger.ui.error('Failed to play VOD content', {
        movie: movie.name,
        error: error.message
      });
      this.closeVideoOverlay();
      this.showError(`Failed to play "${movie.name}": ${error.message}`);
    }
  }

  // Tab switching
  handleTabSwitch(tab) {
    logger.ui.info('Tab switched', { tab });

    this.currentTab = tab;

    this.elements.tabButtons.forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });

    if (tab === 'vod') {
      // Load VOD categories and content
      vodState.loadCategories().then(categories => {
        this.renderVodCategories(categories);
        
        // Load movies from first few categories
        const topCategories = categories.slice(0, 5);
        const movieGroups = {};
        
        Promise.all(topCategories.map(async category => {
          if (category.id === '*') return;
          
          try {
            const movies = await vodState.loadMoviesInCategory(category, 1);
            if (movies && movies.length > 0) {
              movieGroups[category.id] = {
                id: category.id,
                title: category.title,
                items: movies
              };
            }
          } catch (err) {
            logger.ui.warn('Failed to load category movies', {
              category: category.title,
              error: err.message
            });
          }
        })).then(() => {
          this.renderContentRows(movieGroups, 'vod');
          setTimeout(() => swiperManager.initializeSwipers(), 100);
        });
      });
    } else if (tab === 'live') {
      // Load live TV channels
      channelState.loadPage(1).then(() => {
        const state = store.getState();
        const channels = state.channels || [];
        
        this.renderChannels(channels, false);
        
        const grouped = this.groupChannelsByCategory(channels);
        this.renderContentRows(grouped, 'live');
        
        setTimeout(() => swiperManager.initializeSwipers(), 100);
      });
    }
  }

  handleCategoryTab(category) {
    logger.ui.info('Category tab clicked', { category });
  }

  async handleCategoryClick(category) {
    logger.ui.info('Category clicked', {
      categoryId: category.id,
      categoryTitle: category.title
    });

    // Close sidebar
    this.closeSidebar();

    // Update status
    if (this.elements.statusText) {
      this.elements.statusText.textContent = `Loading ${category.title}...`;
    }

    try {
      // Load movies from the selected category
      const movies = await vodState.loadMoviesInCategory(category, 1);
      
      if (!movies || movies.length === 0) {
        if (this.elements.statusText) {
          this.elements.statusText.textContent = `No movies found in ${category.title}`;
        }
        return;
      }

      // Update status with movie count
      const paginationState = vodState.getPaginationState();
      if (this.elements.statusText) {
        this.elements.statusText.textContent = `${movies.length} of ${paginationState.totalItems} movies loaded`;
      }

      // Update hero banner with first movie
      this.updateHeroBanner(movies[0], 'vod');

      // Render content in grid view (vertical scroll)
      this.renderContentGrid(category, movies, 'vod');

    } catch (error) {
      logger.ui.error('Failed to load category movies', {
        category: category.title,
        error: error.message
      });
      
      if (this.elements.statusText) {
        this.elements.statusText.textContent = `Failed to load ${category.title}`;
      }
      
      this.showError(`Failed to load movies from ${category.title}`);
    }
  }

  renderVodCategories(categories) {
    if (!this.elements.channelList) return;

    logger.ui.debug('Rendering VOD categories', {
      count: categories.length
    });

    const html = categories.map(cat => `
      <div class="channel-item" data-category-id="${cat.id}">
        <div class="channel-icon">📁</div>
        <div class="channel-info">
          <div class="channel-name">${this.escapeHtml(cat.title)}</div>
          <div class="channel-group">Category</div>
        </div>
      </div>
    `).join('');

    this.elements.channelList.innerHTML = html;

    // Add click handlers to category items
    qsa('.channel-item[data-category-id]').forEach(item => {
      item.addEventListener('click', () => {
        const categoryId = item.dataset.categoryId;
        const category = categories.find(c => String(c.id) === categoryId);
        if (category) {
          this.handleCategoryClick(category);
        }
      });
    });
  }

  // Scroll handling
  handleScroll() {
    const scrollY = window.scrollY;
    
    if (scrollY > 50) {
      this.elements.topNav?.classList.add('scrolled');
    } else {
      this.elements.topNav?.classList.remove('scrolled');
    }
  }

  // ESC key handling
  handleEscape() {
    if (this.elements.videoOverlay?.classList.contains('active')) {
      this.closeVideoOverlay();
    } else if (this.elements.searchOverlay?.classList.contains('active')) {
      this.closeSearchOverlay();
    } else if (this.elements.sidebar?.classList.contains('open')) {
      this.closeSidebar();
    }
  }

  // Utility methods
  escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  showHttpsWarning() {
    const banner = qs('#https-banner');
    if (banner) {
      banner.style.display = 'block';
      logger.ui.info('HTTPS warning displayed');
    }
  }

  showHttpsPlaybackMessage() {
    const streamUrl = window.location.origin + '/playlist.m3u';
    
    if (this.elements.videoOverlay) {
      this.elements.videoOverlay.innerHTML = `
        <button class="video-overlay-close" id="video-overlay-close">✕</button>
        <div class="video-overlay-player" style="display: flex; flex-direction: column; align-items: center; justify-content: center; color: white;">
          <span style="font-size: 3rem; margin-bottom: 1rem;">🔒</span>
          <p style="font-size: 1.5rem; margin-bottom: 1rem;">Browser playback unavailable over HTTPS</p>
          <p style="font-size: 1rem; margin-bottom: 2rem; opacity: 0.8;">
            Use VLC or another media player with the M3U URL below:
          </p>
          <button onclick="copyToClipboard('${streamUrl}')" 
            style="padding: 0.75rem 1.5rem; background: var(--accent); color: white; border: none; border-radius: 8px; cursor: pointer; font-weight: 600;">
            📋 Copy Playlist URL
          </button>
        </div>
      `;

      qs('#video-overlay-close')?.addEventListener('click', () => this.closeVideoOverlay());
    }
  }

  showError(message) {
    logger.ui.error('Showing error message', { message });
    alert(message); // Simple error display for now
  }

  showCacheIndicator() {
    if (!this.elements.cacheIndicator) return;

    logger.ui.info('Showing cache indicator');

    // Show the badge
    this.elements.cacheIndicator.classList.add('visible');

    // Auto-hide after 3 seconds
    setTimeout(() => {
      if (this.elements.cacheIndicator) {
        this.elements.cacheIndicator.classList.add('fade-out');
        
        // Remove classes after animation
        setTimeout(() => {
          if (this.elements.cacheIndicator) {
            this.elements.cacheIndicator.classList.remove('visible', 'fade-out');
          }
        }, 300);
      }
    }, 3000);
  }
}

// Initialize app when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    const app = new IPTVApp();
    app.init();
    
    // Expose app to window for debugging
    window.iptvApp = app;
  });
} else {
  const app = new IPTVApp();
  app.init();
  window.iptvApp = app;
}

logger.info('Main module loaded', {}, 'GENERAL');


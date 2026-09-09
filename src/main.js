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
import { buildContinueWatchingRow, orderVodHomeGroups } from './services/continue-watching.js';
import { apiService } from './services/api.js';
import { imageProxyService } from './services/image-proxy.js';
import { ratingService } from './services/rating-service.js';
import { VideoPlayer } from './services/video-player.js';
import { PLAYBACK_MODES } from './services/playback-errors.js';
import { swiperManager } from './utils/swiper-manager.js';
import { subtitleManager } from './services/subtitle-manager.js';
import { copyToClipboard, qs, qsa, debounce } from './utils/dom.js';
import { resolveVodClickAction, toSeasonTile, toEpisodeTile } from './utils/vod-click.js';
import { filterCategoriesForTab, formatCategoryRowTitle, classifyVodCategory, resolveLiveGenreLabel, shouldShowVodSeeAll } from './utils/catalog-filters.js';
import { patchVodHomeGroups, countVodRowTitles, hydrateVodHomeGroupsFromCache, shouldPaintVodRefresh, shouldRepaintVodHome, toVodGroupList } from './utils/vod-cache.js';
import { buildMostWatchedRow } from './utils/most-watched.js';
import { buildMyListView } from './utils/my-list-view.js';
import { resolveKeyboardShortcut, resolveSeekTarget } from './utils/keyboard-shortcuts.js';
import { formatPlayerTitle } from './utils/player-title.js';
import { firstEpisode, pickNextEpisode, pickNextSeason } from './utils/next-episode.js';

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
    this.currentBrowseFilter = 'all';
    this.vodBrowseLayout = 'rows';
    this.homeLoadId = 0;
    this.homeRowsReadyLoadId = 0;
    this.lastPaintedVodGroups = [];
    this.lastPaintedGridMovies = [];
    this.pendingResumePosition = null;
    this.currentDetailItem = null;
    this.currentDetailType = null;
    this.suppressHero = false;
    this.currentPlaybackMode = PLAYBACK_MODES.FALLBACK;
    this.isRemoteController = window.location.pathname === '/remote';
    this.isTvReceiver = !this.isRemoteController;
    this.remoteLastSeq = 0;
    this.remoteReceiverActive = false;
    this.remoteStatusPollActive = false;
    this.remoteStatusPanel = null;
    this.remoteCurrentStatus = null;
    this.currentPlaybackItem = null;
    this.currentPlaybackCatalogItem = null;
    this.currentPlaybackSeries = null;
    this.currentPlaybackSeason = null;
    this.currentPlaybackEpisode = null;
    this.seasonEpisodeCache = {};
    this.remoteFullscreenFallbackActive = false;
    this.remotePlaybackCommandActive = false;
    this.remotePlaybackPrompt = null;
    this.remotePlaybackPromptKeyHandler = null;
    this.remotePlaybackResumeInProgress = false;
    this.tvPlaybackActivationOverlay = null;
    this.tvPlaybackActivated = false;
    this.transportSeeking = false;
    this.positionPersistLocked = false;

    this.videoPlayer.setModeChangeHandler((mode, details) => this.updatePlaybackModeState(mode, details));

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

      if (this.isTvReceiver) {
        this.setupTvDebugLogging();
        this.setupPlaybackStatusTracking();
        this.setupTvPlaybackActivation();
        this.startRemoteReceiver();
      } else {
        this.createRemoteStatusPanel();
        this.startRemoteStatusPolling();
        this.setRemoteStatus('Remote ready');
      }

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
      heroMeta: qs('#hero-meta'),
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
      videoTransport: qs('#video-transport'),
      videoPlayPause: qs('#video-play-pause'),
      videoSeek: qs('#video-seek'),
      videoCurrentTime: qs('#video-current-time'),
      videoDuration: qs('#video-duration'),
      videoMute: qs('#video-mute'),
      videoVolume: qs('#video-volume'),
      videoPlayerTitle: qs('#video-player-title'),
      videoNextEpisode: qs('#video-next-episode'),

      // Subtitle Controls
      subtitleBtn: qs('#subtitle-btn'),
      subtitleModal: qs('#subtitle-modal'),
      subtitleClose: qs('#subtitle-close'),
      subtitleLanguage: qs('#subtitle-language'),
      subtitleSearch: qs('#subtitle-search'),
      subtitleResults: qs('#subtitle-results'),
      subtitleQuota: qs('#subtitle-quota'),
      subtitleQuotaBadge: qs('#subtitle-quota-badge'),
      syncOffset: qs('#sync-offset'),
      syncValue: qs('#sync-value'),
      subtitleRemove: qs('#subtitle-remove'),
      subtitleModalClose: qs('#subtitle-modal-close'),

      // Search Overlay
      searchOverlay: qs('#search-overlay'),
      searchOverlayClose: qs('#search-overlay-close'),
      searchOverlayInput: qs('#search-overlay-input'),
      searchOverlayResults: qs('#search-overlay-results'),

      // Detail overlay
      detailOverlay: qs('#detail-overlay'),
      detailOverlayBackdrop: qs('#detail-overlay-backdrop'),
      detailOverlayClose: qs('#detail-overlay-close'),
      detailBackdrop: qs('#detail-backdrop'),
      detailTitle: qs('#detail-title'),
      detailMeta: qs('#detail-meta'),
      detailCast: qs('#detail-cast'),
      detailDescription: qs('#detail-description'),
      detailPlayBtn: qs('#detail-play-btn'),
      detailListBtn: qs('#detail-list-btn'),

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

    // Initialize subtitle manager with elements
    subtitleManager.init({
      ...this.elements,
      videoElement: this.elements.videoPlayerOverlay
    });

    this.updatePlaybackModeState(this.videoPlayer.getPlaybackMode(), { reason: 'initial' });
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
    this.setupVideoTransportControls();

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

    // Netflix-like player/browse keys (Esc / Space / arrows)
    document.addEventListener('keydown', (e) => this.handleAppKeydown(e));

    // Hero banner buttons
    this.elements.heroPlayBtn?.addEventListener('click', () => this.handleHeroPlay());
    this.elements.heroInfoBtn?.addEventListener('click', () => this.handleHeroInfo());
    this.elements.heroVolumeBtn?.addEventListener('click', () => this.handleHeroVolume());

    this.elements.detailOverlayClose?.addEventListener('click', () => this.closeDetailOverlay());
    this.elements.detailOverlayBackdrop?.addEventListener('click', () => this.closeDetailOverlay());
    this.elements.detailPlayBtn?.addEventListener('click', () => this.handleDetailPlay());
    this.elements.detailListBtn?.addEventListener('click', () => this.handleDetailListToggle());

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
      await this.loadVodHomeRows('all');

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
    this.syncHeroPreviewState();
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

    if (this.currentTab === 'live') {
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
    } else if (this.currentTab === 'vod') {
      const categories = state.vodCategories || [];
      if (!query) {
        this.renderVodCategories(categories);
        // We typically do not re-render the movie content grid when clearing sidebar search, 
        // as VOD content rows are too heavy to automatically auto-load here. 
        // Just restoring the category list is sufficient for navigation.
      } else {
        const filtered = categories.filter(cat =>
          cat.title.toLowerCase().includes(query)
        );
        this.renderVodCategories(filtered);
      }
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
              vodState.goBackToMovies();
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

  setPlayerChromeTitle(label) {
    if (this.elements.videoPlayerTitle) {
      this.elements.videoPlayerTitle.textContent = label || '';
    }
  }

  cacheSeasonEpisodes(seasonId, episodes) {
    if (seasonId == null || seasonId === '' || !Array.isArray(episodes)) return;
    this.seasonEpisodeCache[String(seasonId)] = episodes;
  }

  rememberEpisodePlayback(series, season, episode) {
    this.currentPlaybackSeries = series || null;
    this.currentPlaybackSeason = season || null;
    this.currentPlaybackEpisode = episode || null;

    const state = store.getState();
    const seasonId = season && season.id;
    if (seasonId != null && Array.isArray(state.vodEpisodes) && state.vodEpisodes.length) {
      const currentSeason = state.currentSeason;
      if (!currentSeason || String(currentSeason.id) === String(seasonId)) {
        this.cacheSeasonEpisodes(seasonId, state.vodEpisodes);
      }
    }
  }

  clearEpisodePlayback() {
    this.currentPlaybackSeries = null;
    this.currentPlaybackSeason = null;
    this.currentPlaybackEpisode = null;
  }

  getCachedSeasonEpisodes(season) {
    if (!season) return [];
    const cached = this.seasonEpisodeCache[String(season.id)];
    if (Array.isArray(cached) && cached.length) return cached;
    const state = store.getState();
    if (state.currentSeason && String(state.currentSeason.id) === String(season.id) && Array.isArray(state.vodEpisodes)) {
      return state.vodEpisodes;
    }
    return [];
  }

  resolveNextEpisodeTarget() {
    const series = this.currentPlaybackSeries;
    const season = this.currentPlaybackSeason;
    const episode = this.currentPlaybackEpisode;
    if (!series || !season || !episode || this.currentPlaybackItem?.type !== 'episode') {
      return null;
    }

    const currentId = episode.id != null && episode.id !== '' ? episode.id : episode.episode_id;
    const episodes = this.getCachedSeasonEpisodes(season);
    const sameSeasonNext = pickNextEpisode(episodes, currentId, { currentEpisode: episode });
    if (sameSeasonNext) {
      return { series, season, episode: sameSeasonNext };
    }

    const currentKey = currentId == null || currentId === '' ? '' : String(currentId);
    const currentFound = Boolean(currentKey) && episodes.some((item) => {
      const id = item && (item.id != null && item.id !== '' ? item.id : item.episode_id);
      return id != null && String(id) === currentKey;
    });
    if (!currentFound) return null;

    const seasons = store.getState().vodSeasons || [];
    const nextSeason = pickNextSeason(seasons, season.id);
    if (!nextSeason) return null;

    const nextSeasonEpisodes = this.getCachedSeasonEpisodes(nextSeason);
    const crossed = pickNextEpisode(episodes, currentId, {
      nextSeasonEpisodes,
      currentEpisode: episode
    });
    if (crossed) {
      return { series, season: nextSeason, episode: crossed };
    }

    // Next season exists in the already-loaded list; episodes can be fetched cheaply on click.
    return { series, season: nextSeason, episode: null };
  }

  hideNextEpisodeControl() {
    const button = this.elements.videoNextEpisode;
    if (button) button.hidden = true;
  }

  updateNextEpisodeControl() {
    const button = this.elements.videoNextEpisode;
    if (!button) return;
    const target = this.resolveNextEpisodeTarget();
    button.hidden = !target;
  }

  async playNextEpisode() {
    const target = this.resolveNextEpisodeTarget();
    if (!target) return;

    let { series, season, episode } = target;
    if (!episode) {
      try {
        let episodes = [];
        if (vodState.getCurrentSeries() && String(vodState.getCurrentSeries().id) === String(series.id)) {
          episodes = await vodState.loadEpisodes(season);
        } else {
          const data = await apiService.fetchEpisodes(series.id, season.id);
          episodes = (data && data.episodes) || [];
        }
        this.cacheSeasonEpisodes(season.id, episodes);
        episode = firstEpisode(episodes);
      } catch (error) {
        logger.ui.warn('Failed to load next season episodes', { error: error.message });
        this.hideNextEpisodeControl();
        return;
      }
    }

    if (!episode) {
      this.hideNextEpisodeControl();
      return;
    }

    await this.playEpisode(series, season, episode, { startFromBeginning: true });
  }

  openVideoOverlay() {
    logger.ui.info('Opening video overlay');
    this.elements.videoOverlay?.classList.add('active');
    this.elements.heroBanner?.classList.add('hidden');
    document.body.style.overflow = 'hidden';
    this.syncVideoTransport();
    this.updatePlaybackModeState(this.videoPlayer.getPlaybackMode(), { reason: 'overlay_open' });
  }

  closeVideoOverlay() {
    logger.ui.info('Closing video overlay');
    this.persistPlaybackPosition();
    this.hideRemotePlaybackPrompt();
    this.elements.videoOverlay?.classList.remove('active');
    this.setPlayerChromeTitle('');
    this.hideNextEpisodeControl();
    if (!this.suppressHero) {
      this.elements.heroBanner?.classList.remove('hidden');
    }
    document.body.style.overflow = '';

    // Hide subtitle button and remove tracks
    subtitleManager.showButton(false);
    this.videoPlayer.removeSubtitleTracks();

    if (this.videoPlayer) {
      this.videoPlayer.pause();
      this.videoPlayer.destroy();
    }

    this.updatePlaybackModeState(PLAYBACK_MODES.FALLBACK, { reason: 'overlay_closed' });
    this.transportSeeking = false;
    this.pendingResumePosition = null;
    this.syncVideoTransport();
    this.maybeShowMiniPlayerAfterClose();
    this.refreshVodHomeAfterPlayback();
  }

  setupVideoTransportControls() {
    const video = this.elements.videoPlayerOverlay;
    if (!video) return;

    this.elements.videoPlayPause?.addEventListener('click', () => {
      this.toggleOverlayPlayback();
    });

    this.elements.videoNextEpisode?.addEventListener('click', () => {
      this.playNextEpisode();
    });

    this.elements.videoMute?.addEventListener('click', () => {
      this.toggleOverlayMute();
    });

    this.elements.videoSeek?.addEventListener('input', (event) => {
      this.transportSeeking = true;
      const time = Number(event.target.value || 0);
      if (this.elements.videoCurrentTime) {
        this.elements.videoCurrentTime.textContent = this.formatPlaybackTime(time);
      }
    });

    this.elements.videoSeek?.addEventListener('change', (event) => {
      const time = Number(event.target.value || 0);
      this.videoPlayer.seek(time);
      this.transportSeeking = false;
      this.syncVideoTransport();
    });

    this.elements.videoVolume?.addEventListener('input', (event) => {
      const volume = Number(event.target.value || 0);
      this.videoPlayer.setVolume(volume);
      if (volume > 0 && video.muted) {
        this.videoPlayer.unmute();
      }
      if (volume === 0) {
        this.videoPlayer.mute();
      }
      this.syncVideoTransport();
    });

    ['play', 'pause', 'ended', 'loadedmetadata', 'durationchange', 'volumechange'].forEach((eventName) => {
      video.addEventListener(eventName, () => this.syncVideoTransport());
    });

    video.addEventListener('loadedmetadata', () => {
      this.applyPendingResume();
    });

    video.addEventListener('timeupdate', () => {
      if (!this.transportSeeking) {
        this.syncVideoTransport();
      }
    });

    this.syncVideoTransport();
  }

  async toggleOverlayPlayback() {
    const video = this.elements.videoPlayerOverlay;
    if (!video) return;

    if (!video.paused) {
      this.videoPlayer.pause();
      return;
    }

    try {
      await this.startVideoPlayback({ title: this.currentPlaybackItem?.title || 'Current video' });
    } catch (error) {
      logger.ui.error('Overlay play toggle failed', { error: error.message });
    }
  }

  toggleOverlayMute() {
    const video = this.elements.videoPlayerOverlay;
    if (!video) return;

    if (video.muted || video.volume === 0) {
      this.videoPlayer.unmute();
      if (video.volume === 0) {
        this.videoPlayer.setVolume(1);
      }
    } else {
      this.videoPlayer.mute();
    }

    this.syncVideoTransport();
  }

  isLivePlayback(video = this.elements.videoPlayerOverlay) {
    if (this.currentPlaybackItem?.type === 'live') return true;
    const duration = video?.duration;
    return duration === Infinity || (Boolean(video) && video.readyState > 0 && !Number.isFinite(duration));
  }

  formatPlaybackTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '0:00';

    const total = Math.floor(seconds);
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const secs = total % 60;

    if (hours > 0) {
      return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }

    return `${minutes}:${String(secs).padStart(2, '0')}`;
  }

  syncVideoTransport() {
    const video = this.elements.videoPlayerOverlay;
    if (!video) return;

    const isLive = this.isLivePlayback(video);
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const currentTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    const paused = Boolean(video.paused);
    const muted = Boolean(video.muted) || video.volume === 0;

    if (this.elements.videoPlayPause) {
      this.elements.videoPlayPause.textContent = paused ? '▶' : '❚❚';
      this.elements.videoPlayPause.setAttribute('aria-label', paused ? 'Play' : 'Pause');
      this.elements.videoPlayPause.title = paused ? 'Play' : 'Pause';
    }

    if (this.elements.videoCurrentTime) {
      this.elements.videoCurrentTime.textContent = this.formatPlaybackTime(currentTime);
    }

    if (this.elements.videoDuration) {
      this.elements.videoDuration.textContent = isLive ? 'Live' : this.formatPlaybackTime(duration);
      this.elements.videoDuration.classList.toggle('is-live', isLive);
    }

    if (this.elements.videoTransport) {
      this.elements.videoTransport.classList.toggle('is-live', isLive);
    }

    if (this.elements.videoSeek && !this.transportSeeking) {
      this.elements.videoSeek.max = isLive ? '0' : String(duration || 0);
      this.elements.videoSeek.value = isLive ? '0' : String(currentTime || 0);
      this.elements.videoSeek.disabled = isLive || duration <= 0;
    }

    if (this.elements.videoMute) {
      this.elements.videoMute.textContent = muted ? '🔇' : '🔊';
      this.elements.videoMute.setAttribute('aria-label', muted ? 'Unmute' : 'Mute');
      this.elements.videoMute.title = muted ? 'Unmute' : 'Mute';
    }

    if (this.elements.videoVolume) {
      this.elements.videoVolume.value = muted ? '0' : String(video.volume ?? 1);
    }
  }

  // Mini player methods
  showMiniPlayer() {
    if (!CONFIG.FEATURES.ENABLE_MINI_PLAYER) return;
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

  maybeShowMiniPlayerAfterClose() {
    if (!CONFIG.FEATURES.ENABLE_MINI_PLAYER) return;
    const item = this.currentPlaybackCatalogItem || this.currentPlaybackItem;
    if (!item || this.currentPlaybackItem?.type === 'live') return;
    const saved = item.id ? storageService.getPlaybackPosition(item.id, this.currentPlaybackItem?.type || 'vod') : null;
    if (!saved || Number(saved.position) <= 5) return;
    this.showMiniPlayer();
    this.elements.miniPlayer?.addEventListener('click', () => {
      this.hideMiniPlayer();
      if (this.currentPlaybackItem?.type === 'episode' && this.currentPlaybackSeries) {
        this.playEpisode(this.currentPlaybackSeries, this.currentPlaybackSeason, this.currentPlaybackEpisode);
      } else if (this.currentPlaybackCatalogItem) {
        this.playVod(this.currentPlaybackCatalogItem);
      }
    }, { once: true });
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
      const proxyUrl = imageProxyService.getProxyUrl(imageUrl, { variant: 'backdrop' });
      this.elements.heroBackdrop.style.backgroundImage = `url('${proxyUrl}')`;
      this.elements.heroBackdrop.style.opacity = '0.85';
    }

    // Fetch and display rating for VOD content
    if (type === 'vod' && content.id) {
      if (this.elements.heroMeta) {
        this.elements.heroMeta.textContent = 'Loading info...';
      }

      ratingService.fetchRating(content.id, { title: content.name, year: content.year }).then(ratingData => {
        let metaHtml = '';
        const year = content.year || '';
        const category = content.category_name || '';

        if (ratingData && ratingData.rating && ratingData.rating !== 'N/A') {
          const ratingText = `⭐ ${ratingData.rating} ${ratingService.getProviderBadge(ratingData.provider)}`;
          const genre = ratingData.genre ? ` | ${ratingData.genre.split(',')[0]}` : category ? ` | ${category}` : '';
          metaHtml = `${ratingText}${year ? ` | ${year}` : ''}${genre}`;
        } else {
          metaHtml = `${year}${year && category ? ' | ' : ''}${category}`;
        }

        if (this.elements.heroMeta) {
          this.elements.heroMeta.textContent = metaHtml || (type === 'vod' ? 'Movie' : '');
        }
      }).catch(err => {
        if (this.elements.heroMeta) {
          const year = content.year || '';
          const category = content.category_name || '';
          this.elements.heroMeta.textContent = `${year}${year && category ? ' | ' : ''}${category}` || 'Movie';
        }
      });
    } else if (type === 'live') {
      if (this.elements.heroMeta) {
        this.elements.heroMeta.textContent = content.tv_genre_id || 'Live TV';
      }
    } else {
      if (this.elements.heroMeta) {
        this.elements.heroMeta.textContent = '';
      }
    }

    this.syncHeroPreviewState();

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
      this.handleVodItemClick(this.currentHeroContent);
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

    this.openDetailOverlay(this.currentHeroContent, this.currentHeroType);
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

  syncHeroPreviewState() {
    const video = this.elements.heroVideo;
    const hasPreview = Boolean(video && (video.currentSrc || video.src));
    if (this.elements.heroVolumeBtn) {
      this.elements.heroVolumeBtn.hidden = !hasPreview;
    }
  }

  // Content rendering
  renderChannels(channels, isSearching) {
    if (!this.elements.channelList) return;

    logger.ui.debug('Rendering channels', {
      count: channels.length,
      isSearching
    });

    const categories = store.getState().categories || [];
    const html = channels.map(ch => `
      <div class="channel-item" data-id="${ch.id}">
        <div class="channel-icon">📺</div>
        <div class="channel-info">
          <div class="channel-name">${this.escapeHtml(ch.name)}</div>
          <div class="channel-group">${this.escapeHtml(resolveLiveGenreLabel(ch, categories))}</div>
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
          ? `<img src="${proxyUrl}" alt="${this.escapeHtml(item.name)}" loading="eager" onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';">`
          : '';

        // Add rating badge for VOD content only
        const ratingBadgeHtml = type === 'vod'
          ? `<div class="rating-badge" data-rating-for="${item.id}" style="display:none;">
               <span class="rating-value">--</span>
             </div>`
          : '';

        const description = type === 'vod'
          ? (item.description || item.overview || '')
          : (item.description || '');
        const year = item.year || '';
        const genre = type === 'vod'
          ? formatCategoryRowTitle(item.category_name || '')
          : resolveLiveGenreLabel(item, store.getState().categories || []);

        return `
          <div class="swiper-slide">
            <div class="content-card" data-id="${item.id}">
              <div class="content-card-inner">
                ${imageHtml}
                <div class="content-card-placeholder" style="${proxyUrl ? 'display:none;' : ''}">${icon}</div>
                ${this.isSeriesCategory(item) ? '<div class="content-card-series-badge">Series</div>' : ''}
                ${ratingBadgeHtml}
                <div class="content-card-info">
                  <div class="content-card-name">${this.escapeHtml(item.name)}</div>
                  <div class="content-card-meta">${group.title}</div>
                </div>
                <div class="content-card-preview">
                  <div class="content-card-preview-actions">
                    <button class="content-card-preview-btn play" title="Play" aria-label="Play ${this.escapeHtml(item.name)}">
                      <span>▶</span>
                    </button>
                    <button class="content-card-preview-btn my-list${this.isInMyList(item, type) ? ' in-list' : ''}" title="${this.isInMyList(item, type) ? 'Remove from My List' : 'Add to My List'}" aria-label="${this.isInMyList(item, type) ? 'Remove' : 'Add'} ${this.escapeHtml(item.name)} ${this.isInMyList(item, type) ? 'from' : 'to'} My List">
                      <span>${this.isInMyList(item, type) ? '✓' : '+'}</span>
                    </button>
                    <button class="content-card-preview-btn more-info" title="More Info" aria-label="More info about ${this.escapeHtml(item.name)}">
                      <span>ℹ</span>
                    </button>
                  </div>
                  <div class="content-card-preview-meta">
                    ${year ? `<span>${year}</span>` : ''}
                    ${genre ? `<span>•</span><span>${this.escapeHtml(genre)}</span>` : ''}
                  </div>
                  ${description ? `<div class="content-card-preview-description">${this.escapeHtml(description.substring(0, 150))}${description.length > 150 ? '...' : ''}</div>` : ''}
                </div>
              </div>
            </div>
          </div>
        `;
      }).join('');

      return `
        <div class="content-row" data-row-id="${this.escapeHtml(String(group.id || ''))}">
          <div class="content-row-title">${this.escapeHtml(formatCategoryRowTitle(group.title) || group.title)}${type === 'vod' && shouldShowVodSeeAll(group.id) ? `<button type="button" class="see-all-btn" data-category-id="${this.escapeHtml(String(group.id))}">See all</button>` : ''}</div>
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

    qsa('.see-all-btn[data-category-id]').forEach((btn) => {
      btn.addEventListener('click', (event) => {
        event.stopPropagation();
        const categoryId = btn.dataset.categoryId;
        const categories = store.getState().vodCategories || [];
        const category = categories.find((entry) => String(entry.id) === String(categoryId));
        if (category) this.handleCategoryClick(category);
      });
    });

    // Add click handlers
    qsa('.content-card[data-id]').forEach(card => {
      // Handle card click
      card.addEventListener('click', (e) => {
        // Don't trigger if clicking on preview buttons
        if (e.target.closest('.content-card-preview-btn')) {
          e.stopPropagation();
          const btn = e.target.closest('.content-card-preview-btn');
          if (btn.classList.contains('play')) {
            // Handle play button
            const id = card.dataset.id;
            const state = store.getState();

            if (type === 'vod') {
              const movie = this.resolveVodItem(id);
              if (movie) {
                this.handleVodItemClick(movie);
              }
            } else {
              const channels = state.channels || [];
              const channel = channels.find(c => String(c.id) === id);
              if (channel) {
                this.playChannel(channel);
              }
            }
          } else if (btn.classList.contains('my-list')) {
            const item = this.findRenderedItem(card.dataset.id, type);
            if (item) {
              this.toggleMyList(item, type);
              const inList = this.isInMyList(item, type);
              btn.classList.toggle('in-list', inList);
              btn.querySelector('span').textContent = inList ? '✓' : '+';
              btn.title = inList ? 'Remove from My List' : 'Add to My List';
            }
          } else if (btn.classList.contains('more-info')) {
            const item = this.findRenderedItem(card.dataset.id, type);
            if (item) {
              this.openDetailOverlay(item, type);
            }
          }
          return;
        }

        const id = card.dataset.id;
        const state = store.getState();

        if (type === 'vod') {
          const movie = this.resolveVodItem(id);
          if (movie) {
            this.handleVodItemClick(movie);
          }
        } else {
          const channels = state.channels || [];
          const channel = channels.find(c => String(c.id) === id);
          if (channel) {
            this.playChannel(channel);
          }
        }
      });
    });

    // Set up lazy loading for ratings (VOD only)
    if (type === 'vod') {
      setTimeout(() => {
        this.lazyLoadRatings();
      }, 100);
    }
  }

  renderContentGrid(category, movies, type) {
    if (!this.elements.contentRows) return;
    this.setHeroVisible(false);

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

      // Add rating badge for VOD content only
      const ratingBadgeHtml = type === 'vod'
        ? `<div class="rating-badge" data-rating-for="${item.id}" style="display:none;">
             <span class="rating-value">--</span>
           </div>`
        : '';

      return `
        <div class="content-card" data-id="${item.id}">
          <div class="content-card-inner">
            ${imageHtml}
            <div class="content-card-placeholder" style="${proxyUrl ? 'display:none;' : ''}">${icon}</div>
            ${ratingBadgeHtml}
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
        <button class="load-more-btn" id="load-more-btn" aria-label="Load more ${this.escapeHtml(category.title)} content">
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

    // Set up lazy loading for ratings (VOD only)
    if (type === 'vod') {
      setTimeout(() => {
        this.lazyLoadRatings();
      }, 100);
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
    if (this.isRemoteController) {
      await this.sendRemoteCommand('play-live', channel);
      return;
    }

    logger.ui.info('Playing channel', {
      id: channel.id,
      name: channel.name
    });

    this.currentPlaybackItem = {
      type: 'live',
      title: channel.name || 'Live TV',
      subtitle: resolveLiveGenreLabel(channel, store.getState().categories || [])
    };
    this.clearEpisodePlayback();
    this.setPlayerChromeTitle(channel.name || '');
    this.hideNextEpisodeControl();
    subtitleManager.showButton(false, 'live');
    this.reportPlaybackStatus('loading');
    this.openVideoOverlay();

    if (CONFIG.IS_HTTPS) {
      this.showHttpsPlaybackMessage();
      return;
    }

    const streamUrl = apiService.getStreamUrl(channel.id);

    try {
      await this.videoPlayer.loadSource(this.elements.videoPlayerOverlay, streamUrl);
      await this.startVideoPlayback({ title: channel.name || 'Live TV' });
      if (this.elements.statusText) {
        this.elements.statusText.textContent = `Live · ${channel.name}`;
      }
    } catch (error) {
      logger.ui.error('Failed to play channel', {
        channel: channel.name,
        error: error.message
      });
      this.showError('Failed to play stream');
    }
  }

  async handleVodItemClick(item) {
    if (!item) return;

    const action = resolveVodClickAction(item, vodState.getViewMode());
    if (action === 'open-season') {
      await this.loadSeasonEpisodes(item);
      return;
    }
    if (action === 'play-episode') {
      const series = vodState.getCurrentSeries();
      const season = vodState.getCurrentSeason();
      if (series && season) {
        await this.playEpisode(series, season, item);
      }
      return;
    }

    logger.ui.info('VOD item clicked', {
      id: item.id,
      name: item.name
    });

    try {
      // Try to load seasons - if it succeeds, it's a series
      await this.loadSeriesSeasons(item);
    } catch (error) {
      // If it fails (not a series), it's a movie - play it directly
      const errorMsg = error.message || error.details || String(error);
      if (errorMsg.includes('not a series') || errorMsg.includes('This is not a series')) {
        logger.ui.debug('Item is a movie, playing directly', {
          id: item.id,
          name: item.name
        });
        try {
          await this.playVod(item);
        } catch (playError) {
          logger.ui.error('Failed to play movie', {
            item: item.name,
            error: playError.message
          });
          this.showError(`Failed to play "${item.name}": ${playError.message}`);
        }
      } else {
        logger.ui.error('Failed to handle VOD item', {
          item: item.name,
          error: errorMsg
        });
        this.showError(`Failed to load "${item.name}": ${errorMsg}`);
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
      // Don't log "This is not a series" as an error - it's expected for movies
      const isExpectedError = error.message && error.message.includes('This is not a series');

      if (!isExpectedError) {
        logger.ui.error('Failed to load seasons', {
          series: series.name,
          error: error.message
        });
      }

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
      this.cacheSeasonEpisodes(season && season.id, episodes);
      this.renderEpisodesList(series, season, episodes);
    } catch (error) {
      logger.ui.error('Failed to load episodes', {
        season: season.name,
        error: error.message
      });
      this.showError(`Failed to load episodes: ${error.message}`);
    }
  }

  setHeroVisible(visible) {
    this.suppressHero = !visible;
    this.elements.heroBanner?.classList.toggle('hidden', !visible);
    this.elements.contentRows?.classList.toggle('hero-hidden', !visible);
    if (!visible) {
      window.scrollTo(0, 0);
    }
  }

  renderSeasonsList(series, seasons) {
    this.setHeroVisible(false);
    if (!seasons || seasons.length === 0) {
      this.elements.contentRows.innerHTML = `
        <div class="content-section">
          <div class="section-header">
            <button class="back-button" id="back-to-movies-btn">← Back</button>
            <h2>${this.escapeHtml(series.name)}</h2>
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
          this.loadVodHomeRows(this.currentBrowseFilter || 'all').catch((error) => {
            logger.ui.error('Failed to return from series', { error: error.message });
          });
        });
      }
      return;
    }
    const seasonItems = seasons.map((season) => toSeasonTile(season, series)).filter(Boolean);

    this.renderContentRows({
      seasons: {
        id: 'seasons',
        title: series.name,
        items: seasonItems
      }
    }, 'vod');

    this.attachRowBackButton(() => {
      vodState.goBackToMovies();
      this.loadVodHomeRows(this.currentBrowseFilter || 'all').catch((error) => {
        logger.ui.error('Failed to return from series', { error: error.message });
      });
    }, '← Back');
    setTimeout(() => swiperManager.initializeSwipers(), 100);
  }

  renderEpisodesList(series, season, episodes) {
    this.setHeroVisible(false);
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

    const episodeItems = episodes.map((episode) => toEpisodeTile(episode, series)).filter(Boolean);

    this.renderContentRows({
      episodes: {
        id: 'episodes',
        title: `${series.name} - ${season.name}`,
        items: episodeItems
      }
    }, 'vod');

    this.attachRowBackButton(() => {
      vodState.goBackToSeasons();
      const seasonList = store.getState().vodSeasons || [];
      if (series && seasonList.length > 0) {
        this.renderSeasonsList(series, seasonList);
      }
    }, '← Back to Seasons');
    setTimeout(() => swiperManager.initializeSwipers(), 100);
  }

  async playEpisode(series, season, episode, options) {
    options = options || {};
    this.persistPlaybackPosition();
    this.positionPersistLocked = true;

    try {
      if (this.isRemoteController) {
        await this.sendRemoteCommand('play-episode', {
          seriesId: series.id,
          seriesName: series.name,
          seriesYear: series.year || '',
          seasonId: season.id,
          seasonName: season.name,
          seasonNumber: season.season_number || season.id,
          episodeId: episode.id,
          episodeName: episode.name || episode.ename || `Episode ${episode.number || ''}`,
          episodeNumber: episode.number || episode.episode_id || '',
          startFromBeginning: options.startFromBeginning === true
        });
        return;
      }

      this.currentPlaybackCatalogItem = series;
      this.rememberEpisodePlayback(series, season, episode);
      this.recordWatchHistory(series, 'vod');

      logger.ui.info('Playing episode', {
        seriesId: series.id,
        seasonId: season.id,
        episodeId: episode.id,
        episodeName: episode.name,
        startFromBeginning: options.startFromBeginning === true
      });

      this.currentPlaybackItem = {
        type: 'episode',
        id: episode.id,
        title: episode.name || episode.ename || `Episode ${episode.number || ''}`,
        subtitle: `${series.name || 'Series'} - ${season.name || 'Season'}`
      };
      this.setPlayerChromeTitle(formatPlayerTitle({ series, season, episode }));
      this.updateNextEpisodeControl();
      this.reportPlaybackStatus('loading');
      this.openVideoOverlay();

      if (CONFIG.IS_HTTPS) {
        this.showHttpsPlaybackMessage();
        return;
      }

      // Store content metadata for subtitle search
      subtitleManager.setCurrentContent({
        type: 'episode',
        vodId: series.id,
        title: series.name,
        year: series.year || null,
        season: season.season_number || season.id,
        episode: episode.number || episode.episode_id
      });
      subtitleManager.showButton(true, 'vod');

      const streamUrl = apiService.getVodUrl(series.id, season.id, episode.id);

      logger.ui.debug('Loading episode stream', {
        series: series.name,
        season: season.name,
        episode: episode.name,
        url: streamUrl
      });

      await this.videoPlayer.loadSource(this.elements.videoPlayerOverlay, streamUrl);
      await this.startVideoPlayback({ title: episode.name || episode.ename || 'Episode' });
      if (!options.startFromBeginning) {
        this.restorePlaybackPosition();
      } else {
        this.pendingResumePosition = null;
      }

      logger.ui.info('Episode playback started', {
        series: series.name,
        season: season.name,
        episode: episode.name
      });
    } catch (error) {
      const errorMsg = error.message || error.details || String(error);
      logger.ui.error('Failed to play episode', {
        series: series.name,
        episode: episode.name,
        error: errorMsg
      });
      this.closeVideoOverlay();
      this.showError(`Failed to play "${episode.name}": ${errorMsg}`);
    } finally {
      this.positionPersistLocked = false;
    }
  }

  async playVod(movie) {
    if (this.isRemoteController) {
      await this.sendRemoteCommand('play-vod', movie);
      return;
    }

    this.currentPlaybackCatalogItem = movie;
    this.clearEpisodePlayback();
    this.recordWatchHistory(movie, 'vod');

    logger.ui.info('Playing VOD content', {
      id: movie.id,
      name: movie.name
    });

    this.currentPlaybackItem = {
      type: 'vod',
      id: movie.id,
      title: movie.name || 'Movie',
      subtitle: movie.year || movie.category_name || 'Movie'
    };
    this.setPlayerChromeTitle(formatPlayerTitle({ movie }));
    this.hideNextEpisodeControl();
    this.reportPlaybackStatus('loading');
    this.openVideoOverlay();

    if (CONFIG.IS_HTTPS) {
      this.showHttpsPlaybackMessage();
      return;
    }

    // Store content metadata for subtitle search
    subtitleManager.setCurrentContent({
      type: 'movie',
      vodId: movie.id,
      title: movie.name,
      year: movie.year || null,
      season: null,
      episode: null
    });
    subtitleManager.showButton(true, 'vod');

    // Get the VOD stream URL (for standalone movies)
    const streamUrl = apiService.getVodUrl(movie.id);

    logger.ui.debug('Loading VOD stream', {
      movie: movie.name,
      url: streamUrl
    });

    try {
      await this.videoPlayer.loadSource(this.elements.videoPlayerOverlay, streamUrl);
      await this.startVideoPlayback({ title: movie.name || 'Movie' });
      this.restorePlaybackPosition();

      logger.ui.info('VOD playback started', {
        movie: movie.name
      });
    } catch (error) {
      const errorMsg = error.message || error.details || String(error);
      logger.ui.error('Failed to play VOD content', {
        movie: movie.name,
        error: errorMsg
      });
      this.closeVideoOverlay();
      this.showError(`Failed to play "${movie.name}": ${errorMsg}`);
    }
  }

  async sendRemoteCommand(type, payload = {}) {
    const label = payload.name || payload.id || 'selection';
    this.setRemoteStatus(`Sending ${label} to TV...`);

    try {
      const response = await fetch('/api/remote/command', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ type, payload })
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || `HTTP ${response.status}`);
      }

      this.setRemoteStatus(`Sent "${label}" to TV`);
      logger.ui.info('Remote command sent', { type, id: payload.id, name: payload.name });
    } catch (error) {
      this.setRemoteStatus('TV command failed');
      logger.ui.error('Failed to send remote command', {
        type,
        payloadId: payload.id,
        error: error.message
      });
      this.showError(`Could not send to TV: ${error.message}`);
    }
  }

  createRemoteStatusPanel() {
    if (this.remoteStatusPanel) return;

    const panel = document.createElement('div');
    panel.id = 'remote-status-panel';
    panel.style.cssText = [
      'position:fixed',
      'left:0',
      'right:0',
      'bottom:0',
      'z-index:9999',
      'background:linear-gradient(180deg, rgba(20,20,24,0.98), rgba(8,8,10,0.98))',
      'border-top:1px solid rgba(255,255,255,0.15)',
      'padding:14px',
      'color:#fff',
      'font-family:system-ui,-apple-system,BlinkMacSystemFont,sans-serif',
      'box-shadow:0 -10px 32px rgba(0,0,0,0.45)',
      'border-radius:16px 16px 0 0'
    ].join(';');

    panel.innerHTML = `
      <div style="display:flex;align-items:center;gap:14px;">
        <div style="min-width:0;flex:1;">
          <div style="font-size:11px;letter-spacing:0;text-transform:uppercase;color:rgba(255,255,255,0.55);font-weight:700;">Now Playing</div>
          <div id="remote-now-title" style="font-weight:800;font-size:18px;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">Nothing playing</div>
          <div id="remote-now-subtitle" style="font-size:13px;color:rgba(255,255,255,0.7);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">TV is idle</div>
        </div>
        <button id="remote-fullscreen-btn" aria-label="Toggle fullscreen" title="Toggle fullscreen" style="${this.remoteButtonStyle('secondary')}">⛶</button>
      </div>
      <div id="remote-timeline-row" style="display:flex;align-items:center;gap:10px;margin-top:12px;">
        <span id="remote-current-time" style="font-size:13px;min-width:46px;text-align:right;color:rgba(255,255,255,0.78);">0:00</span>
        <input id="remote-seek-range" type="range" min="0" max="0" value="0" step="1" style="flex:1;min-width:120px;">
        <span id="remote-duration" style="font-size:13px;min-width:46px;color:rgba(255,255,255,0.78);">Live</span>
      </div>
      <div style="display:grid;grid-template-columns:repeat(7, minmax(42px, 1fr));gap:8px;margin-top:12px;">
        <button id="remote-back-30-btn" aria-label="Back 30 seconds" title="Back 30 seconds" style="${this.remoteButtonStyle('secondary')}">-30</button>
        <button id="remote-back-10-btn" aria-label="Back 10 seconds" title="Back 10 seconds" style="${this.remoteButtonStyle('secondary')}">-10</button>
        <button id="remote-toggle-play-btn" aria-label="Play or pause" title="Play or pause" style="${this.remoteButtonStyle('primary')}">▶</button>
        <button id="remote-forward-10-btn" aria-label="Forward 10 seconds" title="Forward 10 seconds" style="${this.remoteButtonStyle('secondary')}">+10</button>
        <button id="remote-forward-30-btn" aria-label="Forward 30 seconds" title="Forward 30 seconds" style="${this.remoteButtonStyle('secondary')}">+30</button>
        <button id="remote-mute-btn" aria-label="Mute" title="Mute" style="${this.remoteButtonStyle('secondary')}">🔇</button>
        <button id="remote-stop-btn" aria-label="Stop" title="Stop" style="${this.remoteButtonStyle('danger')}">■</button>
      </div>
    `;

    document.body.appendChild(panel);
    document.body.style.paddingBottom = '170px';
    this.remoteStatusPanel = panel;

    qs('#remote-toggle-play-btn')?.addEventListener('click', () => this.sendRemoteCommand('player-control', {
      action: this.remoteCurrentStatus?.state === 'playing' ? 'pause' : 'play'
    }));
    qs('#remote-back-30-btn')?.addEventListener('click', () => this.sendRemoteCommand('player-control', { action: 'seek-relative', delta: -30 }));
    qs('#remote-back-10-btn')?.addEventListener('click', () => this.sendRemoteCommand('player-control', { action: 'seek-relative', delta: -10 }));
    qs('#remote-forward-10-btn')?.addEventListener('click', () => this.sendRemoteCommand('player-control', { action: 'seek-relative', delta: 10 }));
    qs('#remote-forward-30-btn')?.addEventListener('click', () => this.sendRemoteCommand('player-control', { action: 'seek-relative', delta: 30 }));
    qs('#remote-mute-btn')?.addEventListener('click', () => this.sendRemoteCommand('player-control', { action: 'mute-toggle' }));
    qs('#remote-fullscreen-btn')?.addEventListener('click', () => this.sendRemoteCommand('player-control', { action: 'fullscreen-toggle' }));
    qs('#remote-stop-btn')?.addEventListener('click', () => this.sendRemoteCommand('player-control', { action: 'stop' }));
    qs('#remote-seek-range')?.addEventListener('change', (event) => {
      this.sendRemoteCommand('player-control', {
        action: 'seek',
        time: Number(event.target.value || 0)
      });
    });
  }

  remoteButtonStyle(variant = 'secondary') {
    const variants = {
      primary: 'background:#fff;color:#111;font-weight:800;font-size:22px;',
      secondary: 'background:rgba(255,255,255,0.12);color:#fff;font-weight:700;font-size:16px;',
      danger: 'background:rgba(239,68,68,0.88);color:#fff;font-weight:800;font-size:18px;'
    };

    return [
      'height:48px',
      'min-width:44px',
      'border:1px solid rgba(255,255,255,0.18)',
      'border-radius:10px',
      'box-shadow:none',
      'touch-action:manipulation',
      variants[variant] || variants.secondary
    ].join(';');
  }

  startRemoteStatusPolling() {
    if (this.remoteStatusPollActive) return;

    this.remoteStatusPollActive = true;
    const poll = async () => {
      if (!this.remoteStatusPollActive) return;

      try {
        const response = await fetch('/api/remote/status');
        if (response.ok) {
          const data = await response.json();
          this.updateRemoteStatusPanel(data.status || {});
        }
      } catch (error) {
        logger.ui.warn('Remote status poll failed', { error: error.message });
      } finally {
        setTimeout(poll, 1500);
      }
    };

    poll();
  }

  updateRemoteStatusPanel(status) {
    this.remoteCurrentStatus = status;

    const title = status.title || 'Nothing playing';
    const subtitle = status.subtitle || (status.state === 'idle' ? 'TV is idle' : status.state || '');
    const currentTime = Number(status.currentTime || 0);
    const duration = Number(status.duration || 0);

    const titleEl = qs('#remote-now-title');
    const subtitleEl = qs('#remote-now-subtitle');
    const currentEl = qs('#remote-current-time');
    const durationEl = qs('#remote-duration');
    const seekEl = qs('#remote-seek-range');
    const togglePlayEl = qs('#remote-toggle-play-btn');
    const muteEl = qs('#remote-mute-btn');
    const fullscreenEl = qs('#remote-fullscreen-btn');
    const jumpButtons = [
      qs('#remote-back-30-btn'),
      qs('#remote-back-10-btn'),
      qs('#remote-forward-10-btn'),
      qs('#remote-forward-30-btn')
    ].filter(Boolean);

    if (titleEl) titleEl.textContent = title;
    if (subtitleEl) subtitleEl.textContent = subtitle;
    if (currentEl) currentEl.textContent = this.formatPlaybackTime(currentTime);
    if (durationEl) durationEl.textContent = duration > 0 ? this.formatPlaybackTime(duration) : 'Live';
    if (togglePlayEl) togglePlayEl.textContent = status.state === 'playing' ? '⏸' : '▶';
    if (muteEl) muteEl.textContent = status.muted ? '🔊' : '🔇';
    if (fullscreenEl) fullscreenEl.textContent = status.isFullscreen ? '⛶×' : '⛶';

    if (seekEl) {
      seekEl.max = duration > 0 ? String(Math.floor(duration)) : '0';
      seekEl.value = String(Math.floor(currentTime));
      seekEl.disabled = !(duration > 0);
    }

    for (const button of jumpButtons) {
      button.disabled = !(duration > 0);
      button.style.opacity = duration > 0 ? '1' : '0.45';
    }
  }

  formatPlaybackTime(seconds) {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    return `${mins}:${String(secs).padStart(2, '0')}`;
  }

  setRemoteStatus(message) {
    if (this.elements.statusText) {
      this.elements.statusText.textContent = message;
    }
  }

  startRemoteReceiver() {
    if (this.remoteReceiverActive) return;

    this.remoteReceiverActive = true;
    const primeReceiver = async () => {
      try {
        const response = await fetch('/api/remote/events?after=999999999');
        if (response.ok) {
          const data = await response.json();
          if (Number.isFinite(Number(data.latestSeq))) {
            this.remoteLastSeq = Number(data.latestSeq);
          }
        }
      } catch (error) {
        logger.ui.warn('Remote receiver prime failed', { error: error.message });
      }
    };

    const poll = async () => {
      if (!this.remoteReceiverActive) return;

      try {
        const response = await fetch(`/api/remote/events?after=${this.remoteLastSeq}`);
        if (response.ok) {
          const data = await response.json();
          const commands = Array.isArray(data.commands) ? data.commands : [];

          for (const command of commands) {
            if (command && Number.isFinite(Number(command.seq))) {
              this.remoteLastSeq = Math.max(this.remoteLastSeq, Number(command.seq));
            }
            await this.handleRemoteCommand(command);
          }

          if (Number.isFinite(Number(data.latestSeq))) {
            this.remoteLastSeq = Math.max(this.remoteLastSeq, Number(data.latestSeq));
          }
        }
      } catch (error) {
        logger.ui.warn('Remote receiver poll failed', { error: error.message });
      } finally {
        setTimeout(poll, 900);
      }
    };

    primeReceiver().finally(() => poll());
  }

  async handleRemoteCommand(command) {
    if (!command || !command.type) return;

    logger.ui.info('Remote command received', {
      type: command.type,
      seq: command.seq
    });

    switch (command.type) {
      case 'play-vod':
        if (command.payload && command.payload.id) {
          await this.runRemotePlaybackCommand(() => this.playVod(command.payload));
        }
        break;
      case 'play-live':
        if (command.payload && command.payload.id) {
          await this.runRemotePlaybackCommand(() => this.playChannel(command.payload));
        }
        break;
      case 'play-episode':
        if (command.payload && command.payload.seriesId && command.payload.seasonId && command.payload.episodeId) {
          await this.runRemotePlaybackCommand(() => this.playEpisode(
            { id: command.payload.seriesId, name: command.payload.seriesName, year: command.payload.seriesYear },
            { id: command.payload.seasonId, name: command.payload.seasonName, season_number: command.payload.seasonNumber },
            { id: command.payload.episodeId, name: command.payload.episodeName, number: command.payload.episodeNumber },
            { startFromBeginning: command.payload.startFromBeginning === true }
          ));
        }
        break;
      case 'player-control':
        await this.runRemotePlaybackCommand(() => this.handleRemotePlayerControl(command.payload || {}));
        break;
      case 'close-player':
        this.closeVideoOverlay();
        break;
      case 'ping':
        break;
      default:
        logger.ui.warn('Ignoring unknown remote command', { type: command.type });
    }
  }

  async handleRemotePlayerControl(payload) {
    switch (payload.action) {
      case 'play':
        await this.startVideoPlayback({ title: this.currentPlaybackItem?.title || 'Current video' });
        break;
      case 'pause':
        this.videoPlayer.pause();
        this.reportPlaybackStatus('paused');
        break;
      case 'stop':
        this.closeVideoOverlay();
        this.currentPlaybackItem = null;
        this.reportPlaybackStatus('idle');
        break;
      case 'seek':
        this.videoPlayer.seek(Number(payload.time || 0));
        this.reportPlaybackStatus();
        break;
      case 'seek-relative':
        this.videoPlayer.seek(Math.max(0, this.videoPlayer.getCurrentTime() + Number(payload.delta || 0)));
        this.reportPlaybackStatus();
        break;
      case 'toggle-play':
        if (this.elements.videoPlayerOverlay && !this.elements.videoPlayerOverlay.paused) {
          this.videoPlayer.pause();
          this.reportPlaybackStatus('paused');
        } else {
          await this.startVideoPlayback({ title: this.currentPlaybackItem?.title || 'Current video' });
        }
        break;
      case 'mute-toggle':
        if (this.elements.videoPlayerOverlay) {
          if (this.elements.videoPlayerOverlay.muted) {
            this.videoPlayer.unmute();
          } else {
            this.videoPlayer.mute();
          }
          this.reportPlaybackStatus();
        }
        break;
      case 'fullscreen-enter':
        await this.enterRemoteFullscreen();
        break;
      case 'fullscreen-exit':
        await this.exitRemoteFullscreen();
        break;
      case 'fullscreen-toggle':
        if (this.isVideoFullscreen()) {
          await this.exitRemoteFullscreen();
        } else {
          await this.enterRemoteFullscreen();
        }
        break;
      default:
        logger.ui.warn('Ignoring unknown player control', { action: payload.action });
    }
  }

  async runRemotePlaybackCommand(callback) {
    this.remotePlaybackCommandActive = true;
    try {
      await callback();
    } finally {
      this.remotePlaybackCommandActive = false;
    }
  }

  setupTvPlaybackActivation() {
    const isLegacyTvMode = new URLSearchParams(window.location.search).get('tv') === 'legacy';
    if (!isLegacyTvMode || !this.elements.videoOverlay) return;

    this.showTvPlaybackActivationOverlay();

    const activateFromEvent = (event) => {
      if (!this.isTvActivationKey(event)) return;
      this.armTvPlaybackActivation();
    };

    document.addEventListener('keydown', activateFromEvent);
    document.addEventListener('click', () => this.armTvPlaybackActivation(), { once: true });
  }

  showTvPlaybackActivationOverlay() {
    if (!this.elements.videoOverlay || this.tvPlaybackActivationOverlay) return;

    const overlay = document.createElement('button');
    overlay.id = 'tv-playback-activation';
    overlay.type = 'button';
    overlay.tabIndex = 0;
    overlay.textContent = 'TV remote ready. Press OK once to enable playback from your phone.';
    overlay.style.cssText = [
      'position:fixed',
      'left:50%',
      'bottom:28px',
      'transform:translateX(-50%)',
      'z-index:9000',
      'max-width:min(760px,90vw)',
      'padding:16px 22px',
      'border-radius:10px',
      'border:1px solid rgba(255,255,255,0.22)',
      'background:rgba(0,0,0,0.82)',
      'color:#fff',
      'font-size:20px',
      'font-weight:800',
      'line-height:1.3',
      'text-align:center',
      'box-shadow:0 10px 36px rgba(0,0,0,0.42)'
    ].join(';');

    overlay.addEventListener('click', () => this.armTvPlaybackActivation());
    overlay.addEventListener('keydown', (event) => {
      if (this.isTvActivationKey(event)) {
        event.preventDefault();
        this.armTvPlaybackActivation();
      }
    });

    document.body.appendChild(overlay);
    this.tvPlaybackActivationOverlay = overlay;
    overlay.focus?.();
  }

  armTvPlaybackActivation() {
    if (this.tvPlaybackActivated) return;

    this.tvPlaybackActivated = true;
    if (this.tvPlaybackActivationOverlay) {
      this.tvPlaybackActivationOverlay.textContent = 'TV playback is ready. Use your phone remote.';
      setTimeout(() => {
        if (this.tvPlaybackActivationOverlay) {
          this.tvPlaybackActivationOverlay.remove();
          this.tvPlaybackActivationOverlay = null;
        }
      }, 1200);
    }

    logger.ui.info('TV playback activation received');
  }

  async startVideoPlayback({ title = 'video' } = {}) {
    try {
      await this.videoPlayer.play();
      this.hideRemotePlaybackPrompt();
      this.reportPlaybackStatus('playing');
      return true;
    } catch (error) {
      if (!this.isAutoplayBlockedError(error)) {
        throw error;
      }

      logger.ui.warn('Playback blocked until local TV interaction', {
        title,
        remotePlaybackCommandActive: this.remotePlaybackCommandActive,
        error: error.message
      });

      if (this.remotePlaybackCommandActive) {
        this.showRemotePlaybackPrompt(`Press OK on the TV to start "${title}".`);
        this.reportPlaybackStatus('paused');
        return false;
      }

      if (this.elements.videoPlayerOverlay) {
        this.elements.videoPlayerOverlay.muted = true;
      }

      try {
        await this.videoPlayer.play();
        this.showRemotePlaybackPrompt(`${title} is playing muted. Press OK on the TV to enable audio.`);
        this.reportPlaybackStatus('playing');
        return true;
      } catch (mutedError) {
        if (!this.isAutoplayBlockedError(mutedError)) {
          throw mutedError;
        }

        this.showRemotePlaybackPrompt(`Press OK on the TV to start "${title}".`);
        this.reportPlaybackStatus('paused');
        return false;
      }
    }
  }

  isAutoplayBlockedError(error) {
    const message = String(error?.message || error || '');
    return (
      error?.name === 'NotAllowedError' ||
      message.includes("user didn't interact") ||
      message.includes('play() failed') ||
      message.includes('not allowed')
    );
  }

  showRemotePlaybackPrompt(message) {
    if (!this.elements.videoOverlay) return;

    if (!this.remotePlaybackPrompt) {
      const prompt = document.createElement('button');
      prompt.id = 'remote-playback-prompt';
      prompt.type = 'button';
      prompt.tabIndex = 0;
      prompt.style.cssText = [
        'position:absolute',
        'left:50%',
        'top:50%',
        'transform:translate(-50%,-50%)',
        'z-index:10000',
        'max-width:min(620px,85vw)',
        'padding:22px 28px',
        'border-radius:12px',
        'border:1px solid rgba(255,255,255,0.25)',
        'background:rgba(0,0,0,0.86)',
        'color:#fff',
        'font-size:22px',
        'font-weight:800',
        'line-height:1.35',
        'text-align:center'
      ].join(';');
      prompt.addEventListener('click', () => this.resumeBlockedPlaybackFromTv());
      prompt.addEventListener('keydown', (event) => {
        if (this.isTvActivationKey(event)) {
          event.preventDefault();
          this.resumeBlockedPlaybackFromTv();
        }
      });
      this.elements.videoOverlay.appendChild(prompt);
      this.remotePlaybackPrompt = prompt;
    }

    this.remotePlaybackPrompt.textContent = message;
    this.remotePlaybackPrompt.style.display = 'block';
    this.remotePlaybackPrompt.focus?.();

    const onKeyDown = (event) => {
      if (this.isTvActivationKey(event)) {
        event.preventDefault();
        this.resumeBlockedPlaybackFromTv();
      }
    };

    document.removeEventListener('keydown', this.remotePlaybackPromptKeyHandler);
    this.remotePlaybackPromptKeyHandler = onKeyDown;
    document.addEventListener('keydown', this.remotePlaybackPromptKeyHandler);
  }

  isTvActivationKey(event) {
    const keyCode = Number(event.keyCode || event.which || 0);
    return (
      event.key === 'Enter' ||
      event.key === 'OK' ||
      event.key === ' ' ||
      event.code === 'Enter' ||
      event.code === 'NumpadEnter' ||
      event.code === 'Space' ||
      event.key === 'MediaPlay' ||
      event.key === 'MediaPlayPause' ||
      keyCode === 13 ||
      keyCode === 32 ||
      keyCode === 415 ||
      keyCode === 29443
    );
  }

  hideRemotePlaybackPrompt() {
    if (this.remotePlaybackPrompt) {
      this.remotePlaybackPrompt.style.display = 'none';
    }
    if (this.remotePlaybackPromptKeyHandler) {
      document.removeEventListener('keydown', this.remotePlaybackPromptKeyHandler);
      this.remotePlaybackPromptKeyHandler = null;
    }
  }

  async resumeBlockedPlaybackFromTv() {
    if (this.remotePlaybackResumeInProgress) return;
    this.remotePlaybackResumeInProgress = true;

    try {
      this.armTvPlaybackActivation();
      if (this.elements.videoPlayerOverlay) {
        this.elements.videoPlayerOverlay.muted = false;
      }
      await this.videoPlayer.play();
      this.hideRemotePlaybackPrompt();
      this.reportPlaybackStatus('playing');
    } catch (error) {
      logger.ui.warn('Local TV playback resume failed', { error: error.message });
      if (this.isAutoplayBlockedError(error)) {
        this.showRemotePlaybackPrompt('The TV still blocked playback. Press OK on this message once more, or use the Play button on the TV screen.');
        this.reportPlaybackStatus('paused');
        return;
      }
      this.showRemotePlaybackPrompt(`Playback could not start: ${error.message || error}`);
      this.reportPlaybackStatus('paused');
    } finally {
      this.remotePlaybackResumeInProgress = false;
    }
  }

  async enterRemoteFullscreen() {
    const target = this.elements.videoOverlay || this.elements.videoPlayerOverlay;
    try {
      if (target && target.requestFullscreen) {
        await target.requestFullscreen();
      } else if (target && target.webkitRequestFullscreen) {
        target.webkitRequestFullscreen();
      } else {
        throw new Error('Fullscreen API unavailable');
      }
      this.remoteFullscreenFallbackActive = false;
    } catch (error) {
      logger.ui.warn('Native fullscreen failed, using overlay fullscreen fallback', { error: error.message });
      this.remoteFullscreenFallbackActive = true;
      this.elements.videoOverlay?.classList.add('remote-fullscreen-fallback');
      if (this.elements.videoOverlay) {
        this.elements.videoOverlay.style.position = 'fixed';
        this.elements.videoOverlay.style.inset = '0';
        this.elements.videoOverlay.style.zIndex = '9998';
        this.elements.videoOverlay.style.background = '#000';
      }
      if (this.elements.videoPlayerOverlay) {
        this.elements.videoPlayerOverlay.style.width = '100vw';
        this.elements.videoPlayerOverlay.style.height = '100vh';
        this.elements.videoPlayerOverlay.style.objectFit = 'contain';
      }
    } finally {
      this.reportPlaybackStatus();
    }
  }

  async exitRemoteFullscreen() {
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen();
      } else if (document.webkitFullscreenElement && document.webkitExitFullscreen) {
        document.webkitExitFullscreen();
      }
    } catch (error) {
      logger.ui.warn('Native fullscreen exit failed', { error: error.message });
    }

    this.remoteFullscreenFallbackActive = false;
    this.elements.videoOverlay?.classList.remove('remote-fullscreen-fallback');
    if (this.elements.videoOverlay) {
      this.elements.videoOverlay.style.position = '';
      this.elements.videoOverlay.style.inset = '';
      this.elements.videoOverlay.style.zIndex = '';
      this.elements.videoOverlay.style.background = '';
    }
    if (this.elements.videoPlayerOverlay) {
      this.elements.videoPlayerOverlay.style.width = '';
      this.elements.videoPlayerOverlay.style.height = '';
      this.elements.videoPlayerOverlay.style.objectFit = '';
    }
    this.reportPlaybackStatus();
  }

  isVideoFullscreen() {
    return Boolean(
      document.fullscreenElement ||
      document.webkitFullscreenElement ||
      this.remoteFullscreenFallbackActive
    );
  }

  setupPlaybackStatusTracking() {
    const video = this.elements.videoPlayerOverlay;
    if (!video) return;

    video.addEventListener('play', () => this.reportPlaybackStatus('playing'));
    video.addEventListener('pause', () => this.reportPlaybackStatus('paused'));
    video.addEventListener('ended', () => this.reportPlaybackStatus('ended'));
    video.addEventListener('timeupdate', debounce(() => {
      this.reportPlaybackStatus();
      this.persistPlaybackPosition();
    }, 1000));
    video.addEventListener('loadedmetadata', () => this.reportPlaybackStatus());
    document.addEventListener('fullscreenchange', () => this.reportPlaybackStatus());
    document.addEventListener('webkitfullscreenchange', () => this.reportPlaybackStatus());
  }

  setupTvDebugLogging() {
    const video = this.elements.videoPlayerOverlay;
    if (!video) return;

    this.sendTvDebugLog('tv-debug-started', {
      canPlayHls: video.canPlayType?.('application/vnd.apple.mpegurl') || '',
      canPlayMp4: video.canPlayType?.('video/mp4') || '',
      location: window.location.href
    });

    window.addEventListener('error', (event) => {
      this.sendTvDebugLog('window-error', {
        message: event.message,
        filename: event.filename,
        lineno: event.lineno,
        colno: event.colno
      }, 'error');
    });

    window.addEventListener('unhandledrejection', (event) => {
      this.sendTvDebugLog('unhandled-rejection', {
        reason: event.reason?.message || String(event.reason || '')
      }, 'error');
    });

    [
      'loadstart',
      'loadedmetadata',
      'loadeddata',
      'canplay',
      'canplaythrough',
      'play',
      'playing',
      'pause',
      'waiting',
      'stalled',
      'suspend',
      'seeking',
      'seeked',
      'ended',
      'error',
      'abort',
      'emptied'
    ].forEach((eventName) => {
      video.addEventListener(eventName, () => {
        const level = eventName === 'error' ? 'error' : ['waiting', 'stalled', 'suspend', 'abort'].includes(eventName) ? 'warn' : 'info';
        this.sendTvDebugLog(`video-${eventName}`, this.getVideoDebugSnapshot(), level);
      });
    });

    video.addEventListener('iptv-hls-event', (event) => {
      const details = event.detail || {};
      const level = details.event === 'error' ? (details.fatal ? 'error' : 'warn') : 'info';
      this.sendTvDebugLog(`hls-${details.event || 'event'}`, {
        ...details,
        video: this.getVideoDebugSnapshot()
      }, level);
    });

    setInterval(() => {
      if (!this.elements.videoOverlay?.classList.contains('active') && !this.currentPlaybackItem) return;
      this.sendTvDebugLog('video-heartbeat', this.getVideoDebugSnapshot());
    }, 5000);
  }

  getVideoDebugSnapshot() {
    const video = this.elements.videoPlayerOverlay;
    const error = video?.error;

    return {
      item: this.currentPlaybackItem || null,
      playbackMode: this.currentPlaybackMode,
      src: video?.currentSrc || video?.src || '',
      currentTime: video ? Number(video.currentTime || 0) : 0,
      duration: video && Number.isFinite(video.duration) ? Number(video.duration) : 0,
      paused: video ? Boolean(video.paused) : true,
      ended: video ? Boolean(video.ended) : false,
      muted: video ? Boolean(video.muted) : false,
      readyState: video ? Number(video.readyState) : null,
      networkState: video ? Number(video.networkState) : null,
      videoWidth: video ? Number(video.videoWidth || 0) : 0,
      videoHeight: video ? Number(video.videoHeight || 0) : 0,
      error: error ? {
        code: error.code,
        message: error.message || ''
      } : null,
      isFullscreen: this.isVideoFullscreen()
    };
  }

  sendTvDebugLog(event, details = {}, level = 'info') {
    if (!this.isTvReceiver) return;

    fetch('/api/tv-debug/log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event,
        level,
        details,
        userAgent: navigator.userAgent,
        url: window.location.href
      })
    }).catch(() => {});
  }

  reportPlaybackStatus(state = null) {
    if (!this.isTvReceiver) return;

    const video = this.elements.videoPlayerOverlay;
    const item = this.currentPlaybackItem || {};
    const derivedState = state || (video && !video.paused ? 'playing' : 'paused');
    const payload = {
      state: derivedState,
      title: item.title || '',
      subtitle: item.subtitle || '',
      type: item.type || '',
      currentTime: video ? video.currentTime || 0 : 0,
      duration: video && Number.isFinite(video.duration) ? video.duration : 0,
      muted: video ? Boolean(video.muted) : false,
      isFullscreen: this.isVideoFullscreen()
    };

    fetch('/api/remote/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).catch(error => {
      logger.ui.warn('Failed to report playback status', { error: error.message });
    });
  }

  // Tab switching
  handleTabSwitch(tab) {
    logger.ui.info('Tab switched', { tab });

    this.currentTab = tab;

    this.elements.tabButtons.forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });

    if (tab === 'vod') {
      this.loadVodHomeRows(this.currentBrowseFilter || 'all').catch((error) => {
        logger.ui.error('Failed to reload VOD home', { error: error.message });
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
    this.currentBrowseFilter = category || 'all';
    if (typeof vodState.goBackToMovies === 'function') {
      vodState.goBackToMovies();
    } else if (typeof vodState.setViewMode === 'function') {
      vodState.setViewMode('categories');
    }
    this.elements.topNavTabs?.forEach((tab) => {
      tab.classList.toggle('active', tab.dataset.category === this.currentBrowseFilter);
    });

    if (this.currentTab !== 'vod') {
      this.currentTab = 'vod';
      this.elements.tabButtons.forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.tab === 'vod');
      });
    }

    this.loadVodHomeRows(this.currentBrowseFilter).catch((error) => {
      logger.ui.error('Failed to load browse tab', {
        category,
        error: error.message
      });
      this.showError('Failed to load catalog');
    });
  }

  isSeriesCategory(item) {
    return classifyVodCategory(item?.category_name || '') === 'series';
  }

  findRenderedItem(id, type) {
    if (type === 'vod') {
      return this.resolveVodItem(id);
    }

    const channels = store.getState().channels || [];
    return channels.find((channel) => String(channel.id) === String(id)) || null;
  }

  resolveVodItem(id) {
    const state = store.getState();
    const viewMode = vodState.getViewMode();

    if (viewMode === 'seasons') {
      return (state.vodSeasons || []).find((season) => String(season.id) === String(id)) || null;
    }
    if (viewMode === 'episodes') {
      return (state.vodEpisodes || []).find((episode) => String(episode.id) === String(id)) || null;
    }

    const movies = state.vodMovies || [];
    const fromStore = movies.find((movie) => String(movie.id) === String(id));
    if (fromStore) return fromStore;

    if (this.currentContentGroups) {
      const allMovies = Object.values(this.currentContentGroups).flatMap((group) => group.items || []);
      return allMovies.find((movie) => String(movie.id) === String(id)) || null;
    }

    return null;
  }

  recordWatchHistory(item, type = 'vod') {
    if (!CONFIG.FEATURES.ENABLE_WATCH_HISTORY || !item || !item.id) return;
    storageService.addToWatchHistory({
      id: item.id,
      type,
      name: item.name,
      screenshot_uri: item.screenshot_uri,
      logo: item.logo,
      description: item.description,
      overview: item.overview,
      year: item.year,
      category_name: item.category_name,
      tv_genre_id: item.tv_genre_id,
      director: item.director,
      actors: item.actors
    });
  }

  findSeriesCategoryId(categories) {
    const list = categories || [];
    const exact = list.find((category) => String(category.title).toLowerCase() === 'series');
    if (exact) return String(exact.id);
    const fuzzy = list.find((category) => String(category.title).toLowerCase().includes('series'));
    if (fuzzy) return String(fuzzy.id);
    return '11';
  }

  attachRowBackButton(onBack, label = '← Back') {
    const titleEl = this.elements.contentRows?.querySelector('.content-row-title');
    if (!titleEl || !onBack) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'back-button';
    btn.id = 'row-back-btn';
    btn.textContent = label;
    btn.addEventListener('click', onBack);
    titleEl.prepend(btn);
  }

  persistPlaybackPosition() {
    if (this.positionPersistLocked) return;
    if (!CONFIG.FEATURES.ENABLE_PLAYBACK_RESUME) return;
    const item = this.currentPlaybackItem;
    const video = this.elements.videoPlayerOverlay;
    if (!item || !item.id || item.type === 'live' || !video) return;
    const position = Number(video.currentTime || 0);
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    if (position <= 0) return;
    storageService.setPlaybackPosition(item.id, item.type, position, duration);
    if (this.currentPlaybackCatalogItem) {
      this.recordWatchHistory(this.currentPlaybackCatalogItem, 'vod');
    }
  }

  restorePlaybackPosition() {
    if (!CONFIG.FEATURES.ENABLE_PLAYBACK_RESUME) return;
    const item = this.currentPlaybackItem;
    if (!item || !item.id || item.type === 'live') return;
    const saved = storageService.getPlaybackPosition(item.id, item.type);
    if (saved && Number(saved.position) > 5) {
      this.pendingResumePosition = Number(saved.position);
      this.applyPendingResume();
    }
  }

  applyPendingResume() {
    if (this.pendingResumePosition == null) return;
    const video = this.elements.videoPlayerOverlay;
    if (!video || this.currentPlaybackItem?.type === 'live') return;
    if (video.readyState < 1) return;
    const target = this.pendingResumePosition;
    this.pendingResumePosition = null;
    this.videoPlayer.seek(target);
  }

  refreshVodHomeAfterPlayback() {
    if (this.currentTab !== 'vod') return;
    const viewMode = vodState.getViewMode();
    if (viewMode === 'seasons' || viewMode === 'episodes') return;
    this.loadVodHomeRows(this.currentBrowseFilter || 'all').catch((error) => {
      logger.ui.error('Failed to refresh catalog after playback', { error: error.message });
    });
  }

  isInMyList(item, type) {
    if (!item) return false;
    return storageService.isInMyList(item.id, type);
  }

  toggleMyList(item, type) {
    if (!item) return false;
    let added = false;
    if (this.isInMyList(item, type)) {
      storageService.removeFromMyList(item.id, type);
      added = false;
    } else {
      storageService.addToMyList({
        id: item.id,
        type,
        name: item.name,
        screenshot_uri: item.screenshot_uri,
        logo: item.logo,
        description: item.description,
        overview: item.overview,
        year: item.year,
        category_name: item.category_name,
        tv_genre_id: item.tv_genre_id,
        director: item.director,
        actors: item.actors
      });
      added = true;
    }
    this.refreshMyListAfterToggle();
    return added;
  }

  refreshMyListAfterToggle() {
    if (this.currentTab !== 'vod') return;
    const viewMode = vodState.getViewMode();
    if (viewMode === 'seasons' || viewMode === 'episodes') return;

    const view = buildMyListView(storageService.getMyList());
    if (this.currentBrowseFilter === 'my-list') {
      this.applyMyListBrowseView(view);
      return;
    }
    if (this.currentBrowseFilter === 'all') {
      this.applyMyListHomeRow(view);
    }
  }

  applyMyListBrowseView(view) {
    if (this.elements.statusText) {
      this.elements.statusText.textContent = view.statusText;
    }
    if (view.items[0]) {
      this.updateHeroBanner(view.items[0], 'vod');
    }
    this.renderContentRows(view.groups, 'vod');
    setTimeout(() => swiperManager.initializeSwipers(), 100);
  }

  applyMyListHomeRow(view) {
    const groups = this.currentContentGroups;
    if (!groups) return;
    const list = Array.isArray(groups) ? [...groups] : Object.values(groups);
    const without = list.filter((group) => group && group.id !== 'my-list');
    const next = view.row ? orderVodHomeGroups([view.row, ...without]) : without;
    this.renderContentRows(next, 'vod');
    setTimeout(() => swiperManager.initializeSwipers(), 100);
  }

  formatDetailMeta(item, type, ratingData = null) {
    const year = item?.year || '';
    const genre = type === 'vod'
      ? (item?.category_name || '')
      : (item?.category_name || item?.tv_genre_id || 'Live TV');
    const rating = ratingData?.rating && ratingData.rating !== 'N/A'
      ? ratingData.rating
      : '';
    return [year, genre, rating].filter(Boolean).join(' • ');
  }

  renderDetailCast(item) {
    const el = this.elements.detailCast;
    if (!el) return;

    const parts = [];
    if (item?.director) {
      parts.push(`Director: ${item.director}`);
    }
    if (item?.actors) {
      parts.push(`Cast: ${item.actors}`);
    }

    if (parts.length === 0) {
      el.hidden = true;
      el.textContent = '';
      return;
    }

    el.hidden = false;
    el.textContent = parts.join('  •  ');
  }

  openDetailOverlay(item, type) {
    if (!item || !this.elements.detailOverlay) return;

    this.currentDetailItem = item;
    this.currentDetailType = type;

    const name = item.name || 'Unknown';
    const description = type === 'live'
      ? (item.description || `Watch ${name} live now`)
      : (item.description || item.overview || `Watch ${name} now`);

    if (this.elements.detailTitle) {
      this.elements.detailTitle.textContent = name;
    }
    if (this.elements.detailDescription) {
      this.elements.detailDescription.textContent = description;
    }
    if (this.elements.detailMeta) {
      this.elements.detailMeta.textContent = this.formatDetailMeta(item, type);
    }
    this.renderDetailCast(item);

    const imageUrl = type === 'vod'
      ? (item.screenshot_uri || item.logo || '')
      : (item.logo || '');
    if (this.elements.detailBackdrop) {
      this.elements.detailBackdrop.style.backgroundImage = imageUrl
        ? `url('${imageProxyService.getProxyUrl(imageUrl, { variant: 'backdrop' })}')`
        : '';
    }

    if (this.elements.detailListBtn) {
      const inList = this.isInMyList(item, type);
      this.elements.detailListBtn.innerHTML = `<span class="hero-btn-icon">${inList ? '✓' : '+'}</span> My List`;
    }

    this.elements.detailOverlay.hidden = false;
    document.body.style.overflow = 'hidden';

    if (type === 'vod' && item.id) {
      ratingService.fetchRating(item.id, { title: item.name, year: item.year }).then((ratingData) => {
        if (this.currentDetailItem !== item || !this.elements.detailMeta) return;
        this.elements.detailMeta.textContent = this.formatDetailMeta(item, type, ratingData);
      }).catch(() => {});
    }
  }

  closeDetailOverlay() {
    if (!this.elements.detailOverlay) return;
    this.elements.detailOverlay.hidden = true;
    this.currentDetailItem = null;
    this.currentDetailType = null;
    if (!this.elements.videoOverlay?.classList.contains('active') && !this.elements.searchOverlay?.classList.contains('active')) {
      document.body.style.overflow = '';
    }
  }

  handleDetailPlay() {
    const item = this.currentDetailItem;
    const type = this.currentDetailType;
    this.closeDetailOverlay();
    if (!item) return;
    if (type === 'vod') {
      this.handleVodItemClick(item);
    } else {
      this.playChannel(item);
    }
  }

  handleDetailListToggle() {
    if (!this.currentDetailItem) return;
    this.toggleMyList(this.currentDetailItem, this.currentDetailType);
    this.openDetailOverlay(this.currentDetailItem, this.currentDetailType);
  }

  applyRefreshedVodCategory(category, movies, loadId) {
    if (!category || !Array.isArray(movies) || movies.length === 0) return;
    if (this.currentTab !== 'vod') return;

    const viewMode = vodState.getViewMode();
    if (viewMode === 'seasons' || viewMode === 'episodes') return;

    if (this.vodBrowseLayout === 'grid') {
      const current = store.getState().currentVodCategory;
      if (!current || String(current.id) !== String(category.id)) return;
      if (!shouldRepaintVodHome(
        [{ id: category.id, items: this.lastPaintedGridMovies }],
        [{ id: category.id, items: movies }],
        Math.max(movies.length, this.lastPaintedGridMovies.length)
      )) {
        return;
      }
      const paginationState = vodState.getPaginationState();
      if (this.elements.statusText) {
        this.elements.statusText.textContent = `${movies.length} of ${paginationState.totalItems} movies loaded`;
      }
      this.updateHeroBanner(movies[0], 'vod');
      this.lastPaintedGridMovies = movies;
      this.renderContentGrid(category, movies, 'vod');
      this.elements.contentRows?.classList.add('catalog-ready');
      return;
    }

    if (loadId != null && loadId !== this.homeLoadId) return;

    this.currentContentGroups = patchVodHomeGroups(this.currentContentGroups, category.id, movies);
  }

  finishVodHomeRefresh(loadId) {
    if (loadId != null && loadId !== this.homeLoadId) return;
    if (this.currentTab !== 'vod') return;
    if (this.vodBrowseLayout === 'grid') return;

    const viewMode = vodState.getViewMode();
    if (viewMode === 'seasons' || viewMode === 'episodes') return;

    const next = toVodGroupList(this.currentContentGroups);
    if (!shouldPaintVodRefresh({
      homeRowsReady: this.homeRowsReadyLoadId === loadId,
      pendingRefreshCount: 0,
      prevGroups: this.lastPaintedVodGroups,
      nextGroups: next
    })) {
      return;
    }

    this.paintVodHomeRows(next);
  }

  paintVodHomeRows(groups) {
    const orderedGroups = orderVodHomeGroups(groups);
    const firstGroup = orderedGroups.find((group) => group.id !== 'my-list' && group.id !== 'continue-watching') || orderedGroups[0];
    if (firstGroup && firstGroup.items && firstGroup.items.length > 0) {
      this.updateHeroBanner(firstGroup.items[0], 'vod');
    }
    if (this.elements.statusText) {
      this.elements.statusText.textContent = `${countVodRowTitles(orderedGroups)} titles loaded`;
    }
    this.renderContentRows(orderedGroups, 'vod');
    this.lastPaintedVodGroups = orderedGroups;
    this.elements.contentRows?.classList.add('catalog-ready');
    swiperManager.initializeSwipers();
  }

  async loadVodHomeRows(filter = 'all') {
    const loadId = (this.homeLoadId += 1);
    this.homeRowsReadyLoadId = 0;
    this.elements.contentRows?.classList.remove('catalog-ready');
    this.vodBrowseLayout = 'rows';
    this.setHeroVisible(true);
    if (this.elements.statusText) {
      this.elements.statusText.textContent = 'Loading...';
    }

    const categories = await vodState.loadCategories();
    if (loadId !== this.homeLoadId) return [];
    this.renderVodCategories(categories);

    if (filter === 'my-list') {
      const view = buildMyListView(storageService.getMyList());
      this.applyMyListBrowseView(view);
      return view.groups;
    }

    const selected = filterCategoriesForTab(categories, filter);

    const movieGroups = {};
    let loadedFromCache = false;
    let mostWatchedPromise = null;

    if (filter === 'all') {
      if (CONFIG.FEATURES.ENABLE_WATCH_HISTORY) {
        const continueRow = buildContinueWatchingRow({
          history: storageService.getWatchHistory(),
          getPosition: (id, type) => storageService.getPlaybackPosition(id, type)
        });
        if (continueRow) {
          movieGroups['continue-watching'] = continueRow;
        }
      }
      const myListView = buildMyListView(storageService.getMyList());
      if (myListView.row) {
        movieGroups['my-list'] = myListView.row;
      }
      if (CONFIG.FEATURES.ENABLE_MOST_WATCHED !== false) {
        mostWatchedPromise = apiService.fetchMostWatched(1)
          .then((data) => buildMostWatchedRow(data.movies || [], categories))
          .catch((err) => {
            logger.warn('Failed to load most watched', { error: err.message });
            return null;
          });
      }
    }

    for (const category of selected) {
      if (loadId !== this.homeLoadId) return [];
      try {
        const movies = await vodState.loadMoviesInCategory(category, 1, true, {
          preserveViewMode: true,
          onRefresh: (refreshedCategory, freshMovies) => {
            this.applyRefreshedVodCategory(refreshedCategory, freshMovies, loadId);
          },
          onRefreshSettled: () => {
            this.finishVodHomeRefresh(loadId);
          }
        });
        if (movies && movies.length > 0) {
          movieGroups[category.id] = {
            id: category.id,
            title: formatCategoryRowTitle(category.title) || category.title,
            items: movies
          };
          if (vodState.categoryCache[category.id]) {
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

    if (loadId !== this.homeLoadId) return [];

    if (mostWatchedPromise) {
      const mostWatchedRow = await mostWatchedPromise;
      if (loadId !== this.homeLoadId) return [];
      if (mostWatchedRow) {
        movieGroups['most-watched'] = mostWatchedRow;
      }
    }

    const hydratedGroups = hydrateVodHomeGroupsFromCache(movieGroups, vodState.categoryCache);
    const totalMovies = countVodRowTitles(hydratedGroups);
    if (this.elements.statusText) {
      this.elements.statusText.textContent = `${totalMovies} titles loaded`;
    }
    if (loadedFromCache) {
      this.showCacheIndicator();
    }

    this.paintVodHomeRows(hydratedGroups);
    this.homeRowsReadyLoadId = loadId;
    this.finishVodHomeRefresh(loadId);
    return toVodGroupList(this.currentContentGroups);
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

    if (this.elements.contentRows) {
      this.elements.contentRows.classList.remove('catalog-ready');
      this.elements.contentRows.innerHTML = `
        <div class="content-section" style="display:flex; justify-content:center; align-items:center; min-height:50vh;">
          <div style="text-align:center;">
            <div class="loading-spinner" style="font-size:3rem; animation:spin 1s linear infinite;">⏳</div>
            <h3 style="margin-top:1rem;">Loading ${this.escapeHtml(category.title)}...</h3>
            <p style="color:var(--text-dim); margin-top:0.5rem;">Please be patient, large categories may take a moment to load.</p>
          </div>
        </div>
      `;
    }

    try {
      // Load movies from the selected category
      this.vodBrowseLayout = 'grid';
      const movies = await vodState.loadMoviesInCategory(category, 1, true, {
        onRefresh: (refreshedCategory, freshMovies) => {
          this.applyRefreshedVodCategory(refreshedCategory, freshMovies);
        }
      });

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
      this.lastPaintedGridMovies = movies;
      this.renderContentGrid(category, movies, 'vod');
      this.elements.contentRows?.classList.add('catalog-ready');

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

  handleAppKeydown(event) {
    const action = resolveKeyboardShortcut(event, {
      playerOpen: Boolean(this.elements.videoOverlay?.classList.contains('active')),
      detailOpen: Boolean(this.elements.detailOverlay && !this.elements.detailOverlay.hidden),
      searchOpen: Boolean(this.elements.searchOverlay?.classList.contains('active')),
      sidebarOpen: Boolean(this.elements.sidebar?.classList.contains('open')),
      isLive: this.isLivePlayback()
    });

    if (action.preventDefault && typeof event.preventDefault === 'function') {
      event.preventDefault();
    }

    switch (action.type) {
      case 'close-player':
        this.closeVideoOverlay();
        break;
      case 'close-detail':
        this.closeDetailOverlay();
        break;
      case 'close-search':
        this.closeSearchOverlay();
        break;
      case 'close-sidebar':
        this.closeSidebar();
        break;
      case 'toggle-play':
        this.toggleOverlayPlayback();
        break;
      case 'seek':
        this.seekOverlayBy(action.delta);
        break;
      default:
        break;
    }
  }

  seekOverlayBy(delta) {
    if (!this.elements.videoOverlay?.classList.contains('active')) return;
    if (this.isLivePlayback()) return;
    const current = Number(this.videoPlayer.getCurrentTime() || 0);
    const duration = Number(this.videoPlayer.getDuration() || 0);
    const next = resolveSeekTarget(current, delta, duration);
    this.videoPlayer.seek(next);
    this.syncVideoTransport();
  }

  // ESC key handling
  handleEscape() {
    this.handleAppKeydown({
      key: 'Escape',
      target: { tagName: 'BODY' },
      preventDefault() {}
    });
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

  updatePlaybackModeState(mode, details = {}) {
    this.currentPlaybackMode = mode;

    if (this.elements.videoOverlay) {
      this.elements.videoOverlay.dataset.playbackMode = String(mode || '').toLowerCase();
    }

    if (!this.elements.statusText) {
      return;
    }

    if (mode === PLAYBACK_MODES.NATIVE) {
      this.elements.statusText.textContent = 'Playing (Native)';
      return;
    }

    if (mode === PLAYBACK_MODES.FALLBACK) {
      if (details.reason === 'native_start_failed' || details.reason === 'native_runtime_error' || details.reason === 'native_api_unavailable') {
        this.elements.statusText.textContent = 'Playing (Fallback)';
      }
      return;
    }

    if (mode === PLAYBACK_MODES.FAILED) {
      const video = this.elements.videoPlayerOverlay;
      const actuallyPlaying = video && !video.paused && video.readyState >= 2;
      if (actuallyPlaying) {
        this.elements.statusText.textContent = this.currentPlaybackItem?.type === 'live'
          ? `Live · ${this.currentPlaybackItem.title || 'Live TV'}`
          : 'Playing';
        return;
      }
      this.elements.statusText.textContent = 'Playback failed';
    }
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

  /**
   * Lazy load ratings for visible content cards
   * Uses Intersection Observer to only fetch ratings when cards are near viewport
   */
  lazyLoadRatings() {
    if (!('IntersectionObserver' in window)) {
      logger.ui.warn('IntersectionObserver not supported, skipping lazy rating load');
      return;
    }

    const ratingBadges = qsa('.rating-badge[data-rating-for]');

    if (ratingBadges.length === 0) {
      return;
    }

    logger.ui.debug('Setting up lazy loading for ratings', {
      badgeCount: ratingBadges.length
    });

    const observer = new IntersectionObserver((entries) => {
      entries.forEach(async (entry) => {
        if (entry.isIntersecting) {
          const badge = entry.target;
          const vodId = badge.dataset.ratingFor;

          // Stop observing this badge
          observer.unobserve(badge);

          // Add loading state
          badge.classList.add('loading');

          try {
            // Fetch rating
            const card = badge.closest('.content-card');
            const title = card?.querySelector('.content-card-name')?.textContent || '';
            const ratingData = await ratingService.fetchRating(vodId, { title });

            if (ratingData && ratingData.rating && ratingData.rating !== 'N/A') {
              const ratingValue = badge.querySelector('.rating-value');
              if (ratingValue) {
                ratingValue.textContent = ratingData.rating;
              }
              badge.classList.remove('loading');
              badge.style.display = 'flex';

              logger.ui.debug('Rating loaded', {
                vodId,
                rating: ratingData.rating,
                provider: ratingData.provider
              });
            } else {
              // Remove badge if no rating available
              badge.classList.remove('loading');
              badge.style.display = 'none';
            }
          } catch (err) {
            logger.ui.error('Failed to load rating', {
              vodId,
              error: err.message
            });
            badge.classList.remove('loading');
            badge.style.display = 'none';
          }
        }
      });
    }, {
      rootMargin: '100px', // Start fetching 100px before card is visible
      threshold: 0.01 // Trigger as soon as 1% is visible
    });

    ratingBadges.forEach(badge => observer.observe(badge));

    logger.ui.info('Lazy rating loading initialized', {
      badgeCount: ratingBadges.length
    });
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

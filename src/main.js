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
import {
  buildContinueWatchingRow,
  computeContinueWatchingProgress,
  formatContinueWatchingMeta,
  isRecommendationHomeRowId,
  orderVodHomeGroups,
  resolveResumeCardTarget,
  shouldShowMiniPlayerAfterClose,
  stripLegacyCategorySuffix
} from './services/continue-watching.js';
import {
  HOME_EAGER_ROW_COUNT,
  HOME_SKELETON_ROW_COUNT,
  HOME_SKELETON_CARD_COUNT,
  HOME_ROWS_FLUSH_DEBOUNCE_MS,
  applyHomeRowPlan,
  createHomeRowFlusher,
  homeRowSignature,
  isStaleHomeLoad,
  planHomeRowSync,
  visibleHomeGroups
} from './utils/home-rows.js';
import { applyLiveRowsPlan, enterLiveTab, planLiveRowsAppend } from './utils/live-paging.js';
import { createHeroRenderGuard, heroDescriptionText, heroMetaText, heroLogoUrl } from './utils/hero-text.js';
import { apiService } from './services/api.js';
import { imageProxyService } from './services/image-proxy.js';
import { ratingService } from './services/rating-service.js';
import { VideoPlayer } from './services/video-player.js';
import { PLAYBACK_MODES, PLAYBACK_ERROR_CODES, isStreamFailure } from './services/playback-errors.js';
import { swiperManager } from './utils/swiper-manager.js';
import { subtitleManager } from './services/subtitle-manager.js';
import { copyToClipboard, qs, qsa, debounce } from './utils/dom.js';
import {
  resolveVodClickAction,
  isSeasonItem,
  isEpisodeItem,
  isSeriesFlag,
  toSeasonTile,
  toEpisodeTile,
  resolveTitleRoute,
  hasSeriesKnowledge,
  hydrateTitleItem,
  sortEpisodesAscending,
  sortSeasonsAscending,
  resolveContentCardChrome,
  formatTileMeta
} from './utils/vod-click.js';
import { filterCategoriesForTab, formatCategoryRowTitle, classifyVodCategory, resolveLiveGenreLabel, shouldShowVodSeeAll, isAdultCategory, isCamCategory, isCamVodItem } from './utils/catalog-filters.js';
import {
  hydrateVodHomeGroupsFromCache,
  patchVodHomeGroups,
  shouldPaintVodRefresh,
  shouldRepaintVodHome,
  toVodGroupList,
  VOD_ROW_VISIBLE_LIMIT
} from './utils/vod-cache.js';
import { cleanTitleForApi } from './utils/title-clean.js';
import {
  VOD_SORT_OPTIONS,
  getSavedVodSort,
  resolveVodSortby,
  setSavedVodSort,
  shouldShowVodSort,
  formatVodSortFailureMessage,
  isTransientVodSortError,
  withOneRetry
} from './utils/vod-sort-ui.js';
import { buildMostWatchedRow } from './utils/most-watched.js';
import { nextRemotePollDecision } from './utils/remote-poll.js';
import { buildMyListView } from './utils/my-list-view.js';
import { resolveKeyboardShortcut, resolveSeekTarget, resolveVolumeTarget } from './utils/keyboard-shortcuts.js';
import { formatPlayerTitle, formatPlaybackTime } from './utils/player-title.js';
import { firstEpisode, pickNextEpisode, pickNextSeason } from './utils/next-episode.js';
import {
  isMovieWatched,
  isSeriesWatched,
  isProgressWatched,
  isTitleWatched as computeTitleWatched,
  countProgressedEpisodes,
  watchedBadgeHtml,
  watchedBadgeModel
} from './utils/watch-status.js';
import { createDetailModal } from './ui/detail-modal.js';
import { showToast } from './ui/toast.js';
import { buildMetaLine } from './utils/detail-meta.js';
import { displayTitle, parseDisplayTitle, titleChipsHtml } from './utils/display-title.js';
import { top10RowItems, rankBadgeHtml } from './utils/top10.js';
import { channelInitials } from './utils/live-tiles.js';
// F2: Live TV / search channel tiles (kept as a second import: F1's tile test pins the line above).
import { channelTileHtml } from './utils/live-tiles.js';
import {
  rankSearchResults,
  groupSearchResults,
  formatSearchSummary,
  readRecentSearches,
  pushRecentSearch,
  clearRecentSearches
} from './utils/search-results.js';
import { createHoverCard } from './ui/hover-card.js';
import { createPlayerChrome } from './ui/player-chrome.js';
import { createRouter, parseRoute } from './ui/router.js';
import { initScrollSolidNav, createCategoriesDropdown } from './ui/nav.js';

// Make copyToClipboard available globally for inline onclick handlers
window.copyToClipboard = copyToClipboard;

// G1 row constants (HOME_EAGER_ROW_COUNT etc.) live in utils/home-rows.js.
// G3: the static resume card dismisses itself after this long.
const RESUME_CARD_AUTO_DISMISS_MS = 30000;
// G8: retry delay when Live TV paging is blocked by an in-flight load.
const LIVE_LOAD_MORE_RETRY_MS = 600;
// F1: hero backdrop crossfade (portal art → TMDB landscape backdrop).
const HERO_BACKDROP_SWAP_MS = 300;
// F1: poster <img> in the first N rows load eagerly; the rest are lazy.
const EAGER_IMAGE_ROW_COUNT = 2;
// F1: at most this many genre pills under the hero meta line.
const HERO_GENRE_LIMIT = 3;
const CONTINUE_WATCHING_ROW_ID = 'continue-watching';
const DRILL_DOWN_VIEW_MODES = new Set(['seasons', 'episodes']);
// F2: Next-episode countdown length and the credits window that triggers it.
const NEXT_UP_COUNTDOWN_SECONDS = 10;
const NEXT_UP_CREDITS_WINDOW_SECONDS = 12;
// F2: top-nav `data-category` ↔ router tab (`all` is the Home route).
const ROUTE_TAB_BY_BROWSE_FILTER = { all: 'home', movies: 'movies', series: 'series', 'my-list': 'my-list' };
const BROWSE_FILTER_BY_ROUTE_TAB = { home: 'all', movies: 'movies', series: 'series', 'my-list': 'my-list' };
// F2: search overlay keys handled before the app-level resolver (typing target).
const SEARCH_NAV_KEYS = new Set(['ArrowDown', 'ArrowUp', 'Enter']);

/**
 * Application Class
 * Main application controller
 */
class IPTVApp {
  constructor() {
    this.videoPlayer = new VideoPlayer();
    this.heroVideoPlayer = new VideoPlayer();
    // G3: no second VideoPlayer for the mini card — a second HLS stream steals
    // the single live stream token from the main player.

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
    // G1: progressive home rows — model reconciled into #content-rows.
    this.homeRows = null;
    this.homeLazyObserver = null;
    this.homeFlushTimer = null;
    // Each landed row paints on the next frame (rows landing in the same
    // frame share one sync); never waits for the whole eager set.
    this.homeRowFlusher = createHomeRowFlusher({ onFlush: () => this.syncHomeRows() });
    // loadId whose first landed row already set the hero (no hero flip when an
    // earlier-ordered row lands later).
    this.heroHomeLoadId = 0;
    // G2: stale hero rating promises must not overwrite a newer hero.
    this.heroRenderGuard = createHeroRenderGuard();
    // G3: resume card state.
    this.resumeCardTimer = null;
    this.resumeCardTarget = null;
    // G8: Live TV paging.
    this.liveLoadMoreObserver = null;
    this.liveLoadMoreRetryTimer = null;
    this.liveLoadMoreInFlight = false;
    // Channel ids already rendered as Live TV slides (append-only paging).
    this.liveRenderedIds = new Set();
    this.lastPaintedVodGroups = [];
    this.lastPaintedGridMovies = [];
    this.lastSearchResults = [];
    // Generation counter: an older, slower global search must not overwrite newer results.
    this.searchOverlayRequestId = 0;
    this.ratingHydrateToken = 0;
    this.ratingObserver = null;
    this.pendingResumePosition = null;
    // F1: Netflix-style detail modal (src/ui/detail-modal.js); built in setupDetailModal.
    this.detailModal = null;
    // Seasons the modal fetched per series id — feeds vodState.setSeriesContext on play.
    this.detailSeasonsBySeries = {};
    // Render token whose hero meta line was already replaced by TMDB data.
    this.heroMetaTokenFromTmdb = 0;
    this.heroBackdropSwapTimer = null;
    this.suppressHero = false;
    // F2: Netflix player chrome (src/ui/player-chrome.js), hash router
    // (src/ui/router.js), nav helpers (src/ui/nav.js).
    this.playerChrome = null;
    this.router = null;
    this.categoriesDropdown = null;
    this.scrollSolidNav = null;
    // Episode id whose Next-episode countdown already showed (once per episode).
    this.nextUpShownForEpisodeId = null;
    // Modal → Play: the sheet closes for playback, but the URL keeps ?title=
    // so Back from the player returns to the sheet (Netflix).
    this.detailClosingForPlayback = false;
    // window.scrollY per route tab, restored when the tab is re-entered.
    this.tabScrollPositions = new Map();
    this.pendingScrollRestore = null;
    // Search overlay keyboard focus (index into the rendered result tiles).
    this.searchFocusIndex = -1;
    this.searchOverlayQuery = '';
    this.currentPlaybackMode = PLAYBACK_MODES.FALLBACK;
    this.isRemoteController = window.location.pathname === '/remote';
    this.isTvReceiver = !this.isRemoteController;
    this.remoteLastSeq = 0;
    this.remoteReceiverActive = false;
    this.remotePollFailCount = 0;
    this.tvDebugUnavailable = false;
    this.remoteStatusPollActive = false;
    this.remoteStatusPanel = null;
    this.remoteCurrentStatus = null;
    this.currentPlaybackItem = null;
    this.currentPlaybackCatalogItem = null;
    this.currentPlaybackSeries = null;
    this.currentPlaybackSeason = null;
    this.currentPlaybackEpisode = null;
    this.seasonEpisodeCache = {};
    // QA D-1: TMDB season meta per `${seriesId}:${seasonNumber}` →
    // `{ episodes }` | null (looked up, nothing found) | Promise (in flight).
    // Feeds the episode chrome title and the next-up card.
    this.seasonMetaCache = {};
    // QA D-7: openTitleById generation — a slow portal lookup for a deep link
    // must not open a sheet the user has already closed / replaced.
    this.openTitleRequestId = 0;
    // QA D-3: #/category/<id> deep link that arrived before the categories,
    // and the category whose grid is on screen (vodBrowseLayout === 'grid').
    this.pendingCategoryRouteId = null;
    this.pendingCategoryUnsubscribe = null;
    this.currentGridCategoryId = null;
    // QA D-6: the My List entry removed last, for the modal toast's Undo.
    this.lastMyListRemoval = null;
    this.remoteFullscreenFallbackActive = false;
    this.remotePlaybackCommandActive = false;
    this.remotePlaybackPrompt = null;
    this.remotePlaybackPromptKeyHandler = null;
    this.remotePlaybackResumeInProgress = false;
    this.tvPlaybackActivationOverlay = null;
    this.tvPlaybackActivated = false;
    this.transportSeeking = false;
    this.ignoreEscapeCloseUntil = 0;
    this.positionPersistLocked = false;
    this.vodSortChangeInFlight = false;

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

      document.body.classList.add('has-hover-card');
      this.hoverCard = createHoverCard({
        root: document.body,
        delayMs: 400,
        canHover: () => window.matchMedia && window.matchMedia('(hover: hover)').matches,
        onPlay: ({ id }) => { const item = this.findRenderedItem(id, 'vod'); if (item) this.handleVodItemClick(item); },
        onList: ({ id }) => { const item = this.findRenderedItem(id, 'vod'); if (item) this.toggleMyList(item, 'vod'); },
        onInfo: ({ id }) => { const item = this.findRenderedItem(id, 'vod'); if (item) this.openDetailOverlay(item, 'vod'); },
        onRemove: ({ id }) => { const item = this.findRenderedItem(id, 'vod'); if (item) this.removeFromContinueWatching(item); }
      });
      this.hoverCard.attach(this.elements.contentRows);

      // Netflix-style title detail modal (More Info / tile click)
      this.setupDetailModal();

      // F2: solid-on-scroll nav + Categories dropdown + hash router.
      this.setupNavChrome();
      this.setupRouter();

      // Show HTTPS warning if needed
      if (CONFIG.IS_HTTPS && CONFIG.FEATURES.ENABLE_HTTPS_WARNING) {
        this.showHttpsWarning();
      }

      this.pruneWatchHistoryOnStart();

      // A cold deep link (#/movies, #/series?title=…) loads that tab's rows
      // first instead of Home followed by a second load.
      this.applyInitialRouteFilter();

      // Load initial data
      await this.loadInitialData();

      // Initialize UI
      this.initializeUI();

      // Categories are loaded: the router can now open deep links (tab,
      // search, title, player) and starts listening to Back/Forward.
      if (this.router) {
        this.router.start();
      }

      if (this.isTvReceiver) {
        // G9: verbose TV telemetry only on TVs / ?tvdebug=1 — a desktop was
        // posting ~300 /api/tv-debug/log calls per 10 minutes.
        if (CONFIG.FEATURES.ENABLE_TV_DEBUG_LOG) {
          this.setupTvDebugLogging();
        }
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
      // Only the tab buttons; #nav-categories-btn shares the class but is the dropdown anchor.
      topNavTabs: qsa('.top-nav-tab[data-category]'),
      navCategoriesBtn: qs('#nav-categories-btn'),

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
      heroLogo: qs('#hero-logo'),
      heroMeta: qs('#hero-meta'),
      heroGenres: qs('#hero-genres'),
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
      videoSkipBack: qs('#video-skip-back'),
      videoSkipForward: qs('#video-skip-forward'),
      videoSeek: qs('#video-seek'),
      videoCurrentTime: qs('#video-current-time'),
      videoDuration: qs('#video-duration'),
      videoMute: qs('#video-mute'),
      videoVolume: qs('#video-volume'),
      videoPlayerTitle: qs('#video-player-title'),
      videoNextEpisode: qs('#video-next-episode'),
      videoFullscreen: qs('#video-fullscreen'),

      // Subtitle Controls
      subtitleBtn: qs('#subtitle-btn'),
      subtitleModal: qs('#subtitle-modal'),
      subtitleClose: qs('#subtitle-close'),
      subtitleLanguage: qs('#subtitle-language'),
      subtitleSearch: qs('#subtitle-search'),
      subtitleResults: qs('#subtitle-results'),
      subtitleQuota: qs('#subtitle-quota'),
      syncOffset: qs('#sync-offset'),
      syncValue: qs('#sync-value'),
      subtitleRemove: qs('#subtitle-remove'),
      subtitleModalClose: qs('#subtitle-modal-close'),

      // Search Overlay
      searchOverlay: qs('#search-overlay'),
      searchOverlayClose: qs('#search-overlay-close'),
      searchOverlayInput: qs('#search-overlay-input'),
      searchOverlayResults: qs('#search-overlay-results'),

      // Detail modal root (children are owned by src/ui/detail-modal.js)
      detailOverlay: qs('#detail-overlay'),

      // Resume card (G3)
      miniPlayer: qs('#mini-player'),
      miniPlayerClose: qs('#mini-player-close'),
      miniPlayerResume: qs('#mini-player-resume'),
      miniPlayerPoster: qs('#mini-player .mini-player-poster img'),
      miniPlayerTitle: qs('#mini-player .mini-player-title'),
      miniPlayerMeta: qs('#mini-player .mini-player-meta'),
      miniPlayerProgress: qs('#mini-player .mini-player-progress > span'),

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
    // Global search hits the portal (serialized, >=500 ms apart); debounce longer than the sidebar filter.
    this.elements.searchOverlayInput?.addEventListener('input', debounce((e) => this.handleSearchOverlay(e), CONFIG.UI.SEARCH_DEBOUNCE));

    // Video overlay
    this.elements.videoOverlayClose?.addEventListener('click', () => this.closeVideoOverlay());
    this.setupVideoTransportControls();

    // Resume card (G3)
    this.elements.miniPlayerClose?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.hideMiniPlayer();
    });
    this.elements.miniPlayerResume?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.resumeFromCard();
    });
    // G8: one delegated listener for the Live TV sidebar; pages append <li>s only.
    this.elements.channelList?.addEventListener('click', (e) => {
      const item = e.target.closest('.channel-item[data-id]');
      if (!item || !this.elements.channelList.contains(item)) return;
      const channel = channelState.getChannelById(item.dataset.id);
      if (channel) this.playChannel(channel);
    });

    // Row tiles + See all: one delegated listener survives progressive
    // row patches (G1); grids keep their own per-card listeners.
    this.elements.contentRows?.addEventListener('click', (e) => this.handleContentRowsClick(e));

    // Tab switching (sidebar Live TV / Movies & Shows, phones only)
    this.elements.tabButtons.forEach(btn => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.tab;
        this.router?.setTab(tab === 'live' ? 'live' : this.currentRouteTab());
        this.handleTabSwitch(tab);
      });
    });

    // Top nav tabs: Home / Movies / Series / My List / Live TV. The router
    // records the tab (no echo); the handler applies it.
    this.elements.topNavTabs.forEach(tab => {
      tab.addEventListener('click', () => {
        const category = tab.dataset.category;
        if (category === 'live') {
          this.router?.setTab('live');
          this.handleTabSwitch('live');
          return;
        }
        this.router?.setTab(ROUTE_TAB_BY_BROWSE_FILTER[category] || 'home');
        this.handleCategoryTab(category);
      });
    });

    // Search results: recent-search chips + Clear (result tiles bind per render).
    this.elements.searchOverlayResults?.addEventListener('click', (e) => this.handleSearchResultsClick(e));

    // Netflix-like player/browse keys (Esc / Space / arrows / K J L / M / F)
    document.addEventListener('keydown', (e) => this.handleAppKeydown(e));

    // Hero banner buttons
    this.elements.heroPlayBtn?.addEventListener('click', () => this.handleHeroPlay());
    this.elements.heroInfoBtn?.addEventListener('click', () => this.handleHeroInfo());
    this.elements.heroVolumeBtn?.addEventListener('click', () => this.handleHeroVolume());

    logger.info('Event listeners setup complete', {}, 'UI');
  }

  /**
   * F1: build the Netflix-style detail modal once. The module owns the DOM
   * inside #detail-overlay; every portal/TMDB/storage/playback concern comes
   * in through these callbacks. `/meta` image URLs are already proxied, so
   * `imageUrl` is only applied to raw portal paths (module decides).
   */
  setupDetailModal() {
    const root = this.elements.detailOverlay;
    if (!root) {
      logger.ui.warn('Detail modal root missing; More Info disabled');
      return;
    }
    this.detailModal = createDetailModal({
      root,
      escapeHtml: (text) => this.escapeHtml(text),
      imageUrl: (url, options) => imageProxyService.getProxyUrl(url, options),
      callbacks: {
        fetchMeta: (item, kind) => apiService.fetchTitleMeta(item.id, {
          title: item.name,
          year: item.year,
          kind,
          category: item.category_name || item.category_title
        }),
        fetchSeasonMeta: (item, seasonNumber) => apiService.fetchSeasonMeta(item.id, seasonNumber, {
          title: item.name,
          year: item.year
        }),
        // Silent: never flips viewMode / hero (the Home rows stay underneath).
        fetchSeasons: async (item) => {
          const seasons = await vodState.loadSeasons(item, { silent: true });
          this.detailSeasonsBySeries[String(item.id)] = seasons;
          return seasons;
        },
        fetchEpisodes: async (item, season) => {
          const episodes = await vodState.loadEpisodes(season, { silent: true, series: item });
          // Next episode in the player reads this cache.
          this.cacheSeasonEpisodes(season.id, episodes);
          return episodes;
        },
        isSeriesHint: (item) => this.isSeriesHint(item),
        getMovieProgress: (item) => storageService.getPlaybackPosition(item.id, 'vod'),
        getEpisodeProgress: (seriesId) => storageService.getEpisodeProgressMap(seriesId),
        isInMyList: (item) => this.isInMyList(item, 'vod'),
        // The modal shows its own toast for these two.
        toggleMyList: (item) => this.toggleMyList(item, 'vod', { toast: false }),
        isWatched: (item) => this.isTitleWatched(item),
        toggleWatched: (item) => this.toggleWatched(item, 'vod', { toast: false }),
        onPlay: (item, { resume } = {}) => this.playVodFromDetail(item, { resume }),
        onPlayEpisode: (series, season, episode, { resume } = {}) => this.playEpisodeFromDetail(series, season, episode, { resume }),
        onOpenTitle: (similar) => this.openTitle(similar),
        onClose: () => this.handleDetailModalClosed(),
        showToast: (message, options) => this.showDetailModalToast(message, options)
      }
    });
  }

  /**
   * F2: nav transparent over the hero → solid on scroll (`is-solid`), and the
   * desktop Categories dropdown (grouped English / Hindi / Other, adult + CAM
   * hidden). The dropdown re-renders whenever the store's categories change.
   */
  setupNavChrome() {
    if (this.elements.topNav) {
      this.scrollSolidNav = initScrollSolidNav(this.elements.topNav);
    }
    const anchor = this.elements.navCategoriesBtn;
    if (!anchor) return;
    this.categoriesDropdown = createCategoriesDropdown({
      anchor,
      categories: store.getState().vodCategories || [],
      formatTitle: formatCategoryRowTitle,
      isHidden: (category) => isAdultCategory(category && category.title) || isCamCategory(category && category.title),
      onSelect: (category) => this.handleCategoryClick(category)
    });
    store.subscribe(['vodCategories'], (state) => {
      const list = (state && state.vodCategories) || store.getState().vodCategories || [];
      this.categoriesDropdown?.setCategories(list);
    });
  }

  /**
   * F2: hash router. The app is the source of truth for its own actions
   * (setTab / openTitle / enterPlayer / setSearch never echo); the callbacks
   * below run only for Back/Forward, deep links and start().
   */
  setupRouter() {
    this.router = createRouter({
      onTab: (tab) => this.applyRouteTab(tab),
      onCategory: (id) => this.applyRouteCategory(id),
      onTitle: (id) => {
        if (id) this.openTitleById(id);
        else this.closeDetailOverlay();
      },
      onPlayer: (on) => {
        if (!on) this.closeVideoOverlay({ fromRouter: true });
      },
      onSearch: (query) => {
        if (query) this.openSearchOverlay(query);
        else this.closeSearchOverlay({ fromRouter: true });
      }
    });
  }

  /** Cold deep link to Movies / Series / My List: load that tab first. */
  applyInitialRouteFilter() {
    const route = parseRoute(window.location.hash);
    if (route.search) return;
    const filter = BROWSE_FILTER_BY_ROUTE_TAB[route.tab];
    if (filter && filter !== 'all') {
      this.currentBrowseFilter = filter;
    }
  }

  /** Router tab for the current view: `live`, or the browse filter's tab. */
  currentRouteTab() {
    if (this.currentTab === 'live') return 'live';
    return ROUTE_TAB_BY_BROWSE_FILTER[this.currentBrowseFilter || 'all'] || 'home';
  }

  /** URL-driven tab change (Back/Forward/deep link); no-op when already there. */
  applyRouteTab(tab) {
    if (tab === 'live') {
      if (this.currentTab !== 'live') this.handleTabSwitch('live');
      return;
    }
    const filter = BROWSE_FILTER_BY_ROUTE_TAB[tab] || 'all';
    const alreadyThere = this.currentTab === 'vod'
      && this.currentBrowseFilter === filter
      && this.vodBrowseLayout === 'rows'
      && !DRILL_DOWN_VIEW_MODES.has(vodState.getViewMode());
    if (alreadyThere) {
      this.syncTopNavActive(filter);
      return;
    }
    this.handleCategoryTab(filter);
  }

  /** Underline the top-nav tab for a browse filter (`live` for the Live TV tab). */
  syncTopNavActive(category) {
    this.elements.topNavTabs?.forEach((tab) => {
      tab.classList.toggle('active', tab.dataset.category === category);
    });
  }

  /**
   * QA D-3: URL-driven category change (Back/Forward/deep link). An id opens
   * that category's grid; null means the URL left `#/category/<id>` for a tab
   * — the router fires that tab's `onTab` first, so this only has work to do
   * when a grid is still on screen (e.g. the tab callback was a no-op).
   * @param {string|null} id
   */
  applyRouteCategory(id) {
    if (id) {
      // Back out of a search / title that sat over this very grid: it is still on screen.
      if (this.vodBrowseLayout === 'grid' && this.currentGridCategoryId === String(id)) return;
      this.openCategoryById(id);
      return;
    }
    this.pendingCategoryRouteId = null;
    if (typeof this.pendingCategoryUnsubscribe === 'function') {
      this.pendingCategoryUnsubscribe();
      this.pendingCategoryUnsubscribe = null;
    }
    if (this.vodBrowseLayout === 'grid') {
      this.applyRouteTab(this.currentRouteTab());
    }
  }

  /**
   * QA D-3: open the grid for a category id from the URL. Categories arrive
   * with the first Home load; a cold `#/category/<id>` deep link may run
   * before that, so the id is parked and applied when `vodCategories` lands.
   * An id the portal does not know falls back to Home.
   * @param {string|number} id
   */
  openCategoryById(id) {
    const key = String(id);
    if (typeof this.pendingCategoryUnsubscribe === 'function') {
      this.pendingCategoryUnsubscribe();
      this.pendingCategoryUnsubscribe = null;
    }
    const categories = store.getState().vodCategories || [];
    const category = categories.find((entry) => entry && String(entry.id) === key);
    if (category) {
      this.pendingCategoryRouteId = null;
      void this.handleCategoryClick(category);
      return;
    }
    if (categories.length) {
      logger.ui.warn('Unknown category in URL; showing Home', { categoryId: key });
      this.pendingCategoryRouteId = null;
      this.applyRouteTab('home');
      return;
    }
    // Not loaded yet: apply once, when the store learns the categories.
    this.pendingCategoryRouteId = key;
    const unsubscribe = store.subscribe(['vodCategories'], (state) => {
      const list = (state && state.vodCategories) || store.getState().vodCategories || [];
      if (!list.length) return;
      unsubscribe();
      this.pendingCategoryUnsubscribe = null;
      if (this.pendingCategoryRouteId !== key) return;
      this.openCategoryById(key);
    });
    this.pendingCategoryUnsubscribe = unsubscribe;
  }

  /**
   * Is `id` the title the URL currently points at? Guards async title
   * lookups: the user may have closed the sheet or opened another title
   * while the portal was answering. Without a router there is no URL to
   * disagree with.
   * @param {string} id
   * @returns {boolean}
   */
  isRouteTitle(id) {
    if (!this.router) return true;
    const routeTitle = this.router.current().titleId;
    return routeTitle != null && String(routeTitle) === String(id);
  }

  /**
   * Router → open a title by id (Back/Forward or a cold deep link). Resolves
   * the record from what is on screen or cached; otherwise asks the server
   * for the portal record (QA D-7). Only when that fails too does the sheet
   * open on a sparse `__unresolved` item with an empty name — the modal fills
   * the title from /meta and keeps My List / watched disabled, so a
   * placeholder can never be persisted.
   * @param {string|number} id
   */
  async openTitleById(id) {
    if (id == null || String(id) === '') return;
    const key = String(id);
    const token = (this.openTitleRequestId += 1);
    const item = this.resolveVodItem(key)
      || vodState.findCachedMovieById(key)
      || storageService.findCachedVodMovieById(key)
      || (storageService.getMyList() || []).find((entry) => entry && String(entry.id) === key);
    if (item) {
      this.openDetailOverlay({ ...item, type: 'vod' }, 'vod');
      return;
    }

    const remote = await apiService.fetchVodItem(key);
    // Superseded (another title opened) or abandoned (sheet closed / URL moved on).
    if (token !== this.openTitleRequestId) return;
    if (!this.isRouteTitle(key)) return;
    const resolved = remote || { id: key, name: '', __unresolved: true };
    this.openDetailOverlay({ ...resolved, type: 'vod' }, 'vod');
  }

  async loadInitialData() {
    logger.info('Loading initial data', {}, 'GENERAL');

    try {
      // Show loading indicator
      if (this.elements.statusText) {
        this.elements.statusText.textContent = 'Loading...';
      }

      // Load VOD content by default (Movies & Shows); a deep link may have
      // preselected Movies / Series / My List (applyInitialRouteFilter).
      await this.loadVodHomeRows(this.currentBrowseFilter || 'all');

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
  /**
   * Opens the search overlay. With `initialQuery` (router deep link / Back
   * into `#/search/<q>`) the query is typed in and searched right away;
   * otherwise the recent-searches chips show until the user types.
   */
  openSearchOverlay(initialQuery = '') {
    const query = typeof initialQuery === 'string' ? initialQuery.trim() : '';
    logger.ui.info('Opening search overlay', { query });
    const alreadyOpen = Boolean(this.elements.searchOverlay?.classList.contains('active'));
    this.elements.searchOverlay?.classList.add('active');
    this.searchFocusIndex = -1;

    if (this.elements.searchOverlayInput) {
      this.elements.searchOverlayInput.value = query;
    }
    if (query) {
      void this.handleSearchOverlay({ target: { value: query } });
    } else if (!alreadyOpen || this.searchOverlayQuery) {
      this.searchOverlayQuery = '';
      this.renderRecentSearches();
    }

    this.elements.searchOverlayInput?.focus();
    document.body.style.overflow = 'hidden';
  }

  /** `fromRouter`: Back already removed the search entry — do not pop again. */
  closeSearchOverlay(options) {
    const fromRouter = Boolean(options && options.fromRouter);
    logger.ui.info('Closing search overlay', { fromRouter });
    this.elements.searchOverlay?.classList.remove('active');
    this.searchFocusIndex = -1;
    this.searchOverlayQuery = '';
    // Every call supersedes any search still in flight (the pane is gone).
    this.searchOverlayRequestId += 1;
    if (!fromRouter) this.router?.setSearch(null);
    this.restoreBodyScrollLock();
  }

  /** Body scroll stays locked while any full-screen layer is still open. */
  restoreBodyScrollLock() {
    const playerOpen = Boolean(this.elements.videoOverlay?.classList.contains('active'));
    const searchOpen = Boolean(this.elements.searchOverlay?.classList.contains('active'));
    const modalOpen = Boolean(this.detailModal && this.detailModal.isOpen());
    document.body.style.overflow = playerOpen || searchOpen || modalOpen ? 'hidden' : '';
  }

  /** Empty search input: recent searches as chips + Clear (Netflix). */
  renderRecentSearches() {
    const pane = this.elements.searchOverlayResults;
    if (!pane) return;
    const recent = readRecentSearches(window.localStorage);
    if (!recent.length) {
      pane.innerHTML = '<p class="search-status">Start typing to search…</p>';
      return;
    }
    const chips = recent
      .map((term) => `<button type="button" class="search-recent-chip" data-query="${this.escapeHtml(term)}">${this.escapeHtml(term)}</button>`)
      .join('');
    pane.innerHTML = `
      <section class="search-recent" aria-label="Recent searches">
        <div class="search-recent-header">
          <span>Recent searches</span>
          <button type="button" class="search-recent-clear">Clear</button>
        </div>
        <div class="search-recent-chips">${chips}</div>
      </section>
    `;
  }

  /** Delegated: recent-search chip → search it; Clear → forget them. */
  handleSearchResultsClick(event) {
    const target = event && event.target;
    if (!target || typeof target.closest !== 'function') return;
    const chip = target.closest('.search-recent-chip[data-query]');
    if (chip) {
      const term = chip.dataset.query || '';
      if (this.elements.searchOverlayInput) this.elements.searchOverlayInput.value = term;
      void this.handleSearchOverlay({ target: { value: term } });
      return;
    }
    if (target.closest('.search-recent-clear')) {
      clearRecentSearches(window.localStorage);
      this.renderRecentSearches();
    }
  }

  handleSearch(e) {
    const query = e.target.value.toLowerCase();
    this.searchQuery = query;

    logger.ui.debug('Search query changed', { query }, 'UI');

    const state = store.getState();

    if (this.currentTab === 'live') {
      const channels = state.channels || [];
      if (!query) {
        if (this.elements.contentRows) {
          this.elements.contentRows.style.display = '';
        }
        this.renderLiveChannelRows();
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

    // Every call (including clearing) supersedes any search still in flight.
    this.searchOverlayRequestId += 1;
    const requestId = this.searchOverlayRequestId;
    this.searchOverlayQuery = query;
    this.searchFocusIndex = -1;
    // URL mirrors the query (#/search/<q>); clearing returns to the tab.
    this.router?.setSearch(query || null);

    // Empty input → recent searches (Netflix shows them until you type).
    if (!query) {
      this.renderRecentSearches();
      return;
    }

    // Show loading state
    this.elements.searchOverlayResults.innerHTML = '<p class="search-status">Searching all content…</p>';

    try {
      // Perform global search across all content via API
      const searchData = await apiService.globalSearch(query, 'all', 50);

      // A newer keystroke already owns the results pane; drop this response.
      if (requestId !== this.searchOverlayRequestId) return;

      // Combine VOD and Live results
      const vodResults = (searchData.vod || []).map(item => ({ ...item, type: 'vod' }));
      const liveResults = (searchData.live || []).map(item => ({ ...item, type: 'live' }));
      // Exact > starts-with > word match > contains, then grouped by kind.
      const results = rankSearchResults([...vodResults, ...liveResults], query);
      const groups = groupSearchResults(results, { isSeries: (item) => this.isSeriesCategory(item) });

      logger.ui.info('Global search completed', {
        query,
        vodCount: vodResults.length,
        liveCount: liveResults.length,
        total: results.length
      });

      if (results.length === 0) {
        this.elements.searchOverlayResults.innerHTML = `
          <p class="search-empty">No results for “${this.escapeHtml(query)}”. Try a different title.</p>
        `;
        return;
      }

      const sections = [
        { key: 'series', type: 'vod', title: 'Series', items: groups.series },
        { key: 'movies', type: 'vod', title: 'Movies', items: groups.movies },
        { key: 'live', type: 'live', title: 'Live TV', items: groups.live }
      ];
      const sectionsHtml = sections
        .filter((section) => section.items.length > 0)
        .map((section) => {
          const tiles = section.items.map((item) => this.searchResultTileHtml(item)).join('');
          return `
            <section class="search-group" data-group="${section.key}" data-type="${section.type}">
              <h3 class="search-group-title">${section.title}<span class="search-group-count">(${section.items.length})</span></h3>
              <div class="search-grid">${tiles}</div>
            </section>
          `;
        })
        .join('');

      this.elements.searchOverlayResults.innerHTML = `
        <div class="search-results-header">${this.escapeHtml(formatSearchSummary(groups))}</div>
        ${sectionsHtml}
      `;

      this.lastSearchResults = results;
      this.hydrateCachedRatings();

      // Add click handlers to search results
      this.searchResultTiles().forEach(item => {
        const badge = item.querySelector('.watched-badge');
        if (badge) {
          badge.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            const movie = results.find((row) => String(row.id) === item.dataset.id);
            if (movie) this.toggleWatched(movie, 'vod');
          });
        }
        item.addEventListener('click', async () => {
          const id = item.dataset.id;
          const type = item.dataset.type || (item.closest('.search-group')?.dataset.type ?? 'vod');
          // QA D-5: record what the user actually searched for when opening a result.
          pushRecentSearch(window.localStorage, this.searchOverlayQuery || query);

          if (type === 'vod') {
            const movie = results.find(r => String(r.id) === id);
            // Netflix: a title opens its detail modal; the drill-down state
            // underneath is only reset when playback actually starts.
            if (!movie) return;
            if (this.detailModal) {
              // F2: the sheet opens over the search results (search stays underneath; Back returns to it).
              this.openDetailOverlay(movie, 'vod');
            } else {
              // No modal root (remote page): legacy direct open.
              this.closeSearchOverlay();
              vodState.goBackToMovies();
              await this.handleVodItemClick(movie);
            }
          } else if (type === 'live') {
            const channel = results.find(r => String(r.id) === id);
            if (channel) {
              // The player sits above the search overlay; Back returns to the results.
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
      // Do not paint a stale failure over a newer query's pane either.
      if (requestId !== this.searchOverlayRequestId) return;
      this.elements.searchOverlayResults.innerHTML = `
        <p class="search-status is-error">Error searching: ${this.escapeHtml(error.message)}</p>
      `;
    }
  }

  /**
   * One search tile. VOD keeps the portrait `.search-result-item` card with a
   * clean title (no ` (English) (4K)` tags); live channels reuse the 16:9
   * channel tile from Live TV.
   */
  searchResultTileHtml(item) {
    if (item.type === 'live') {
      return channelTileHtml(item, {
        logoUrl: item.logo ? imageProxyService.getProxyUrl(item.logo) : '',
        escapeHtml: (text) => this.escapeHtml(text),
        meta: resolveLiveGenreLabel(item, store.getState().categories || []),
        isPlaying: this.isChannelPlaying(item)
      });
    }

    const imageUrl = item.screenshot_uri || item.logo || '';
    const proxyUrl = imageUrl ? imageProxyService.getProxyUrl(imageUrl) : '';
    const cleanName = displayTitle(item) || String(item.name || '');
    const safeName = this.escapeHtml(cleanName);
    const imageHtml = proxyUrl
      ? `<img src="${proxyUrl}" alt="${safeName}" loading="lazy" decoding="async" onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';">`
      : '';
    // Same wording as the row titles: `Series · English`, not `ENGLISH | SERIES`.
    const metaText = formatCategoryRowTitle(item.category_name || '') || (item.year ? String(item.year) : 'Movie');
    const chipsHtml = titleChipsHtml(parseDisplayTitle(item.name), { showLanguage: false });
    const watchedHtml = this.renderWatchedBadge(item);
    const ratingBadgeHtml = this.ratingBadgeHtml(item, 'vod');

    return `
      <div class="search-result-item" data-id="${this.escapeHtml(String(item.id))}" data-type="vod" tabindex="-1">
        <div class="search-result-image">
          ${imageHtml}
          <div class="search-result-placeholder" style="${proxyUrl ? 'display:none;' : ''}">${this.escapeHtml(channelInitials(cleanName))}</div>
          ${watchedHtml}
          ${ratingBadgeHtml}
        </div>
        <div class="search-result-info">
          <div class="search-result-name">${safeName}</div>
          <div class="search-result-meta">${chipsHtml}${this.escapeHtml(metaText)}</div>
        </div>
      </div>
    `;
  }

  /** Result tiles in DOM order (VOD cards + live channel tiles). */
  searchResultTiles() {
    const pane = this.elements.searchOverlayResults;
    if (!pane) return [];
    return Array.from(pane.querySelectorAll('.search-result-item[data-id], .content-card.is-channel[data-id]'));
  }

  /**
   * Search overlay keys while the input has focus: ArrowDown/Up move the
   * focus ring across result tiles, Enter opens the focused tile (or records
   * the query as a recent search). Esc is the app-level close-search.
   */
  handleSearchOverlayKeydown(event) {
    const key = event.key === 'Up' ? 'ArrowUp' : (event.key === 'Down' ? 'ArrowDown' : event.key);
    if (!SEARCH_NAV_KEYS.has(key)) return false;
    const tiles = this.searchResultTiles();

    if (key === 'Enter') {
      const focused = tiles[this.searchFocusIndex];
      if (focused) {
        event.preventDefault();
        // Netflix records the query when a result is opened (QA D-5).
        pushRecentSearch(window.localStorage, this.searchOverlayQuery);
        focused.click();
        return true;
      }
      if (this.searchOverlayQuery) {
        pushRecentSearch(window.localStorage, this.searchOverlayQuery);
      }
      return false;
    }

    if (!tiles.length) return false;
    event.preventDefault();
    const step = key === 'ArrowDown' ? 1 : -1;
    let next = this.searchFocusIndex + step;
    if (next < -1) next = tiles.length - 1;
    if (next >= tiles.length) next = -1;
    this.setSearchFocus(tiles, next);
    return true;
  }

  /** -1 → no tile focused (caret back in the input). */
  setSearchFocus(tiles, index) {
    tiles.forEach((tile, i) => tile.classList.toggle('is-focused', i === index));
    this.searchFocusIndex = index;
    const tile = tiles[index];
    if (tile && typeof tile.scrollIntoView === 'function') {
      tile.scrollIntoView({ block: 'nearest' });
    }
  }

  /** Is this channel the one currently on air in the overlay player? */
  isChannelPlaying(channel) {
    const current = this.currentPlaybackItem;
    if (!current || current.type !== 'live' || !channel || channel.id == null) return false;
    return String(current.id) === String(channel.id);
  }

  // Video overlay methods

  setPlayerChromeTitle(label) {
    if (this.elements.videoPlayerTitle) {
      this.elements.videoPlayerTitle.textContent = label || '';
    }
    this.playerChrome?.setTitleCard({
      title: label || '',
      subtitle: this.currentPlaybackItem?.subtitle || '',
      remaining: ''
    });
  }

  /**
   * QA D-1: `seasonMetaCache` key for a series + season, or null when the
   * season has no number (TMDB season meta is addressed by number).
   * @param {object|null|undefined} series
   * @param {object|null|undefined} season portal season (`season_number`)
   * @returns {string|null}
   */
  seasonMetaKey(series, season) {
    if (!series || series.id == null || series.id === '' || !season) return null;
    const seasonNumber = Number(season.season_number);
    if (!Number.isFinite(seasonNumber)) return null;
    return `${series.id}:${seasonNumber}`;
  }

  /**
   * QA D-1: TMDB episode name for `episode` from the cached season meta, or
   * '' when the season was not fetched (yet), not found, or lacks the episode.
   * @param {object|null|undefined} series
   * @param {object|null|undefined} season
   * @param {object|null|undefined} episode portal episode (`number`, else `episode_id`)
   * @returns {string}
   */
  tmdbEpisodeName(series, season, episode) {
    if (!episode) return '';
    const key = this.seasonMetaKey(series, season);
    if (!key) return '';
    const entry = this.seasonMetaCache[key];
    if (!entry || typeof entry.then === 'function' || !Array.isArray(entry.episodes)) return '';
    const raw = episode.number != null && episode.number !== '' ? episode.number : episode.episode_id;
    const number = Number(raw);
    if (!Number.isFinite(number)) return '';
    const match = entry.episodes.find((row) => row && Number(row.number) === number);
    return match && match.name ? String(match.name) : '';
  }

  /**
   * QA D-1: fetch (once) the TMDB season meta for a series + season into
   * `seasonMetaCache`. Resolves when the cache holds the answer (`{ episodes }`
   * or null); concurrent callers share the in-flight promise. Never throws.
   * @param {object|null|undefined} series
   * @param {object|null|undefined} season
   * @returns {Promise<void>}
   */
  async ensureSeasonMeta(series, season) {
    const key = this.seasonMetaKey(series, season);
    if (!key) return;
    const existing = this.seasonMetaCache[key];
    if (existing !== undefined) {
      if (existing && typeof existing.then === 'function') await existing;
      return;
    }
    const seasonNumber = Number(season.season_number);
    const pending = apiService.fetchSeasonMeta(series.id, seasonNumber, {
      title: series.name,
      year: series.year
    })
      .then((data) => {
        const episodes = data && data.found !== false && Array.isArray(data.episodes) ? data.episodes : null;
        this.seasonMetaCache[key] = episodes ? { episodes } : null;
      })
      .catch((error) => {
        logger.ui.debug('Season meta lookup failed', { key, error: error.message });
        this.seasonMetaCache[key] = null;
      });
    this.seasonMetaCache[key] = pending;
    await pending;
  }

  /**
   * QA D-1: chrome title for an episode — `Reacher · S1:E4 In a Tree` — with
   * the TMDB episode name when the season meta is cached.
   */
  episodePlayerTitle(series, season, episode) {
    return formatPlayerTitle({
      series,
      season,
      episode,
      episodeName: this.tmdbEpisodeName(series, season, episode)
    });
  }

  /** Is `episode` the one the overlay player is currently on? */
  isEpisodePlaying(episode) {
    const current = this.currentPlaybackItem;
    if (!current || current.type !== 'episode' || !episode || episode.id == null) return false;
    return String(current.id) === String(episode.id);
  }

  /**
   * QA D-1: once the season meta lands, replace the portal `Episode 4` in the
   * chrome title with the TMDB name — only if that episode is still playing.
   * Also warms the next season's meta when the next-up target crosses seasons,
   * so the countdown card can show its TMDB name too.
   */
  async refreshEpisodeChromeTitle(series, season, episode) {
    await this.ensureSeasonMeta(series, season);
    if (this.isEpisodePlaying(episode)) {
      this.setPlayerChromeTitle(this.episodePlayerTitle(series, season, episode));
    }
    const target = this.resolveNextEpisodeTarget();
    if (target && target.season && this.seasonMetaKey(series, target.season) !== this.seasonMetaKey(series, season)) {
      void this.ensureSeasonMeta(target.series || series, target.season);
    }
  }

  cacheSeasonEpisodes(seasonId, episodes) {
    if (seasonId == null || seasonId === '' || !Array.isArray(episodes)) return;
    // B4: keep cached seasons E1-first ascending (direct fetchEpisodes paths bypass vodState).
    this.seasonEpisodeCache[String(seasonId)] = sortEpisodesAscending(episodes);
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
          // F1: a modal-launched play is not in the episodes drill-down; a
          // silent load keeps viewMode (and the Home rows underneath) intact.
          const silent = vodState.getViewMode() !== 'episodes';
          episodes = await vodState.loadEpisodes(season, { silent, series });
          if (silent) vodState.setSeriesContext(series, season, { episodes });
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

  /** Manual Next (transport button): the countdown card must not fire a second time. */
  handleNextEpisodeClick() {
    this.hideNextUpCountdown();
    void this.playNextEpisode();
  }

  /**
   * Display name for the countdown card: `S1:E5 No Apologies` (TMDB name from
   * the season-meta cache when available, else the portal name / `Episode N`),
   * or the season for a not-yet-loaded next season.
   */
  nextEpisodeDisplayName(target) {
    if (!target) return '';
    if (target.episode) {
      return formatPlayerTitle({
        series: null,
        season: target.season,
        episode: target.episode,
        episodeName: this.tmdbEpisodeName(target.series, target.season, target.episode)
      });
    }
    return target.season && target.season.name ? `${target.season.name} · Episode 1` : 'Next season';
  }

  /**
   * F2: Netflix credits behaviour — once per episode, when the remaining time
   * enters the credits window (or the video ends), show the Next-episode
   * countdown; at zero it plays the next episode. Seeking back re-arms it.
   */
  maybeShowNextUpCountdown() {
    if (!this.playerChrome) return;
    const current = this.currentPlaybackItem;
    if (!current || current.type !== 'episode') return;
    const episodeKey = String(current.id);
    if (this.nextUpShownForEpisodeId === episodeKey) return;
    const target = this.resolveNextEpisodeTarget();
    if (!target) return;
    this.nextUpShownForEpisodeId = episodeKey;
    this.playerChrome.showNextUpCountdown({
      title: this.nextEpisodeDisplayName(target),
      seconds: NEXT_UP_COUNTDOWN_SECONDS
    });
  }

  hideNextUpCountdown() {
    this.playerChrome?.hideNextUpCountdown();
  }

  /** timeupdate: the countdown belongs to the last N seconds of an episode. */
  syncNextUpCountdown(video) {
    if (!video || this.currentPlaybackItem?.type !== 'episode') return;
    const duration = Number(video.duration);
    const currentTime = Number(video.currentTime);
    if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(currentTime)) return;
    if (duration - currentTime <= NEXT_UP_CREDITS_WINDOW_SECONDS) {
      this.maybeShowNextUpCountdown();
    }
  }

  /** The user seeked away from the credits: hide the card and let it show again later. */
  handleSeekAwayFromCredits(video, targetTime = null) {
    if (!video || this.currentPlaybackItem?.type !== 'episode') return;
    const duration = Number(video.duration);
    const currentTime = targetTime == null ? Number(video.currentTime) : Number(targetTime);
    if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(currentTime)) return;
    if (duration - currentTime > NEXT_UP_CREDITS_WINDOW_SECONDS) {
      this.hideNextUpCountdown();
      this.nextUpShownForEpisodeId = null;
    }
  }

  handleOverlayEnded() {
    if (this.currentPlaybackItem?.type !== 'episode') return;
    this.maybeShowNextUpCountdown();
  }

  openVideoOverlay() {
    logger.ui.info('Opening video overlay');
    this.elements.videoOverlay?.classList.add('active');
    this.elements.heroBanner?.classList.add('hidden');
    document.body.style.overflow = 'hidden';
    // New source: any countdown from the previous episode is void.
    this.hideNextUpCountdown();
    this.nextUpShownForEpisodeId = null;
    this.playerChrome?.setLive(this.isLivePlayback());
    this.playerChrome?.wake();
    // URL: `&play=1` so Back closes the player first.
    this.router?.enterPlayer();
    this.syncVideoTransport();
    this.updatePlaybackModeState(this.videoPlayer.getPlaybackMode(), { reason: 'overlay_open' });
  }

  /**
   * `fromRouter`: Back already removed the `play=1` entry — do not pop again.
   * When the player was launched from the detail sheet the URL still carries
   * `?title=`, so the sheet comes back underneath (Netflix returns to the
   * title page).
   */
  closeVideoOverlay(options) {
    const fromRouter = Boolean(options && options.fromRouter);
    logger.ui.info('Closing video overlay', { fromRouter });
    if (this.isVideoFullscreen()) {
      void this.exitRemoteFullscreen();
    }
    this.persistPlaybackPosition();
    this.hideRemotePlaybackPrompt();
    this.elements.videoOverlay?.classList.remove('active');
    this.setPlayerChromeTitle('');
    this.hideNextEpisodeControl();
    this.hideNextUpCountdown();
    this.nextUpShownForEpisodeId = null;
    if (!fromRouter) this.router?.exitPlayer();
    const returnToTitleId = this.router ? this.router.current().titleId : null;
    if (!this.suppressHero) {
      this.elements.heroBanner?.classList.remove('hidden');
    }
    document.body.style.overflow = '';

    // Hide subtitle button and remove tracks
    subtitleManager.showButton(false);
    // Stranded-modal guard: closing the player must also close the subtitle
    // modal (no-op when already closed) so it never blocks the page behind.
    subtitleManager.closeSubtitleModal();
    this.videoPlayer.removeSubtitleTracks();

    // B3: snapshot live progress before the player is torn down — a failed
    // playback (currentTime 0) must not pop the mini player via stale saved pos.
    const videoAtClose = this.elements.videoPlayerOverlay;
    const closeCurrentTime = videoAtClose ? Number(videoAtClose.currentTime || 0) : null;

    if (this.videoPlayer) {
      this.videoPlayer.pause();
      this.videoPlayer.destroy();
    }
    this.positionPersistLocked = false;

    this.updatePlaybackModeState(PLAYBACK_MODES.FALLBACK, { reason: 'overlay_closed' });
    this.transportSeeking = false;
    this.pendingResumePosition = null;
    this.syncVideoTransport();
    // Back to the title sheet (its Resume button replaces the resume card).
    const reopenTitle = Boolean(returnToTitleId) && Boolean(this.detailModal) && !this.detailModal.isOpen();
    if (reopenTitle) {
      this.openTitleById(returnToTitleId);
    } else {
      this.maybeShowMiniPlayerAfterClose(closeCurrentTime);
    }
    this.restoreBodyScrollLock();
    this.refreshVodHomeAfterPlayback();
  }

  setupVideoTransportControls() {
    const video = this.elements.videoPlayerOverlay;
    if (!video) return;

    this.elements.videoPlayPause?.addEventListener('click', () => {
      this.toggleOverlayPlayback();
    });

    // G4: «10 / 10» transport skips (arrow keys already seek).
    this.elements.videoSkipBack?.addEventListener('click', () => {
      this.seekOverlayBy(-CONFIG.VIDEO.SEEK_STEP);
    });
    this.elements.videoSkipForward?.addEventListener('click', () => {
      this.seekOverlayBy(CONFIG.VIDEO.SEEK_STEP);
    });

    this.elements.videoNextEpisode?.addEventListener('click', () => {
      this.handleNextEpisodeClick();
    });

    this.elements.videoFullscreen?.addEventListener('click', () => {
      void this.toggleVideoFullscreen();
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
      // Scrubbing out of the credits cancels (and re-arms) the Next-episode card.
      this.handleSeekAwayFromCredits(video, time);
    });

    // F2: Netflix chrome — auto-hide, click/double-click, flash glyphs,
    // buffering ring, seek tooltip, speed menu, LIVE pill, Next-up card.
    // The chrome owns double-click → fullscreen (no separate dblclick handler).
    const controlsRow = this.elements.videoTransport?.querySelector('.video-transport-row') || qs('.video-transport-row');
    if (this.elements.videoOverlay && this.elements.videoTransport && this.elements.videoSeek && controlsRow && this.elements.videoFullscreen) {
      this.playerChrome = createPlayerChrome({
        overlay: this.elements.videoOverlay,
        video,
        transport: this.elements.videoTransport,
        seekInput: this.elements.videoSeek,
        controlsRow,
        fullscreenButton: this.elements.videoFullscreen,
        onTogglePlay: () => this.toggleOverlayPlayback(),
        onToggleFullscreen: () => this.toggleVideoFullscreen(),
        onNextEpisode: () => this.playNextEpisode(),
        onSeekBy: (delta) => this.seekOverlayBy(delta),
        formatTime: formatPlaybackTime
      });
    }

    // Explicit paused state for the chrome (its own listeners run first and
    // clear the override; this pins the actual state after them).
    ['play', 'pause', 'ended'].forEach((eventName) => {
      video.addEventListener(eventName, () => {
        this.playerChrome?.setPaused(video.paused || video.ended);
      });
    });

    video.addEventListener('ended', () => this.handleOverlayEnded());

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
      this.syncNextUpCountdown(video);
    });

    document.addEventListener('fullscreenchange', () => this.handleFullscreenChange());
    document.addEventListener('webkitfullscreenchange', () => this.handleFullscreenChange());
    video.addEventListener('webkitbeginfullscreen', () => this.handleFullscreenChange());
    video.addEventListener('webkitendfullscreen', () => this.handleFullscreenChange());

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
      this.playerChrome?.flash('unmute');
    } else {
      this.videoPlayer.mute();
      this.playerChrome?.flash('mute');
    }

    this.syncVideoTransport();
  }

  /** ArrowUp/ArrowDown: ±0.1 volume, clamped; raising from 0 (or muted) unmutes. */
  adjustOverlayVolume(delta) {
    const video = this.elements.videoPlayerOverlay;
    if (!video || !this.elements.videoOverlay?.classList.contains('active')) return;
    const muted = Boolean(video.muted);
    const next = resolveVolumeTarget(video.volume, delta, { muted });
    this.videoPlayer.setVolume(next);
    if (next > 0 && muted) {
      this.videoPlayer.unmute();
    }
    if (next === 0) {
      this.videoPlayer.mute();
    }
    this.playerChrome?.flash(next === 0 ? 'mute' : 'unmute');
    this.syncVideoTransport();
  }

  isLivePlayback(video = this.elements.videoPlayerOverlay) {
    if (this.currentPlaybackItem?.type === 'live') return true;
    const duration = video?.duration;
    return duration === Infinity || (Boolean(video) && video.readyState > 0 && !Number.isFinite(duration));
  }

  /** G4: single hours-aware clock (`1:33:49`), shared with the remote panel. */
  formatPlaybackTime(seconds) {
    return formatPlaybackTime(seconds);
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
    // Chrome live mode: seek/skip/speed hidden, LIVE pill shown.
    this.playerChrome?.setLive(isLive);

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

    this.syncFullscreenButton();
  }

  syncFullscreenButton() {
    const button = this.elements.videoFullscreen;
    if (!button) return;

    const isFullscreen = this.isVideoFullscreen();
    button.classList.toggle('is-fullscreen', isFullscreen);
    button.setAttribute('aria-label', isFullscreen ? 'Exit full screen' : 'Full screen');
    button.title = isFullscreen ? 'Exit full screen (F)' : 'Full screen (F)';
  }

  async toggleVideoFullscreen() {
    if (this.isVideoFullscreen()) {
      await this.exitRemoteFullscreen();
      return;
    }
    await this.enterRemoteFullscreen();
  }

  // Resume card (G3): static poster + "NN min left" card shown after closing
  // an in-progress title. Never a second stream.
  showResumeCard({ poster = '', title = '', meta = '', progressPct = 0 } = {}) {
    if (!CONFIG.FEATURES.ENABLE_MINI_PLAYER) return;
    const card = this.elements.miniPlayer;
    if (!card) return;
    logger.ui.info('Showing resume card', { title, meta });

    if (this.elements.miniPlayerPoster) {
      if (poster) {
        this.elements.miniPlayerPoster.src = poster;
        this.elements.miniPlayerPoster.hidden = false;
      } else {
        this.elements.miniPlayerPoster.removeAttribute('src');
        this.elements.miniPlayerPoster.hidden = true;
      }
    }
    if (this.elements.miniPlayerTitle) {
      this.elements.miniPlayerTitle.textContent = title;
    }
    if (this.elements.miniPlayerMeta) {
      this.elements.miniPlayerMeta.textContent = meta;
    }
    if (this.elements.miniPlayerProgress) {
      const pct = Math.max(0, Math.min(100, Number(progressPct) || 0));
      this.elements.miniPlayerProgress.style.width = `${pct}%`;
    }
    this.elements.miniPlayerResume?.setAttribute('aria-label', `Resume ${title}`.trim());

    card.classList.add('active');
    this.clearResumeCardTimer();
    this.resumeCardTimer = setTimeout(() => {
      this.resumeCardTimer = null;
      this.hideMiniPlayer();
    }, RESUME_CARD_AUTO_DISMISS_MS);
  }

  clearResumeCardTimer() {
    if (this.resumeCardTimer) {
      clearTimeout(this.resumeCardTimer);
      this.resumeCardTimer = null;
    }
  }

  hideMiniPlayer() {
    logger.ui.debug('Hiding resume card');
    this.clearResumeCardTimer();
    this.elements.miniPlayer?.classList.remove('active');
  }

  resumeFromCard() {
    const target = this.resumeCardTarget;
    this.hideMiniPlayer();
    if (!target) return;
    if (target.kind === 'episode' && target.series && target.season && target.episode) {
      void this.playEpisode(target.series, target.season, target.episode);
      return;
    }
    if (target.movie) {
      void this.playVod(target.movie);
    }
  }

  maybeShowMiniPlayerAfterClose(closeCurrentTime = null) {
    if (!CONFIG.FEATURES.ENABLE_MINI_PLAYER) return;
    const playbackType = this.currentPlaybackItem?.type || 'vod';
    if (!this.currentPlaybackItem || playbackType === 'live') return;
    const catalog = this.currentPlaybackCatalogItem || this.currentPlaybackItem;
    if (!catalog) return;

    const isEpisode = playbackType === 'episode' && this.currentPlaybackSeries;
    const positionId = isEpisode
      ? (this.currentPlaybackEpisode && this.currentPlaybackEpisode.id)
      : catalog.id;
    const saved = positionId != null && positionId !== ''
      ? storageService.getPlaybackPosition(positionId, isEpisode ? 'episode' : 'vod')
      : null;
    if (!shouldShowMiniPlayerAfterClose({ currentTime: closeCurrentTime, savedPosition: saved ? saved.position : null })) return;

    const video = this.elements.videoPlayerOverlay;
    const liveDuration = video && Number.isFinite(video.duration) ? Number(video.duration) : 0;
    const position = closeCurrentTime != null && Number(closeCurrentTime) > 0
      ? Number(closeCurrentTime)
      : Number(saved && saved.position) || 0;
    const duration = liveDuration > 0 ? liveDuration : Number(saved && saved.duration) || 0;
    const progress = computeContinueWatchingProgress({ position, duration });

    // No card unless Resume can actually re-open the title.
    const target = resolveResumeCardTarget({
      playbackType: isEpisode ? 'episode' : playbackType,
      series: this.currentPlaybackSeries,
      season: this.currentPlaybackSeason,
      episode: this.currentPlaybackEpisode,
      catalogItem: this.currentPlaybackCatalogItem || null
    });
    if (!target) return;
    this.resumeCardTarget = target;

    const posterUrl = catalog.screenshot_uri || catalog.logo || '';
    const rawTitle = stripLegacyCategorySuffix(catalog.name || this.currentPlaybackItem.title || '');

    this.showResumeCard({
      poster: posterUrl ? imageProxyService.getProxyUrl(posterUrl) : '',
      title: cleanTitleForApi(rawTitle) || rawTitle,
      meta: formatContinueWatchingMeta({
        remainingSec: progress.remainingSec,
        seasonNumber: isEpisode ? this.currentPlaybackSeason?.season_number : null,
        episodeNumber: isEpisode
          ? (this.currentPlaybackEpisode?.number ?? this.currentPlaybackEpisode?.episode_id)
          : null
      }),
      progressPct: progress.progressPct
    });
  }

  // Hero banner (G2) — copy comes from utils/hero-text.js (pure, unit tested).
  heroDescriptionText(content, type, ratingData = null) {
    const liveGenre = type === 'live'
      ? resolveLiveGenreLabel(content, store.getState().categories || [])
      : '';
    return heroDescriptionText(content, type, ratingData, { liveGenre });
  }

  heroMetaText(content, ratingData = null) {
    return heroMetaText(content, ratingData, {
      providerBadge: (provider) => ratingService.getProviderBadge(provider)
    });
  }

  updateHeroBanner(content, type) {
    if (!content) return;

    // Skip the re-render (and the rating refetch) when this title is already up.
    const sameContent = this.currentHeroContent
      && this.currentHeroType === type
      && content.id != null && content.id !== ''
      && String(this.currentHeroContent.id) === String(content.id);
    if (sameContent) return;

    const renderToken = this.heroRenderGuard.next();

    logger.ui.debug('Updating hero banner', {
      type,
      name: content.name
    });

    // Store current hero content for button handlers
    this.currentHeroContent = content;
    this.currentHeroType = type;

    const rawName = content.name || 'Unknown';
    const name = (type === 'vod' ? (displayTitle(content) || cleanTitleForApi(rawName)) : rawName) || rawName || 'Unknown';

    if (this.elements.heroTitle) {
      this.elements.heroTitle.textContent = name;
      this.elements.heroTitle.hidden = false;
    }
    if (this.elements.heroLogo) {
      this.elements.heroLogo.hidden = true;
    }
    if (this.elements.heroDescription) {
      this.elements.heroDescription.textContent = this.heroDescriptionText(content, type);
    }
    this.renderHeroGenres([]);

    // Set backdrop image (portal art now; TMDB landscape backdrop crossfades in later)
    const imageUrl = type === 'vod'
      ? (content.screenshot_uri || content.logo || '')
      : (content.logo || '');

    if (this.elements.heroBackdrop) {
      this.cancelHeroBackdropSwap();
      this.elements.heroBackdrop.classList.remove('has-backdrop');
      this.elements.heroBackdrop.classList.remove('is-swapping');
      if (imageUrl) {
        const proxyUrl = imageProxyService.getProxyUrl(imageUrl, { variant: 'backdrop' });
        this.elements.heroBackdrop.style.backgroundImage = `url('${proxyUrl}')`;
        this.elements.heroBackdrop.style.opacity = '';
      } else {
        this.elements.heroBackdrop.style.backgroundImage = '';
      }
    }

    if (type === 'vod' && content.id) {
      if (this.elements.heroMeta) {
        this.elements.heroMeta.textContent = this.heroMetaText(content);
      }

      ratingService.fetchRating(content.id, {
        title: content.name,
        year: content.year,
        category: content.category_name,
        item: content,
        categories: store.getState().vodCategories || []
      }).then((ratingData) => {
        // A slower promise for a previous hero must not overwrite this one.
        if (!this.heroRenderGuard.isCurrent(renderToken)) return;
        // Once TMDB meta painted the structured line, the rating text must not replace it.
        if (this.elements.heroMeta && this.heroMetaTokenFromTmdb !== renderToken) {
          this.elements.heroMeta.textContent = this.heroMetaText(content, ratingData);
        }
        if (this.elements.heroDescription) {
          this.elements.heroDescription.textContent = this.heroDescriptionText(content, type, ratingData);
        }
      }).catch(() => {
        if (!this.heroRenderGuard.isCurrent(renderToken)) return;
        if (this.elements.heroMeta && this.heroMetaTokenFromTmdb !== renderToken) {
          this.elements.heroMeta.textContent = this.heroMetaText(content);
        }
      });

      this.loadHeroTitleMeta(content, renderToken);
    } else if (type === 'live') {
      if (this.elements.heroMeta) {
        this.elements.heroMeta.textContent = resolveLiveGenreLabel(content, store.getState().categories || []) || 'Live TV';
      }
    } else if (this.elements.heroMeta) {
      this.elements.heroMeta.textContent = '';
    }

    this.syncHeroPreviewState();

    logger.ui.debug('Hero banner updated', {
      name,
      hasImage: !!imageUrl
    });
  }

  /**
   * F1: TMDB title meta for the hero — landscape backdrop (crossfade), the
   * structured meta line (year · runtime/seasons · ⭐ · certification + chips),
   * genre pills and a better overview when the portal has none. Guarded by
   * the hero render token so a slow response never paints over a newer hero.
   */
  loadHeroTitleMeta(content, renderToken) {
    if (!content || content.id == null || content.id === '') return;
    const parsed = parseDisplayTitle(content.name);
    const kind = this.isSeriesHint(content) ? 'series' : 'auto';
    apiService.fetchTitleMeta(content.id, {
      title: content.name,
      year: content.year,
      kind,
      category: content.category_name || content.category_title
    }).then((meta) => {
      if (!this.heroRenderGuard.isCurrent(renderToken)) return;
      if (!meta || typeof meta !== 'object' || meta.found === false) return;

      if (meta.backdrop) {
        this.swapHeroBackdrop(meta.backdrop, renderToken);
      }
      const logoUrl = heroLogoUrl(meta);
      if (logoUrl && this.elements.heroLogo) {
        const alreadyProxied = String(logoUrl).includes('/api/image');
        this.elements.heroLogo.src = alreadyProxied ? logoUrl : imageProxyService.getProxyUrl(logoUrl);
        this.elements.heroLogo.hidden = false;
        if (this.elements.heroTitle) this.elements.heroTitle.hidden = true;
      } else {
        if (this.elements.heroLogo) this.elements.heroLogo.hidden = true;
        if (this.elements.heroTitle) this.elements.heroTitle.hidden = false;
      }
      this.renderHeroMetaLine({
        year: meta.year || content.year,
        runtime: meta.runtime != null ? meta.runtime : content.time,
        numberOfSeasons: meta.numberOfSeasons,
        rating: meta.voteAverage,
        certification: meta.certification
      }, [parsed.quality].filter(Boolean));
      this.heroMetaTokenFromTmdb = renderToken;
      this.renderHeroGenres(meta.genres);

      const portalDescription = String(content.description || content.overview || '').trim();
      if (!portalDescription && meta.overview && this.elements.heroDescription) {
        this.elements.heroDescription.textContent = String(meta.overview);
      }
    }).catch((error) => {
      logger.ui.debug('Hero title meta unavailable', { id: content.id, error: error && error.message });
    });
  }

  /** Meta line as `.hero-meta-item` spans plus `.dm-chip` quality chips. */
  renderHeroMetaLine(fields, chips = []) {
    const meta = this.elements.heroMeta;
    if (!meta) return;
    const items = buildMetaLine(fields).map((text) => `<span class="hero-meta-item">${this.escapeHtml(text)}</span>`);
    const chipHtml = (chips || []).filter(Boolean).map((text) => `<span class="dm-chip">${this.escapeHtml(text)}</span>`);
    meta.innerHTML = [...items, ...chipHtml].join('');
  }

  /** Up to HERO_GENRE_LIMIT `.hero-genre` pills; empty list clears the container. */
  renderHeroGenres(genres) {
    const container = this.elements.heroGenres;
    if (!container) return;
    const list = (Array.isArray(genres) ? genres : []).map((genre) => String(genre || '').trim()).filter(Boolean);
    container.innerHTML = list.slice(0, HERO_GENRE_LIMIT)
      .map((genre) => `<span class="hero-genre">${this.escapeHtml(genre)}</span>`)
      .join('');
    container.hidden = list.length === 0;
  }

  cancelHeroBackdropSwap() {
    if (this.heroBackdropSwapTimer) {
      clearTimeout(this.heroBackdropSwapTimer);
      this.heroBackdropSwapTimer = null;
    }
  }

  /**
   * Crossfade the hero backdrop to `url` (already a proxy URL from /meta):
   * fade out over HERO_BACKDROP_SWAP_MS via `.is-swapping`, swap the image,
   * fade back in with `.has-backdrop` (cover, centred at 20% from the top).
   */
  swapHeroBackdrop(url, renderToken) {
    const backdrop = this.elements.heroBackdrop;
    if (!backdrop || !url) return;
    const src = String(url);
    const finish = () => {
      this.heroBackdropSwapTimer = null;
      backdrop.classList.remove('is-swapping');
      if (!this.heroRenderGuard.isCurrent(renderToken)) return;
      backdrop.style.backgroundImage = `url('${src.replace(/'/g, '%27')}')`;
      backdrop.classList.add('has-backdrop');
    };
    // Decode first so the fade-in never reveals a half-loaded image.
    const image = new Image();
    image.onload = () => {
      if (!this.heroRenderGuard.isCurrent(renderToken)) return;
      this.cancelHeroBackdropSwap();
      backdrop.classList.add('is-swapping');
      this.heroBackdropSwapTimer = setTimeout(finish, HERO_BACKDROP_SWAP_MS);
    };
    image.onerror = () => {
      logger.ui.debug('Hero backdrop failed to load', { url: src });
    };
    image.src = src;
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

    // Clicks are delegated on #channel-list (setupEventListeners).
    this.elements.channelList.innerHTML = this.channelListItemsHtml(channels);
  }

  channelListItemsHtml(channels) {
    const categories = store.getState().categories || [];
    return (channels || []).map(ch => `
      <div class="channel-item" data-id="${this.escapeHtml(String(ch.id))}">
        <div class="channel-icon">📺</div>
        <div class="channel-info">
          <div class="channel-name">${this.escapeHtml(ch.name)}</div>
          <div class="channel-group">${this.escapeHtml(resolveLiveGenreLabel(ch, categories))}</div>
        </div>
      </div>
    `).join('');
  }

  /** G8: a new Live TV page only appends its sidebar entries. */
  appendChannelListItems(channels) {
    if (!this.elements.channelList || !channels || channels.length === 0) return;
    this.elements.channelList.insertAdjacentHTML('beforeend', this.channelListItemsHtml(channels));
  }

  /** `⭐ 7.2` for a numeric tile rating (server-provided `item.rating`), else ''. */
  previewRatingText(item) {
    const raw = item && item.rating;
    if (raw == null || raw === '' || raw === 'N/A' || raw === '--') return '';
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0) return '';
    return `⭐ ${value.toFixed(1)}`;
  }

  contentCardPreviewHtml(item, type, genre = '', { continueWatching = false } = {}) {
    const description = type === 'vod'
      ? (item.description || item.overview || '')
      : (item.description || '');
    const year = item.year || '';
    const safeName = this.escapeHtml(displayTitle(item) || item.name);
    const inList = this.isInMyList(item, type);
    const rating = this.previewRatingText(item);
    const metaParts = [year ? String(year) : '', genre, rating].filter(Boolean);
    const removeHtml = continueWatching
      ? `
                    <button class="content-card-preview-btn remove" title="Remove from Continue Watching" aria-label="Remove ${safeName} from Continue Watching">
                      <span>✕</span>
                    </button>`
      : '';
    return `
                <div class="content-card-preview">
                  <div class="content-card-preview-actions">
                    <button class="content-card-preview-btn play" title="Play" aria-label="Play ${safeName}">
                      <span>▶</span>
                    </button>
                    <button class="content-card-preview-btn my-list${inList ? ' in-list' : ''}" title="${inList ? 'Remove from My List' : 'Add to My List'}" aria-label="${inList ? 'Remove' : 'Add'} ${safeName} ${inList ? 'from' : 'to'} My List">
                      <span>${inList ? '✓' : '+'}</span>
                    </button>
                    <button class="content-card-preview-btn more-info" title="More Info" aria-label="More info about ${safeName}">
                      <span>ℹ</span>
                    </button>${removeHtml}
                  </div>
                  <div class="content-card-preview-meta">
                    ${metaParts.map((part) => `<span>${this.escapeHtml(part)}</span>`).join('<span>•</span>')}
                  </div>
                  ${description ? `<div class="content-card-preview-description">${this.escapeHtml(description.substring(0, 150))}${description.length > 150 ? '...' : ''}</div>` : ''}
                </div>`;
  }

  async handleContentCardClick(event, card, type, resolveItem) {
    if (event.target.closest('.watched-badge')) {
      event.preventDefault();
      event.stopPropagation();
      const vodItem = resolveItem();
      if (vodItem && type === 'vod') this.toggleWatched(vodItem, type);
      return;
    }

    if (event.target.closest('.content-card-preview-btn')) {
      event.stopPropagation();
      const btn = event.target.closest('.content-card-preview-btn');
      const item = resolveItem();
      if (!item) return;
      if (btn.classList.contains('play')) {
        // Hover ▶ keeps direct play (Netflix: the tile itself opens the sheet).
        if (type === 'vod') {
          await this.handleVodItemClick(item);
        } else {
          this.playChannel(item);
        }
      } else if (btn.classList.contains('my-list')) {
        this.toggleMyList(item, type);
        const inList = this.isInMyList(item, type);
        btn.classList.toggle('in-list', inList);
        const label = btn.querySelector('span');
        if (label) label.textContent = inList ? '✓' : '+';
        btn.title = inList ? 'Remove from My List' : 'Add to My List';
      } else if (btn.classList.contains('more-info')) {
        this.openDetailOverlay(item, type);
      } else if (btn.classList.contains('remove')) {
        this.removeFromContinueWatching(item);
      }
      return;
    }

    const item = resolveItem();
    if (!item) return;
    if (type !== 'vod') {
      this.playChannel(item);
      return;
    }
    // Season / episode tiles keep the legacy drill-down; a title opens the modal.
    if (isSeasonItem(item) || isEpisodeItem(item) || DRILL_DOWN_VIEW_MODES.has(vodState.getViewMode())) {
      await this.handleVodItemClick(item);
      return;
    }
    this.openDetailOverlay(item, 'vod');
  }

  /** G5: episode tiles show a read-only check from the series' episode progress. */
  episodeWatchedBadgeHtml(episode) {
    const series = vodState.getCurrentSeries();
    if (!series || !episode || episode.id == null) return '';
    const map = storageService.getEpisodeProgressMap(series.id);
    const saved = map ? map[String(episode.id)] : null;
    const watched = Boolean(saved) && isProgressWatched(saved.position, saved.duration);
    return watchedBadgeHtml(watched, 'data-watched-static="1"');
  }

  /**
   * One poster tile. Shared by Home/Movies/Series rows, seasons/episodes rows
   * and Live TV rows. Modifier classes (`is-season` / `is-episode` /
   * `is-channel`) and chrome decisions come from resolveContentCardChrome.
   */
  contentCardHtml(item, type, group = {}, { eagerImages = true } = {}) {
    if (type === 'live') {
      // F2: Netflix-like 16:9 channel tile (logo or initials on a hue, LIVE
      // pill, channel number). Root stays `.content-card[data-id]` so the
      // delegated row click handling and Live TV paging are unchanged. The
      // genre is the row title, so no repeated meta line.
      return channelTileHtml(item, {
        logoUrl: item.logo ? imageProxyService.getProxyUrl(item.logo) : '',
        escapeHtml: (text) => this.escapeHtml(text),
        isPlaying: this.isChannelPlaying(item)
      });
    }
    const chrome = resolveContentCardChrome(item, type);
    const imageUrl = type === 'vod'
      ? (item.screenshot_uri || item.logo || '')
      : (item.logo || '');
    const proxyUrl = imageUrl ? imageProxyService.getProxyUrl(imageUrl) : '';
    // Clean title (no `(English) (4K)` tags); quality survives as a chip.
    const parsedTitle = parseDisplayTitle(item.name);
    const cleanName = displayTitle(item) || String(item.name || '');
    const safeName = this.escapeHtml(cleanName);
    const chipsHtml = type === 'vod' && !chrome.className ? titleChipsHtml(parsedTitle, { showLanguage: false }) : '';
    // First rows paint eagerly; everything below the fold is lazy.
    const loading = type === 'live' ? 'lazy' : (eagerImages ? 'eager' : 'lazy');
    const imageHtml = proxyUrl
      ? `<img src="${proxyUrl}" alt="${safeName}" loading="${loading}" decoding="async" onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';">`
      : '';
    // Missing / broken poster → two-letter initials tile (same idea as live channels).
    const initials = this.escapeHtml(channelInitials(cleanName));

    const isContinueWatching = String(group.id || '') === CONTINUE_WATCHING_ROW_ID;
    const progressPct = Number(item.progressPct);
    // G6: progress bar sits right after the poster image. The placeholder in
    // between is display:none while the img shows (and the img is display:none
    // after onerror), so the bar is always flow-adjacent to the visible one —
    // Task H's .content-card-progress CSS (margin-top:-4px) relies on that.
    const progressHtml = isContinueWatching && Number.isFinite(progressPct) && progressPct > 0
      ? `<div class="content-card-progress"><span style="width:${Math.min(100, Math.round(progressPct))}%"></span></div>`
      : '';

    // G6: second line never repeats the row title.
    const meta = isContinueWatching
      ? formatContinueWatchingMeta(item)
      : (type === 'vod' ? formatTileMeta(item, group) : '');
    // Quality chips lead the second line so the title line stays clean.
    const metaHtml = (meta || chipsHtml)
      ? `<div class="content-card-meta">${chipsHtml}${meta ? `<span class="content-card-meta-text">${this.escapeHtml(meta)}</span>` : ''}</div>`
      : '';

    const genre = type === 'vod'
      ? formatCategoryRowTitle(item.category_name || '')
      : resolveLiveGenreLabel(item, store.getState().categories || []);

    let watchedHtml = '';
    if (chrome.className === 'is-episode') {
      watchedHtml = this.episodeWatchedBadgeHtml(item);
    } else if (chrome.watchedBadge && this.shouldShowWatchedBadge(type)) {
      watchedHtml = this.renderWatchedBadge(item);
    }

    const seriesBadgeHtml = chrome.seriesBadge && this.isSeriesCategory(item)
      ? '<div class="content-card-series-badge">Series</div>'
      : '';
    const ratingHtml = chrome.ratingBadge ? this.ratingBadgeHtml(item, type, Boolean(group.camRow)) : '';
    const cardClass = chrome.className ? `content-card ${chrome.className}` : 'content-card';

    return `<div class="${cardClass}" data-id="${this.escapeHtml(String(item.id))}">
              <div class="content-card-inner">
                ${imageHtml}
                <div class="content-card-placeholder content-card-fallback" aria-hidden="true" style="${proxyUrl ? 'display:none;' : ''}">${initials}</div>
                ${progressHtml}
                ${seriesBadgeHtml}
                ${watchedHtml}
                ${ratingHtml}
                <div class="content-card-info">
                  <div class="content-card-name">${safeName}</div>
                  ${metaHtml}
                </div>
                ${chrome.preview ? this.contentCardPreviewHtml(item, type, genre, { continueWatching: isContinueWatching }) : ''}
              </div>
            </div>`;
  }

  /** True when any visible tile of the group renders a second (meta) line. */
  groupHasTileMeta(group, type) {
    if (type !== 'vod' || !group || !Array.isArray(group.items)) return false;
    const isContinueWatching = String(group.id || '') === CONTINUE_WATCHING_ROW_ID;
    return group.items.slice(0, VOD_ROW_VISIBLE_LIMIT).some((item) => {
      if (!item) return false;
      if (isContinueWatching) return Boolean(formatContinueWatchingMeta(item));
      if (formatTileMeta(item, group)) return true;
      return Boolean(parseDisplayTitle(item.name).quality);
    });
  }

  skeletonCardsHtml(count = HOME_SKELETON_CARD_COUNT) {
    // 2:3 box comes from `.content-card.skeleton .content-card-inner` (padding-bottom
    // fallback): inline `aspect-ratio` collapses to 0 px on Chrome 56 legacy TVs.
    const card = '<div class="content-card skeleton" aria-hidden="true"><div class="content-card-inner"></div></div>';
    return `<div class="content-row-skeleton" style="display:flex; gap:10px; overflow:hidden;">${card.repeat(Math.max(1, count))}</div>`;
  }

  /**
   * One content row (title + Swiper of tiles). `home` rows carry the
   * reconciliation attributes used by syncHomeRows; a `pending` group renders
   * its title over skeleton cards until its page 1 lands (G1).
   */
  contentRowHtml(group, type, { home = false, rowIndex = null } = {}) {
    const rowId = String(group.id == null ? '' : group.id);
    const safeRowId = this.escapeHtml(rowId);
    const titleText = formatCategoryRowTitle(group.title) || group.title || '';
    const seeAllHtml = type === 'vod' && shouldShowVodSeeAll(group.id)
      ? `<button type="button" class="see-all-btn" data-category-id="${safeRowId}">See all</button>`
      : '';
    // F1: extra row classes (Top 10 → `is-top10`, plus `has-meta` when the
    // tiles carry a second line so the numeral aligns with the poster edge).
    const rowClasses = ['content-row'];
    if (group.pending) rowClasses.push('is-pending');
    if (group.rowClass) rowClasses.push(String(group.rowClass));
    if (group.rowClass === 'is-top10' && this.groupHasTileMeta(group, type)) rowClasses.push('has-meta');
    const eagerImages = rowIndex == null || rowIndex < EAGER_IMAGE_ROW_COUNT;
    const attrs = [
      `class="${rowClasses.join(' ')}"`,
      `data-row-id="${safeRowId}"`,
      `data-row-type="${type}"`,
      home ? 'data-home-row="1"' : '',
      home ? `data-row-sig="${this.escapeHtml(homeRowSignature(group))}"` : '',
      group.pending ? 'data-row-pending="1" aria-busy="true"' : ''
    ].filter(Boolean).join(' ');
    const titleHtml = `<div class="content-row-title">${this.escapeHtml(titleText)}${seeAllHtml}</div>`;

    if (group.pending) {
      return `<div ${attrs}>${titleHtml}${this.skeletonCardsHtml()}</div>`;
    }

    const slidesHtml = this.rowSlidesHtml(group, type, null, { eagerImages });
    const swiperClass = `swiper-${type}-${rowId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;

    return `<div ${attrs}>
          ${titleHtml}
          <div class="swiper ${swiperClass}">
            <div class="swiper-wrapper">
              ${slidesHtml}
            </div>
            <div class="swiper-button-next"></div>
            <div class="swiper-button-prev"></div>
          </div>
        </div>`;
  }

  /**
   * Slides for one row. Live genre rows show every channel loaded so far
   * (paged in by G8); VOD rows keep the 20-tile cap.
   */
  rowSlidesHtml(group, type, items = null, { eagerImages = true } = {}) {
    const source = Array.isArray(items) ? items : (Array.isArray(group.items) ? group.items : []);
    const visible = type === 'live' ? source : source.slice(0, VOD_ROW_VISIBLE_LIMIT);
    const top10 = group.rowClass === 'is-top10';
    return visible
      .map((item) => {
        // Top 10: the rank numeral is the slide's first child, outside the card
        // (the card's hover scale must not move it; .content-card-inner clips).
        const badge = top10 ? rankBadgeHtml(item.rank) : '';
        return `<div class="swiper-slide">${badge}${this.contentCardHtml(item, type, group, { eagerImages })}</div>`;
      })
      .join('');
  }

  /** Delegated click handler for row tiles and See all (rows only; grids bind per card). */
  handleContentRowsClick(event) {
    const container = this.elements.contentRows;
    if (!container || !event || !event.target || typeof event.target.closest !== 'function') return;

    const seeAll = event.target.closest('.see-all-btn[data-category-id]');
    if (seeAll && container.contains(seeAll)) {
      event.stopPropagation();
      const categoryId = seeAll.dataset.categoryId;
      const categories = store.getState().vodCategories || [];
      const category = categories.find((entry) => String(entry.id) === String(categoryId));
      if (category) this.handleCategoryClick(category);
      return;
    }

    const card = event.target.closest('.content-card[data-id]');
    if (!card || !container.contains(card)) return;
    const row = card.closest('.content-row[data-row-id]');
    if (!row) return;

    // Episode checks are read-only progress indicators, not toggles.
    if (event.target.closest('.watched-badge[data-watched-static]')) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    const type = row.dataset.rowType || 'vod';
    const resolveItem = () => this.findRenderedItem(card.dataset.id, type);
    void this.handleContentCardClick(event, card, type, resolveItem);
  }

  renderContentRows(data, type) {
    if (!this.elements.contentRows) return;

    // Store content groups for later lookup
    this.currentContentGroups = data;

    logger.ui.debug('Rendering content rows', {
      type,
      rowCount: Object.keys(data).length
    });

    const rowsHtml = toVodGroupList(data)
      .filter((group) => group && Array.isArray(group.items) && group.items.length > 0)
      .map((group, rowIndex) => this.contentRowHtml(group, type, { rowIndex }))
      .join('');

    swiperManager.destroyAll();
    this.elements.contentRows.innerHTML = rowsHtml;

    if (type === 'vod') {
      this.hydrateCachedRatings();
    }
    this.hoverCard?.attach(this.elements.contentRows);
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

      const ratingBadgeHtml = this.ratingBadgeHtml(item, type, isCamCategory(category.title));
      const genre = type === 'vod'
        ? formatCategoryRowTitle(item.category_name || category.title || '')
        : resolveLiveGenreLabel(item, store.getState().categories || []);

      return `
        <div class="content-card" data-id="${item.id}">
          <div class="content-card-inner">
            ${imageHtml}
            <div class="content-card-placeholder" style="${proxyUrl ? 'display:none;' : ''}">${icon}</div>
            ${this.isSeriesCategory(item) ? '<div class="content-card-series-badge">Series</div>' : ''}
            ${type === 'vod' ? this.renderWatchedBadge(item) : ''}
            ${ratingBadgeHtml}
            <div class="content-card-info">
              <div class="content-card-name">${this.escapeHtml(displayTitle(item) || item.name)}</div>
              <div class="content-card-meta">${titleChipsHtml(parseDisplayTitle(item.name), { showLanguage: false })}<span class="content-card-meta-text">${this.escapeHtml(category.title)}</span></div>
            </div>
            ${this.contentCardPreviewHtml(item, type, genre)}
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

    const showSort = type === 'vod' && shouldShowVodSort(category.id);
    const currentSort = resolveVodSortby(vodState.getSortby());
    const sortControlHtml = showSort ? `
      <div class="content-grid-sort vod-sort" role="group" aria-label="Sort">
        <span class="content-grid-sort-label">Sort</span>
        <div class="content-grid-sort-options">
          ${VOD_SORT_OPTIONS.map((option) => `
            <button
              type="button"
              class="vod-sort-btn${option.value === currentSort ? ' is-active' : ''}"
              data-sortby="${option.value}"
              aria-pressed="${option.value === currentSort ? 'true' : 'false'}"
            >${this.escapeHtml(option.label)}</button>
          `).join('')}
        </div>
      </div>
    ` : '';

    const gridHtml = `
      <div class="content-grid">
        <div class="content-grid-header">
          <div class="content-grid-title">
            <button type="button" class="back-button content-grid-back" id="grid-back-btn" aria-label="Back">← Back</button>
            ${this.escapeHtml(formatCategoryRowTitle(category.title) || category.title)}
          </div>
          ${sortControlHtml}
        </div>
        <div class="content-grid-items">
          ${movieCardsHtml}
        </div>
        ${loadMoreBtn}
      </div>
    `;

    swiperManager.destroyAll();
    this.elements.contentRows.innerHTML = gridHtml;

    qsa('.content-card[data-id]').forEach(card => {
      card.addEventListener('click', async (event) => {
        const resolveItem = () => movies.find((row) => String(row.id) === String(card.dataset.id))
          || this.findRenderedItem(card.dataset.id, type);
        await this.handleContentCardClick(event, card, type, resolveItem);
      });
    });

    // See all → back: the browse tab resumes at its remembered offset (F2).
    // QA D-3: the URL unwinds like browser Back when the router pushed the
    // grid over that tab; a cold `#/category/<id>` deep link replaces instead.
    qs('#grid-back-btn')?.addEventListener('click', () => {
      this.handleCategoryTab(this.currentBrowseFilter || 'all');
      this.router?.exitCategory(this.currentRouteTab());
    });

    // Add load more button handler
    const loadMoreButton = qs('#load-more-btn');
    if (loadMoreButton) {
      loadMoreButton.addEventListener('click', async () => {
        await this.handleLoadMore(category, type);
      });
    }

    if (showSort) {
      qsa('.vod-sort-btn[data-sortby]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await this.handleVodSortChange(category, btn.dataset.sortby);
        });
      });
    }

    if (type === 'vod') {
      this.hydrateCachedRatings();
    }
    this.hoverCard?.attach(this.elements.contentRows);
  }

  async handleVodSortChange(category, sortby) {
    const nextSort = resolveVodSortby(sortby);
    if (nextSort === resolveVodSortby(vodState.getSortby())) return;
    if (this.vodSortChangeInFlight) return;

    this.vodSortChangeInFlight = true;
    vodState.clearCategoryListCache(category.id, nextSort);

    const previousStatus = this.elements.statusText
      ? this.elements.statusText.textContent
      : '';
    if (this.elements.statusText) {
      this.elements.statusText.textContent = `Sorting ${category.title}...`;
    }

    try {
      const movies = await withOneRetry(
        () => vodState.loadMoviesInCategory(category, 1, false, {
          sortby: nextSort,
          onRefresh: (refreshedCategory, freshMovies) => {
            this.applyRefreshedVodCategory(refreshedCategory, freshMovies, null, nextSort);
          }
        }),
        { shouldRetry: isTransientVodSortError }
      );

      setSavedVodSort(nextSort);

      const paginationState = vodState.getPaginationState();
      this.setStatusText(movies && movies.length
        ? this.formatGridStatus(movies.length, paginationState.totalItems)
        : `No movies found in ${category.title}`);

      if (!movies || movies.length === 0) {
        this.renderContentGrid(category, [], 'vod');
        return;
      }

      this.lastPaintedGridMovies = movies;
      this.renderContentGrid(category, movies, 'vod');
      this.elements.contentRows?.classList.add('catalog-ready');
    } catch (error) {
      logger.ui.error('Failed to change VOD sort', {
        category: category.title,
        sortby: nextSort,
        error: error.message
      });
      if (this.elements.statusText) {
        this.elements.statusText.textContent = previousStatus;
      }
      this.showError(formatVodSortFailureMessage(error, category.title));
    } finally {
      this.vodSortChangeInFlight = false;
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
      this.setStatusText(this.formatGridStatus(allMovies.length, paginationState.totalItems));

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
      id: channel.id,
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
      if (error && (error.code === PLAYBACK_ERROR_CODES.LOAD_SUPERSEDED || error.code === 'LOAD_SUPERSEDED')) {
        return;
      }
      logger.ui.error('Failed to play channel', {
        channel: channel.name,
        error: error.message
      });
      this.showError('Failed to play stream');
    }
  }

  /**
   * Toast text for a title (movie or episode) that could not start playing.
   * Shows the clean display title and one fixed, human reason; the raw portal
   * name and the error detail stay in the logger lines next to each call
   * site. No retry copy here — the player's error pill owns Retry.
   * @param {object|null|undefined} item - VOD item / episode record
   * @returns {string}
   */
  playbackFailureMessage(item) {
    const title = displayTitle(item) || String((item && item.name) || 'this title');
    return `Couldn't play "${title}" (stream unavailable)`;
  }

  async handleVodItemClick(item, options) {
    if (!item) return;
    // Plain object param (no destructuring): source-level unit tests slice
    // this method starting at its first opening brace.
    const playOptions = options && options.startFromBeginning === true ? { startFromBeginning: true } : {};

    // Rec rows carry slim {id,name,rating} records without series-knowledge
    // fields — hydrate from cache (memory → localStorage, no portal call) so
    // routing and playback see the full portal record. On a cache miss the
    // probe fallback below still applies.
    if (!hasSeriesKnowledge(item) && item.id != null && item.id !== '') {
      const cached = vodState.findCachedMovieById(item.id)
        || storageService.findCachedVodMovieById(item.id);
      if (cached) {
        item = hydrateTitleItem(item, cached);
      }
    }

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

    // B1: confident movies skip the doomed `/seasons` probe (HTTP 400) and
    // play directly. Series and may-be-series keep the probe path below.
    if (resolveTitleRoute(item, vodState) === 'play-movie') {
      try {
        await this.playVod(item, { ...playOptions, throwOnFailure: true });
        vodState.rememberSeriesProbe(item.id, false);
      } catch (playError) {
        // QA D-11: the stream itself failed (fallback exhausted / manifest
        // timeout) for a title we already know is a movie — say so and stop.
        // Probing /seasons here only produced a 400 and a second toast.
        if (isStreamFailure(playError)) {
          logger.ui.error('Failed to play movie', {
            item: item.name,
            code: playError.code,
            error: playError.message || playError.details || String(playError)
          });
          this.showError(this.playbackFailureMessage(item));
          return;
        }
        // Possibly a series in a movie-classified category — probe once.
        // The overlay stays open with the load error; only close it when the
        // fallback actually produces a seasons list.
        try {
          await this.loadSeriesSeasons(item);
          this.closeVideoOverlay();
          // Invalidate any in-flight home refresh so it cannot repaint over
          // the seasons list.
          this.homeLoadId += 1;
        } catch (seasonError) {
          const seasonMsg = seasonError.message || seasonError.details || String(seasonError);
          if (seasonMsg.includes('not a series') || seasonMsg.includes('This is not a series')) {
            vodState.rememberSeriesProbe(item.id, false);
          }
          const errorMsg = playError.message || playError.details || String(playError);
          logger.ui.error('Failed to play movie', {
            item: item.name,
            error: errorMsg
          });
          this.showError(this.playbackFailureMessage(item));
        }
      }
      return;
    }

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
          await this.playVod(item, playOptions);
        } catch (playError) {
          logger.ui.error('Failed to play movie', {
            item: item.name,
            error: playError.message
          });
          this.showError(this.playbackFailureMessage(item));
        }
      } else {
        logger.ui.error('Failed to handle VOD item', {
          item: item.name,
          error: errorMsg
        });
        this.showError(`Couldn't load "${displayTitle(item) || item.name}"`);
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
    // Drill-down leaves the Home rows: stop lazy row loads.
    this.disconnectHomeObservers();
    if (!seasons || seasons.length === 0) {
      // Same teardown as renderContentRows: the replaced rows' Swipers must not linger.
      swiperManager.destroyAll();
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
    // G5: S1 first regardless of portal order.
    const seasonItems = sortSeasonsAscending(seasons).map((season) => toSeasonTile(season, series)).filter(Boolean);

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
      // Same teardown as renderContentRows: the replaced rows' Swipers must not linger.
      swiperManager.destroyAll();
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

    const episodeItems = sortEpisodesAscending(episodes).map((episode) => toEpisodeTile(episode, series)).filter(Boolean);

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
      // QA D-7: Continue Watching reads this record — never store a placeholder.
      const catalogSeries = this.resolvedItemForStorage(series);
      if (catalogSeries) {
        storageService.rememberPlaybackCatalog({
          ...catalogSeries,
          type: 'vod',
          kind: 'series'
        });
      }
      // Taste/history waits for two progressed episodes — not this click.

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
      this.setPlayerChromeTitle(this.episodePlayerTitle(series, season, episode));
      // TMDB episode name (fire-and-forget; re-sets the title when it lands).
      void this.refreshEpisodeChromeTitle(series, season, episode);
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
      if (error && (error.code === PLAYBACK_ERROR_CODES.LOAD_SUPERSEDED || error.code === 'LOAD_SUPERSEDED')) {
        return;
      }
      const errorMsg = error.message || error.details || String(error);
      logger.ui.error('Failed to play episode', {
        series: series.name,
        episode: episode.name,
        error: errorMsg
      });
      // Keep the overlay open so the video-player error stays visible;
      // the toast below is a supplement, not the only signal.
      this.showError(this.playbackFailureMessage(episode));
    } finally {
      this.positionPersistLocked = false;
    }
  }

  async playVod(movie, options) {
    options = options || {};
    if (this.isRemoteController) {
      await this.sendRemoteCommand('play-vod', movie);
      return true;
    }

    this.currentPlaybackCatalogItem = movie;
    this.clearEpisodePlayback();
    // QA D-7: Continue Watching reads this record — never store a placeholder.
    const catalogItem = this.resolvedItemForStorage(movie);
    if (catalogItem) storageService.rememberPlaybackCatalog(catalogItem);
    // Taste/history waits for 30% of duration — not this click.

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
      return true;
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
      if (options.startFromBeginning === true) {
        // Detail-modal "Play" on a finished title: start over, keep the record.
        this.pendingResumePosition = null;
      } else {
        this.restorePlaybackPosition();
      }

      logger.ui.info('VOD playback started', {
        movie: movie.name
      });
      return true;
    } catch (error) {
      if (error && (error.code === PLAYBACK_ERROR_CODES.LOAD_SUPERSEDED || error.code === 'LOAD_SUPERSEDED')) {
        return false;
      }
      const errorMsg = error.message || error.details || String(error);
      logger.ui.error('Failed to play VOD content', {
        movie: movie.name,
        error: errorMsg
      });
      // B1 direct-play path handles its own fallback + error UI. Either way
      // the overlay stays open so the video-player error remains visible.
      if (options.throwOnFailure === true) {
        throw error;
      }
      this.showError(this.playbackFailureMessage(movie));
      return false;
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

  setRemoteStatus(message) {
    if (this.elements.statusText) {
      this.elements.statusText.textContent = message;
    }
  }

  startRemoteReceiver() {
    if (this.remoteReceiverActive) return;

    this.remoteReceiverActive = true;
    this.remotePollFailCount = 0;

    const applyPollDecision = (status) => {
      const decision = nextRemotePollDecision(status, this.remotePollFailCount);
      this.remotePollFailCount = decision.failCount;
      if (decision.stop) {
        this.remoteReceiverActive = false;
        logger.ui.warn('Remote receiver stopped; /api/remote/events unavailable', {
          status
        });
      }
      return decision;
    };

    const primeReceiver = async () => {
      try {
        const response = await fetch('/api/remote/events?after=999999999');
        const decision = applyPollDecision(response.status);
        if (response.ok) {
          const data = await response.json();
          if (Number.isFinite(Number(data.latestSeq))) {
            this.remoteLastSeq = Number(data.latestSeq);
          }
        }
        return decision;
      } catch (error) {
        logger.ui.warn('Remote receiver prime failed', { error: error.message });
        return applyPollDecision(0);
      }
    };

    const poll = async () => {
      if (!this.remoteReceiverActive) return;

      let delayMs = 900;
      try {
        const response = await fetch(`/api/remote/events?after=${this.remoteLastSeq}`);
        const decision = applyPollDecision(response.status);
        delayMs = decision.delayMs;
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
        const decision = applyPollDecision(0);
        delayMs = decision.delayMs;
        if (this.remotePollFailCount <= 1) {
          logger.ui.warn('Remote receiver poll failed', { error: error.message });
        }
      } finally {
        if (this.remoteReceiverActive) {
          setTimeout(poll, delayMs);
        }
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
        await this.toggleVideoFullscreen();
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
    const overlay = this.elements.videoOverlay;
    const video = this.elements.videoPlayerOverlay;
    const target = overlay || video;
    try {
      if (target && typeof target.requestFullscreen === 'function') {
        await target.requestFullscreen();
      } else if (target && typeof target.webkitRequestFullscreen === 'function') {
        target.webkitRequestFullscreen();
      } else if (video && typeof video.webkitEnterFullscreen === 'function') {
        video.webkitEnterFullscreen();
      } else {
        throw new Error('Fullscreen API unavailable');
      }
      this.remoteFullscreenFallbackActive = false;
    } catch (error) {
      logger.ui.warn('Native fullscreen failed, using overlay fullscreen fallback', { error: error.message });
      this.remoteFullscreenFallbackActive = true;
      overlay?.classList.add('remote-fullscreen-fallback');
      if (overlay) {
        overlay.style.position = 'fixed';
        overlay.style.inset = '0';
        overlay.style.zIndex = '9998';
        overlay.style.background = '#000';
      }
      if (video) {
        video.style.width = '100vw';
        video.style.height = '100vh';
        video.style.objectFit = 'contain';
      }
    } finally {
      this.syncFullscreenButton();
      this.reportPlaybackStatus();
    }
  }

  async exitRemoteFullscreen() {
    if (this.isVideoFullscreen()) {
      this.ignoreEscapeCloseUntil = Date.now() + 800;
    }

    const video = this.elements.videoPlayerOverlay;
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen();
      } else if (document.webkitFullscreenElement && document.webkitExitFullscreen) {
        document.webkitExitFullscreen();
      } else if (video && typeof video.webkitExitFullscreen === 'function' && video.webkitDisplayingFullscreen) {
        video.webkitExitFullscreen();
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
    this.syncFullscreenButton();
    this.reportPlaybackStatus();
  }

  isVideoFullscreen() {
    const video = this.elements.videoPlayerOverlay;
    return Boolean(
      document.fullscreenElement ||
      document.webkitFullscreenElement ||
      video?.webkitDisplayingFullscreen ||
      this.remoteFullscreenFallbackActive
    );
  }

  handleFullscreenChange() {
    if (!this.isVideoFullscreen()) {
      this.ignoreEscapeCloseUntil = Date.now() + 800;
      this.remoteFullscreenFallbackActive = false;
    }
    this.syncFullscreenButton();
    this.reportPlaybackStatus();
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
    // G9: TVs / ?tvdebug=1 only — never from an ordinary desktop browser.
    if (!CONFIG.FEATURES.ENABLE_TV_DEBUG_LOG) return;
    if (!this.isTvReceiver || this.tvDebugUnavailable) return;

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
    }).then((response) => {
      if (response && (response.status === 404 || response.status === 405 || response.status === 501)) {
        this.tvDebugUnavailable = true;
      }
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
  /** Netflix: every tab change starts at the top of the page (before painting). */
  scrollToTop() {
    try {
      window.scrollTo({ top: 0, left: 0 });
    } catch (error) {
      // Chrome 56 (TVIP legacy) requires the two-argument form.
      window.scrollTo(0, 0);
    }
  }

  /**
   * F2: scroll restoration per tab. The position is remembered when leaving
   * a rows view and restored when that tab is re-entered; anything else
   * (first visit, See all grid, drill-down) starts at the top.
   */
  rememberTabScroll() {
    if (this.currentTab === 'vod') {
      if (this.vodBrowseLayout !== 'rows' || DRILL_DOWN_VIEW_MODES.has(vodState.getViewMode())) return;
    }
    const key = this.currentRouteTab();
    this.tabScrollPositions.set(key, Math.max(0, Number(window.scrollY || window.pageYOffset || 0)));
  }

  /** Saved offset for `tab` (consumed), or null when the tab starts at the top. */
  takeTabScroll(tab) {
    if (!this.tabScrollPositions.has(tab)) return null;
    const saved = this.tabScrollPositions.get(tab);
    this.tabScrollPositions.delete(tab);
    return Number.isFinite(saved) && saved > 0 ? saved : null;
  }

  /** Apply a pending restore once the rows for the tab are on screen. */
  applyPendingScrollRestore() {
    const target = this.pendingScrollRestore;
    if (target == null) return;
    this.pendingScrollRestore = null;
    const scroll = () => window.scrollTo(0, target);
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(scroll);
    } else {
      scroll();
    }
  }

  handleTabSwitch(tab) {
    logger.ui.info('Tab switched', { tab });

    this.rememberTabScroll();
    this.pendingScrollRestore = null;
    this.currentTab = tab;
    const routeTab = tab === 'live' ? 'live' : this.currentRouteTab();
    const savedScroll = this.takeTabScroll(routeTab);
    if (savedScroll == null) {
      this.scrollToTop();
    } else {
      this.pendingScrollRestore = savedScroll;
    }

    this.elements.tabButtons.forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });

    // B8/F2: top-nav underline follows the tab — Live TV is a top tab now;
    // switching back to VOD restores the browse filter highlight.
    if (tab === 'live') {
      this.syncTopNavActive('live');
    } else if (tab === 'vod') {
      this.syncTopNavActive(this.currentBrowseFilter || 'all');
    }

    if (tab === 'vod') {
      this.disconnectLiveLoadMore();
      this.loadVodHomeRows(this.currentBrowseFilter || 'all')
        .then(() => this.applyPendingScrollRestore())
        .catch((error) => {
          logger.ui.error('Failed to reload VOD home', { error: error.message });
        });
    } else if (tab === 'live') {
      // Leaving the VOD rows: stop lazy row loads and hide the VOD hero (G2).
      this.homeLoadId += 1;
      this.disconnectHomeObservers();
      this.setHeroVisible(false);
      if (this.elements.contentRows) {
        this.elements.contentRows.style.display = '';
      }
      this.enterLiveTab()
        .then(() => this.applyPendingScrollRestore())
        .catch((error) => {
          logger.ui.error('Failed to load live channels', { error: error.message });
          this.setStatusText('Failed to load Live TV');
        });
    }
  }

  /**
   * G8: pages already in memory are reused (no re-paging from page 1 on every
   * visit); a stale cache only refreshes page 1 in the background. Cold entry
   * loads page 1, then the sentinel auto-loads the rest.
   */
  async enterLiveTab() {
    const loaded = store.getState().channels || [];
    const cached = storageService.getCachedChannels();
    const cacheStale = Boolean(cached && cached.isStale);
    if (loaded.length === 0) {
      this.setStatusText('Loading...');
    }
    const entry = await enterLiveTab({ channelState, channels: loaded, cacheStale });
    if (this.currentTab !== 'live') return entry;
    // Full paint of the rows for this tab entry; later pages append.
    this.renderLiveChannelRows();
    return entry;
  }

  setStatusText(text) {
    if (this.elements.statusText) {
      this.elements.statusText.textContent = text == null ? '' : String(text);
    }
  }

  /** G7: grid header copy, e.g. `Showing 14 of 941`. */
  formatGridStatus(shown, total) {
    const shownCount = Number(shown) || 0;
    const totalCount = Math.max(shownCount, Number(total) || 0);
    return `Showing ${shownCount.toLocaleString()} of ${totalCount.toLocaleString()}`;
  }

  /**
   * G8: full paint of Live TV — sidebar list, genre rows (one Swiper each)
   * and the paging sentinel. Called once per tab entry; pages then go through
   * syncLiveChannelRows() which appends only what is new.
   */
  renderLiveChannelRows() {
    const container = this.elements.contentRows;
    if (!container) return;
    const channels = store.getState().channels || [];

    this.disconnectLiveLoadMore();
    swiperManager.destroyAll();
    container.innerHTML = '';
    this.currentContentGroups = {};
    this.liveRenderedIds = new Set();
    if (this.elements.channelList) {
      this.elements.channelList.innerHTML = '';
    }

    this.syncLiveChannelRows();
    this.syncLiveLoadMoreSentinel();
    this.updateLiveStatusText();
    this.observeLiveLoadMore();
  }

  /**
   * G8: append the channels that are not on screen yet — new slides into the
   * existing genre rows (swiper.update), a new row only for a new genre, and
   * the matching sidebar entries. Existing row elements are never rebuilt.
   */
  syncLiveChannelRows() {
    const container = this.elements.contentRows;
    if (!container) return false;
    const channels = store.getState().channels || [];
    const categories = store.getState().categories || [];
    const existingRowIds = new Set(
      Array.from(container.querySelectorAll(':scope > .content-row[data-row-type="live"]'))
        .map((row) => String(row.dataset.rowId))
    );

    const plan = planLiveRowsAppend({ channels, categories, renderedIds: this.liveRenderedIds, existingRowIds });
    if (!plan.changed) return false;

    const newChannels = channels.filter((ch) => ch && !this.liveRenderedIds.has(String(ch.id)));
    this.liveRenderedIds = plan.renderedIds;
    const groups = this.currentContentGroups && !Array.isArray(this.currentContentGroups)
      ? this.currentContentGroups
      : {};

    const footer = container.querySelector(':scope > .content-grid-footer');
    applyLiveRowsPlan(plan, {
      appendSlides: (rowId, items) => {
        const row = container.querySelector(`:scope > .content-row[data-row-type="live"][data-row-id="${rowId}"]`);
        const wrapper = row && row.querySelector('.swiper-wrapper');
        if (!wrapper) return;
        const group = groups[rowId] || { id: rowId, items: [] };
        group.items = [...(group.items || []), ...items];
        groups[rowId] = group;
        wrapper.insertAdjacentHTML('beforeend', this.rowSlidesHtml(group, 'live', items));
        swiperManager.updateSwiper(row);
      },
      createRow: (rowGroup) => {
        const group = { id: rowGroup.id, title: rowGroup.title, items: [...rowGroup.items] };
        groups[group.id] = group;
        const template = document.createElement('template');
        template.innerHTML = this.contentRowHtml(group, 'live').trim();
        const row = template.content.firstElementChild;
        if (!row) return;
        if (footer && footer.parentNode === container) {
          container.insertBefore(row, footer);
        } else {
          container.appendChild(row);
        }
        swiperManager.initializeSwiper(row);
      }
    });
    this.currentContentGroups = groups;

    this.appendChannelListItems(newChannels);
    return true;
  }

  /** The sentinel exists while has_more; it is created once and removed at the end. */
  syncLiveLoadMoreSentinel() {
    const container = this.elements.contentRows;
    if (!container) return;
    const pagination = channelState.getPaginationState();
    let footer = container.querySelector(':scope > .content-grid-footer');
    if (!pagination.hasMore) {
      if (footer) footer.remove();
      return;
    }
    if (footer) {
      const existing = footer.querySelector('#live-load-more-sentinel');
      if (existing) {
        existing.disabled = false;
        existing.textContent = 'Load more channels';
      }
      return;
    }
    const sentinel = document.createElement('button');
    sentinel.type = 'button';
    sentinel.id = 'live-load-more-sentinel';
    sentinel.className = 'load-more-btn live-load-more-sentinel';
    sentinel.textContent = 'Load more channels';
    sentinel.setAttribute('aria-label', 'Load more channels');
    sentinel.addEventListener('click', () => {
      void this.loadMoreLiveChannels();
    });
    footer = document.createElement('div');
    footer.className = 'content-grid-footer';
    footer.appendChild(sentinel);
    container.appendChild(footer);
  }

  updateLiveStatusText() {
    const channels = store.getState().channels || [];
    const pagination = channelState.getPaginationState();
    const total = Number(pagination.totalItems) || channels.length;
    this.setStatusText(`${total.toLocaleString()} channels`);
  }

  observeLiveLoadMore() {
    this.disconnectLiveLoadMore();
    const sentinel = qs('#live-load-more-sentinel');
    if (!sentinel) return;
    if (!('IntersectionObserver' in window)) return; // button click still works

    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        void this.loadMoreLiveChannels();
      }
    }, { rootMargin: '100% 0px', threshold: 0 });
    observer.observe(sentinel);
    this.liveLoadMoreObserver = observer;
  }

  disconnectLiveLoadMore() {
    if (this.liveLoadMoreObserver) {
      this.liveLoadMoreObserver.disconnect();
      this.liveLoadMoreObserver = null;
    }
    if (this.liveLoadMoreRetryTimer) {
      clearTimeout(this.liveLoadMoreRetryTimer);
      this.liveLoadMoreRetryTimer = null;
    }
  }

  scheduleLiveLoadMoreRetry() {
    if (this.liveLoadMoreRetryTimer) return;
    this.liveLoadMoreRetryTimer = setTimeout(() => {
      this.liveLoadMoreRetryTimer = null;
      void this.loadMoreLiveChannels();
    }, LIVE_LOAD_MORE_RETRY_MS);
  }

  async loadMoreLiveChannels() {
    if (this.currentTab !== 'live' || this.liveLoadMoreInFlight) return;
    const pagination = channelState.getPaginationState();
    if (!pagination.hasMore) return;
    if (pagination.loading) {
      // A page-1 background refresh is running; try again shortly.
      this.scheduleLiveLoadMoreRetry();
      return;
    }

    this.liveLoadMoreInFlight = true;
    const sentinel = qs('#live-load-more-sentinel');
    if (sentinel) {
      sentinel.disabled = true;
      sentinel.textContent = 'Loading more channels...';
    }
    try {
      const result = await channelState.loadMore();
      if (this.currentTab !== 'live') return;
      if (!result) {
        this.scheduleLiveLoadMoreRetry();
        return;
      }
      // New channels append into their genre rows; the sentinel stays until
      // has_more turns false.
      this.syncLiveChannelRows();
      this.syncLiveLoadMoreSentinel();
      this.updateLiveStatusText();
      // Re-observe so a sentinel that is still on screen loads the next page.
      this.observeLiveLoadMore();
    } catch (error) {
      logger.ui.error('Failed to load more channels', { error: error.message });
      if (sentinel) {
        sentinel.disabled = false;
        sentinel.textContent = 'Load more channels';
      }
    } finally {
      this.liveLoadMoreInFlight = false;
    }
  }

  handleCategoryTab(category) {
    logger.ui.info('Category tab clicked', { category });
    // Leaving the current view: remember where it was scrolled to.
    this.rememberTabScroll();
    this.pendingScrollRestore = null;
    this.currentBrowseFilter = category || 'all';
    if (typeof vodState.goBackToMovies === 'function') {
      vodState.goBackToMovies();
    } else if (typeof vodState.setViewMode === 'function') {
      vodState.setViewMode('categories');
    }
    this.syncTopNavActive(this.currentBrowseFilter);

    if (this.currentTab !== 'vod') {
      this.currentTab = 'vod';
      this.elements.tabButtons.forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.tab === 'vod');
      });
    }

    // A tab visited before resumes at its saved offset (also See all → back);
    // otherwise Netflix starts every tab at the top.
    const savedScroll = this.takeTabScroll(this.currentRouteTab());
    if (savedScroll == null) {
      this.scrollToTop();
    } else {
      this.pendingScrollRestore = savedScroll;
    }
    this.loadVodHomeRows(this.currentBrowseFilter)
      .then(() => this.applyPendingScrollRestore())
      .catch((error) => {
        logger.ui.error('Failed to load browse tab', {
          category,
          error: error.message
        });
        this.showError('Failed to load catalog');
      });
  }

  isSeriesCategory(item) {
    return classifyVodCategory(item?.category_name || item?.category_title || '') === 'series';
  }

  /**
   * F1: is this title probably a series? Category (`ENGLISH | SERIES`),
   * explicit portal flag / rec `kind`, or a remembered `/seasons` probe.
   * Drives the detail modal's eager seasons load.
   */
  isSeriesHint(item) {
    if (!item) return false;
    if (item.id != null && vodState.isKnownSeries(item.id)) return true;
    if (item.id != null && vodState.isKnownMovie(item.id)) return false;
    if (isSeriesFlag(item.is_series)) return true;
    if (String(item.kind || '').toLowerCase() === 'series') return true;
    return this.isSeriesCategory(item);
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

    const fromGrid = (this.lastPaintedGridMovies || []).find((movie) => String(movie.id) === String(id));
    if (fromGrid) return fromGrid;

    if (this.currentContentGroups) {
      const allMovies = Object.values(this.currentContentGroups).flatMap((group) => group.items || []);
      return allMovies.find((movie) => String(movie.id) === String(id)) || null;
    }

    return null;
  }

  recordWatchHistory(item, type = 'vod', extra) {
    extra = extra || {};
    if (!CONFIG.FEATURES.ENABLE_WATCH_HISTORY || !item || !item.id) return;
    const kind = extra.kind || (this.isSeriesCategory(item) ? 'series' : 'movie');
    storageService.addToWatchHistory({
      id: item.id,
      type,
      kind,
      name: item.name,
      screenshot_uri: item.screenshot_uri,
      logo: item.logo,
      description: item.description,
      overview: item.overview,
      year: item.year,
      category_name: item.category_name,
      tv_genre_id: item.tv_genre_id,
      director: item.director,
      actors: item.actors,
      watched: true,
      tasteEligible: true,
      source: extra.source || 'progress',
      progressedEpisodes: extra.progressedEpisodes,
      position: extra.position,
      duration: extra.duration
    });
  }

  pruneWatchHistoryOnStart() {
    const result = storageService.pruneWatchHistoryToThresholds();
    if (result.removedIds && result.removedIds.length > 0) {
      apiService.removeWatchEvents(result.removedIds).catch((error) => {
        logger.warn('Failed to sync pruned watch events', { error: error.message });
      });
    }
  }

  shouldShowWatchedBadge(type) {
    if (type !== 'vod') return false;
    const mode = vodState.getViewMode();
    return mode !== 'seasons' && mode !== 'episodes';
  }

  renderWatchedBadge(item) {
    const model = watchedBadgeModel(this.isTitleWatched(item));
    return `<button type="button" class="${model.className}" data-watched-toggle="1" aria-pressed="${model.pressed}" aria-label="${this.escapeHtml(model.title)}" title="${this.escapeHtml(model.title)}"><span class="watched-badge-icon" aria-hidden="true">✓</span></button>`;
  }

  isTitleWatched(item) {
    if (!item || item.id == null) return false;
    return computeTitleWatched({
      item,
      override: storageService.getWatchedOverride(item.id),
      inHistory: storageService.getWatchHistory().some((row) => String(row.id) === String(item.id)),
      moviePosition: storageService.getPlaybackPosition(item.id, item.type || 'vod'),
      episodePositions: storageService.getEpisodeProgressList(item.id)
    });
  }

  toggleWatched(item, type = 'vod', options) {
    if (!item || item.id == null) return false;
    const toast = !options || options.toast !== false;
    let watched;
    if (this.isTitleWatched(item)) {
      storageService.removeFromWatchHistory(item.id);
      storageService.setWatchedOverride(item.id, 'unwatched');
      apiService.removeWatchEvents([item.id]).catch((error) => {
        logger.warn('Failed to remove watch event', { error: error.message });
      });
      watched = false;
    } else {
      // QA D-7: the history row carries the name — never a placeholder's.
      const stored = this.resolvedItemForStorage(item);
      if (!stored) {
        logger.ui.warn('Watched toggle skipped: title not resolved yet', { id: item.id });
        if (toast) showToast('Title details are still loading — try again in a moment', { type: 'error' });
        return false;
      }
      storageService.setWatchedOverride(stored.id, 'watched');
      this.recordWatchHistory(stored, type, {
        kind: this.isSeriesCategory(stored) ? 'series' : 'movie',
        source: 'manual'
      });
      watched = true;
    }
    this.refreshWatchedBadges();
    if (toast) {
      showToast(watched ? 'Marked as watched' : 'Marked as unwatched', { type: 'success' });
      // Toggled from a tile while the sheet is open → keep its ✓ in sync.
      if (this.detailModal && this.detailModal.isOpen()) this.detailModal.refreshListState();
    }
    return watched;
  }

  refreshWatchedBadges() {
    qsa('.watched-badge').forEach((btn) => {
      const host = btn.closest('[data-id]');
      if (!host) return;
      const item = this.findRenderedItem(host.dataset.id, 'vod') || { id: host.dataset.id, type: 'vod' };
      const model = watchedBadgeModel(this.isTitleWatched(item));
      btn.className = model.className;
      btn.setAttribute('aria-pressed', model.pressed);
      btn.setAttribute('aria-label', model.title);
      btn.title = model.title;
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
      // QA D-7: only a resolved record (with a real name) is remembered.
      const catalogItem = this.resolvedItemForStorage(this.currentPlaybackCatalogItem);
      if (catalogItem) storageService.rememberPlaybackCatalog(catalogItem);
    }
    if (item.type === 'episode' && this.currentPlaybackSeries) {
      const season = this.currentPlaybackSeason;
      const episode = this.currentPlaybackEpisode;
      storageService.setEpisodeProgress(
        this.currentPlaybackSeries.id,
        item.id,
        position,
        duration,
        {
          season_number: season ? season.season_number : null,
          episode_number: episode ? (episode.number ?? episode.episode_id) : null
        }
      );
    }
    this.maybePromoteWatchHistory();
  }

  maybePromoteWatchHistory() {
    if (!CONFIG.FEATURES.ENABLE_WATCH_HISTORY) return;
    const catalog = this.currentPlaybackCatalogItem;
    if (!catalog || catalog.id == null) return;
    if (storageService.getWatchedOverride(catalog.id) === 'unwatched') return;

    const episodePositions = storageService.getEpisodeProgressList(catalog.id);
    const asSeries = this.isSeriesCategory(catalog)
      || this.currentPlaybackItem?.type === 'episode'
      || episodePositions.length > 0;

    if (asSeries) {
      if (!isSeriesWatched(episodePositions)) return;
      this.recordWatchHistory(catalog, 'vod', {
        kind: 'series',
        source: 'progress',
        progressedEpisodes: countProgressedEpisodes(episodePositions)
      });
      this.refreshWatchedBadges();
      return;
    }

    const moviePos = storageService.getPlaybackPosition(catalog.id, 'vod');
    if (!isMovieWatched(moviePos)) return;
    this.recordWatchHistory(catalog, 'vod', {
      kind: 'movie',
      source: 'progress',
      position: moviePos.position,
      duration: moviePos.duration
    });
    this.refreshWatchedBadges();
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

  /**
   * Add / remove a title from My List. Adds go through
   * `resolvedItemForStorage` (QA D-7: never persist a placeholder); removals
   * offer an Undo toast that puts the exact stored entry back (QA D-6).
   * @returns {boolean} true when the title is in the list afterwards
   */
  toggleMyList(item, type, options) {
    if (!item) return false;
    const toast = !options || options.toast !== false;
    let added = false;
    if (this.isInMyList(item, type)) {
      const previous = (storageService.getMyList() || []).find(
        (entry) => entry && entry.id === item.id && entry.type === type
      );
      storageService.removeFromMyList(item.id, type);
      added = false;
      // The modal shows its own toast (toast: false) — showDetailModalToast
      // decorates it with this Undo; the tile path shows the toast right here.
      this.lastMyListRemoval = toast ? null : (previous || null);
      this.refreshMyListAfterToggle();
      if (toast) {
        showToast('Removed from My List', {
          type: 'success',
          action: this.myListUndoAction(previous)
        });
        if (this.detailModal && this.detailModal.isOpen()) this.detailModal.refreshListState();
      }
      return added;
    }

    const stored = this.resolvedItemForStorage(item);
    if (!stored) {
      logger.ui.warn('My List add skipped: title not resolved yet', { id: item.id });
      if (toast) showToast('Title details are still loading — try again in a moment', { type: 'error' });
      return false;
    }
    storageService.addToMyList({
      id: stored.id,
      type,
      name: stored.name,
      screenshot_uri: stored.screenshot_uri,
      logo: stored.logo,
      description: stored.description,
      overview: stored.overview,
      year: stored.year,
      category_name: stored.category_name,
      tv_genre_id: stored.tv_genre_id,
      director: stored.director,
      actors: stored.actors
    });
    added = true;
    this.refreshMyListAfterToggle();
    if (toast) {
      showToast('Added to My List', { type: 'success' });
      // Toggled from a tile while the sheet is open → keep its + / ✓ in sync.
      if (this.detailModal && this.detailModal.isOpen()) this.detailModal.refreshListState();
    }
    return added;
  }

  /**
   * QA D-6: toast action that puts a just-removed My List entry back exactly
   * as it was stored (same fields, re-stamped timestamp) and repaints the
   * My List row / tab and the sheet's + button.
   * @param {object|null|undefined} previous the stored entry before removal
   * @returns {{ label: string, onClick: () => void }|null}
   */
  myListUndoAction(previous) {
    if (!previous || previous.id == null) return null;
    return {
      label: 'Undo',
      onClick: () => {
        storageService.addToMyList(previous);
        this.lastMyListRemoval = null;
        this.refreshMyListAfterToggle();
        if (this.detailModal && this.detailModal.isOpen()) this.detailModal.refreshListState();
      }
    };
  }

  /**
   * Toasts requested by the detail modal. The modal owns the wording; the
   * app adds the Undo action to "Removed from My List" (QA D-6) using the
   * entry `toggleMyList` just removed.
   * @param {string} message
   * @param {object} [options] showToast options from the modal
   */
  showDetailModalToast(message, options) {
    if (message === 'Removed from My List' && this.lastMyListRemoval) {
      const action = this.myListUndoAction(this.lastMyListRemoval);
      this.lastMyListRemoval = null;
      return showToast(message, { ...(options || {}), action });
    }
    return showToast(message, options);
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
    this.setHeroVisible(!view.hideHero);
    if (!view.items || view.items.length === 0) {
      // Netflix: an empty list is just the message — no stale hero above it.
      this.currentContentGroups = {};
      swiperManager.destroyAll();
      if (this.elements.contentRows) {
        this.elements.contentRows.innerHTML = `
          <div class="content-section">
            <div class="empty-state my-list-empty">
              <p>Your list is empty. Add titles with + to find them here.</p>
              <button type="button" class="my-list-empty-cta" aria-label="Browse Home">Browse Home</button>
            </div>
          </div>`;
        // QA D-6: CTA → Home tab (URL first, then the view — same as the nav tabs).
        this.elements.contentRows.querySelector('.my-list-empty-cta')?.addEventListener('click', () => {
          this.router?.setTab('home');
          this.handleCategoryTab('all');
        });
      }
      this.hoverCard?.attach(this.elements.contentRows);
      return;
    }
    const cards = view.items.map((item) => this.contentCardHtml(item, 'vod')).join('');
    this.currentContentGroups = view.groups;
    this.lastPaintedGridMovies = view.items;
    swiperManager.destroyAll();
    if (this.elements.contentRows) {
      this.elements.contentRows.innerHTML = `
        <div class="content-grid my-list-grid">
          <div class="content-grid-header"><div class="content-grid-title">My List</div></div>
          <div class="content-grid-items">${cards}</div>
        </div>`;
      qsa('.content-card[data-id]').forEach(card => {
        card.addEventListener('click', async (event) => {
          const resolveItem = () => view.items.find((row) => String(row.id) === String(card.dataset.id))
            || this.findRenderedItem(card.dataset.id, 'vod');
          await this.handleContentCardClick(event, card, 'vod', resolveItem);
        });
      });
    }
    this.hoverCard?.attach(this.elements.contentRows);
  }

  applyMyListHomeRow(view) {
    const model = this.homeRows;
    if (model && model.loadId === this.homeLoadId) {
      // G1: patch the My List row in place; other rows are untouched.
      if (view.row) {
        model.groups['my-list'] = view.row;
      } else {
        delete model.groups['my-list'];
      }
      this.syncHomeRows();
      return;
    }
    const groups = this.currentContentGroups;
    if (!groups) return;
    const list = Array.isArray(groups) ? [...groups] : Object.values(groups);
    const without = list.filter((group) => group && group.id !== 'my-list');
    const next = view.row ? orderVodHomeGroups([view.row, ...without]) : without;
    this.renderContentRows(next, 'vod');
    setTimeout(() => swiperManager.initializeSwipers(), 100);
  }

  /**
   * Full portal record for a slim item (rec rows, `similar[]`, playback
   * catalog snapshots) from the in-memory / localStorage VOD caches — no
   * portal call. The clicked item's own fields win.
   */
  hydrateVodItem(item) {
    if (!item || item.id == null || item.id === '') return item;
    const cached = vodState.findCachedMovieById(item.id)
      || storageService.findCachedVodMovieById(item.id);
    return cached ? hydrateTitleItem(item, cached) : item;
  }

  /**
   * QA D-7: the record to persist for `item` in My List / watched history /
   * the playback catalog. A complete item is returned as is. A placeholder
   * (empty or "Loading…" name, or the `__unresolved` deep-link flag) is
   * resolved through the same chain `openTitleById` uses — on-screen record,
   * in-memory / localStorage VOD caches, My List — with the cached fields
   * filling the gaps. Returns null when nothing usable exists: callers must
   * then skip the write, so a placeholder never reaches localStorage.
   * @param {object|null|undefined} item
   * @returns {object|null}
   */
  resolvedItemForStorage(item) {
    if (!item || item.id == null || item.id === '') return null;
    const name = String(item.name == null ? '' : item.name).trim();
    const placeholder = !name || name === 'Loading…' || item.__unresolved === true;
    if (!placeholder) return item;

    const key = String(item.id);
    const cached = this.resolveVodItem(key)
      || vodState.findCachedMovieById(key)
      || storageService.findCachedVodMovieById(key)
      || (storageService.getMyList() || []).find((entry) => entry && String(entry.id) === key)
      || null;
    const cachedName = cached ? String(cached.name == null ? '' : cached.name).trim() : '';
    if (!cachedName || cachedName === 'Loading…') return null;

    // Cached fields fill the gaps, but the item's empty name must not win.
    const { name: _emptyName, __unresolved: _flag, ...rest } = item;
    return hydrateTitleItem(rest, cached);
  }

  /**
   * More Info / tile click / search result → Netflix-style detail modal.
   * Kept under its historical name so every existing call site works. Live
   * channels have no sheet: they play directly.
   */
  openDetailOverlay(item, type = 'vod') {
    if (!item) return;
    this.hoverCard?.hide();
    if (type === 'live') {
      this.playChannel(item);
      return;
    }
    if (!this.detailModal) {
      // Modal root missing (e.g. remote page) — fall back to direct play.
      void this.handleVodItemClick(item);
      return;
    }
    const full = this.hydrateVodItem(item);
    logger.ui.info('Opening detail modal', { id: full.id, name: full.name });
    // URL: `?title=<id>` so Back closes the sheet (no echo from the router).
    this.router?.openTitle(full.id);
    // `auto`: the modal loads seasons eagerly on our hint, else when TMDB says series.
    this.detailModal.open(full, { type: 'vod', kind: 'auto' });
  }

  closeDetailOverlay() {
    if (this.detailModal) this.detailModal.close();
  }

  /**
   * F2 router hook: open any title by record (`similar[]` tiles, deep links).
   * `similar` tiles carry `category_title` and a raw portal `screenshot_uri`;
   * the modal proxies the poster itself.
   */
  openTitle(item) {
    if (!item || item.id == null || item.id === '') return;
    const normalised = {
      ...item,
      type: 'vod',
      category_name: item.category_name || item.category_title || ''
    };
    this.openDetailOverlay(normalised, 'vod');
  }

  /**
   * Modal closed (✕ / backdrop / Esc / programmatic). Pops the `?title=`
   * entry — except when the sheet is closing to start playback, where the
   * URL keeps the title so Back from the player returns to the sheet.
   */
  handleDetailModalClosed() {
    if (!this.detailClosingForPlayback) {
      this.router?.closeTitle();
    }
    // The module drops body.dm-open itself; only clear our own inline lock
    // when no other overlay still needs it.
    this.restoreBodyScrollLock();
  }

  /**
   * Leaving a seasons/episodes drill-down for another title's playback: the
   * drill-down DOM would no longer match state, so reset to the rows view
   * (closeVideoOverlay → refreshVodHomeAfterPlayback repaints Home).
   */
  resetDrillDownForPlayback(seriesId) {
    if (!DRILL_DOWN_VIEW_MODES.has(vodState.getViewMode())) return;
    const current = vodState.getCurrentSeries();
    if (current && seriesId != null && String(current.id) === String(seriesId)) return;
    vodState.goBackToMovies();
  }

  /** Modal ▶ on a movie (or a series whose seasons never loaded). */
  playVodFromDetail(item, { resume = true } = {}) {
    if (!item) return;
    // Close the sheet for playback without dropping `?title=` from the URL
    // (Back from the player returns to the sheet).
    this.detailClosingForPlayback = true;
    this.detailModal?.close();
    this.detailClosingForPlayback = false;
    this.resetDrillDownForPlayback(null);
    // "Play" on a finished title starts over; "Resume" keeps the saved position.
    void this.handleVodItemClick(item, { startFromBeginning: !resume });
  }

  /**
   * Modal ▶ / episode row. Sets exactly what `playEpisode`,
   * `rememberEpisodePlayback` and `resolveNextEpisodeTarget` read — current
   * series + season, `vodSeasons` and the season episode cache — so Next
   * episode works without the seasons/episodes drill-down.
   */
  async playEpisodeFromDetail(series, season, episode, { resume = false } = {}) {
    if (!series || !season || !episode) return;
    // Close the sheet for playback without dropping `?title=` from the URL
    // (Back from the player returns to the sheet).
    this.detailClosingForPlayback = true;
    this.detailModal?.close();
    this.detailClosingForPlayback = false;
    this.resetDrillDownForPlayback(series.id);

    const seasons = this.detailSeasonsBySeries[String(series.id)]
      || store.getState().vodSeasons
      || [];
    const episodes = this.getCachedSeasonEpisodes(season);
    if (Array.isArray(episodes) && episodes.length) {
      this.cacheSeasonEpisodes(season.id, episodes);
    }
    vodState.setSeriesContext(series, season, { seasons, episodes });

    await this.playEpisode(series, season, episode, { startFromBeginning: !resume });
  }

  applyRefreshedVodCategory(category, movies, loadId, sortby = 'added') {
    if (!category || !Array.isArray(movies) || movies.length === 0) return;
    if (this.currentTab !== 'vod') return;

    const viewMode = vodState.getViewMode();
    if (viewMode === 'seasons' || viewMode === 'episodes') return;

    if (this.vodBrowseLayout === 'grid') {
      if (resolveVodSortby(sortby) !== resolveVodSortby(vodState.getSortby())) return;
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
      this.setStatusText(this.formatGridStatus(movies.length, paginationState.totalItems));
      this.updateHeroBanner(movies[0], 'vod');
      this.lastPaintedGridMovies = movies;
      this.renderContentGrid(category, movies, 'vod');
      this.elements.contentRows?.classList.add('catalog-ready');
      return;
    }

    if (loadId != null && loadId !== this.homeLoadId) return;

    // Stale-while-revalidate patch: update the model now, paint once when the
    // refresh burst settles (finishVodHomeRefresh).
    const model = this.homeRows;
    if (model && model.loadId === this.homeLoadId && model.groups[category.id]) {
      model.groups[category.id] = { ...model.groups[category.id], items: movies, pending: false };
    }
    this.currentContentGroups = patchVodHomeGroups(this.currentContentGroups, category.id, movies);
  }

  finishVodHomeRefresh(loadId) {
    if (loadId != null && loadId !== this.homeLoadId) return;
    if (this.currentTab !== 'vod') return;
    if (this.vodBrowseLayout === 'grid') return;
    // One paint after the refresh burst settles; rows still loading eagerly
    // will paint themselves when they land.
    if (this.homeRowsReadyLoadId !== loadId) return;

    const viewMode = vodState.getViewMode();
    if (viewMode === 'seasons' || viewMode === 'episodes') return;

    const model = this.homeRows;
    const next = model && model.loadId === loadId
      ? toVodGroupList(model.groups).filter((group) => group && !group.pending)
      : toVodGroupList(this.currentContentGroups);
    if (!shouldPaintVodRefresh({
      homeRowsReady: true,
      pendingRefreshCount: 0,
      prevGroups: this.lastPaintedVodGroups,
      nextGroups: next
    })) {
      return;
    }

    this.syncHomeRows();
  }

  hasPaintedHomeRows() {
    const container = this.elements.contentRows;
    return Boolean(container && container.querySelector('.content-row[data-home-row]'));
  }

  disconnectHomeObservers() {
    this.homeRowFlusher.cancel();
    if (this.homeLazyObserver) {
      this.homeLazyObserver.disconnect();
      this.homeLazyObserver = null;
    }
    if (this.homeFlushTimer) {
      clearTimeout(this.homeFlushTimer);
      this.homeFlushTimer = null;
    }
    // Lazy ratings observer from lazyLoadRatings(): its cards are about to be detached.
    if (this.ratingObserver) {
      this.ratingObserver.disconnect();
      this.ratingObserver = null;
    }
  }

  /** G1: clear the previous tab's rows immediately and paint skeleton rows. */
  paintHomeSkeleton() {
    const container = this.elements.contentRows;
    if (!container) return;
    this.currentContentGroups = {};
    this.lastPaintedVodGroups = [];
    swiperManager.destroyAll();
    if (!CONFIG.FEATURES.ENABLE_SKELETON_LOADERS) {
      container.innerHTML = '';
      return;
    }
    const titleSkeleton = '<span class="skeleton" style="display:inline-block; width:180px; height:1.1em; vertical-align:middle;"></span>';
    const row = `<div class="content-row is-skeleton" aria-hidden="true"><div class="content-row-title">${titleSkeleton}</div>${this.skeletonCardsHtml()}</div>`;
    container.innerHTML = row.repeat(HOME_SKELETON_ROW_COUNT);
  }

  homeCategoryGroup(category, items, pending = false) {
    return {
      id: category.id,
      title: formatCategoryRowTitle(category.title) || category.title,
      items: Array.isArray(items) ? items : [],
      pending: Boolean(pending),
      camRow: isCamCategory(category.title)
    };
  }

  /**
   * G1: fetch page 1 for one Home category and patch its row as soon as it
   * lands. Keeps the stale-while-revalidate hooks (onRefresh / onRefreshSettled).
   */
  async loadHomeCategory(category, loadId) {
    const model = this.homeRows;
    if (!model || model.loadId !== loadId) return null;
    model.lazyQueue.delete(String(category.id));
    try {
      const movies = await vodState.loadMoviesInCategory(category, 1, true, {
        preserveViewMode: true,
        sortby: 'added',
        onRefresh: (refreshedCategory, freshMovies) => {
          this.applyRefreshedVodCategory(refreshedCategory, freshMovies, loadId, 'added');
        },
        onRefreshSettled: () => {
          this.finishVodHomeRefresh(loadId);
        }
      });
      if (loadId !== this.homeLoadId || this.homeRows !== model) return null;
      if (movies && movies.length > 0) {
        model.groups[category.id] = this.homeCategoryGroup(category, movies);
      } else {
        delete model.groups[category.id];
      }
      this.requestHomeRowsSync(category.id);
      return movies || [];
    } catch (err) {
      logger.warn('Failed to load category movies', {
        category: category.title,
        error: err.message
      });
      if (loadId === this.homeLoadId && this.homeRows === model) {
        delete model.groups[category.id];
        this.requestHomeRowsSync(category.id);
      }
      return null;
    }
  }

  /** Frame-coalesced sync: paints this row on the next frame, not after the eager set. */
  requestHomeRowsSync(rowId) {
    this.homeRowFlusher.request(rowId);
  }

  loadLazyHomeRow(categoryId) {
    const model = this.homeRows;
    if (!model || model.loadId !== this.homeLoadId) return;
    const key = String(categoryId);
    if (!model.lazyQueue.has(key)) return;
    const category = model.categoriesById[key];
    if (!category) {
      model.lazyQueue.delete(key);
      return;
    }
    void this.loadHomeCategory(category, model.loadId);
  }

  /** G1: placeholder rows load when they come within ~1 viewport of the fold. */
  observeLazyHomeRows() {
    if (this.homeLazyObserver) {
      this.homeLazyObserver.disconnect();
      this.homeLazyObserver = null;
    }
    const model = this.homeRows;
    const container = this.elements.contentRows;
    if (!model || !container || model.loadId !== this.homeLoadId) return;
    if (model.lazyQueue.size === 0) return;

    const placeholders = Array.from(container.querySelectorAll('.content-row[data-home-row][data-row-pending="1"]'))
      .filter((row) => model.lazyQueue.has(String(row.dataset.rowId)));
    if (placeholders.length === 0) return;

    if (!('IntersectionObserver' in window)) {
      placeholders.forEach((row) => this.loadLazyHomeRow(row.dataset.rowId));
      return;
    }

    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        observer.unobserve(entry.target);
        this.loadLazyHomeRow(entry.target.dataset.rowId);
      });
    }, { rootMargin: '100% 0px', threshold: 0 });
    placeholders.forEach((row) => observer.observe(row));
    this.homeLazyObserver = observer;
  }

  scheduleHomeRowsFlush() {
    if (this.homeFlushTimer) return;
    this.homeFlushTimer = setTimeout(() => {
      this.homeFlushTimer = null;
      this.flushHomeRows();
    }, HOME_ROWS_FLUSH_DEBOUNCE_MS);
  }

  /** Post-paint work after a burst of row patches: ratings, badges, lazy observer. */
  flushHomeRows() {
    if (isStaleHomeLoad(this.homeRows, this.homeSyncContext())) return;
    this.hydrateCachedRatings();
    this.refreshWatchedBadges();
    this.observeLazyHomeRows();
  }

  homeSyncContext() {
    return {
      homeLoadId: this.homeLoadId,
      currentTab: this.currentTab,
      layout: this.vodBrowseLayout,
      viewMode: vodState.getViewMode()
    };
  }

  /** Home rows currently in the DOM, in order, as plan input. */
  readHomeRowsFromDom(container) {
    return Array.from(container.querySelectorAll(':scope > .content-row[data-home-row]')).map((row) => ({
      id: String(row.dataset.rowId),
      sig: row.dataset.rowSig || '',
      pending: row.dataset.rowPending === '1',
      el: row
    }));
  }

  /**
   * G1: reconcile the home-row model into #content-rows via planHomeRowSync.
   * Unchanged rows are not touched; patched rows get new slides and a Swiper
   * update (translate preserved); inserted/replaced rows get their own Swiper;
   * removed rows destroy only theirs. No destroyAll during a flush.
   */
  syncHomeRows() {
    const model = this.homeRows;
    const container = this.elements.contentRows;
    if (!container || isStaleHomeLoad(model, this.homeSyncContext())) return;

    const ordered = visibleHomeGroups(model);
    const groupsById = {};
    ordered.forEach((group) => { groupsById[group.id] = group; });
    this.currentContentGroups = groupsById;

    // Hero: the first row to land sets it for this load (cold tab switch shows
    // the new tab's content as soon as anything is on screen); later rows,
    // even earlier-ordered ones, do not flip it again.
    if (this.heroHomeLoadId !== model.loadId) {
      const heroGroup = ordered.find((group) => !group.pending && group.items.length > 0
        && group.id !== 'my-list' && group.id !== 'continue-watching')
        || ordered.find((group) => !group.pending && group.items.length > 0);
      if (heroGroup) {
        this.updateHeroBanner(heroGroup.items[0], 'vod');
        this.heroHomeLoadId = model.loadId;
      }
    }

    // Anything that is not a reconciled home row (skeleton shell, grid, drill-down rows) goes.
    let changed = false;
    Array.from(container.children).forEach((child) => {
      if (!(child.matches && child.matches('.content-row[data-home-row]'))) {
        swiperManager.destroySwiper(child);
        child.remove();
        changed = true;
      }
    });

    const existingRows = this.readHomeRowsFromDom(container);
    const rowsById = new Map(existingRows.map((row) => [row.id, row.el]));
    const plan = planHomeRowSync(existingRows, ordered);

    // Above-the-fold rows load posters eagerly; the rest lazy (F1 tiles).
    const rowIndexOf = (group) => ordered.indexOf(group);
    const buildRow = (group) => {
      const template = document.createElement('template');
      template.innerHTML = this.contentRowHtml(group, 'vod', { home: true, rowIndex: rowIndexOf(group) }).trim();
      return template.content.firstElementChild;
    };
    const homeRowAt = (index) => container.querySelectorAll(':scope > .content-row[data-home-row]')[index] || null;

    applyHomeRowPlan(plan, {
      remove: (id) => {
        const row = rowsById.get(id);
        if (!row) return;
        swiperManager.destroySwiper(row);
        row.remove();
        rowsById.delete(id);
      },
      replace: (id) => {
        const row = rowsById.get(id);
        const group = groupsById[id];
        if (!row || !group) return;
        swiperManager.destroySwiper(row);
        const fresh = buildRow(group);
        row.replaceWith(fresh);
        rowsById.set(id, fresh);
        if (!group.pending) swiperManager.initializeSwiper(fresh);
      },
      patch: (id) => {
        const row = rowsById.get(id);
        const group = groupsById[id];
        const wrapper = row && row.querySelector('.swiper-wrapper');
        if (!row || !group || !wrapper) return;
        const eagerImages = rowIndexOf(group) < EAGER_IMAGE_ROW_COUNT;
        wrapper.innerHTML = this.rowSlidesHtml(group, 'vod', null, { eagerImages });
        row.dataset.rowSig = homeRowSignature(group);
        // Top 10 / meta-line classes may change when a row's items change.
        const rowClassTokens = ['is-top10', 'has-meta'];
        rowClassTokens.forEach((token) => row.classList.remove(token));
        if (group.rowClass) row.classList.add(group.rowClass);
        if (group.rowClass === 'is-top10' && this.groupHasTileMeta(group, 'vod')) row.classList.add('has-meta');
        const title = row.querySelector('.content-row-title');
        const fresh = buildRow(group);
        const freshTitle = fresh && fresh.querySelector('.content-row-title');
        if (title && freshTitle && title.innerHTML !== freshTitle.innerHTML) {
          title.replaceWith(freshTitle);
        }
        swiperManager.updateSwiper(row);
      },
      insert: (id, index) => {
        const group = groupsById[id];
        if (!group) return;
        const fresh = buildRow(group);
        const before = homeRowAt(index);
        if (before) {
          container.insertBefore(fresh, before);
        } else {
          const footer = container.querySelector(':scope > .content-grid-footer');
          container.insertBefore(fresh, footer);
        }
        rowsById.set(id, fresh);
        if (!group.pending) swiperManager.initializeSwiper(fresh);
      },
      reorder: (order) => {
        let cursor = null;
        order.forEach((id) => {
          const row = rowsById.get(id);
          if (!row) return;
          const expected = cursor ? cursor.nextElementSibling : container.firstElementChild;
          if (expected !== row) container.insertBefore(row, expected);
          cursor = row;
        });
      }
    });

    this.lastPaintedVodGroups = ordered.filter((group) => !group.pending);
    if (changed || plan.changed) {
      this.scheduleHomeRowsFlush();
    }
  }

  /**
   * B2: backfill source for Continue Watching tiles whose playback-catalog
   * records predate poster storage. VOD memory → localStorage → painted data.
   */
  resolveContinueWatchingPoster(item) {
    if (!item || item.id == null || item.id === '') return null;
    const mem = vodState.findCachedMovieById(item.id);
    if (mem && (mem.screenshot_uri || mem.logo)) {
      return {
        screenshot_uri: mem.screenshot_uri || mem.logo || '',
        logo: mem.logo || mem.screenshot_uri || ''
      };
    }
    const cached = storageService.findCachedVodPoster(item.id);
    if (cached) return cached;
    const target = String(item.id);
    const pools = [];
    if (this.currentContentGroups) {
      const groups = Array.isArray(this.currentContentGroups)
        ? this.currentContentGroups
        : Object.values(this.currentContentGroups);
      groups.forEach((group) => {
        if (group && Array.isArray(group.items)) pools.push(...group.items);
      });
    }
    if (Array.isArray(this.lastPaintedGridMovies)) pools.push(...this.lastPaintedGridMovies);
    if (Array.isArray(this.lastSearchResults)) pools.push(...this.lastSearchResults);
    const match = pools.find((entry) => entry && entry.id != null && String(entry.id) === target
      && (entry.screenshot_uri || entry.logo));
    if (match) {
      return {
        screenshot_uri: match.screenshot_uri || match.logo || '',
        logo: match.logo || match.screenshot_uri || ''
      };
    }
    return null;
  }

  /**
   * F1: Netflix "Top 10 today" from the portal Most Watched ranking — first
   * ten titles with a `rank`, rendered by contentRowHtml/rowSlidesHtml with
   * the `is-top10` row class and a numeral badge per slide.
   */
  toTop10Row(mostWatchedRow) {
    if (!mostWatchedRow || !Array.isArray(mostWatchedRow.items) || mostWatchedRow.items.length === 0) return null;
    return {
      ...mostWatchedRow,
      title: 'Top 10 today',
      items: top10RowItems(mostWatchedRow.items),
      rowClass: 'is-top10'
    };
  }

  /** Inputs for buildContinueWatchingRow: playback catalog + in-progress positions + poster backfill. */
  continueWatchingRowOptions() {
    return {
      items: storageService.getPlaybackCatalogItems(),
      history: storageService.getWatchHistory(),
      getPosition: (id, type) => storageService.getPlaybackPosition(id, type),
      getEpisodeProgress: (id) => storageService.getEpisodeProgressMap(id),
      // B2: backfill posters missing from old playback-catalog records.
      resolvePoster: (entry) => this.resolveContinueWatchingPoster(entry),
      onPosterResolved: (id, poster) => storageService.rememberPlaybackCatalog(
        { id, ...poster },
        { touchTimestamp: false }
      )
    };
  }

  /** Re-derive the Continue Watching row and patch it into the Home model in place. */
  syncContinueWatchingRow() {
    const model = this.homeRows;
    if (!model || model.loadId !== this.homeLoadId || model.filter !== 'all') return;
    const row = buildContinueWatchingRow(this.continueWatchingRowOptions());
    if (row) {
      model.groups[CONTINUE_WATCHING_ROW_ID] = row;
    } else {
      delete model.groups[CONTINUE_WATCHING_ROW_ID];
    }
    this.syncHomeRows();
  }

  /**
   * F1: Continue Watching tile ✕ — forget the resume state (movie position +
   * every episode progress entry) and drop the tile; Undo restores both.
   */
  removeFromContinueWatching(item) {
    if (!item || item.id == null || item.id === '') return;
    const type = item.type || 'vod';
    const snapshot = storageService.getPlaybackSnapshot(item.id, type);
    if (!storageService.clearPlaybackPosition(item.id, type)) {
      this.showError('Could not remove from Continue Watching');
      return;
    }
    logger.ui.info('Removed from Continue Watching', { id: item.id, name: item.name });
    this.syncContinueWatchingRow();
    this.hideMiniPlayer();
    showToast('Removed from Continue Watching', {
      action: {
        label: 'Undo',
        onClick: () => {
          storageService.restorePlaybackSnapshot(snapshot);
          this.syncContinueWatchingRow();
        }
      }
    });
  }

  async loadVodHomeRows(filter = 'all') {
    const loadId = (this.homeLoadId += 1);
    this.homeRowsReadyLoadId = 0;
    this.elements.contentRows?.classList.remove('catalog-ready');
    const previousLayout = this.vodBrowseLayout;
    this.vodBrowseLayout = 'rows';
    this.disconnectLiveLoadMore();
    this.setHeroVisible(true);
    // G7: Home/Movies/Series rows leave the header status empty.
    this.setStatusText('');

    // G1: a tab switch (or coming back from a grid / drill-down) clears the
    // stale rows right away and paints skeletons; a same-tab refresh (e.g.
    // after playback) patches rows in place instead.
    const previousModel = this.homeRows;
    const restartRows = !previousModel
      || previousModel.filter !== filter
      || previousLayout !== 'rows'
      || !this.hasPaintedHomeRows();
    if (restartRows) {
      this.disconnectHomeObservers();
      this.homeRows = null;
      this.paintHomeSkeleton();
    }

    const categories = await vodState.loadCategories();
    if (loadId !== this.homeLoadId) return [];
    this.renderVodCategories(categories);

    if (filter === 'my-list') {
      this.disconnectHomeObservers();
      this.homeRows = null;
      const view = buildMyListView(storageService.getMyList());
      this.applyMyListBrowseView(view);
      this.elements.contentRows?.classList.add('catalog-ready');
      return view.groups;
    }

    const selected = filterCategoriesForTab(categories, filter);

    const model = {
      loadId,
      filter,
      groups: {},
      categoriesById: {},
      lazyQueue: new Set()
    };
    this.homeRows = model;

    let mostWatchedPromise = null;
    let recommendationsPromise = null;

    if (filter === 'all') {
      // Same-tab refresh: keep the async rows (recs / Most Watched) on screen
      // until their fresh copies land instead of dropping and re-adding them.
      if (!restartRows && previousModel && previousModel.groups) {
        Object.values(previousModel.groups).forEach((group) => {
          if (group && (group.id === 'most-watched' || isRecommendationHomeRowId(group.id))) {
            model.groups[group.id] = group;
          }
        });
      }
      if (CONFIG.FEATURES.ENABLE_WATCH_HISTORY) {
        const continueRow = buildContinueWatchingRow(this.continueWatchingRowOptions());
        if (continueRow) {
          model.groups['continue-watching'] = continueRow;
        }
      }
      const myListView = buildMyListView(storageService.getMyList());
      if (myListView.row) {
        model.groups['my-list'] = myListView.row;
      }
      if (CONFIG.FEATURES.ENABLE_RECOMMENDATIONS !== false) {
        recommendationsPromise = apiService.fetchRecommendations(storageService.getWatchHistory())
          .then((data) => (Array.isArray(data.groups) ? data.groups : []))
          .catch((err) => {
            logger.warn('Failed to load recommendations', { error: err.message });
            return [];
          });
      }
      if (CONFIG.FEATURES.ENABLE_MOST_WATCHED !== false) {
        mostWatchedPromise = apiService.fetchMostWatched(1)
          .then((data) => this.toTop10Row(buildMostWatchedRow(data.movies || [], categories)))
          .catch((err) => {
            logger.warn('Failed to load most watched', { error: err.message });
            return null;
          });
      }
    }

    // Seed the model: cached categories paint now, the rest are placeholders.
    const cachedIds = new Set();
    selected.forEach((category) => {
      model.categoriesById[String(category.id)] = category;
    });
    hydrateVodHomeGroupsFromCache(
      selected.map((category) => this.homeCategoryGroup(category, [], true)),
      vodState.categoryCache
    ).forEach((group) => {
      const cached = Array.isArray(group.items) && group.items.length > 0;
      if (cached) cachedIds.add(String(group.id));
      model.groups[group.id] = { ...group, pending: !cached };
    });

    // First paint: cached rows + placeholders, hero from the first cached item.
    this.syncHomeRows();
    if (cachedIds.size > 0) {
      this.showCacheIndicator();
    }

    // Eager: only the first N categories fetch page 1 now (in parallel; the
    // server's 500 ms gate spaces them, and each row paints as it lands).
    // Cached categories beyond N still go through loadMoviesInCategory so the
    // stale-while-revalidate refresh fires; uncached ones wait for the scroll.
    const eager = selected.slice(0, HOME_EAGER_ROW_COUNT);
    const lazy = selected.slice(HOME_EAGER_ROW_COUNT);
    const eagerLoads = eager.map((category) => this.loadHomeCategory(category, loadId));
    lazy.forEach((category) => {
      if (cachedIds.has(String(category.id))) {
        void this.loadHomeCategory(category, loadId);
      } else {
        model.lazyQueue.add(String(category.id));
      }
    });
    this.observeLazyHomeRows();

    // Recs + Most Watched patch in whenever they resolve (never block paint).
    const patchHomeRow = (group) => {
      if (loadId !== this.homeLoadId || this.homeRows !== model) return false;
      if (!group || group.id == null || !Array.isArray(group.items) || group.items.length === 0) return false;
      model.groups[group.id] = group;
      return true;
    };
    if (recommendationsPromise) {
      recommendationsPromise.then((recGroups) => {
        let added = false;
        for (const group of recGroups || []) {
          if (patchHomeRow(group)) added = true;
        }
        if (added) this.requestHomeRowsSync('recommendations');
      });
    }
    if (mostWatchedPromise) {
      mostWatchedPromise.then((mostWatchedRow) => {
        if (patchHomeRow(mostWatchedRow)) this.requestHomeRowsSync('most-watched');
      });
    }

    await Promise.allSettled(eagerLoads);
    if (loadId !== this.homeLoadId) return [];

    this.homeRowsReadyLoadId = loadId;
    this.elements.contentRows?.classList.add('catalog-ready');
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
    // Leaving the rows for the See all grid: remember the offset so Back /
    // the tab button returns to the same spot (F2).
    this.rememberTabScroll();
    this.pendingScrollRestore = null;
    // URL: `#/category/<id>` so Back / refresh keep the grid (QA D-3). A
    // router-driven open (Back/Forward/deep link) is suppressed → no echo.
    this.router?.setCategory(category.id);
    this.currentGridCategoryId = String(category.id);
    if (this.currentTab !== 'vod') {
      this.currentTab = 'vod';
      this.elements.tabButtons.forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.tab === 'vod');
      });
      this.disconnectLiveLoadMore();
    }
    this.scrollToTop();
    // Leaving the Home rows: stop lazy row loads and drop their Swipers.
    this.disconnectHomeObservers();
    swiperManager.destroyAll();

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
      const sortby = getSavedVodSort();
      const movies = await vodState.loadMoviesInCategory(category, 1, true, {
        sortby,
        onRefresh: (refreshedCategory, freshMovies) => {
          this.applyRefreshedVodCategory(refreshedCategory, freshMovies, null, sortby);
        }
      });

      if (!movies || movies.length === 0) {
        if (this.elements.statusText) {
          this.elements.statusText.textContent = `No movies found in ${category.title}`;
        }
        return;
      }

      // Update status with movie count (G7)
      const paginationState = vodState.getPaginationState();
      this.setStatusText(this.formatGridStatus(movies.length, paginationState.totalItems));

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

  // Nav solid-on-scroll lives in src/ui/nav.js (initScrollSolidNav → `is-solid`).

  handleAppKeydown(event) {
    // The subtitle modal consumes Escape first: closing it must not also
    // close the player (or search/detail) underneath.
    const isEscapeKey = event && (event.key === 'Escape' || event.code === 'Escape'
      || Number(event.keyCode || event.which) === 27);
    if (isEscapeKey && this.elements.subtitleModal?.classList.contains('active')) {
      if (typeof event.preventDefault === 'function') {
        event.preventDefault();
      }
      subtitleManager.closeSubtitleModal();
      return;
    }

    const playerOpen = Boolean(this.elements.videoOverlay?.classList.contains('active'));
    const detailOpen = Boolean(this.detailModal && this.detailModal.isOpen());
    const searchOpen = Boolean(this.elements.searchOverlay?.classList.contains('active'));

    // Search overlay on top (no player / sheet above it): ArrowDown/Up walk
    // the result tiles, Enter opens the focused one. Esc falls through.
    if (searchOpen && !playerOpen && !detailOpen && !isEscapeKey) {
      if (this.handleSearchOverlayKeydown(event)) return;
    }

    if (isEscapeKey && this.playerChrome && this.playerChrome.isHelpOpen && this.playerChrome.isHelpOpen()) {
      event.preventDefault?.();
      this.playerChrome.hideHelp();
      return;
    }

    const action = resolveKeyboardShortcut(event, {
      playerOpen,
      detailOpen,
      searchOpen,
      sidebarOpen: Boolean(this.elements.sidebar?.classList.contains('open')),
      isLive: this.isLivePlayback(),
      isFullscreen: this.isVideoFullscreen(),
      suppressPlayerClose: Date.now() < (this.ignoreEscapeCloseUntil || 0)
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
      case 'toggle-play': {
        // Flash the action (▶ when starting, ❚❚ when pausing) before the async toggle.
        const video = this.elements.videoPlayerOverlay;
        if (video) this.playerChrome?.flash(video.paused ? 'play' : 'pause');
        this.toggleOverlayPlayback();
        break;
      }
      case 'volume-up':
      case 'volume-down':
        this.adjustOverlayVolume(action.delta);
        break;
      case 'toggle-fullscreen':
        void this.toggleVideoFullscreen();
        break;
      case 'toggle-mute':
        this.toggleOverlayMute();
        break;
      case 'exit-fullscreen':
        void this.exitRemoteFullscreen();
        break;
      case 'seek':
        this.seekOverlayBy(action.delta);
        break;
      case 'seek-percent': {
        if (this.isLivePlayback()) break;
        const duration = Number(this.videoPlayer.getDuration() || 0);
        if (duration > 0) {
          this.videoPlayer.seek(duration * (Number(action.percent) || 0) / 100);
          this.syncVideoTransport();
        }
        break;
      }
      case 'next-episode':
        this.playNextEpisode();
        break;
      case 'toggle-help':
        this.playerChrome?.toggleHelp();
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
    // «10 / 10» glyph for both the transport skips and the arrow / J / L keys.
    this.playerChrome?.flash(delta < 0 ? 'back' : 'forward');
    if (delta < 0) {
      this.handleSeekAwayFromCredits(this.elements.videoPlayerOverlay, next);
    }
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
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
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
    // F1: non-blocking toast instead of window.alert (Netflix never modal-blocks on errors).
    showToast(message, { type: 'error', duration: 6000 });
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

  ratingBadgeHtml(item, type, extraSkip = false) {
    if (type !== 'vod' || !item || item.id == null) return '';
    if (isSeasonItem(item) || isEpisodeItem(item)) return '';
    const categories = store.getState().vodCategories || [];
    if (extraSkip || isCamVodItem(item, categories)) return '';
    const knownRating = item.rating && item.rating !== 'N/A' && item.rating !== '--'
      ? String(item.rating)
      : null;
    return `<div class="rating-badge" data-rating-for="${this.escapeHtml(String(item.id))}"${knownRating ? ' data-rating-ready="1"' : ''} style="${knownRating ? 'display:flex;' : 'display:none;'}">
               <span class="rating-value">${knownRating ? this.escapeHtml(knownRating) : '--'}</span>
             </div>`;
  }

  applyRatingsToDom(ratings) {
    if (!ratings) return;
    qsa('.rating-badge[data-rating-for]').forEach((badge) => {
      const hit = ratings[String(badge.dataset.ratingFor)];
      if (!hit || !hit.rating || hit.rating === 'N/A' || hit.rating === '--') return;
      const value = badge.querySelector('.rating-value');
      if (value) value.textContent = hit.rating;
      badge.dataset.ratingReady = '1';
      badge.style.display = 'flex';
      badge.classList.remove('loading');
    });
  }

  applyRatingsToStoredItems(ratings) {
    if (!ratings) return;
    const attach = (item) => {
      if (!item || item.id == null) return;
      const hit = ratings[String(item.id)];
      if (!hit || !hit.rating || hit.rating === 'N/A' || hit.rating === '--') return;
      item.rating = String(hit.rating);
      if (hit.provider) item.ratingProvider = hit.provider;
    };
    const groups = this.currentContentGroups;
    const list = !groups ? [] : (Array.isArray(groups) ? groups : Object.values(groups));
    list.forEach((group) => {
      (group && group.items ? group.items : []).forEach(attach);
    });
    (this.lastPaintedGridMovies || []).forEach(attach);
    (this.lastPaintedVodGroups || []).forEach((group) => {
      (group && group.items ? group.items : []).forEach(attach);
    });
    (this.lastSearchResults || []).forEach(attach);
  }

  async hydrateCachedRatings() {
    const token = (this.ratingHydrateToken += 1);
    const badges = qsa('.rating-badge[data-rating-for]:not([data-rating-ready="1"])');
    const ids = [];
    const seen = new Set();
    badges.forEach((badge) => {
      const id = badge.dataset.ratingFor;
      if (!id || seen.has(id)) return;
      seen.add(id);
      ids.push(id);
    });

    if (ids.length > 0) {
      const ratings = await ratingService.lookupRatings(ids);
      if (token !== this.ratingHydrateToken) return;
      this.applyRatingsToDom(ratings);
      this.applyRatingsToStoredItems(ratings);
    }

    if (token !== this.ratingHydrateToken) return;
    this.lazyLoadRatings();
  }

  /**
   * Lazy-fetch uncached ratings for visible non-CAM posters.
   * Observe the card (not the hidden badge) so IntersectionObserver can fire.
   */
  lazyLoadRatings() {
    if (!('IntersectionObserver' in window)) {
      logger.ui.warn('IntersectionObserver not supported, skipping lazy rating load');
      return;
    }

    if (this.ratingObserver) {
      this.ratingObserver.disconnect();
      this.ratingObserver = null;
    }

    const ratingBadges = qsa('.rating-badge[data-rating-for]:not([data-rating-ready="1"])');

    if (ratingBadges.length === 0) {
      return;
    }

    logger.ui.debug('Setting up lazy loading for ratings', {
      badgeCount: ratingBadges.length
    });

    const observer = new IntersectionObserver((entries) => {
      entries.forEach(async (entry) => {
        if (entry.isIntersecting) {
          const card = entry.target;
          observer.unobserve(card);
          const badge = card.querySelector('.rating-badge[data-rating-for]:not([data-rating-ready="1"])');
          if (!badge) return;
          const vodId = badge.dataset.ratingFor;

          badge.classList.add('loading');

          try {
            const item = this.resolveVodItem(vodId)
              || (this.lastSearchResults || []).find((row) => String(row.id) === String(vodId));
            // Tiles now show the cleaned display title; the rating lookup
            // wants the raw portal name (cleanTitleForApi runs server-side).
            const title = (item && item.name)
              || card.querySelector('.content-card-name, .search-result-name')?.textContent
              || '';
            const categories = store.getState().vodCategories || [];
            if (isCamVodItem(item, categories) || isSeasonItem(item) || isEpisodeItem(item)) {
              badge.classList.remove('loading');
              badge.style.display = 'none';
              badge.dataset.ratingReady = '1';
              return;
            }
            const ratingData = await ratingService.fetchRating(vodId, {
              title,
              year: item && item.year,
              category: item && item.category_name,
              item,
              categories
            });

            if (ratingData && ratingData.rating && ratingData.rating !== 'N/A') {
              const ratingValue = badge.querySelector('.rating-value');
              if (ratingValue) {
                ratingValue.textContent = ratingData.rating;
              }
              badge.classList.remove('loading');
              badge.style.display = 'flex';
              badge.dataset.ratingReady = '1';
              this.applyRatingsToStoredItems({
                [String(vodId)]: { rating: ratingData.rating, provider: ratingData.provider || null }
              });

              logger.ui.debug('Rating loaded', {
                vodId,
                rating: ratingData.rating,
                provider: ratingData.provider
              });
            } else {
              badge.classList.remove('loading');
              badge.style.display = 'none';
              badge.dataset.ratingReady = '1';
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
      rootMargin: '100px',
      threshold: 0.01
    });

    ratingBadges.forEach((badge) => {
      const card = badge.closest('.content-card, .search-result-item');
      if (card) observer.observe(card);
    });
    this.ratingObserver = observer;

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

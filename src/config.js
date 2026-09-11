/**
 * Application Configuration
 * Central configuration constants
 */

/** Smart-TV user agents that get the verbose /api/tv-debug/log telemetry. */
export const TV_USER_AGENT_RE = /Tizen|Web0S|WebOS|SmartTV|SMART-TV|BRAVIA|HbbTV|NetCast/i;

/**
 * TV debug telemetry (heartbeat + every media event) is for TV receivers.
 * Desktops only get it with `?tvdebug=1` in the URL.
 */
export function resolveTvDebugLogEnabled({ search = '', userAgent = '' } = {}) {
  const query = String(search || '');
  const flag = query.match(/[?&]tvdebug=([^&]*)/);
  if (flag) {
    return flag[1] === '1' || flag[1] === 'true';
  }
  return TV_USER_AGENT_RE.test(String(userAgent || ''));
}

function detectTvDebugLogEnabled() {
  const search = typeof window !== 'undefined' && window.location ? window.location.search : '';
  const userAgent = typeof navigator !== 'undefined' && navigator ? navigator.userAgent : '';
  return resolveTvDebugLogEnabled({ search, userAgent });
}

export const CONFIG = {
  // API Configuration
  API: {
    BASE_URL: window.location.origin,
    ENDPOINTS: {
      CHANNELS: '/api/channels',
      VOD_CATEGORIES: '/api/vod/categories',
      VOD_MOVIES: '/api/vod',
      STREAM: '/stream',
      VOD_STREAM: '/vod',
      PLAYLIST: '/playlist.m3u',
      VOD_PLAYLIST: '/vod-playlist.m3u',
      IMAGE_PROXY: '/api/image'
    },
    // Portal adult/parental password. Always sent on VOD/episode stream URLs
    // so the UI never prompts the owner for a PIN.
    DEFAULT_VOD_PIN: '0000'
  },

  // Pagination Configuration
  PAGINATION: {
    CHANNELS_PER_PAGE: 50,
    VOD_PER_PAGE: 50,
    LOAD_MORE_THRESHOLD: 0.8 // Load more when scrolled 80% down
  },

  // Storage Keys
  STORAGE: {
    WATCH_HISTORY: 'iptv_watch_history',
    MY_LIST: 'iptv_my_list',
    PLAYBACK_POSITIONS: 'iptv_playback_positions',
    PLAYBACK_CATALOG: 'iptv_playback_catalog',
    EPISODE_PROGRESS: 'iptv_episode_progress',
    WATCHED_OVERRIDES: 'iptv_watched_overrides',
    LOGS: 'iptv_logs'
  },

  // History & Cache Limits
  LIMITS: {
    WATCH_HISTORY_MAX: 50,
    MY_LIST_MAX: 1000,
    LOGS_MAX: 1000,
    STATE_HISTORY_MAX: 50
  },

  // Video Player Configuration
  VIDEO: {
    HLS_CONFIG: {
      enableWorker: true,
      lowLatencyMode: true,
      debug: false,
      backBufferLength: 90
    },
    AUTOPLAY_DELAY: 500, // ms
    SEEK_STEP: 10, // seconds
    VOLUME_STEP: 0.1
  },

  // UI Configuration
  UI: {
    HERO_CYCLE_INTERVAL: 30000, // 30 seconds
    SEARCH_DEBOUNCE: 500, // ms
    SCROLL_DEBOUNCE: 100, // ms
    SKELETON_COUNT: 10,
    MINI_PLAYER_SCROLL_THRESHOLD: 300, // px
    SWIPER_BREAKPOINTS: {
      MOBILE: 640,
      TABLET: 768,
      DESKTOP: 1024
    }
  },

  // Feature Flags
  FEATURES: {
    ENABLE_MINI_PLAYER: true,
    ENABLE_WATCH_HISTORY: true,
    ENABLE_MY_LIST: true,
    ENABLE_PLAYBACK_RESUME: true,
    ENABLE_HTTPS_WARNING: true,
    ENABLE_BACKGROUND_VIDEO: true,
    ENABLE_SKELETON_LOADERS: true,
    ENABLE_MOST_WATCHED: true,
    ENABLE_RECOMMENDATIONS: true,
    // G9: verbose TV telemetry only on TVs or with ?tvdebug=1.
    ENABLE_TV_DEBUG_LOG: detectTvDebugLogEnabled()
  },

  // Protocol Detection
  IS_HTTPS: window.location.protocol === 'https:',

  // Browser Capabilities
  CAPABILITIES: {
    IS_ELECTRON: typeof window !== 'undefined' && !!window.electronAPI,
    HLS_SUPPORT: (() => {
      const video = document.createElement('video');
      return video.canPlayType('application/vnd.apple.mpegurl') !== '';
    })(),
    LOCAL_STORAGE: (() => {
      try {
        const test = '__test__';
        localStorage.setItem(test, test);
        localStorage.removeItem(test);
        return true;
      } catch (e) {
        return false;
      }
    })()
  },

  // Logging Configuration
  LOGGING: {
    ENABLED: true,
    LEVEL: 'DEBUG', // TRACE, DEBUG, INFO, WARN, ERROR, NONE
    PERSIST_TO_STORAGE: true,
    CONSOLE_OUTPUT: true,
    MAX_STORED_LOGS: 100
  }
};

// Export individual sections for convenience
export const { API, PAGINATION, STORAGE, LIMITS, VIDEO, UI, FEATURES, IS_HTTPS, CAPABILITIES, LOGGING } = CONFIG;

export default CONFIG;

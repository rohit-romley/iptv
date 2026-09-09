/**
 * Video Player Service
 * Native-first (Electron) with automatic fallback to HLS playback.
 */

import Hls from 'hls.js';
import { logger } from '../utils/logger.js';
import { PlaybackEngine } from './playback-engine.js';
import { PLAYBACK_MODES } from './playback-errors.js';

class VideoPlayer {
  constructor() {
    this.hls = null;
    this.videoElement = null;
    this.currentSource = null;
    this.manifestLoadTime = null;
    this.tokenRefreshAttempts = 0;
    this.maxTokenRefreshAttempts = 10;
    this.isRefreshingToken = false;
    this.playbackMode = PLAYBACK_MODES.FALLBACK;
    this.playbackModeHandler = null;

    this.playbackEngine = new PlaybackEngine({
      loadFallback: async (videoElement, sourceUrl, options) => this.loadFallbackSource(videoElement, sourceUrl, options),
      destroyFallback: () => this.destroyHlsInstance(),
      playFallback: async () => this.playHtmlVideo(),
      pauseFallback: () => this.pauseHtmlVideo(),
      setFallbackVolume: (volume) => this.setHtmlVideoVolume(volume),
      seekFallback: (time) => this.seekHtmlVideo(time),
      getFallbackCurrentTime: () => this.getCurrentTime(),
      onModeChange: (mode, details) => this.handlePlaybackModeChange(mode, details)
    });

    logger.video.info('VideoPlayer service initialized');
  }

  isSupported() {
    const supportsHlsJs = Hls.isSupported();
    const supportsNativeHls = !!document.createElement('video').canPlayType('application/vnd.apple.mpegurl');
    const supported = supportsHlsJs || supportsNativeHls;

    logger.video.debug('Playback support check', {
      supported,
      supportsHlsJs,
      supportsNativeHls,
      userAgent: navigator.userAgent
    });

    return supported;
  }

  setModeChangeHandler(handler) {
    this.playbackModeHandler = typeof handler === 'function' ? handler : null;
  }

  getPlaybackMode() {
    return this.playbackMode;
  }

  handlePlaybackModeChange(mode, details = {}) {
    this.playbackMode = mode;
    logger.video.info('Playback mode changed', { mode, details });

    if (this.playbackModeHandler) {
      this.playbackModeHandler(mode, details);
    }
  }

  async destroy() {
    await this.playbackEngine.destroy().catch((error) => {
      logger.video.warn('Playback engine destroy failed', {
        message: error.message
      });
    });

    this.currentSource = null;
    this.manifestLoadTime = null;
    this.tokenRefreshAttempts = 0;
    this.isRefreshingToken = false;
  }

  destroyHlsInstance() {
    if (this.hls) {
      logger.video.debug('Destroying HLS instance', { source: this.currentSource });
      this.hls.destroy();
      this.hls = null;
    }
  }

  async loadSource(videoElement, sourceUrl, options = {}) {
    logger.video.info('Loading video source', { url: sourceUrl });
    const timer = logger.startTimer(`loadSource: ${sourceUrl}`);
    const requestedStart = Number(options && options.startPosition);
    const startPosition = Number.isFinite(requestedStart) && requestedStart > 0 ? requestedStart : 0;

    await this.destroy();
    this.videoElement = videoElement;
    this.currentSource = sourceUrl;

    try {
      await this.playbackEngine.load(videoElement, sourceUrl, {
        startPosition
      });

      timer.end({ success: true });
      logger.video.info('Video source loaded', {
        url: sourceUrl,
        mode: this.getPlaybackMode()
      });
    } catch (error) {
      timer.end({ error: true });
      logger.video.error('Failed to load video source', {
        url: sourceUrl,
        error: {
          message: error.message,
          stack: error.stack
        }
      });
      throw error;
    }
  }

  async loadFallbackSource(videoElement, sourceUrl, options = {}) {
    const startPosition = Number(options.startPosition || 0);
    const preferNativeHls = this.shouldPreferNativeHls(videoElement);

    if (preferNativeHls) {
      const nativeSourceUrl = this.getNativeHlsSourceUrl(sourceUrl);
      try {
        await this.loadNativeHlsSource(videoElement, nativeSourceUrl, startPosition);
        this.emitHlsDebugEvent('native-hls-selected', {
          sourceUrl: nativeSourceUrl,
          originalSourceUrl: sourceUrl,
          reason: 'legacy_tv_mode'
        });
        return;
      } catch (nativeError) {
        logger.video.warn('Native HLS load failed, falling back to HLS.js', {
          source: nativeSourceUrl,
          message: nativeError?.message || String(nativeError)
        });
        this.emitHlsDebugEvent('native-hls-failed', {
          sourceUrl: nativeSourceUrl,
          originalSourceUrl: sourceUrl,
          message: nativeError?.message || String(nativeError)
        });
      }
    }

    if (Hls.isSupported()) {
      logger.video.debug('Using HLS.js for fallback playback');

      this.hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        debug: false
      });

      this.setupHlsEventHandlers();

      this.hls.loadSource(sourceUrl);
      this.hls.attachMedia(videoElement);

      await new Promise((resolve, reject) => {
        const onManifestParsed = () => {
          this.manifestLoadTime = Date.now();
          this.tokenRefreshAttempts = 0;

          this.hls.off(Hls.Events.MANIFEST_PARSED, onManifestParsed);
          this.hls.off(Hls.Events.ERROR, onError);
          resolve();
        };

        const onError = (_event, data) => {
          if (!data.fatal) {
            return;
          }

          this.hls.off(Hls.Events.MANIFEST_PARSED, onManifestParsed);
          this.hls.off(Hls.Events.ERROR, onError);
          reject(data);
        };

        this.hls.on(Hls.Events.MANIFEST_PARSED, onManifestParsed);
        this.hls.on(Hls.Events.ERROR, onError);
      });

      if (startPosition > 0 && Number.isFinite(startPosition)) {
        try {
          videoElement.currentTime = startPosition;
        } catch (error) {
          logger.video.warn('Failed to restore fallback playback position', {
            position: startPosition,
            message: error.message
          });
        }
      }

      return;
    }

    if (videoElement.canPlayType('application/vnd.apple.mpegurl')) {
      logger.video.debug('Using native HLS support (Safari)');
      await this.loadNativeHlsSource(videoElement, sourceUrl, startPosition);
      return;
    }

    throw new Error('HLS not supported in this browser');
  }

  shouldPreferNativeHls(videoElement) {
    const search = typeof window !== 'undefined' ? window.location.search : '';
    const isLegacyTvMode = new URLSearchParams(search).get('tv') === 'legacy';
    const nativeSupport = videoElement?.canPlayType?.('application/vnd.apple.mpegurl') || '';
    return isLegacyTvMode && nativeSupport !== '';
  }

  getNativeHlsSourceUrl(sourceUrl) {
    try {
      const url = new URL(sourceUrl, window.location.origin);
      const match = url.pathname.match(/^\/vod\/([^/]+)$/);
      if (!match) return sourceUrl;

      url.pathname = `/vod-native/${match[1]}.m3u8`;
      return url.toString();
    } catch (_error) {
      return sourceUrl;
    }
  }

  async loadNativeHlsSource(videoElement, sourceUrl, startPosition = 0) {
    logger.video.debug('Using native HLS support', { source: sourceUrl });

    this.destroyHlsInstance();
    videoElement.removeAttribute('src');
    videoElement.load?.();
    videoElement.src = sourceUrl;
    videoElement.load?.();

    await new Promise((resolve, reject) => {
      const cleanup = () => {
        videoElement.removeEventListener('loadedmetadata', onLoadedMetadata);
        videoElement.removeEventListener('error', onError);
      };

      const onLoadedMetadata = () => {
        cleanup();
        resolve();
      };

      const onError = (error) => {
        cleanup();
        reject(error);
      };

      videoElement.addEventListener('loadedmetadata', onLoadedMetadata);
      videoElement.addEventListener('error', onError);
    });

    if (startPosition > 0 && Number.isFinite(startPosition)) {
      try {
        videoElement.currentTime = startPosition;
      } catch (error) {
        logger.video.warn('Failed to restore native HLS position', {
          position: startPosition,
          message: error.message
        });
      }
    }
  }

  setupHlsEventHandlers() {
    if (!this.hls) return;

    this.hls.on(Hls.Events.MANIFEST_LOADED, (_event, data) => {
      this.emitHlsDebugEvent('manifest-loaded', {
        url: data.url,
        levels: data.levels?.length || 0
      });
      logger.video.debug('Manifest loaded', {
        url: data.url,
        levels: data.levels?.length || 0
      });
    });

    this.hls.on(Hls.Events.LEVEL_LOADED, (_event, data) => {
      logger.video.trace('Level loaded', {
        level: data.level,
        duration: data.details?.totalduration
      });
    });

    this.hls.on(Hls.Events.FRAG_LOADED, (_event, data) => {
      logger.video.trace('Fragment loaded', {
        url: data.frag?.url,
        duration: data.frag?.duration,
        level: data.frag?.level
      });
    });

    this.hls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => {
      this.emitHlsDebugEvent('level-switched', {
        level: data.level,
        bitrate: this.hls.levels[data.level]?.bitrate || 0
      });
      logger.video.debug('Level switched', {
        level: data.level,
        bitrate: this.hls.levels[data.level]?.bitrate
      });
    });

    this.hls.on(Hls.Events.ERROR, (_event, data) => {
      const { type, details, fatal, response } = data;
      const is403Error = response && (response.code === 403 || response.status === 403);
      this.emitHlsDebugEvent('error', {
        type,
        details,
        fatal: Boolean(fatal),
        response: response ? {
          code: response.code,
          status: response.status,
          text: response.text
        } : null,
        is403: is403Error
      });

      if (fatal) {
        logger.video.error('Fatal HLS error', {
          type,
          details,
          url: this.currentSource,
          response: response ? {
            code: response.code,
            text: response.text,
            status: response.status
          } : null,
          is403: is403Error
        });

        switch (type) {
          case Hls.ErrorTypes.NETWORK_ERROR:
            if (is403Error && !this.isRefreshingToken) {
              logger.video.warn('Token expired (403), refreshing manifest with new token');
              this.refreshManifestWithNewToken();
            } else {
              logger.video.warn('Network error, attempting recovery');
              this.hls.startLoad();
            }
            break;
          case Hls.ErrorTypes.MEDIA_ERROR:
            logger.video.warn('Media error, attempting recovery');
            this.hls.recoverMediaError();
            break;
          default:
            logger.video.error('Unrecoverable HLS error', { type, details });
            this.destroyHlsInstance();
            break;
        }
      } else if (is403Error && !this.isRefreshingToken) {
        logger.video.warn('Non-fatal 403 error detected, refreshing manifest with new token');
        this.refreshManifestWithNewToken();
      } else {
        logger.video.warn('Non-fatal HLS error', { type, details });
      }
    });
  }

  emitHlsDebugEvent(event, detail = {}) {
    if (!this.videoElement || typeof this.videoElement.dispatchEvent !== 'function') return;

    try {
      this.videoElement.dispatchEvent(new CustomEvent('iptv-hls-event', {
        detail: {
          event,
          ...detail
        }
      }));
    } catch (_error) {
      // Debug telemetry must never affect playback.
    }
  }

  async play() {
    try {
      logger.video.debug('Starting playback', {
        source: this.currentSource,
        mode: this.getPlaybackMode()
      });
      await this.playbackEngine.play();
      logger.video.info('Playback started', { source: this.currentSource, mode: this.getPlaybackMode() });
    } catch (error) {
      logger.video.error('Playback failed', {
        source: this.currentSource,
        mode: this.getPlaybackMode(),
        error: {
          message: error.message,
          name: error.name
        }
      });
      throw error;
    }
  }

  async playHtmlVideo() {
    if (!this.videoElement) {
      logger.video.error('Cannot play: no video element');
      return;
    }

    await this.videoElement.play();
  }

  pause() {
    this.playbackEngine.pause();
  }

  pauseHtmlVideo() {
    if (!this.videoElement) {
      logger.video.error('Cannot pause: no video element');
      return;
    }

    logger.video.debug('Pausing playback', { source: this.currentSource });
    this.videoElement.pause();
  }

  setVolume(volume) {
    this.playbackEngine.setVolume(volume);
  }

  setHtmlVideoVolume(volume) {
    if (!this.videoElement) {
      logger.video.error('Cannot set volume: no video element');
      return;
    }

    logger.video.debug('Setting volume', { volume });
    this.videoElement.volume = volume;
  }

  mute() {
    if (!this.videoElement) return;
    logger.video.debug('Muting video');
    this.videoElement.muted = true;
  }

  unmute() {
    if (!this.videoElement) return;
    logger.video.debug('Unmuting video');
    this.videoElement.muted = false;
  }

  getCurrentTime() {
    return this.videoElement?.currentTime || 0;
  }

  getDuration() {
    return this.videoElement?.duration || 0;
  }

  seek(time) {
    this.playbackEngine.seek(time);
  }

  seekHtmlVideo(time) {
    if (!this.videoElement) {
      logger.video.error('Cannot seek: no video element');
      return;
    }

    logger.video.debug('Seeking', { time, source: this.currentSource });
    this.videoElement.currentTime = time;
  }

  /**
   * Refresh the HLS manifest with a new token
   * This is called when we detect token expiration (403 errors)
   */
  async refreshManifestWithNewToken() {
    if (this.isRefreshingToken) {
      logger.video.debug('Token refresh already in progress, skipping');
      return;
    }

    if (this.tokenRefreshAttempts >= this.maxTokenRefreshAttempts) {
      logger.video.error('Max token refresh attempts reached, giving up', {
        attempts: this.tokenRefreshAttempts
      });
      return;
    }

    this.isRefreshingToken = true;
    this.tokenRefreshAttempts++;

    try {
      if (!this.hls) {
        logger.video.error('Cannot refresh token: HLS instance is null', {
          hasSource: !!this.currentSource,
          hasVideoElement: !!this.videoElement
        });
        return;
      }

      if (!this.currentSource) {
        logger.video.error('Cannot refresh token: currentSource is null', {
          hasHls: !!this.hls,
          hasVideoElement: !!this.videoElement
        });
        return;
      }

      if (!this.videoElement) {
        logger.video.error('Cannot refresh token: videoElement is null', {
          hasHls: !!this.hls,
          hasSource: !!this.currentSource
        });
        return;
      }

      const currentTime = this.videoElement.currentTime;
      const wasPlaying = !this.videoElement.paused;

      logger.video.info('Refreshing manifest with new token', {
        currentTime,
        wasPlaying,
        attempt: this.tokenRefreshAttempts,
        timeSinceLoad: this.manifestLoadTime ? Math.floor((Date.now() - this.manifestLoadTime) / 1000) : 0,
        source: this.currentSource
      });

      let baseSource = this.currentSource;
      const refreshParamMatch = baseSource.match(/[?&]_refresh=\d+/);
      if (refreshParamMatch) {
        baseSource = baseSource.replace(refreshParamMatch[0], '');
        baseSource = baseSource.replace(/[?&]$/, '');
      }

      const cacheBuster = `_refresh=${Date.now()}`;
      const separator = baseSource.includes('?') ? '&' : '?';
      const refreshUrl = `${baseSource}${separator}${cacheBuster}`;

      const hlsInstance = this.hls;
      hlsInstance.loadSource(refreshUrl);
      this.manifestLoadTime = Date.now();

      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          hlsInstance.off(Hls.Events.MANIFEST_PARSED, onParsed);
          hlsInstance.off(Hls.Events.ERROR, onError);
          reject(new Error('Manifest refresh timeout after 10s'));
        }, 10000);

        const onParsed = () => {
          clearTimeout(timeout);
          hlsInstance.off(Hls.Events.MANIFEST_PARSED, onParsed);
          hlsInstance.off(Hls.Events.ERROR, onError);
          resolve();
        };

        const onError = (_event, data) => {
          if (data.fatal) {
            clearTimeout(timeout);
            hlsInstance.off(Hls.Events.MANIFEST_PARSED, onParsed);
            hlsInstance.off(Hls.Events.ERROR, onError);
            reject(new Error(`Manifest refresh failed: ${data.details}`));
          }
        };

        hlsInstance.on(Hls.Events.MANIFEST_PARSED, onParsed);
        hlsInstance.on(Hls.Events.ERROR, onError);
      });

      if (!this.videoElement) {
        logger.video.warn('Video element became null during refresh, skipping position restore');
        return;
      }

      if (currentTime > 0) {
        this.videoElement.currentTime = currentTime;
      }

      if (wasPlaying) {
        try {
          await this.videoElement.play();
        } catch (playError) {
          logger.video.warn('Could not auto-resume playback after refresh', {
            error: playError.message
          });
        }
      }

      this.tokenRefreshAttempts = 0;

      logger.video.info('Manifest refreshed successfully', {
        newTime: this.videoElement.currentTime,
        wasPlaying
      });
    } catch (error) {
      logger.video.error('Failed to refresh manifest', {
        error: error.message,
        attempt: this.tokenRefreshAttempts,
        source: this.currentSource
      });
    } finally {
      this.isRefreshingToken = false;
    }
  }

  /**
   * Add subtitle track to video element
   * @param {string} vttUrl - URL to WebVTT subtitle file
   * @param {string} language - Language code (e.g., 'en')
   * @param {string} label - Display label (e.g., 'English')
   */
  addSubtitleTrack(vttUrl, language = 'en', label = 'English') {
    if (!this.videoElement) {
      logger.video.error('Cannot add subtitle track: no video element', {});
      return;
    }

    this.removeSubtitleTracks();

    const track = document.createElement('track');
    track.kind = 'subtitles';
    track.src = vttUrl;
    track.srclang = language;
    track.label = label;
    track.default = true;

    this.videoElement.appendChild(track);

    track.addEventListener('load', () => {
      if (this.videoElement.textTracks && this.videoElement.textTracks.length > 0) {
        for (let i = 0; i < this.videoElement.textTracks.length; i++) {
          this.videoElement.textTracks[i].mode = i === 0 ? 'showing' : 'hidden';
        }
      }
      logger.video.info('Subtitle track loaded', { language, label });
    });

    track.addEventListener('error', (e) => {
      logger.video.error('Subtitle track load error', {
        language,
        url: vttUrl,
        error: e
      });
    });

    logger.video.info('Subtitle track added', { language, label, url: vttUrl });
  }

  /**
   * Remove all subtitle tracks from video element
   */
  removeSubtitleTracks() {
    if (!this.videoElement) return;

    if (this.videoElement.textTracks) {
      for (let i = 0; i < this.videoElement.textTracks.length; i++) {
        this.videoElement.textTracks[i].mode = 'disabled';
      }
    }

    const tracks = this.videoElement.querySelectorAll('track');
    tracks.forEach(track => track.remove());

    logger.video.info('Subtitle tracks removed', { count: tracks.length });
  }

  /**
   * Toggle subtitle visibility
   * @param {boolean} visible - Show or hide subtitles
   */
  toggleSubtitles(visible) {
    if (!this.videoElement || !this.videoElement.textTracks) return;

    for (let i = 0; i < this.videoElement.textTracks.length; i++) {
      this.videoElement.textTracks[i].mode = visible ? 'showing' : 'hidden';
    }

    logger.video.info('Subtitles toggled', { visible });
  }
}

export { VideoPlayer };
export default VideoPlayer;

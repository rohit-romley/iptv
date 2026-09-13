/**
 * Video Player Service
 * Native-first (Electron) with automatic fallback to HLS playback.
 */

import Hls from 'hls.js';
import { logger } from '../utils/logger.js';
import { PlaybackEngine } from './playback-engine.js';
import { PLAYBACK_MODES, PLAYBACK_ERROR_CODES, PlaybackError } from './playback-errors.js';

/**
 * Shown when the CDN keeps rejecting freshly minted stream tokens. The portal
 * issues one live token per account, so this almost always means another
 * client is streaming; the remedy is stated because the player cannot fix it.
 */
const TOKEN_REJECTED_MESSAGE = 'Stream token was rejected repeatedly — another device may be streaming on this account. Close other players and press Retry.';

class VideoPlayer {
  constructor() {
    this.hls = null;
    this.videoElement = null;
    this.currentSource = null;
    this.manifestLoadTime = null;
    // 403 token refresh is bounded by a sliding window (not a resettable
    // counter): at most maxTokenRefreshesPerWindow reloads per
    // tokenRefreshWindowMs. Only a fragment load after a refresh proves the
    // new token works and clears the window.
    this.maxTokenRefreshesPerWindow = 3;
    this.tokenRefreshWindowMs = 90000;
    this.tokenRefreshSettleMs = 2000;
    this.tokenRefreshTimestamps = [];
    this.tokenRefreshCapExceeded = false;
    this.awaitingFragmentAfterRefresh = false;
    this.lastTokenRefreshCompletedAt = 0;
    this.settleRecheckTimer = null;
    this.ignored403LoggedAfterCap = false;
    this.isRefreshingToken = false;
    // First-manifest wait of the current hls.js session (see
    // waitForInitialManifest). A refreshable 403 keeps it pending while the
    // token refresh runs; this is the overall cap on that wait.
    this.manifestTimeoutMs = 45000;
    this.pendingManifestWait = null;
    this.lastKnownPosition = 0;
    this.positionTrackedElement = null;
    this.handleTimeUpdate = this.handleTimeUpdate.bind(this);
    this.consecutiveFatalNetworkErrors = 0;
    this.maxConsecutiveFatalNetworkErrors = 5;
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

    this.detachPositionTracking();
    this.currentSource = null;
    this.manifestLoadTime = null;
    this.resetTokenRefreshState();
    this.lastKnownPosition = 0;
    this.clearPlayerError();
  }

  resetTokenRefreshState() {
    this.clearSettleRecheck();
    this.tokenRefreshTimestamps = [];
    this.tokenRefreshCapExceeded = false;
    this.awaitingFragmentAfterRefresh = false;
    this.lastTokenRefreshCompletedAt = 0;
    this.ignored403LoggedAfterCap = false;
    this.isRefreshingToken = false;
  }

  clearSettleRecheck() {
    if (this.settleRecheckTimer) {
      clearTimeout(this.settleRecheckTimer);
    }
    this.settleRecheckTimer = null;
  }

  /**
   * Remember the last real playback position from `timeupdate`. hls.js resets
   * the media clock to 0 when it reloads a source, so a 403 refresh that reads
   * `currentTime` at that moment would otherwise restore to 0:00. Values are
   * only recorded once the current source has parsed its manifest, so a stale
   * clock from the previous title never leaks into a new load.
   */
  handleTimeUpdate() {
    const element = this.positionTrackedElement || this.videoElement;
    if (!element || !this.manifestLoadTime) return;
    const time = Number(element.currentTime);
    if (Number.isFinite(time) && time > 0) {
      this.lastKnownPosition = time;
    }
  }

  attachPositionTracking(videoElement) {
    if (!videoElement || typeof videoElement.addEventListener !== 'function') return;
    if (this.positionTrackedElement === videoElement) return;
    this.detachPositionTracking();
    videoElement.addEventListener('timeupdate', this.handleTimeUpdate);
    this.positionTrackedElement = videoElement;
  }

  detachPositionTracking() {
    const element = this.positionTrackedElement;
    if (element && typeof element.removeEventListener === 'function') {
      element.removeEventListener('timeupdate', this.handleTimeUpdate);
    }
    this.positionTrackedElement = null;
  }

  /**
   * Best known position for a restore: the live clock unless hls has reset it
   * (0 during a source reload), in which case the tracked position wins.
   */
  getBestKnownPosition() {
    const live = Number(this.videoElement?.currentTime);
    const tracked = Number(this.lastKnownPosition);
    return Math.max(
      Number.isFinite(live) ? live : 0,
      Number.isFinite(tracked) ? tracked : 0
    );
  }

  destroyHlsInstance() {
    if (this.hls) {
      logger.video.debug('Destroying HLS instance', { source: this.currentSource });
      this.cancelPendingManifestWait(this.hls);
      this.hls.destroy();
      this.hls = null;
    }
  }

  /**
   * Render a fatal stream error inside #video-overlay so a dead stream never
   * looks like a black 0:00 pause. Never throws: error UI must not break flow.
   */
  showPlayerError(message, { retryable = false } = {}) {
    try {
      if (typeof document === 'undefined') return;
      let el = document.getElementById('video-error-message');
      if (!el) {
        const overlay = document.getElementById('video-overlay');
        if (!overlay || typeof document.createElement !== 'function') return;
        el = document.createElement('div');
        el.id = 'video-error-message';
        el.className = 'player-message';
        el.setAttribute('role', 'alert');
        const player = overlay.querySelector('.video-overlay-player');
        (player || overlay).appendChild(el);
      }
      el.textContent = message;
      el.hidden = false;
      if (retryable) this.appendRetryButton(el);
    } catch (_error) {
      // Error UI must never break the playback flow.
    }
  }

  /**
   * Adds a "Retry" button to the error pill that reloads the last source
   * with a fresh token (see retryLastSource). Best effort: skipped when the
   * DOM cannot host it (e.g. minimal test doubles).
   */
  appendRetryButton(el) {
    if (!el || typeof el.appendChild !== 'function' || typeof document.createElement !== 'function') return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'video-retry-btn';
    btn.className = 'player-message-retry';
    btn.textContent = 'Retry';
    btn.addEventListener('click', (event) => {
      event.stopPropagation();
      this.retryLastSource();
    });
    el.appendChild(btn);
  }

  clearPlayerError() {
    try {
      if (typeof document === 'undefined') return;
      const el = document.getElementById('video-error-message');
      if (!el) return;
      el.textContent = '';
      el.hidden = true;
    } catch (_error) {
      // Error UI must never break the playback flow.
    }
  }

  /**
   * Build a user-facing fatal error: what failed (host/status when known)
   * plus a retry hint. Volume/mute state is untouched.
   */
  formatStreamErrorMessage(sourceUrl, error) {
    const err = error || {};
    const response = err.response || {};
    const statusCandidate = response.status ?? response.code ?? err.status ?? null;
    const status = /^\d{3}$/.test(String(statusCandidate ?? '')) ? statusCandidate : null;
    let host = '';
    try {
      const parsed = new URL(String(sourceUrl || ''), 'http://localhost');
      host = parsed.host && parsed.host !== 'localhost' ? parsed.host : '';
    } catch (_parseError) {
      host = '';
    }
    const what = host ? `Stream from ${host} failed to load` : 'Stream failed to load';
    const statusPart = status ? ` (HTTP ${status})` : '';
    const detail = typeof err.details === 'string' && err.details ? ` — ${err.details}` : '';
    return `${what}${statusPart}${detail}. Press Play to retry.`;
  }

  hasUserGesture() {
    try {
      if (typeof navigator !== 'undefined' && navigator.userActivation) {
        return navigator.userActivation.isActive === true;
      }
    } catch (_error) {
      // No User Activation API: treat as no gesture.
    }
    return false;
  }

  /**
   * The overlay <video> is reused across plays, so a muted=true left behind by
   * an earlier autoplay fallback would stick. A trusted user gesture means the
   * browser allows sound: start unmuted and preserve the volume level.
   */
  ensureUnmutedForUserGesture(videoElement) {
    const target = videoElement || this.videoElement;
    if (!target) return;
    if (!this.hasUserGesture()) return;
    if (target.muted) {
      logger.video.debug('User gesture active, starting unmuted', {
        source: this.currentSource
      });
      target.muted = false;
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
    this.lastKnownPosition = startPosition;
    this.attachPositionTracking(videoElement);
    this.clearPlayerError();

    try {
      await this.playbackEngine.load(videoElement, sourceUrl, {
        startPosition
      });

      this.ensureUnmutedForUserGesture(videoElement);
      this.consecutiveFatalNetworkErrors = 0;
      timer.end({ success: true });
      logger.video.info('Video source loaded', {
        url: sourceUrl,
        mode: this.getPlaybackMode()
      });
    } catch (error) {
      timer.end({ error: true });
      const superseded = error?.code === PLAYBACK_ERROR_CODES.LOAD_SUPERSEDED;
      if (superseded) {
        logger.video.debug('Video source load superseded by a newer session', {
          url: sourceUrl,
          code: error.code
        });
      } else {
        logger.video.error('Failed to load video source', {
          url: sourceUrl,
          code: error?.code || null,
          error: {
            message: error.message,
            stack: error.stack
          }
        });
      }
      // The token-cap path already rendered its own pill (with a Retry
      // button); a generic message must not paint over it. Superseded loads
      // must not toast — the user already moved on.
      if (!this.tokenRefreshCapExceeded && !superseded) {
        this.showPlayerError(this.formatStreamErrorMessage(sourceUrl, error));
      }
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

      await this.waitForInitialManifest(this.hls);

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

  /**
   * True for an hls.js ERROR payload whose HTTP response was a 403.
   * @param {object} data - hls.js ERROR event data
   * @returns {boolean}
   */
  isHls403(data) {
    const response = data && data.response;
    return Boolean(response && (response.code === 403 || response.status === 403));
  }

  /**
   * Decide whether a fatal 403 seen during the first manifest load is being
   * handled by the token-refresh path. setupHlsEventHandlers() runs before
   * the manifest-wait listener, so by the time this is asked the 403 handler
   * has already either started a refresh (isRefreshingToken), debounced the
   * error into a settle re-check (settleRecheckTimer), or tripped the cap.
   * Only the first two are worth waiting for.
   * @param {object} data - hls.js ERROR event data
   * @returns {boolean}
   */
  isRecoverable403(data) {
    if (!this.isHls403(data)) return false;
    if (this.tokenRefreshCapExceeded) return false;
    return this.isRefreshingToken || this.settleRecheckTimer != null;
  }

  /**
   * Wait for the first MANIFEST_PARSED of a fresh hls.js session.
   *
   * A fatal 403 here is the D-11 case: the cached stream token was stale, the
   * 403 handler has already called refreshManifestWithNewToken(), and the
   * refresh will `hls.loadSource(newUrl)` and fire a new MANIFEST_PARSED. So
   * a refreshable 403 does NOT reject; the wait simply continues. It rejects
   * on: a non-403 fatal error, a 403 once the refresh cap has tripped, a
   * failed refresh (see failPendingManifestWait), or `manifestTimeoutMs`
   * elapsing (PlaybackError MANIFEST_TIMEOUT). A wait whose session is torn
   * down by a newer loadSource() rejects with LOAD_SUPERSEDED so the
   * superseded caller can finish (e.g. unlock position persist) without
   * surfacing an error pill or a late MANIFEST_TIMEOUT toast.
   *
   * @param {import('hls.js').default} hlsInstance - the session to listen on
   * @returns {Promise<void>}
   */
  waitForInitialManifest(hlsInstance) {
    return new Promise((resolve, reject) => {
      let settled = false;
      let timeout = null;

      const detach = () => {
        settled = true;
        if (timeout) clearTimeout(timeout);
        timeout = null;
        hlsInstance.off(Hls.Events.MANIFEST_PARSED, onManifestParsed);
        hlsInstance.off(Hls.Events.ERROR, onError);
        if (this.pendingManifestWait && this.pendingManifestWait.hls === hlsInstance) {
          this.pendingManifestWait = null;
        }
      };

      const fail = (error) => {
        if (settled) return;
        detach();
        reject(error);
      };

      const cancel = () => {
        if (settled) return;
        detach();
        logger.video.debug('Manifest wait cancelled: session replaced', { source: this.currentSource });
        reject(new PlaybackError('Manifest wait cancelled: session replaced', {
          code: PLAYBACK_ERROR_CODES.LOAD_SUPERSEDED,
          mode: PLAYBACK_MODES.FAILED
        }));
      };

      const onManifestParsed = () => {
        if (settled) return;
        this.manifestLoadTime = Date.now();
        detach();
        resolve();
      };

      const onError = (_event, data) => {
        if (settled || !data || !data.fatal) return;
        if (this.isRecoverable403(data)) {
          logger.video.info('Fatal 403 during manifest load, waiting for the token refresh', {
            details: data.details,
            refreshing: this.isRefreshingToken,
            recheckScheduled: this.settleRecheckTimer != null,
            source: this.currentSource
          });
          return;
        }
        fail(data);
      };

      timeout = setTimeout(() => {
        fail(new PlaybackError(`Manifest did not load within ${this.manifestTimeoutMs} ms`, {
          code: PLAYBACK_ERROR_CODES.MANIFEST_TIMEOUT,
          mode: PLAYBACK_MODES.FAILED,
          details: {
            source: this.currentSource,
            refreshesInWindow: this.tokenRefreshTimestamps.length,
            refreshing: this.isRefreshingToken
          }
        }));
      }, this.manifestTimeoutMs);

      this.pendingManifestWait = { hls: hlsInstance, fail, cancel };
      hlsInstance.on(Hls.Events.MANIFEST_PARSED, onManifestParsed);
      hlsInstance.on(Hls.Events.ERROR, onError);
    });
  }

  /**
   * Reject the first-manifest wait of the current session, if one is still
   * pending. Called when the recovery the wait was relying on has failed for
   * good (token refresh failed / cap tripped) so loadSource() fails fast
   * instead of running into manifestTimeoutMs.
   * @param {unknown} error - rejection reason
   * @returns {boolean} true when a pending wait was rejected
   */
  failPendingManifestWait(error) {
    const pending = this.pendingManifestWait;
    if (!pending || pending.hls !== this.hls) return false;
    pending.fail(error);
    return true;
  }

  /**
   * Cancel the first-manifest wait of `hlsInstance` (timer and listeners) and
   * reject it with LOAD_SUPERSEDED so a superseded loadSource() settles
   * without showing an error pill.
   * @param {import('hls.js').default} hlsInstance
   */
  cancelPendingManifestWait(hlsInstance) {
    const pending = this.pendingManifestWait;
    if (!pending || pending.hls !== hlsInstance) return;
    pending.cancel();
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
      this.consecutiveFatalNetworkErrors = 0;
      if (!this.tokenRefreshCapExceeded) {
        this.clearPlayerError();
      }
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
      this.consecutiveFatalNetworkErrors = 0;
      if (!this.tokenRefreshCapExceeded) {
        this.clearPlayerError();
      }
      this.confirmTokenRefresh('FRAG_LOADED');
      logger.video.trace('Fragment loaded', {
        url: data.frag?.url,
        duration: data.frag?.duration,
        level: data.frag?.level
      });
    });

    this.hls.on(Hls.Events.FRAG_BUFFERED, () => {
      this.confirmTokenRefresh('FRAG_BUFFERED');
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
            if (is403Error) {
              // 403 while a refresh is in flight, inside the post-refresh
              // settle window, or after the cap tripped: do not startLoad()
              // here, that is what kept the old loop alive.
              if (this.shouldRefreshOn403()) {
                this.logTokenRefreshTrigger('Token expired (403), refreshing manifest with new token');
                this.refreshManifestWithNewToken();
              } else {
                this.handleIgnored403('Ignoring fatal 403', { fatal: true });
              }
            } else {
              this.consecutiveFatalNetworkErrors += 1;
              if (this.consecutiveFatalNetworkErrors === this.maxConsecutiveFatalNetworkErrors) {
                this.showPlayerError(this.formatStreamErrorMessage(this.currentSource, {
                  details,
                  response: response || null
                }));
              }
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
            this.showPlayerError(this.formatStreamErrorMessage(this.currentSource, {
              details,
              response: response || null
            }));
            this.destroyHlsInstance();
            break;
        }
      } else if (is403Error) {
        if (this.shouldRefreshOn403()) {
          this.logTokenRefreshTrigger('Non-fatal 403 error detected, refreshing manifest with new token');
          this.refreshManifestWithNewToken();
        } else {
          this.handleIgnored403('Ignoring non-fatal 403', { fatal: false });
        }
      } else {
        logger.video.warn('Non-fatal HLS error', { type, details });
      }
    });
  }

  /**
   * Drop refresh timestamps that fell out of the sliding window.
   */
  pruneTokenRefreshWindow(now = Date.now()) {
    const cutoff = now - this.tokenRefreshWindowMs;
    this.tokenRefreshTimestamps = this.tokenRefreshTimestamps.filter((ts) => ts > cutoff);
    return this.tokenRefreshTimestamps.length;
  }

  /**
   * A 403 should start a refresh only when none is in flight, the cap has not
   * tripped, and the previous refresh finished more than tokenRefreshSettleMs
   * ago (hls.js may still be draining the old fragment queue).
   */
  shouldRefreshOn403(now = Date.now()) {
    if (this.isRefreshingToken) return false;
    if (this.tokenRefreshCapExceeded) return false;
    if (this.settleMsRemaining(now) > 0) return false;
    if (this.pruneTokenRefreshWindow(now) >= this.maxTokenRefreshesPerWindow) return false;
    return true;
  }

  /**
   * Milliseconds left in the post-refresh settle window (0 when outside it).
   */
  settleMsRemaining(now = Date.now()) {
    if (!this.lastTokenRefreshCompletedAt) return 0;
    const elapsed = now - this.lastTokenRefreshCompletedAt;
    return elapsed < this.tokenRefreshSettleMs ? this.tokenRefreshSettleMs - elapsed : 0;
  }

  /**
   * A 403 that did not start a refresh. Inside the settle window it is treated
   * exactly like a refresh in flight: never trip the cap on it, because it may
   * be a stale echo from the fragment queue the last refresh replaced. A fatal
   * 403 there leaves hls stopped, so schedule one re-evaluation for when the
   * window closes. Outside the settle window a full window trips the cap.
   */
  handleIgnored403(label, { fatal = false } = {}, now = Date.now()) {
    if (this.tokenRefreshCapExceeded) {
      if (!this.ignored403LoggedAfterCap) {
        this.ignored403LoggedAfterCap = true;
        logger.video.debug(`${label} (cap exceeded; further 403s are not logged)`, {
          refreshesInWindow: this.tokenRefreshTimestamps.length
        });
      }
      return;
    }

    const settleRemaining = this.settleMsRemaining(now);
    const windowFull = this.pruneTokenRefreshWindow(now) >= this.maxTokenRefreshesPerWindow;
    if (windowFull && !this.isRefreshingToken && settleRemaining === 0) {
      this.handleTokenRefreshCapExceeded();
      return;
    }

    if (fatal && !this.isRefreshingToken && settleRemaining > 0) {
      this.scheduleSettleRecheck(settleRemaining);
    }

    logger.video.debug(label, {
      fatal,
      refreshing: this.isRefreshingToken,
      settleMsRemaining: settleRemaining,
      refreshesInWindow: this.tokenRefreshTimestamps.length,
      recheckScheduled: !!this.settleRecheckTimer
    });
  }

  /**
   * One timer per settle window. When it fires, the ignored fatal 403 gets the
   * decision it would have had outside the window: refresh, cap, or at least
   * restart hls so nothing ends in a silent stall.
   */
  scheduleSettleRecheck(delayMs) {
    if (this.settleRecheckTimer) return;
    const hlsInstance = this.hls;
    this.settleRecheckTimer = setTimeout(() => {
      this.settleRecheckTimer = null;
      if (!this.hls || this.hls !== hlsInstance) return;
      this.reevaluateAfterSettle();
    }, Math.max(0, delayMs));
  }

  reevaluateAfterSettle() {
    if (this.tokenRefreshCapExceeded) return;
    if (this.isRefreshingToken) return;
    const settleRemaining = this.settleMsRemaining();
    if (settleRemaining > 0) {
      // Another refresh completed meanwhile; wait for its window too.
      this.scheduleSettleRecheck(settleRemaining);
      return;
    }
    if (this.shouldRefreshOn403()) {
      this.logTokenRefreshTrigger('Settle window closed after fatal 403, refreshing manifest with new token');
      this.refreshManifestWithNewToken();
      return;
    }
    if (this.pruneTokenRefreshWindow() >= this.maxTokenRefreshesPerWindow) {
      this.handleTokenRefreshCapExceeded();
      return;
    }
    logger.video.warn('Settle window closed after fatal 403, resuming hls load');
    this.hls.startLoad();
  }

  /**
   * First refresh in a window is worth a warn; repeats are info so a flapping
   * CDN does not spam the console before the cap trips.
   */
  logTokenRefreshTrigger(message) {
    const inWindow = this.pruneTokenRefreshWindow();
    const meta = { refreshesInWindow: inWindow, source: this.currentSource };
    if (inWindow === 0) {
      logger.video.warn(message, meta);
    } else {
      logger.video.info(message, meta);
    }
  }

  /**
   * A fragment that loaded after a refresh is the only proof the new token
   * works; clear the sliding window then. MANIFEST_PARSED is not proof: the
   * manifest is served by this proxy and loads fine even when the CDN rejects
   * every segment.
   */
  confirmTokenRefresh(event) {
    if (!this.awaitingFragmentAfterRefresh) return;
    this.awaitingFragmentAfterRefresh = false;
    const attempts = this.tokenRefreshTimestamps.length;
    this.tokenRefreshTimestamps = [];
    logger.video.info('Token refresh confirmed by fragment load', { event, attempts });
  }

  /**
   * The window cap tripped: stop hls loading, keep the media element and its
   * position, tell the user what happened and how to fix it. Logged once.
   */
  handleTokenRefreshCapExceeded() {
    if (this.tokenRefreshCapExceeded) return;
    this.tokenRefreshCapExceeded = true;
    this.awaitingFragmentAfterRefresh = false;
    this.clearSettleRecheck();
    logger.video.error('Stream token rejected repeatedly, stopping token refresh loop', {
      refreshesInWindow: this.tokenRefreshTimestamps.length,
      windowMs: this.tokenRefreshWindowMs,
      position: this.getBestKnownPosition(),
      source: this.currentSource
    });
    try {
      if (this.hls) {
        this.hls.stopLoad();
      }
    } catch (error) {
      logger.video.debug('stopLoad failed after token cap', { message: error?.message });
    }
    this.showPlayerError(TOKEN_REJECTED_MESSAGE, { retryable: true });
    // A first load still waiting on a manifest can never succeed now.
    this.failPendingManifestWait(new PlaybackError(TOKEN_REJECTED_MESSAGE, {
      code: PLAYBACK_ERROR_CODES.FALLBACK_EXHAUSTED,
      mode: PLAYBACK_MODES.FAILED,
      details: { reason: 'token_refresh_cap', refreshesInWindow: this.tokenRefreshTimestamps.length }
    }));
  }

  stripRefreshParam(sourceUrl) {
    let baseSource = String(sourceUrl || '');
    const refreshParamMatch = baseSource.match(/[?&]_refresh=\d+/);
    if (refreshParamMatch) {
      const leadsQuery = refreshParamMatch[0].startsWith('?');
      baseSource = baseSource.replace(refreshParamMatch[0], leadsQuery ? '?' : '');
      baseSource = baseSource.replace(/\?&/, '?').replace(/[?&]$/, '');
    }
    return baseSource;
  }

  /**
   * `_refresh=` makes the server mint a fresh stream token instead of serving
   * its cached URL.
   */
  buildRefreshUrl(sourceUrl) {
    const baseSource = this.stripRefreshParam(sourceUrl);
    const separator = baseSource.includes('?') ? '&' : '?';
    return `${baseSource}${separator}_refresh=${Date.now()}`;
  }

  /**
   * User-driven retry after the token cap tripped (or any fatal error): fully
   * reload the same base URL with a fresh `_refresh`, resuming from the best
   * known position. loadSource() -> destroy() clears the window and the cap.
   * Wired to the "Retry" button that appendRetryButton() adds to the error
   * pill; also public so the UI layer can trigger it directly.
   */
  async retryLastSource() {
    const baseSource = this.stripRefreshParam(this.currentSource);
    const videoElement = this.videoElement;
    if (!baseSource || !videoElement) {
      logger.video.warn('Cannot retry: no source or video element', {
        hasSource: !!baseSource,
        hasVideoElement: !!videoElement
      });
      return false;
    }

    const startPosition = this.getBestKnownPosition();
    const refreshUrl = this.buildRefreshUrl(baseSource);
    logger.video.info('Retrying last source with fresh token', { refreshUrl, startPosition });
    await this.loadSource(videoElement, refreshUrl, { startPosition });
    try {
      await this.play();
    } catch (error) {
      logger.video.warn('Could not auto-play after retry', { message: error?.message });
    }
    return true;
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

    this.ensureUnmutedForUserGesture(this.videoElement);
    await this.videoElement.play();
  }

  pause() {
    this.playbackEngine.pause();
  }

  pauseHtmlVideo() {
    if (!this.videoElement) {
      logger.video.debug('Pause requested with no video element, ignoring');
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
   *
   * Bounded by a sliding window (maxTokenRefreshesPerWindow per
   * tokenRefreshWindowMs). The window is cleared only by confirmTokenRefresh()
   * once a fragment loads with the new token; MANIFEST_PARSED is not proof.
   */
  async refreshManifestWithNewToken() {
    if (this.isRefreshingToken) {
      logger.video.debug('Token refresh already in progress, skipping');
      return;
    }

    if (this.tokenRefreshCapExceeded) {
      logger.video.debug('Token refresh cap already exceeded, skipping');
      return;
    }

    const now = Date.now();
    if (this.pruneTokenRefreshWindow(now) >= this.maxTokenRefreshesPerWindow) {
      this.handleTokenRefreshCapExceeded();
      return;
    }

    this.isRefreshingToken = true;
    this.tokenRefreshTimestamps.push(now);
    const attempt = this.tokenRefreshTimestamps.length;
    // Captured before any await: destroy() + loadSource() may swap sessions
    // while we wait, and a stale continuation must not touch the new one.
    const hlsInstance = this.hls;
    const isCurrentSession = () => this.hls === hlsInstance;

    try {
      if (!this.hls) {
        // No engine left to reload: the stream is dead and nothing below can
        // recover it, so say so instead of leaving a silent 0:00 pause.
        logger.video.error('Cannot refresh token: HLS instance is null', {
          hasSource: !!this.currentSource,
          hasVideoElement: !!this.videoElement
        });
        this.showPlayerError(this.formatStreamErrorMessage(this.currentSource, {
          details: 'token refresh failed'
        }));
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

      // hls.js resets the media clock while it reloads, so currentTime can be
      // 0 here even though the user was minutes in; the tracked position wins.
      const liveTime = Number(this.videoElement.currentTime) || 0;
      const currentTime = Math.max(liveTime, Number(this.lastKnownPosition) || 0);
      const wasPlaying = !this.videoElement.paused;

      logger.video.info('Refreshing manifest with new token', {
        currentTime,
        liveTime,
        wasPlaying,
        attempt,
        maxPerWindow: this.maxTokenRefreshesPerWindow,
        timeSinceLoad: this.manifestLoadTime ? Math.floor((Date.now() - this.manifestLoadTime) / 1000) : 0,
        source: this.currentSource
      });

      const refreshUrl = this.buildRefreshUrl(this.currentSource);

      hlsInstance.loadSource(refreshUrl);
      this.manifestLoadTime = Date.now();

      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          hlsInstance.off(Hls.Events.MANIFEST_PARSED, onParsed);
          hlsInstance.off(Hls.Events.ERROR, onError);
          // Treated like a fatal reload error below: hls must not be left
          // waiting on a manifest that never arrives.
          const failure = new Error('Manifest refresh timeout after 10s');
          failure.hlsFatal = true;
          failure.timedOut = true;
          reject(failure);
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
            const failure = new Error(`Manifest refresh failed: ${data.details}`);
            failure.hlsFatal = true;
            reject(failure);
          }
        };

        hlsInstance.on(Hls.Events.MANIFEST_PARSED, onParsed);
        hlsInstance.on(Hls.Events.ERROR, onError);
      });

      if (!isCurrentSession()) {
        logger.video.debug('Refresh finished for a replaced session, ignoring', { attempt });
        return;
      }

      // Manifest parsed: the window stays counted until a fragment proves the
      // token; from here on the 2 s settle window applies to new 403s.
      this.awaitingFragmentAfterRefresh = true;
      this.lastTokenRefreshCompletedAt = Date.now();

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

      logger.video.info('Manifest refreshed, waiting for a fragment to confirm the token', {
        newTime: this.videoElement.currentTime,
        wasPlaying,
        attempt
      });
    } catch (error) {
      if (!isCurrentSession()) {
        logger.video.debug('Refresh failed for a replaced session, ignoring', {
          error: error?.message,
          attempt
        });
        return;
      }
      logger.video.error('Failed to refresh manifest', {
        error: error.message,
        attempt,
        timedOut: Boolean(error.timedOut),
        source: this.currentSource
      });
      // A fatal error or timeout during the reload leaves hls stopped. Either
      // resume so the next 403 re-enters this bounded path, or trip the cap.
      // A first load that was waiting on this refresh fails instead
      // (handleTokenRefreshCapExceeded rejects it too): the user gets one
      // clear failure and a Retry, not a silent background retry that may
      // start the video after the UI already said it failed.
      if (error && error.hlsFatal && this.hls && !this.tokenRefreshCapExceeded) {
        if (this.pruneTokenRefreshWindow() >= this.maxTokenRefreshesPerWindow) {
          this.handleTokenRefreshCapExceeded();
        } else if (!this.failPendingManifestWait(error)) {
          this.hls.startLoad();
        }
      } else {
        this.failPendingManifestWait(error);
      }
    } finally {
      // destroy() already reset the flag for the new session; a stale
      // continuation must not clear a refresh the new session started.
      if (isCurrentSession()) {
        this.isRefreshingToken = false;
      }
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

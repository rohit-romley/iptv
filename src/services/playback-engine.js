import { logger } from '../utils/logger.js';
import {
  PLAYBACK_MODES,
  PLAYBACK_ERROR_CODES,
  PlaybackError,
  normalizePlaybackError
} from './playback-errors.js';

class PlaybackEngine {
  constructor(options = {}) {
    this.options = options;
    this.mode = PLAYBACK_MODES.FALLBACK;
    this.videoElement = null;
    this.currentSource = null;
    this.nativePlaybackActive = false;
    this.nativeEventUnsubscribe = null;
    this.isSwitchingToFallback = false;
  }

  getMode() {
    return this.mode;
  }

  isElectronEnvironment() {
    return typeof window !== 'undefined' && !!window.electronAPI;
  }

  hasNativeApi() {
    return this.isElectronEnvironment() && typeof window.electronAPI.startNativePlayback === 'function';
  }

  async load(videoElement, sourceUrl, options = {}) {
    this.videoElement = videoElement;
    this.currentSource = sourceUrl;
    const startPosition = Number(options.startPosition || 0);

    if (this.hasNativeApi()) {
      try {
        await this.startNativePlayback(sourceUrl, startPosition);
        this.setMode(PLAYBACK_MODES.NATIVE, { sourceUrl });
        return;
      } catch (nativeError) {
        const normalizedNativeError = normalizePlaybackError(nativeError, {
          code: PLAYBACK_ERROR_CODES.NATIVE_START_FAILURE,
          mode: PLAYBACK_MODES.NATIVE,
          message: 'Native playback failed to start'
        });

        logger.video.warn('Native playback start failed, switching to fallback', {
          source: sourceUrl,
          code: normalizedNativeError.code,
          message: normalizedNativeError.message
        });

        return this.switchToFallback({
          sourceUrl,
          startPosition,
          reason: 'native_start_failed',
          error: normalizedNativeError
        });
      }
    }

    return this.switchToFallback({
      sourceUrl,
      startPosition,
      reason: this.isElectronEnvironment() ? 'native_api_unavailable' : 'web_hls_only'
    });
  }

  async switchToFallback({ sourceUrl, startPosition = 0, reason = 'unknown', error = null } = {}) {
    try {
      await this.stopNativePlaybackSafe();

      if (typeof this.options.loadFallback !== 'function') {
        throw new PlaybackError('Fallback loader is not configured', {
          code: PLAYBACK_ERROR_CODES.FALLBACK_LOAD_FAILURE,
          mode: PLAYBACK_MODES.FAILED
        });
      }

      await this.options.loadFallback(this.videoElement, sourceUrl, { startPosition });
      this.setMode(PLAYBACK_MODES.FALLBACK, {
        reason,
        sourceUrl,
        errorCode: error?.code || null
      });
    } catch (fallbackError) {
      const normalizedFallbackError = normalizePlaybackError(fallbackError, {
        code: PLAYBACK_ERROR_CODES.FALLBACK_EXHAUSTED,
        mode: PLAYBACK_MODES.FAILED,
        message: 'Fallback playback failed'
      });

      this.setMode(PLAYBACK_MODES.FAILED, {
        reason: 'fallback_failed',
        sourceUrl,
        errorCode: normalizedFallbackError.code
      });

      throw normalizedFallbackError;
    }
  }

  async startNativePlayback(sourceUrl, startPosition = 0) {
    if (!this.hasNativeApi()) {
      throw new PlaybackError('Native playback API is not available', {
        code: PLAYBACK_ERROR_CODES.NATIVE_UNAVAILABLE,
        mode: PLAYBACK_MODES.NATIVE
      });
    }

    if (typeof this.options.destroyFallback === 'function') {
      this.options.destroyFallback();
    }

    await this.stopNativePlaybackSafe();
    this.attachNativeEventListener();

    const payload = {
      url: sourceUrl,
      startPosition
    };

    const result = await window.electronAPI.startNativePlayback(payload);
    if (result && result.ok === false) {
      throw new PlaybackError(result.error || 'Native playback rejected', {
        code: PLAYBACK_ERROR_CODES.NATIVE_START_FAILURE,
        mode: PLAYBACK_MODES.NATIVE,
        details: result
      });
    }

    this.nativePlaybackActive = true;
  }

  async handleNativeRuntimeError(nativeEvent = {}) {
    if (this.isSwitchingToFallback || !this.currentSource) {
      return;
    }

    this.isSwitchingToFallback = true;

    try {
      const startPosition = this.resolveResumePosition(nativeEvent.position);
      const runtimeError = new PlaybackError(nativeEvent.message || 'Native playback runtime failure', {
        code: PLAYBACK_ERROR_CODES.NATIVE_RUNTIME_FAILURE,
        mode: PLAYBACK_MODES.NATIVE,
        details: nativeEvent
      });

      logger.video.warn('Native playback runtime error, attempting fallback', {
        source: this.currentSource,
        position: startPosition,
        code: runtimeError.code
      });

      await this.switchToFallback({
        sourceUrl: this.currentSource,
        startPosition,
        reason: 'native_runtime_error',
        error: runtimeError
      });
    } finally {
      this.isSwitchingToFallback = false;
    }
  }

  resolveResumePosition(explicitPosition) {
    if (Number.isFinite(explicitPosition) && explicitPosition > 0) {
      return explicitPosition;
    }

    if (typeof this.options.getFallbackCurrentTime === 'function') {
      const currentTime = Number(this.options.getFallbackCurrentTime() || 0);
      if (Number.isFinite(currentTime) && currentTime > 0) {
        return currentTime;
      }
    }

    return 0;
  }

  attachNativeEventListener() {
    if (!this.isElectronEnvironment() || this.nativeEventUnsubscribe) {
      return;
    }

    if (typeof window.electronAPI.onPlaybackEvent !== 'function') {
      return;
    }

    const unsubscribe = window.electronAPI.onPlaybackEvent((event = {}) => {
      if (event.type !== 'error' && event.state !== 'error') {
        return;
      }

      this.handleNativeRuntimeError(event).catch((error) => {
        logger.video.error('Failed to handle native runtime error', {
          message: error.message
        });
      });
    });

    if (typeof unsubscribe === 'function') {
      this.nativeEventUnsubscribe = unsubscribe;
    }
  }

  async play() {
    if (this.mode === PLAYBACK_MODES.NATIVE && this.isElectronEnvironment() && typeof window.electronAPI.playNativePlayback === 'function') {
      await window.electronAPI.playNativePlayback();
      return;
    }

    if (typeof this.options.playFallback === 'function') {
      await this.options.playFallback();
    }
  }

  pause() {
    if (this.mode === PLAYBACK_MODES.NATIVE && this.isElectronEnvironment() && typeof window.electronAPI.pauseNativePlayback === 'function') {
      window.electronAPI.pauseNativePlayback();
      return;
    }

    if (typeof this.options.pauseFallback === 'function') {
      this.options.pauseFallback();
    }
  }

  setVolume(volume) {
    if (this.mode === PLAYBACK_MODES.NATIVE && this.isElectronEnvironment() && typeof window.electronAPI.setNativePlaybackVolume === 'function') {
      window.electronAPI.setNativePlaybackVolume(volume);
      return;
    }

    if (typeof this.options.setFallbackVolume === 'function') {
      this.options.setFallbackVolume(volume);
    }
  }

  seek(time) {
    if (this.mode === PLAYBACK_MODES.NATIVE && this.isElectronEnvironment() && typeof window.electronAPI.seekNativePlayback === 'function') {
      window.electronAPI.seekNativePlayback(time);
      return;
    }

    if (typeof this.options.seekFallback === 'function') {
      this.options.seekFallback(time);
    }
  }

  async stopNativePlaybackSafe() {
    if (!this.isElectronEnvironment()) {
      return;
    }

    if (typeof window.electronAPI.stopNativePlayback !== 'function') {
      this.nativePlaybackActive = false;
      return;
    }

    try {
      await window.electronAPI.stopNativePlayback();
    } catch (error) {
      logger.video.warn('Failed to stop native playback cleanly', {
        message: error.message
      });
    } finally {
      this.nativePlaybackActive = false;
    }
  }

  async destroy() {
    await this.stopNativePlaybackSafe();

    if (typeof this.options.destroyFallback === 'function') {
      this.options.destroyFallback();
    }

    if (this.nativeEventUnsubscribe) {
      this.nativeEventUnsubscribe();
      this.nativeEventUnsubscribe = null;
    }

    this.videoElement = null;
    this.currentSource = null;
    this.isSwitchingToFallback = false;
  }

  setMode(nextMode, details = {}) {
    this.mode = nextMode;

    if (typeof this.options.onModeChange === 'function') {
      this.options.onModeChange(nextMode, details);
    }
  }
}

export { PlaybackEngine };
export default PlaybackEngine;

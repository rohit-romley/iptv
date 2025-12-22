/**
 * Video Player Service
 * Manages HLS video playback with comprehensive logging
 */

import Hls from 'hls.js';
import { logger } from '../utils/logger.js';

class VideoPlayer {
  constructor() {
    this.hls = null;
    this.videoElement = null;
    this.currentSource = null;
    logger.video.info('VideoPlayer service initialized');
  }

  isSupported() {
    const supported = Hls.isSupported();
    logger.video.debug('HLS support check', { supported, userAgent: navigator.userAgent });
    return supported;
  }

  destroy() {
    if (this.hls) {
      logger.video.debug('Destroying HLS instance', { source: this.currentSource });
      this.hls.destroy();
      this.hls = null;
    }
    this.currentSource = null;
  }

  async loadSource(videoElement, sourceUrl) {
    logger.video.info('Loading video source', { url: sourceUrl });
    const timer = logger.startTimer(`loadSource: ${sourceUrl}`);

    this.videoElement = videoElement;
    this.currentSource = sourceUrl;

    // Destroy previous instance
    this.destroy();

    try {
      if (Hls.isSupported()) {
        logger.video.debug('Using HLS.js for playback');
        
        this.hls = new Hls({
          enableWorker: true,
          lowLatencyMode: true,
          debug: false
        });

        this.setupHlsEventHandlers();
        
        this.hls.loadSource(sourceUrl);
        this.hls.attachMedia(videoElement);

        // Wait for manifest to be parsed
        return new Promise((resolve, reject) => {
          const onManifestParsed = () => {
            const duration = timer.end({ success: true });
            logger.video.info('HLS manifest parsed', {
              url: sourceUrl,
              duration: `${duration.toFixed(2)}ms`,
              levels: this.hls.levels.length
            });
            
            this.hls.off(Hls.Events.MANIFEST_PARSED, onManifestParsed);
            this.hls.off(Hls.Events.ERROR, onError);
            resolve();
          };

          const onError = (event, data) => {
            if (data.fatal) {
              timer.end({ error: true });
              this.hls.off(Hls.Events.MANIFEST_PARSED, onManifestParsed);
              this.hls.off(Hls.Events.ERROR, onError);
              reject(data);
            }
          };

          this.hls.on(Hls.Events.MANIFEST_PARSED, onManifestParsed);
          this.hls.on(Hls.Events.ERROR, onError);
        });

      } else if (videoElement.canPlayType('application/vnd.apple.mpegurl')) {
        logger.video.debug('Using native HLS support (Safari)');
        videoElement.src = sourceUrl;

        return new Promise((resolve, reject) => {
          const onLoadedMetadata = () => {
            const duration = timer.end({ success: true });
            logger.video.info('Video metadata loaded', {
              url: sourceUrl,
              duration: `${duration.toFixed(2)}ms`,
              videoDuration: videoElement.duration
            });
            videoElement.removeEventListener('loadedmetadata', onLoadedMetadata);
            videoElement.removeEventListener('error', onError);
            resolve();
          };

          const onError = (error) => {
            timer.end({ error: true });
            logger.video.error('Video load error', {
              url: sourceUrl,
              error: error.message || 'Unknown error'
            });
            videoElement.removeEventListener('loadedmetadata', onLoadedMetadata);
            videoElement.removeEventListener('error', onError);
            reject(error);
          };

          videoElement.addEventListener('loadedmetadata', onLoadedMetadata);
          videoElement.addEventListener('error', onError);
        });

      } else {
        timer.end({ error: true });
        const error = new Error('HLS not supported in this browser');
        logger.video.error('HLS not supported', {
          userAgent: navigator.userAgent
        });
        throw error;
      }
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

  setupHlsEventHandlers() {
    if (!this.hls) return;

    // Manifest loaded
    this.hls.on(Hls.Events.MANIFEST_LOADED, (event, data) => {
      logger.video.debug('Manifest loaded', {
        url: data.url,
        levels: data.levels?.length || 0
      });
    });

    // Level loaded
    this.hls.on(Hls.Events.LEVEL_LOADED, (event, data) => {
      logger.video.trace('Level loaded', {
        level: data.level,
        duration: data.details?.totalduration
      });
    });

    // Fragment loaded
    this.hls.on(Hls.Events.FRAG_LOADED, (event, data) => {
      logger.video.trace('Fragment loaded', {
        url: data.frag?.url,
        duration: data.frag?.duration,
        level: data.frag?.level
      });
    });

    // Level switched
    this.hls.on(Hls.Events.LEVEL_SWITCHED, (event, data) => {
      logger.video.debug('Level switched', {
        level: data.level,
        bitrate: this.hls.levels[data.level]?.bitrate
      });
    });

    // Error handling
    this.hls.on(Hls.Events.ERROR, (event, data) => {
      const { type, details, fatal, response } = data;

      if (fatal) {
        logger.video.error('Fatal HLS error', {
          type,
          details,
          url: this.currentSource,
          response: response ? {
            code: response.code,
            text: response.text
          } : null
        });

        switch (type) {
          case Hls.ErrorTypes.NETWORK_ERROR:
            logger.video.warn('Network error, attempting recovery');
            this.hls.startLoad();
            break;
          case Hls.ErrorTypes.MEDIA_ERROR:
            logger.video.warn('Media error, attempting recovery');
            this.hls.recoverMediaError();
            break;
          default:
            logger.video.error('Unrecoverable error', { type, details });
            this.destroy();
            break;
        }
      } else {
        logger.video.warn('Non-fatal HLS error', {
          type,
          details
        });
      }
    });
  }

  async play() {
    if (!this.videoElement) {
      logger.video.error('Cannot play: no video element');
      return;
    }

    try {
      logger.video.debug('Starting playback', { source: this.currentSource });
      await this.videoElement.play();
      logger.video.info('Playback started', { source: this.currentSource });
    } catch (error) {
      logger.video.error('Playback failed', {
        source: this.currentSource,
        error: {
          message: error.message,
          name: error.name
        }
      });
      throw error;
    }
  }

  pause() {
    if (!this.videoElement) {
      logger.video.error('Cannot pause: no video element');
      return;
    }

    logger.video.debug('Pausing playback', { source: this.currentSource });
    this.videoElement.pause();
  }

  setVolume(volume) {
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
    if (!this.videoElement) {
      logger.video.error('Cannot seek: no video element');
      return;
    }

    logger.video.debug('Seeking', { time, source: this.currentSource });
    this.videoElement.currentTime = time;
  }
}

export { VideoPlayer };
export default VideoPlayer;


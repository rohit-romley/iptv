/**
 * Subtitle Manager
 * Frontend service for managing subtitles
 */

import { logger } from '../utils/logger.js';
import { apiService } from './api.js';
import { escapeHtml } from '../utils/dom.js';

const SUBTITLE_SIZE_KEY = 'iptv_subtitle_size';
const SUBTITLE_BG_KEY = 'iptv_subtitle_bg';
const SUBTITLE_SIZE_VALUES = ['small', 'medium', 'large'];
const SUBTITLE_SIZE_REM = {
  small: '1rem',
  medium: '1.25rem',
  large: '1.5rem'
};

class SubtitleManager {
  constructor() {
    this.currentTrack = null;
    this.currentCacheId = null;
    this.offsetMs = 0;
    this.preferredLanguage = localStorage.getItem('subtitleLang') || 'en';
    this.subtitleSize = this.readStoredSubtitleSize();
    this.subtitleBgEnabled = this.readStoredSubtitleBg();
    this.currentContent = null;
    this.isSearching = false;
    this.isLoading = false;
  }

  readStoredSubtitleSize() {
    const stored = localStorage.getItem(SUBTITLE_SIZE_KEY);
    return SUBTITLE_SIZE_VALUES.includes(stored) ? stored : 'medium';
  }

  readStoredSubtitleBg() {
    const stored = localStorage.getItem(SUBTITLE_BG_KEY);
    if (stored === '0') return false;
    if (stored === '1') return true;
    return true;
  }

  applySubtitleAppearance() {
    const sizeRem = SUBTITLE_SIZE_REM[this.subtitleSize] || SUBTITLE_SIZE_REM.medium;
    const cueBg = this.subtitleBgEnabled ? 'rgba(0, 0, 0, 0.65)' : 'transparent';
    const targets = [document.documentElement];
    const videoOverlay = document.getElementById('video-overlay');
    if (videoOverlay) {
      targets.push(videoOverlay);
    }
    for (const target of targets) {
      target.style.setProperty('--cue-size', sizeRem);
      target.style.setProperty('--cue-bg', cueBg);
    }
  }

  setSubtitleSize(size) {
    const next = SUBTITLE_SIZE_VALUES.includes(size) ? size : 'medium';
    this.subtitleSize = next;
    localStorage.setItem(SUBTITLE_SIZE_KEY, next);
    this.applySubtitleAppearance();
    logger.info('Subtitle size changed', { size: next }, 'SUBTITLE');
  }

  setSubtitleBackground(enabled) {
    this.subtitleBgEnabled = Boolean(enabled);
    localStorage.setItem(SUBTITLE_BG_KEY, this.subtitleBgEnabled ? '1' : '0');
    this.applySubtitleAppearance();
    logger.info('Subtitle background changed', { enabled: this.subtitleBgEnabled }, 'SUBTITLE');
  }

  syncAppearanceControls() {
    if (this.elements.subtitleSize) {
      this.elements.subtitleSize.value = this.subtitleSize;
    }
    if (this.elements.subtitleBg) {
      this.elements.subtitleBg.checked = this.subtitleBgEnabled;
    }
  }

  ensureAppearanceControls() {
    const modal = this.elements.subtitleModal;
    if (!modal) return;

    let sizeSelect = modal.querySelector('#subtitle-size');
    let bgCheckbox = modal.querySelector('#subtitle-bg');

    if (!sizeSelect || !bgCheckbox) {
      const modalControls = modal.querySelector('.modal-controls');
      if (!modalControls) return;

      const row = document.createElement('div');
      row.className = 'modal-controls subtitle-appearance';
      row.innerHTML = `
        <select id="subtitle-size" class="language-select" aria-label="Subtitle size">
          <option value="small">Small</option>
          <option value="medium">Medium</option>
          <option value="large">Large</option>
        </select>
        <label class="subtitle-bg-toggle">
          <input type="checkbox" id="subtitle-bg" checked>
          Background behind text
        </label>
      `;
      modalControls.insertAdjacentElement('afterend', row);
      sizeSelect = row.querySelector('#subtitle-size');
      bgCheckbox = row.querySelector('#subtitle-bg');
    }

    this.elements.subtitleSize = sizeSelect;
    this.elements.subtitleBg = bgCheckbox;
  }

  /**
   * Initialize subtitle manager with UI elements
   */
  init(elements) {
    this.elements = elements;
    this.ensureAppearanceControls();
    this.applySubtitleAppearance();
    this.syncAppearanceControls();
    this.attachEventListeners();
    logger.info('Subtitle manager initialized', {}, 'SUBTITLE');
  }

  /**
   * Attach event listeners to UI elements
   */
  attachEventListeners() {
    // CC button click
    if (this.elements.subtitleBtn) {
      this.elements.subtitleBtn.addEventListener('click', () => this.openSubtitleModal());
    }

    // Language selector
    if (this.elements.subtitleLanguage) {
      this.elements.subtitleLanguage.addEventListener('change', (e) => {
        this.preferredLanguage = e.target.value;
        localStorage.setItem('subtitleLang', this.preferredLanguage);
        logger.info('Language preference changed', { language: this.preferredLanguage }, 'SUBTITLE');
      });
    }

    if (this.elements.subtitleSize) {
      this.elements.subtitleSize.addEventListener('change', (e) => {
        this.setSubtitleSize(e.target.value);
      });
    }

    if (this.elements.subtitleBg) {
      this.elements.subtitleBg.addEventListener('change', (e) => {
        this.setSubtitleBackground(e.target.checked);
      });
    }

    // Search button - always force refresh when user explicitly clicks
    if (this.elements.subtitleSearch) {
      this.elements.subtitleSearch.addEventListener('click', () => this.searchSubtitles(true));
    }

    // Sync offset slider
    if (this.elements.syncOffset) {
      this.elements.syncOffset.addEventListener('input', (e) => {
        const offset = parseFloat(e.target.value);
        this.updateSyncDisplay(offset);
      });

      this.elements.syncOffset.addEventListener('change', (e) => {
        const offset = parseFloat(e.target.value);
        this.applySyncOffset(offset);
      });
    }

    // Close buttons (X button and Close button)
    if (this.elements.subtitleClose) {
      this.elements.subtitleClose.addEventListener('click', () => this.closeSubtitleModal());
    }
    if (this.elements.subtitleModalClose) {
      this.elements.subtitleModalClose.addEventListener('click', () => this.closeSubtitleModal());
    }

    // Remove subtitles button
    if (this.elements.subtitleRemove) {
      this.elements.subtitleRemove.addEventListener('click', () => this.removeSubtitles());
    }
  }

  /**
   * Show or hide the overlay CC button.
   * Live is always hidden. Visibility uses both the hidden attribute and
   * style.display so neither leftover HTML hidden nor CSS display:none wins.
   */
  showButton(show, contentType = null) {
    if (!this.elements.subtitleBtn) return;

    const btn = this.elements.subtitleBtn;
    const shouldShow = Boolean(show) && contentType !== 'live';

    if (shouldShow) {
      btn.removeAttribute('hidden');
      btn.style.display = 'inline-flex';
      this.fetchQuota();
    } else {
      btn.setAttribute('hidden', '');
      btn.style.display = 'none';
    }

    logger.debug('Subtitle button visibility', { show: shouldShow, contentType }, 'SUBTITLE');
  }

  /**
   * Fetch current API quota
   */
  async fetchQuota() {
    try {
      const response = await fetch('/api/subtitles/quota');
      if (!response.ok) return;
      
      const quota = await response.json();
      this.updateQuotaDisplay(quota);
    } catch (error) {
      logger.debug('Failed to fetch quota', { error: error.message }, 'SUBTITLE');
    }
  }

  /**
   * Store current playing content metadata
   */
  setCurrentContent(content) {
    this.currentContent = content;
    logger.debug('Current content set', content, 'SUBTITLE');
  }

  /**
   * Toggle subtitle search modal (open if closed, close if open)
   */
  openSubtitleModal() {
    if (!this.elements.subtitleModal || !this.currentContent) return;

    // If modal is already open, close it
    if (this.elements.subtitleModal.classList.contains('active')) {
      this.closeSubtitleModal();
      return;
    }

    // Set language selector to preferred language
    if (this.elements.subtitleLanguage) {
      this.elements.subtitleLanguage.value = this.preferredLanguage;
    }

    this.syncAppearanceControls();
    this.applySubtitleAppearance();

    // Reset sync offset display (but keep the actual offset)
    if (this.elements.syncOffset) {
      const currentOffset = this.offsetMs / 1000;
      this.elements.syncOffset.value = currentOffset.toString();
      this.updateSyncDisplay(currentOffset);
    }

    // Show modal
    this.elements.subtitleModal.classList.add('active');

    // Auto-search on open
    this.searchSubtitles();

    logger.info('Subtitle modal opened', {}, 'SUBTITLE');
  }

  /**
   * Close subtitle modal
   */
  closeSubtitleModal() {
    if (!this.elements.subtitleModal) return;
    this.elements.subtitleModal.classList.remove('active');
    logger.info('Subtitle modal closed', {}, 'SUBTITLE');
  }

  /**
   * Search for subtitles
   * @param {boolean} forceRefresh - When true, bypasses cache to get fresh results from OpenSubtitles
   */
  async searchSubtitles(forceRefresh = false) {
    if (!this.currentContent) {
      logger.warn('No content set for subtitle search', {}, 'SUBTITLE');
      return;
    }
    
    if (this.isSearching) {
      logger.debug('Search already in progress, skipping', {}, 'SUBTITLE');
      return;
    }

    this.isSearching = true;
    this.showLoading(forceRefresh ? 'Searching OpenSubtitles...' : 'Searching...');

    try {
      const params = {
        vodId: this.currentContent.vodId,
        title: this.currentContent.title,
        year: this.currentContent.year || '',
        season: this.currentContent.season || '',
        episode: this.currentContent.episode || '',
        language: this.preferredLanguage
      };

      // Add refresh flag when user explicitly clicks Search
      if (forceRefresh) {
        params.refresh = 'true';
      }

      logger.info('Searching for subtitles', { ...params, forceRefresh }, 'SUBTITLE');
      logger.info('[STALKER CHECK] Subtitle architecture explanation', {
        stalkerPortal: 'Subtitles are NOT stored on the Stalker portal (STB_HOSTNAME)',
        subtitleSource: 'Subtitles are fetched from OpenSubtitles API (api.opensubtitles.com)',
        cacheLocation: 'Subtitles are cached on YOUR iptv-proxy server (SQLite: db/subtitles.db)',
        crossDevice: 'If another device sees same subtitles, they are using the same iptv-proxy URL',
        browserStorage: 'Browser only stores language preference in localStorage'
      }, 'SUBTITLE');
      logger.info('[STORAGE] Checking iptv-proxy SQLite cache...', {
        endpoint: '/api/subtitles/search',
        note: 'This cache is on the iptv-proxy server, NOT on the Stalker portal'
      }, 'SUBTITLE');

      const response = await fetch(`/api/subtitles/search?${new URLSearchParams(params)}`);
      
      if (!response.ok) {
        throw new Error(`Search failed: ${response.statusText}`);
      }

      const data = await response.json();

      // Update quota display
      this.updateQuotaDisplay(data.quota);

      // Display results - never auto-load, always show the list
      this.displayResults(data.results, data.cached);

      logger.info('Subtitle search complete', { 
        count: data.results.length, 
        cached: data.cached,
        forceRefresh,
        storageInfo: data.cached 
          ? 'FOUND IN SERVER CACHE - subtitle already stored in SQLite database'
          : 'SEARCHED OPENSUBTITLES API - results fetched from external API'
      }, 'SUBTITLE');

    } catch (error) {
      logger.error('Subtitle search failed', { error: error.message }, 'SUBTITLE');
      this.showError('Failed to search subtitles: ' + error.message);
    } finally {
      this.isSearching = false;
    }
  }

  /**
   * Display search results - always shows the list, never auto-loads
   * @param {Array} results - Array of subtitle results
   * @param {boolean} cached - Whether results are from cache
   */
  displayResults(results, cached = false) {
    if (!this.elements.subtitleResults) {
      logger.error('subtitleResults element not found', {}, 'SUBTITLE');
      return;
    }

    if (results.length === 0) {
      this.elements.subtitleResults.innerHTML = `
        <p class="no-results">
          No subtitles found. Try a different language or check back later.
        </p>
      `;
      return;
    }

    // Show status message if subtitles are already loaded
    let statusHtml = '';
    if (this.currentTrack) {
      statusHtml = `
        <div style="padding: 0.75rem; margin-bottom: 0.5rem; background: var(--bg-dark); border-radius: 8px; border: 1px solid var(--accent); color: var(--text); text-align: center; font-size: 0.875rem;">
          ✅ Subtitles currently active • Click below to reload or switch
        </div>
      `;
    }

    // Display results - always show the list
    // Each result may have its own cached property, or fall back to the overall cached flag
    const resultsHtml = results.map(result => {
      const isCached = result.cached === true || (cached && !result.downloadCount);
      const safeRelease = escapeHtml(result.release || 'Unknown release');
      const safeFileId = escapeHtml(String(result.fileId ?? ''));
      const fpsLabel = result.fps != null && result.fps !== '' ? escapeHtml(String(result.fps)) : '';
      return `
      <div class="subtitle-result${isCached ? ' subtitle-result-cached' : ''}" data-file-id="${safeFileId}">
        <div class="subtitle-result-info">
          <div class="subtitle-result-name">${safeRelease}</div>
          <div class="subtitle-result-meta">
            ${result.downloadCount ? `👥 ${result.downloadCount.toLocaleString()} downloads` : ''}
            ${result.hearingImpaired ? ' • 👂 SDH/CC' : ''}
            ${fpsLabel ? ` • ${fpsLabel} FPS` : ''}
            ${isCached ? ' • 💾 Cached' : ''}
          </div>
        </div>
        <button class="subtitle-result-load" data-file-id="${safeFileId}" data-release="${safeRelease}">
          ${isCached ? 'Load' : 'Load'}
        </button>
      </div>
    `;
    }).join('');

    this.elements.subtitleResults.innerHTML = statusHtml + resultsHtml;
    
    logger.debug('Results displayed', { count: results.length, hasActiveTrack: !!this.currentTrack }, 'SUBTITLE');

    // Attach click handlers
    this.elements.subtitleResults.querySelectorAll('.subtitle-result-load').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const fileId = e.target.dataset.fileId;
        const release = e.target.dataset.release;
        this.loadSubtitle(fileId, release);
      });
    });
  }

  /**
   * Load a subtitle
   */
  async loadSubtitle(fileId, releaseName = '') {
    if (this.isLoading) return;

    this.isLoading = true;
    this.showLoading('Loading subtitle...');

    try {
      const body = {
        fileId,
        vodId: this.currentContent.vodId,
        season: this.currentContent.season || null,
        episode: this.currentContent.episode || null,
        language: this.preferredLanguage,
        releaseName,
        offsetMs: this.offsetMs
      };

      logger.info('Loading subtitle', { fileId, releaseName }, 'SUBTITLE');
      logger.info('[STALKER CHECK] Subtitle download flow', {
        step1: 'iptv-proxy downloads SRT from OpenSubtitles API',
        step2: 'iptv-proxy converts SRT → WebVTT format',
        step3: 'iptv-proxy caches VTT in local SQLite (db/subtitles.db)',
        stalkerInvolvement: 'NONE - Stalker portal (STB_HOSTNAME) is NOT involved in subtitle storage',
        crossDevice: 'Other devices using same iptv-proxy URL will see this subtitle'
      }, 'SUBTITLE');
      logger.info('[STORAGE] Downloading/caching subtitle to iptv-proxy server', {
        endpoint: 'POST /api/subtitles/download',
        cacheKey: `vodId=${body.vodId}, season=${body.season}, episode=${body.episode}, lang=${body.language}`
      }, 'SUBTITLE');

      const response = await fetch('/api/subtitles/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || response.statusText);
      }

      const data = await response.json();

      // Update quota
      this.updateQuotaDisplay(data.quota);

      // Add subtitle track to video
      this.addSubtitleTrack(data.vttUrl, this.preferredLanguage);

      // Store cache ID for future offset adjustments
      this.currentCacheId = data.cacheId;

      // Close modal
      this.closeSubtitleModal();

      logger.info('Subtitle loaded successfully', { 
        cacheId: data.cacheId, 
        cached: data.cached,
        storageInfo: data.cached 
          ? `SERVED FROM SERVER CACHE (ID: ${data.cacheId}) - no OpenSubtitles API call made`
          : `NEWLY DOWNLOADED & CACHED (ID: ${data.cacheId}) - stored in server SQLite for future use`,
        vttUrl: data.vttUrl,
        crossDevice: 'This subtitle is now available on ANY device connecting to this server'
      }, 'SUBTITLE');
      
      // MYSTERY DEBUG: Log exactly where subtitle is rendered
      logger.info('[MYSTERY DEBUG] Subtitle rendering location', {
        renderMethod: 'HTML5 <track> element in browser DOM',
        videoStreamModified: 'NO - video stream from Stalker portal is NOT modified',
        stalkerPortalURL: 'Subtitles are NOT sent to/stored on Stalker portal',
        iptvBoxNote: 'If your IPTV box shows same subtitles, it has its OWN subtitle feature (OpenSubtitles, etc.)',
        possibleExplanations: [
          '1. IPTV box app (e.g., STB Emulator, TiviMate) has built-in OpenSubtitles integration',
          '2. Subtitles are embedded in the video file itself (soft subs)',
          '3. The Stalker portal operator added subtitle support',
          '4. Both are finding same subtitle from OpenSubtitles by coincidence'
        ]
      }, 'SUBTITLE');

    } catch (error) {
      logger.error('Failed to load subtitle', { error: error.message }, 'SUBTITLE');
      this.showError('Failed to load subtitle: ' + error.message);
    } finally {
      this.isLoading = false;
    }
  }

  /**
   * Add subtitle track to video element
   */
  addSubtitleTrack(vttUrl, language, label = null) {
    const videoElement = this.elements.videoElement;
    if (!videoElement) {
      logger.error('Video element not found', {}, 'SUBTITLE');
      return;
    }

    // Remove existing subtitle tracks
    this.removeSubtitles();

    // Create new track element
    const track = document.createElement('track');
    track.kind = 'subtitles';
    track.src = vttUrl;
    track.srclang = language;
    track.label = label || this.getLanguageName(language);
    track.default = true;

    // Add to video
    videoElement.appendChild(track);

    // Enable the track
    track.addEventListener('load', () => {
      if (videoElement.textTracks.length > 0) {
        videoElement.textTracks[0].mode = 'showing';
      }
    });

    this.currentTrack = track;

    logger.info('Subtitle track added', { language, url: vttUrl }, 'SUBTITLE');
  }

  /**
   * Remove subtitle tracks and delete from cache
   */
  async removeSubtitles() {
    const videoElement = this.elements.videoElement;
    if (!videoElement) return;

    logger.info('[REMOVE] Starting subtitle removal...', {
      currentCacheId: this.currentCacheId,
      hasTrack: !!this.currentTrack
    }, 'SUBTITLE');
    logger.info('[STALKER CHECK] Remove will delete from iptv-proxy ONLY', {
      stalkerPortal: 'Subtitles are NOT stored on Stalker portal - nothing to delete there',
      deleteFrom: 'iptv-proxy SQLite database (db/subtitles.db)',
      crossDevice: 'After deletion, other devices using same iptv-proxy will also lose this subtitle'
    }, 'SUBTITLE');

    // Remove all track elements
    const tracks = videoElement.querySelectorAll('track');
    const trackCount = tracks.length;
    tracks.forEach(track => track.remove());
    
    logger.info('[REMOVE] Step 1: LOCAL removal complete', {
      action: 'Removed <track> elements from video DOM',
      tracksRemoved: trackCount,
      scope: 'BROWSER ONLY - affects only this browser/tab'
    }, 'SUBTITLE');

    // Delete from server cache if we have a cache ID
    if (this.currentCacheId) {
      logger.info('[REMOVE] Step 2: Attempting SERVER-SIDE deletion...', {
        endpoint: `DELETE /api/subtitles/cache/${this.currentCacheId}`,
        action: 'Delete subtitle from SQLite database on server',
        serverCachePath: 'iptv-proxy/db/subtitles.db',
        warning: 'This will remove the subtitle for ALL devices accessing this server!'
      }, 'SUBTITLE');

      try {
        const response = await fetch(`/api/subtitles/cache/${this.currentCacheId}`, {
          method: 'DELETE'
        });
        
        if (response.ok) {
          const result = await response.json();
          logger.info('[REMOVE] Step 2: SERVER-SIDE deletion SUCCESS', { 
            cacheId: this.currentCacheId,
            serverResponse: result,
            effect: 'Subtitle has been permanently deleted from server SQLite database',
            crossDevice: 'This subtitle will no longer appear on ANY device'
          }, 'SUBTITLE');
        } else {
          const error = await response.json();
          logger.warn('[REMOVE] Step 2: SERVER-SIDE deletion FAILED', { 
            cacheId: this.currentCacheId, 
            error: error.error,
            note: 'Subtitle may still exist on server and appear on other devices'
          }, 'SUBTITLE');
        }
      } catch (error) {
        logger.error('[REMOVE] Step 2: SERVER-SIDE deletion ERROR', { 
          cacheId: this.currentCacheId, 
          error: error.message,
          note: 'Network error - subtitle may still exist on server'
        }, 'SUBTITLE');
      }
    } else {
      logger.info('[REMOVE] Step 2: SKIPPED - no server cache ID', {
        reason: 'No currentCacheId set - nothing to delete from server',
        note: 'This subtitle was never cached on server OR was already deleted'
      }, 'SUBTITLE');
    }

    // Save values for final log before clearing
    const hadServerCache = !!this.currentCacheId;
    const deletedCacheId = this.currentCacheId;

    this.currentTrack = null;
    this.currentCacheId = null;

    logger.info('[REMOVE] Subtitle removal complete', {
      summary: {
        localRemoval: 'DONE - <track> elements removed from DOM',
        serverRemoval: hadServerCache ? `ATTEMPTED (cache ID: ${deletedCacheId})` : 'SKIPPED (no cache ID)'
      }
    }, 'SUBTITLE');
  }

  /**
   * Apply sync offset (reload subtitle with offset)
   */
  applySyncOffset(offsetSeconds) {
    this.offsetMs = offsetSeconds * 1000;
    
    // For now, we'll need to reload the subtitle with the new offset
    // In a future update, we could modify the VTT in real-time
    logger.info('Sync offset applied', { offsetSeconds, offsetMs: this.offsetMs }, 'SUBTITLE');
    
    // Note: Actual re-timing would require re-downloading with offset
    // For now, just store the preference
  }

  /**
   * Update sync offset display
   */
  updateSyncDisplay(offsetSeconds) {
    if (!this.elements.syncValue) return;
    this.elements.syncValue.textContent = `${offsetSeconds > 0 ? '+' : ''}${offsetSeconds.toFixed(1)}s`;
  }

  /**
   * Update quota display. The count lives in the subtitle modal only — the
   * overlay CC button stays a plain "CC" (G4).
   */
  updateQuotaDisplay(quota) {
    if (!quota || !quota.limit) return;

    const percentage = (quota.used / quota.limit) * 100;
    const isLow = percentage > 80;
    const remaining = quota.limit - quota.used;

    if (this.elements.subtitleQuota) {
      this.elements.subtitleQuota.innerHTML = `
        <span class="${isLow ? 'quota-low' : ''}">
          ${remaining}/${quota.limit} downloads remaining today
        </span>
      `;
    }

    logger.debug('Quota updated', { ...quota, remaining, percentage }, 'SUBTITLE');
  }

  /**
   * Show loading state
   */
  showLoading(message) {
    if (!this.elements.subtitleResults) return;
    this.elements.subtitleResults.innerHTML = `
      <div class="subtitle-loading">
        <div class="spinner"></div>
        <p>${escapeHtml(message)}</p>
      </div>
    `;
  }

  /**
   * Show error message
   */
  showError(message) {
    if (!this.elements.subtitleResults) return;
    this.elements.subtitleResults.innerHTML = `
      <div class="subtitle-error">
        <p>❌ ${escapeHtml(message)}</p>
      </div>
    `;
  }

  /**
   * Clear results
   */
  clearResults() {
    if (this.elements.subtitleResults) {
      this.elements.subtitleResults.innerHTML = '<p class="no-results">Select a language and click Search to find subtitles</p>';
    }
  }

  /**
   * Get language name from code
   */
  getLanguageName(code) {
    const languages = {
      'en': 'English',
      'es': 'Spanish',
      'fr': 'French',
      'de': 'German',
      'it': 'Italian',
      'pt': 'Portuguese',
      'ru': 'Russian',
      'ar': 'Arabic',
      'hi': 'Hindi',
      'zh': 'Chinese',
      'ja': 'Japanese',
      'ko': 'Korean'
    };
    return languages[code] || code.toUpperCase();
  }
}

// Export singleton instance
export const subtitleManager = new SubtitleManager();


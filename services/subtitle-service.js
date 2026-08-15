/**
 * Subtitle Service
 * 
 * OpenSubtitles REST API client for fetching and managing subtitles
 * Implements authentication, search, download, and SRT-to-WebVTT conversion
 */

const fetch = require('node-fetch');

// API Configuration
const OPENSUBTITLES_API_URL = 'https://api.opensubtitles.com/api/v1';
const USER_AGENT = 'iptv-proxy v1.0';

class SubtitleService {
  constructor(apiKey) {
    this.apiKey = apiKey;
    this.jwtToken = null;
    this.jwtExpiry = 0;
  }

  /**
   * Get headers for API requests
   * OpenSubtitles API uses Api-Key header directly, no login required
   */
  getHeaders() {
    return {
      'Api-Key': this.apiKey,
      'User-Agent': USER_AGENT,
      'Content-Type': 'application/json'
    };
  }

  /**
   * Search for subtitles
   * @param {object} params - Search parameters
   * @param {string} params.query - Title to search for
   * @param {number} params.season - Season number (for TV series)
   * @param {number} params.episode - Episode number (for TV series)
   * @param {string} params.year - Release year
   * @param {string} params.languages - Comma-separated language codes (e.g., 'en,es')
   * @returns {array} - Array of subtitle results
   */
  async searchSubtitles(params) {
    const { query, season, episode, year, languages = 'en' } = params;

    console.log('[SUBTITLES] Searching for subtitles:', { query, season, episode, year, languages });

    // Build query parameters
    const searchParams = new URLSearchParams();
    if (query) searchParams.append('query', query);
    if (season) searchParams.append('season_number', season);
    if (episode) searchParams.append('episode_number', episode);
    if (year) searchParams.append('year', year);
    if (languages) searchParams.append('languages', languages);
    
    // Order by download count (most popular first)
    searchParams.append('order_by', 'download_count');
    searchParams.append('order_direction', 'desc');

    try {
      const response = await fetch(`${OPENSUBTITLES_API_URL}/subtitles?${searchParams}`, {
        method: 'GET',
        headers: this.getHeaders()
      });

      if (!response.ok) {
        const errorText = await response.text();
        console.error('[SUBTITLES] Search failed:', response.status, errorText);
        throw new Error(`Search failed: ${response.status} ${response.statusText}`);
      }

      const data = await response.json();
      const results = data.data || [];

      console.log(`[SUBTITLES] Found ${results.length} subtitle(s)`);

      // Transform results to simpler format
      return results.map(item => ({
        fileId: item.attributes.files[0]?.file_id,
        language: item.attributes.language,
        release: item.attributes.release,
        downloadCount: item.attributes.download_count,
        uploadDate: item.attributes.upload_date,
        hearingImpaired: item.attributes.hearing_impaired,
        fps: item.attributes.fps,
        movieName: item.attributes.feature_details?.title || query,
        year: item.attributes.feature_details?.year || year
      }));
    } catch (error) {
      console.error('[SUBTITLES] Search error:', error.message);
      throw error;
    }
  }

  /**
   * Download subtitle file
   * @param {string} fileId - OpenSubtitles file ID
   * @returns {string} - Subtitle content (SRT format)
   */
  async downloadSubtitle(fileId) {
    console.log('[SUBTITLES] Downloading subtitle:', fileId);

    try {
      const response = await fetch(`${OPENSUBTITLES_API_URL}/download`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify({
          file_id: fileId
        })
      });

      if (!response.ok) {
        if (response.status === 429) {
          throw new Error('Daily download limit reached');
        }
        const errorText = await response.text();
        console.error('[SUBTITLES] Download failed:', response.status, errorText);
        throw new Error(`Download failed: ${response.status} ${response.statusText}`);
      }

      const data = await response.json();
      
      if (!data.link) {
        throw new Error('No download link received');
      }

      // Download the actual subtitle file
      const subtitleResponse = await fetch(data.link);
      if (!subtitleResponse.ok) {
        throw new Error('Failed to download subtitle file');
      }

      const subtitleContent = await subtitleResponse.text();
      console.log('[SUBTITLES] Download successful');

      return subtitleContent;
    } catch (error) {
      console.error('[SUBTITLES] Download error:', error.message);
      throw error;
    }
  }

  /**
   * Convert SRT subtitle to WebVTT format with optional timing offset
   * @param {string} srt - SRT subtitle content
   * @param {number} offsetMs - Timing offset in milliseconds (default: 0)
   * @returns {string} - WebVTT subtitle content
   */
  convertSrtToVtt(srt, offsetMs = 0) {
    console.log('[SUBTITLES] Converting SRT to WebVTT', { offsetMs });

    // Start with WebVTT header
    let vtt = 'WEBVTT\n\n';

    // Split into subtitle blocks
    const blocks = srt.trim().split(/\n\s*\n/);

    for (const block of blocks) {
      const lines = block.trim().split('\n');
      
      if (lines.length < 2) continue;

      // Skip the sequence number (first line)
      const timingLine = lines[1];
      const textLines = lines.slice(2);

      // Parse SRT timing: 00:01:23,456 --> 00:01:25,789
      const timingMatch = timingLine.match(/(\d{2}):(\d{2}):(\d{2}),(\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2}),(\d{3})/);
      
      if (!timingMatch) continue;

      // Extract start and end times
      const [_, startH, startM, startS, startMs, endH, endM, endS, endMs] = timingMatch;

      // Convert to milliseconds
      let startTime = parseInt(startH) * 3600000 + parseInt(startM) * 60000 + parseInt(startS) * 1000 + parseInt(startMs);
      let endTime = parseInt(endH) * 3600000 + parseInt(endM) * 60000 + parseInt(endS) * 1000 + parseInt(endMs);

      // Apply offset
      startTime += offsetMs;
      endTime += offsetMs;

      // Ensure times don't go negative
      startTime = Math.max(0, startTime);
      endTime = Math.max(0, endTime);

      // Convert back to WebVTT format: 00:01:23.456 --> 00:01:25.789
      const formatTime = (ms) => {
        const hours = Math.floor(ms / 3600000);
        const minutes = Math.floor((ms % 3600000) / 60000);
        const seconds = Math.floor((ms % 60000) / 1000);
        const milliseconds = ms % 1000;
        return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(milliseconds).padStart(3, '0')}`;
      };

      const startVtt = formatTime(startTime);
      const endVtt = formatTime(endTime);

      // Add to VTT output
      vtt += `${startVtt} --> ${endVtt}\n`;
      vtt += textLines.join('\n') + '\n\n';
    }

    console.log('[SUBTITLES] Conversion complete');
    return vtt;
  }

  /**
   * Get remaining quota info (needs to be implemented with cache)
   * This is a placeholder - actual quota tracking is in subtitle-cache.js
   */
  async getRemainingQuota() {
    // This will be implemented in subtitle-cache.js
    return { used: 0, limit: 20 };
  }
}

// Export singleton instance
let serviceInstance = null;

function getSubtitleService() {
  if (!serviceInstance) {
    const apiKey = process.env.OPENSUBTITLES_API_KEY;
    if (!apiKey) {
      throw new Error('OPENSUBTITLES_API_KEY not configured');
    }
    serviceInstance = new SubtitleService(apiKey);
  }
  return serviceInstance;
}

module.exports = {
  SubtitleService,
  getSubtitleService
};


/**
 * Subtitle Cache Service
 * 
 * SQLite-based persistent cache for subtitles and API quota tracking
 * Stores subtitles indefinitely and tracks daily download quota
 */

const Database = require('better-sqlite3');
const { resolveDbDir, resolveDbPath } = require('./db-path');

const DB_DIR = resolveDbDir();
const DB_PATH = resolveDbPath('subtitles.db');

class SubtitleCache {
  constructor() {
    this.db = null;
    this.init();
  }

  init() {
    try {
      // Open database connection
      this.db = new Database(DB_PATH);
      
      // Enable WAL mode for better concurrency
      this.db.pragma('journal_mode = WAL');
      
      // Create subtitle_cache table
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS subtitle_cache (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          vod_id TEXT NOT NULL,
          season_number INTEGER,
          episode_number INTEGER,
          language TEXT NOT NULL,
          opensubtitles_file_id TEXT NOT NULL,
          vtt_content TEXT NOT NULL,
          release_name TEXT,
          created_at INTEGER NOT NULL,
          UNIQUE(vod_id, season_number, episode_number, language)
        )
      `);
      
      // Create indexes for faster lookups
      this.db.exec(`
        CREATE INDEX IF NOT EXISTS idx_vod_lookup 
        ON subtitle_cache(vod_id, season_number, episode_number, language)
      `);
      
      // Create api_quota table for daily tracking
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS api_quota (
          date TEXT PRIMARY KEY,
          downloads_used INTEGER DEFAULT 0,
          last_updated INTEGER
        )
      `);
      
      console.log('[SUBTITLE CACHE] Database initialized:', DB_PATH);
      
      // Clean up old quota entries (keep last 7 days)
      this.cleanupOldQuota();
      
    } catch (err) {
      console.error('[SUBTITLE CACHE] Initialization failed:', err.message);
      throw err;
    }
  }

  /**
   * Get subtitle from cache
   * @param {string} vodId - VOD content ID
   * @param {number|null} season - Season number (null for movies)
   * @param {number|null} episode - Episode number (null for movies)
   * @param {string} language - Language code (e.g., 'en')
   * @returns {object|null} - Subtitle data or null if not found
   */
  get(vodId, season, episode, language) {
    if (!this.db) return null;
    
    try {
      const stmt = this.db.prepare(`
        SELECT * FROM subtitle_cache 
        WHERE vod_id = ? 
          AND season_number IS ? 
          AND episode_number IS ? 
          AND language = ?
      `);
      
      const row = stmt.get(vodId, season, episode, language);
      
      if (row) {
        console.log(`[SUBTITLE CACHE] Cache HIT for VOD ${vodId}${season ? ` S${season}E${episode}` : ''} (${language})`);
        return {
          id: row.id,
          vodId: row.vod_id,
          season: row.season_number,
          episode: row.episode_number,
          language: row.language,
          fileId: row.opensubtitles_file_id,
          vttContent: row.vtt_content,
          releaseName: row.release_name,
          cachedAt: row.created_at
        };
      }
      
      console.log(`[SUBTITLE CACHE] Cache MISS for VOD ${vodId}${season ? ` S${season}E${episode}` : ''} (${language})`);
      return null;
      
    } catch (err) {
      console.error('[SUBTITLE CACHE] Get error:', err.message);
      return null;
    }
  }

  /**
   * Store subtitle in cache
   * @param {string} vodId - VOD content ID
   * @param {number|null} season - Season number (null for movies)
   * @param {number|null} episode - Episode number (null for movies)
   * @param {string} language - Language code
   * @param {string} fileId - OpenSubtitles file ID
   * @param {string} vttContent - WebVTT subtitle content
   * @param {string} releaseName - Release name for display
   * @returns {boolean} - Success status
   */
  set(vodId, season, episode, language, fileId, vttContent, releaseName = '') {
    if (!this.db) return false;
    
    try {
      const now = Date.now();
      
      const stmt = this.db.prepare(`
        INSERT OR REPLACE INTO subtitle_cache (
          vod_id, season_number, episode_number, language,
          opensubtitles_file_id, vtt_content, release_name, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      
      stmt.run(vodId, season, episode, language, fileId, vttContent, releaseName, now);
      
      console.log(`[SUBTITLE CACHE] Stored subtitle for VOD ${vodId}${season ? ` S${season}E${episode}` : ''} (${language})`);
      return true;
      
    } catch (err) {
      console.error('[SUBTITLE CACHE] Set error:', err.message);
      return false;
    }
  }

  /**
   * Get today's quota usage
   * @returns {object} - { used: number, limit: number, resetsAt: string }
   */
  getQuota() {
    if (!this.db) return { used: 0, limit: 20, resetsAt: this.getNextResetTime() };
    
    try {
      const today = this.getTodayDate();
      
      const stmt = this.db.prepare(`
        SELECT downloads_used FROM api_quota WHERE date = ?
      `);
      
      const row = stmt.get(today);
      const used = row ? row.downloads_used : 0;
      
      return {
        used,
        limit: 20, // Free tier limit
        resetsAt: this.getNextResetTime()
      };
      
    } catch (err) {
      console.error('[SUBTITLE CACHE] Get quota error:', err.message);
      return { used: 0, limit: 20, resetsAt: this.getNextResetTime() };
    }
  }

  /**
   * Increment download counter for today
   * @returns {boolean} - Success status
   */
  incrementQuota() {
    if (!this.db) return false;
    
    try {
      const today = this.getTodayDate();
      const now = Date.now();
      
      const stmt = this.db.prepare(`
        INSERT INTO api_quota (date, downloads_used, last_updated)
        VALUES (?, 1, ?)
        ON CONFLICT(date) DO UPDATE SET
          downloads_used = downloads_used + 1,
          last_updated = ?
      `);
      
      stmt.run(today, now, now);
      
      const quota = this.getQuota();
      console.log(`[SUBTITLE CACHE] Quota used: ${quota.used}/${quota.limit}`);
      
      return true;
      
    } catch (err) {
      console.error('[SUBTITLE CACHE] Increment quota error:', err.message);
      return false;
    }
  }

  /**
   * Check if quota limit is reached
   * @returns {boolean}
   */
  isQuotaExceeded() {
    const quota = this.getQuota();
    return quota.used >= quota.limit;
  }

  /**
   * Get today's date in YYYY-MM-DD format
   * @returns {string}
   */
  getTodayDate() {
    const now = new Date();
    return now.toISOString().split('T')[0];
  }

  /**
   * Get next quota reset time (midnight UTC)
   * @returns {string} - ISO timestamp
   */
  getNextResetTime() {
    const now = new Date();
    const tomorrow = new Date(now);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    tomorrow.setUTCHours(0, 0, 0, 0);
    return tomorrow.toISOString();
  }

  /**
   * Clean up old quota entries (keep last 7 days)
   * @returns {number} - Number of deleted rows
   */
  cleanupOldQuota() {
    if (!this.db) return 0;
    
    try {
      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - 7);
      const cutoff = cutoffDate.toISOString().split('T')[0];
      
      const stmt = this.db.prepare(`
        DELETE FROM api_quota WHERE date < ?
      `);
      
      const result = stmt.run(cutoff);
      const deletedCount = result.changes;
      
      if (deletedCount > 0) {
        console.log(`[SUBTITLE CACHE] Cleaned up ${deletedCount} old quota entries`);
      }
      
      return deletedCount;
      
    } catch (err) {
      console.error('[SUBTITLE CACHE] Cleanup quota error:', err.message);
      return 0;
    }
  }

  /**
   * Delete a subtitle from cache by ID
   * @param {number} cacheId - The cache ID to delete
   * @returns {boolean} - Success status
   */
  delete(cacheId) {
    if (!this.db) return false;
    
    try {
      const stmt = this.db.prepare(`
        DELETE FROM subtitle_cache WHERE id = ?
      `);
      
      const result = stmt.run(cacheId);
      
      if (result.changes > 0) {
        console.log(`[SUBTITLE CACHE] Deleted subtitle cache ID: ${cacheId}`);
        return true;
      }
      
      console.log(`[SUBTITLE CACHE] No subtitle found with cache ID: ${cacheId}`);
      return false;
      
    } catch (err) {
      console.error('[SUBTITLE CACHE] Delete error:', err.message);
      return false;
    }
  }

  /**
   * Get cache statistics
   * @returns {object}
   */
  getStats() {
    if (!this.db) return null;
    
    try {
      const totalStmt = this.db.prepare(`SELECT COUNT(*) as count FROM subtitle_cache`);
      const languageStmt = this.db.prepare(`
        SELECT language, COUNT(*) as count 
        FROM subtitle_cache 
        GROUP BY language 
        ORDER BY count DESC
      `);
      
      const total = totalStmt.get().count;
      const byLanguage = languageStmt.all();
      const quota = this.getQuota();
      
      return {
        total,
        byLanguage,
        quota
      };
      
    } catch (err) {
      console.error('[SUBTITLE CACHE] Stats error:', err.message);
      return null;
    }
  }

  /**
   * Close database connection
   */
  close() {
    if (this.db) {
      this.db.close();
      console.log('[SUBTITLE CACHE] Database connection closed');
    }
  }
}

// Export singleton instance
const subtitleCache = new SubtitleCache();

// Cleanup on process exit
process.on('exit', () => {
  subtitleCache.close();
});

module.exports = subtitleCache;


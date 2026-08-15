/**
 * Rating Cache Service
 * 
 * SQLite-based persistent cache for IMDB/TMDB ratings
 * Stores ratings for 30 days to minimize API calls
 */

const Database = require('better-sqlite3');
const fetch = require('node-fetch');
const { resolveDbDir, resolveDbPath } = require('./db-path');

const DB_DIR = resolveDbDir();
const DB_PATH = resolveDbPath('ratings.db');
const CACHE_DURATION_DAYS = 30;
const CACHE_DURATION_MS = CACHE_DURATION_DAYS * 24 * 60 * 60 * 1000;

class RatingCache {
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
            
            // Create ratings table
            this.db.exec(`
                CREATE TABLE IF NOT EXISTS ratings (
                    vod_id TEXT PRIMARY KEY,
                    imdb_id TEXT,
                    imdb_rating TEXT,
                    imdb_votes TEXT,
                    year TEXT,
                    genre TEXT,
                    plot TEXT,
                    poster TEXT,
                    provider TEXT,
                    cached_at INTEGER,
                    expires_at INTEGER
                )
            `);
            
            // Create index on expires_at for faster cleanup
            this.db.exec(`
                CREATE INDEX IF NOT EXISTS idx_expires_at ON ratings(expires_at)
            `);
            
            console.log('[RATING CACHE] Database initialized:', DB_PATH);
            
            // Clean up expired entries on startup
            this.cleanup();
            
        } catch (err) {
            console.error('[RATING CACHE] Initialization failed:', err.message);
            throw err;
        }
    }

    /**
     * Get rating from cache
     * @param {string} vodId - VOD content ID
     * @returns {object|null} - Rating data or null if not found/expired
     */
    get(vodId) {
        if (!this.db) return null;
        
        try {
            const stmt = this.db.prepare(`
                SELECT * FROM ratings WHERE vod_id = ? AND expires_at > ?
            `);
            
            const now = Date.now();
            const row = stmt.get(vodId, now);
            
            if (row) {
                console.log(`[RATING CACHE] Cache HIT for VOD ${vodId}`);
                // #region agent log
                fetch('http://127.0.0.1:7243/ingest/b43476cc-2f02-4258-8f76-be09fa84d6d1',{
                  method:'POST',
                  headers:{'Content-Type':'application/json'},
                  body:JSON.stringify({sessionId:'debug-session',runId:'pre-fix',hypothesisId:'H5',location:'services/rating-cache.js:get',message:'cache hit',data:{vodId,rating:row.imdb_rating,provider:row.provider,cached_at:row.cached_at,expires_at:row.expires_at},timestamp:Date.now()})
                }).catch(()=>{});
                // #endregion
                return {
                    imdbId: row.imdb_id,
                    rating: row.imdb_rating,
                    votes: row.imdb_votes,
                    year: row.year,
                    genre: row.genre,
                    plot: row.plot,
                    poster: row.poster,
                    provider: row.provider,
                    cachedAt: row.cached_at
                };
            }
            
            console.log(`[RATING CACHE] Cache MISS for VOD ${vodId}`);
            // #region agent log
            fetch('http://127.0.0.1:7243/ingest/b43476cc-2f02-4258-8f76-be09fa84d6d1',{
              method:'POST',
              headers:{'Content-Type':'application/json'},
              body:JSON.stringify({sessionId:'debug-session',runId:'pre-fix',hypothesisId:'H5',location:'services/rating-cache.js:get',message:'cache miss',data:{vodId},timestamp:Date.now()})
            }).catch(()=>{});
            // #endregion
            return null;
            
        } catch (err) {
            console.error('[RATING CACHE] Get error:', err.message);
            return null;
        }
    }

    /**
     * Store rating in cache
     * @param {string} vodId - VOD content ID
     * @param {object} data - Rating data to store
     */
    set(vodId, data) {
        if (!this.db) return false;
        
        try {
            const now = Date.now();
            const expiresAt = now + CACHE_DURATION_MS;
            
            const stmt = this.db.prepare(`
                INSERT OR REPLACE INTO ratings (
                    vod_id, imdb_id, imdb_rating, imdb_votes,
                    year, genre, plot, poster, provider,
                    cached_at, expires_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `);
            
            stmt.run(
                vodId,
                data.imdbId || null,
                data.rating || 'N/A',
                data.votes || null,
                data.year || null,
                data.genre || null,
                data.plot || null,
                data.poster || null,
                data.provider || null,
                now,
                expiresAt
            );
            
            console.log(`[RATING CACHE] Stored rating for VOD ${vodId} (expires in ${CACHE_DURATION_DAYS} days)`);
            // #region agent log
            fetch('http://127.0.0.1:7243/ingest/b43476cc-2f02-4258-8f76-be09fa84d6d1',{
              method:'POST',
              headers:{'Content-Type':'application/json'},
              body:JSON.stringify({sessionId:'debug-session',runId:'pre-fix',hypothesisId:'H5',location:'services/rating-cache.js:set',message:'cache write',data:{vodId,rating:data.rating || 'N/A',provider:data.provider || null,expires_at:expiresAt},timestamp:Date.now()})
            }).catch(()=>{});
            // #endregion
            return true;
            
        } catch (err) {
            console.error('[RATING CACHE] Set error:', err.message);
            return false;
        }
    }

    /**
     * Check if cached data is expired
     * @param {object} data - Cached data with expiresAt field
     * @returns {boolean}
     */
    isExpired(data) {
        if (!data || !data.cachedAt) return true;
        const expiresAt = data.cachedAt + CACHE_DURATION_MS;
        return Date.now() > expiresAt;
    }

    /**
     * Clean up expired entries
     * @returns {number} - Number of deleted rows
     */
    cleanup() {
        if (!this.db) return 0;
        
        try {
            const stmt = this.db.prepare(`
                DELETE FROM ratings WHERE expires_at <= ?
            `);
            
            const result = stmt.run(Date.now());
            const deletedCount = result.changes;
            
            if (deletedCount > 0) {
                console.log(`[RATING CACHE] Cleaned up ${deletedCount} expired entries`);
            }
            
            return deletedCount;
            
        } catch (err) {
            console.error('[RATING CACHE] Cleanup error:', err.message);
            return 0;
        }
    }

    /**
     * Get cache statistics
     * @returns {object}
     */
    getStats() {
        if (!this.db) return null;
        
        try {
            const totalStmt = this.db.prepare(`SELECT COUNT(*) as count FROM ratings`);
            const validStmt = this.db.prepare(`SELECT COUNT(*) as count FROM ratings WHERE expires_at > ?`);
            
            const total = totalStmt.get().count;
            const valid = validStmt.get(Date.now()).count;
            const expired = total - valid;
            
            return {
                total,
                valid,
                expired,
                cacheDurationDays: CACHE_DURATION_DAYS
            };
            
        } catch (err) {
            console.error('[RATING CACHE] Stats error:', err.message);
            return null;
        }
    }

    /**
     * Close database connection
     */
    close() {
        if (this.db) {
            this.db.close();
            console.log('[RATING CACHE] Database connection closed');
        }
    }
}

// Export singleton instance
const ratingCache = new RatingCache();

// Cleanup on process exit
process.on('exit', () => {
    ratingCache.close();
});

module.exports = ratingCache;


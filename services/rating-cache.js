/**
 * Rating Cache Service
 * 
 * SQLite-based persistent cache for IMDB/TMDB ratings
 * Real ratings live 30 days; N/A (nothing found) rows live 3 days so a
 * title that gains votes on TMDB is retried without hammering the API.
 */

const Database = require('better-sqlite3');
const { resolveDbDir, resolveDbPath } = require('./db-path');

const DB_DIR = resolveDbDir();
const DB_PATH = resolveDbPath('ratings.db');
const DAY_MS = 24 * 60 * 60 * 1000;
const CACHE_DURATION_DAYS = 30;
const CACHE_DURATION_MS = CACHE_DURATION_DAYS * DAY_MS;
const NA_CACHE_DURATION_DAYS = 3;
const NA_CACHE_DURATION_MS = NA_CACHE_DURATION_DAYS * DAY_MS;

// Columns added after the table first shipped; applied idempotently on init.
const MIGRATION_COLUMNS = [
    { name: 'query_title', ddl: 'query_title TEXT' },
    { name: 'reason', ddl: 'reason TEXT' }
];

function isNaRating(rating) {
    return !rating || rating === 'N/A';
}

function rowToRating(row) {
    return {
        imdbId: row.imdb_id,
        rating: row.imdb_rating,
        votes: row.imdb_votes,
        year: row.year,
        genre: row.genre,
        plot: row.plot,
        poster: row.poster,
        provider: row.provider,
        queryTitle: row.query_title || null,
        reason: row.reason || null,
        cachedAt: row.cached_at,
        expiresAt: row.expires_at
    };
}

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
                    expires_at INTEGER,
                    query_title TEXT,
                    reason TEXT
                )
            `);
            
            // Create index on expires_at for faster cleanup
            this.db.exec(`
                CREATE INDEX IF NOT EXISTS idx_expires_at ON ratings(expires_at)
            `);

            this.migrate();
            
            console.log('[RATING CACHE] Database initialized:', DB_PATH);
            
            // Clean up expired entries on startup
            this.cleanup();
            
        } catch (err) {
            console.error('[RATING CACHE] Initialization failed:', err.message);
            throw err;
        }
    }

    /**
     * Add columns introduced after the table first shipped. Guarded by
     * PRAGMA table_info so it is safe to run on every startup. A failure
     * (read-only or locked ratings.db) is logged and swallowed: the singleton
     * is built at require time, so throwing here would abort server start
     * over an optional ratings feature.
     */
    migrate() {
        try {
            const existing = new Set(
                this.db.prepare('PRAGMA table_info(ratings)').all().map((column) => column.name)
            );
            for (const column of MIGRATION_COLUMNS) {
                if (existing.has(column.name)) continue;
                this.db.exec(`ALTER TABLE ratings ADD COLUMN ${column.ddl}`);
                console.log(`[RATING CACHE] Added column ${column.name}`);
            }
        } catch (err) {
            console.error('[RATING CACHE] migration failed:', err.message);
        }
    }

    /**
     * Get rating from cache
     * @param {string} vodId - VOD content ID
     * @returns {object|null} - Rating data or null if not found/expired.
     *   Includes `queryTitle` (cleaned title used for the lookup) and
     *   `reason` (why an N/A was stored) when known.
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
                return rowToRating(row);
            }
            
            console.log(`[RATING CACHE] Cache MISS for VOD ${vodId}`);
            return null;
            
        } catch (err) {
            console.error('[RATING CACHE] Get error:', err.message);
            return null;
        }
    }

    /**
     * Batch-read unexpired ratings for a list of VOD ids.
     * Cache hits only — never contacts OMDb/TMDB.
     * @param {Array<string|number>} vodIds
     * @returns {Map<string, object>}
     */
    getMany(vodIds) {
        const map = new Map();
        if (!this.db || !vodIds || vodIds.length === 0) return map;

        const ids = [];
        const seen = new Set();
        for (const raw of vodIds) {
            if (raw == null || raw === '') continue;
            const sid = String(raw);
            if (seen.has(sid)) continue;
            seen.add(sid);
            ids.push(sid);
        }
        if (ids.length === 0) return map;

        try {
            const placeholders = ids.map(() => '?').join(',');
            const stmt = this.db.prepare(`
                SELECT * FROM ratings
                WHERE vod_id IN (${placeholders})
                  AND expires_at > ?
                  AND imdb_rating IS NOT NULL
                  AND imdb_rating != ''
                  AND imdb_rating != 'N/A'
            `);
            const rows = stmt.all(...ids, Date.now());
            for (const row of rows) {
                map.set(String(row.vod_id), rowToRating(row));
            }
            return map;
        } catch (err) {
            console.error('[RATING CACHE] GetMany error:', err.message);
            return map;
        }
    }

    /**
     * Store rating in cache
     * @param {string} vodId - VOD content ID
     * @param {object} data - Rating data to store. Optional `queryTitle`
     *   (cleaned title used for the lookup) lets getRating tell a legitimate
     *   N/A from one poisoned by a bad file-list title; optional `reason`
     *   records why an N/A was stored (`low_votes`, `not_found`, ...).
     */
    set(vodId, data) {
        if (!this.db) return false;
        
        try {
            const now = Date.now();
            const rating = data.rating || 'N/A';
            const naRow = isNaRating(rating);
            const ttlDays = naRow ? NA_CACHE_DURATION_DAYS : CACHE_DURATION_DAYS;
            const expiresAt = now + (naRow ? NA_CACHE_DURATION_MS : CACHE_DURATION_MS);
            
            const stmt = this.db.prepare(`
                INSERT OR REPLACE INTO ratings (
                    vod_id, imdb_id, imdb_rating, imdb_votes,
                    year, genre, plot, poster, provider,
                    query_title, reason,
                    cached_at, expires_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `);
            
            stmt.run(
                vodId,
                data.imdbId || null,
                rating,
                data.votes || null,
                data.year || null,
                data.genre || null,
                data.plot || null,
                data.poster || null,
                data.provider || null,
                data.queryTitle || null,
                naRow ? (data.reason || null) : null,
                now,
                expiresAt
            );
            
            console.log(`[RATING CACHE] Stored rating for VOD ${vodId} (expires in ${ttlDays} days)`);
            return true;
            
        } catch (err) {
            console.error('[RATING CACHE] Set error:', err.message);
            return false;
        }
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
                cacheDurationDays: CACHE_DURATION_DAYS,
                naCacheDurationDays: NA_CACHE_DURATION_DAYS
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
ratingCache.CACHE_DURATION_DAYS = CACHE_DURATION_DAYS;
ratingCache.NA_CACHE_DURATION_DAYS = NA_CACHE_DURATION_DAYS;

// Cleanup on process exit
process.on('exit', () => {
    ratingCache.close();
});

module.exports = ratingCache;


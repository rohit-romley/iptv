/**
 * Title metadata cache (TMDB detail payloads for the Netflix-style detail sheet).
 *
 * SQLite `db/meta.db` (WAL) with one table:
 *   title_meta(key TEXT PRIMARY KEY, vod_id TEXT, tmdb_id INTEGER, found INTEGER, payload TEXT, fetched_at INTEGER)
 *
 * Keys: `title:<vodId>` / `season:<vodId>:<n>`.
 * TTL: found rows 7 days, not-found rows 1 day. Stale rows stay readable
 * (`get()`) so callers can serve them when TMDB is down; `getFresh()` honours TTL.
 */

const Database = require('better-sqlite3');
const { resolveDbPath } = require('./db-path');

const DAY_MS = 24 * 60 * 60 * 1000;
const FOUND_TTL_MS = 7 * DAY_MS;
const NOT_FOUND_TTL_MS = DAY_MS;
const DB_FILE = 'meta.db';

function titleKey(vodId) {
  return `title:${vodId}`;
}

function seasonKey(vodId, seasonNumber) {
  return `season:${vodId}:${seasonNumber}`;
}

class TitleMetaCache {
  /**
   * @param {string} [dbPath]
   * @param {{ now?: () => number }} [options]
   */
  constructor(dbPath = resolveDbPath(DB_FILE), options = {}) {
    this.dbPath = dbPath;
    this.now = typeof options.now === 'function' ? options.now : Date.now;
    this.db = null;
    this.init();
  }

  init() {
    try {
      this.db = new Database(this.dbPath);
      this.db.pragma('journal_mode = WAL');
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS title_meta (
          key TEXT PRIMARY KEY,
          vod_id TEXT,
          tmdb_id INTEGER,
          found INTEGER,
          payload TEXT,
          fetched_at INTEGER
        )
      `);
      this.db.exec('CREATE INDEX IF NOT EXISTS idx_title_meta_vod ON title_meta(vod_id)');
      console.log('[TITLE META CACHE] Database initialized:', this.dbPath);
    } catch (err) {
      console.error('[TITLE META CACHE] Initialization failed:', err.message);
      this.db = null;
    }
  }

  /**
   * Row regardless of TTL (for stale-on-error serving).
   * @param {string} key
   * @returns {{ key: string, vodId: string|null, tmdbId: number|null, found: boolean, payload: object|null, fetchedAt: number, fresh: boolean }|null}
   */
  get(key) {
    if (!this.db || !key) return null;
    try {
      const row = this.db.prepare('SELECT * FROM title_meta WHERE key = ?').get(String(key));
      if (!row) return null;
      const found = row.found === 1;
      const ttl = found ? FOUND_TTL_MS : NOT_FOUND_TTL_MS;
      let payload = null;
      if (row.payload) {
        try {
          payload = JSON.parse(row.payload);
        } catch (_) {
          payload = null;
        }
      }
      return {
        key: row.key,
        vodId: row.vod_id != null ? String(row.vod_id) : null,
        tmdbId: row.tmdb_id != null ? Number(row.tmdb_id) : null,
        found,
        payload,
        fetchedAt: Number(row.fetched_at) || 0,
        fresh: this.now() - (Number(row.fetched_at) || 0) <= ttl
      };
    } catch (err) {
      console.error('[TITLE META CACHE] get failed:', err.message);
      return null;
    }
  }

  /**
   * Payload when the row exists and is within TTL, else null.
   * @param {string} key
   * @returns {object|null}
   */
  getFresh(key) {
    const row = this.get(key);
    return row && row.fresh ? row.payload : null;
  }

  /**
   * @param {string} key
   * @param {{ vodId?: *, tmdbId?: number|null, found: boolean, payload: object }} entry
   * @returns {boolean}
   */
  set(key, entry) {
    if (!this.db || !key || !entry) return false;
    try {
      this.db.prepare(`
        INSERT INTO title_meta (key, vod_id, tmdb_id, found, payload, fetched_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET
          vod_id = excluded.vod_id,
          tmdb_id = excluded.tmdb_id,
          found = excluded.found,
          payload = excluded.payload,
          fetched_at = excluded.fetched_at
      `).run(
        String(key),
        entry.vodId != null ? String(entry.vodId) : null,
        entry.tmdbId != null ? Number(entry.tmdbId) : null,
        entry.found ? 1 : 0,
        JSON.stringify(entry.payload == null ? null : entry.payload),
        this.now()
      );
      return true;
    } catch (err) {
      console.error('[TITLE META CACHE] set failed:', err.message);
      return false;
    }
  }

  close() {
    if (this.db) {
      try {
        this.db.close();
      } catch (_) {
        // ignore
      }
      this.db = null;
    }
  }
}

let defaultInstance = null;

/** Lazily created singleton on db/meta.db (via db-path). */
function getTitleMetaCache() {
  if (!defaultInstance) {
    defaultInstance = new TitleMetaCache();
    process.on('exit', () => {
      if (defaultInstance) defaultInstance.close();
    });
  }
  return defaultInstance;
}

module.exports = {
  TitleMetaCache,
  getTitleMetaCache,
  titleKey,
  seasonKey,
  FOUND_TTL_MS,
  NOT_FOUND_TTL_MS
};

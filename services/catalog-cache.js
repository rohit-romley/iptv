/**
 * Catalog Cache Service
 *
 * SQLite log of English/Hindi VOD titles for recommendations.
 * Path: db/catalog.db (via resolveDbPath).
 */

const Database = require('better-sqlite3');
const { resolveDbPath } = require('./db-path');
const { cleanTitleForApi } = require('./title-clean');

const DEFAULT_DB_PATH = resolveDbPath('catalog.db');

class CatalogCache {
  /**
   * @param {string} [dbPath]
   */
  constructor(dbPath = DEFAULT_DB_PATH) {
    this.dbPath = dbPath;
    this.db = null;
    this.init();
  }

  init() {
    try {
      this.db = new Database(this.dbPath);
      this.db.pragma('journal_mode = WAL');

      this.db.exec(`
        CREATE TABLE IF NOT EXISTS vod_items (
          id TEXT PRIMARY KEY,
          raw_name TEXT,
          cleaned_title TEXT,
          year TEXT,
          category_id TEXT,
          category_title TEXT,
          language TEXT,
          kind TEXT,
          added TEXT,
          screenshot TEXT,
          director TEXT,
          actors TEXT,
          tmdb_id INTEGER,
          imdb_id TEXT,
          resolved_title TEXT,
          resolved_year TEXT,
          last_seen_at INTEGER NOT NULL,
          created_at INTEGER NOT NULL
        )
      `);

      this.db.exec(`
        CREATE TABLE IF NOT EXISTS sync_state (
          category_id TEXT PRIMARY KEY,
          category_title TEXT,
          language TEXT,
          last_sync_at INTEGER,
          last_full_sync_at INTEGER,
          newest_added TEXT,
          item_count INTEGER DEFAULT 0,
          last_page INTEGER DEFAULT 0
        )
      `);

      // Reserved for later recommendation phases
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS watch_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          vod_id TEXT NOT NULL,
          name TEXT,
          year TEXT,
          language TEXT,
          kind TEXT,
          category_id TEXT,
          watched_at INTEGER NOT NULL
        )
      `);

      this.db.exec(`
        CREATE TABLE IF NOT EXISTS rec_cache (
          history_signature TEXT NOT NULL,
          catalog_sync_version TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          PRIMARY KEY (history_signature, catalog_sync_version)
        )
      `);

      this.db.exec(`CREATE INDEX IF NOT EXISTS idx_vod_items_language ON vod_items(language)`);
      this.db.exec(`CREATE INDEX IF NOT EXISTS idx_vod_items_tmdb ON vod_items(tmdb_id)`);
      this.db.exec(`CREATE INDEX IF NOT EXISTS idx_vod_items_cleaned ON vod_items(cleaned_title)`);
      this.db.exec(`CREATE INDEX IF NOT EXISTS idx_vod_items_category ON vod_items(category_id)`);
      this.db.exec(`CREATE INDEX IF NOT EXISTS idx_watch_events_vod ON watch_events(vod_id)`);
      this.db.exec(`CREATE INDEX IF NOT EXISTS idx_watch_events_at ON watch_events(watched_at)`);

      console.log('[CATALOG CACHE] Database initialized:', this.dbPath);
    } catch (err) {
      console.error('[CATALOG CACHE] Initialization failed:', err.message);
      this.db = null;
    }
  }

  /**
   * @param {string} id
   * @returns {boolean}
   */
  hasItem(id) {
    if (!this.db || id == null) return false;
    try {
      const row = this.db.prepare('SELECT 1 AS ok FROM vod_items WHERE id = ?').get(String(id));
      return !!row;
    } catch (err) {
      console.error('[CATALOG CACHE] hasItem failed:', err.message);
      return false;
    }
  }

  /**
   * @param {string[]} ids
   * @returns {Set<string>}
   */
  knownIds(ids) {
    const known = new Set();
    if (!this.db || !Array.isArray(ids) || ids.length === 0) return known;
    try {
      const stmt = this.db.prepare('SELECT id FROM vod_items WHERE id = ?');
      for (const id of ids) {
        if (id == null) continue;
        const row = stmt.get(String(id));
        if (row) known.add(String(id));
      }
    } catch (err) {
      console.error('[CATALOG CACHE] knownIds failed:', err.message);
    }
    return known;
  }

  /**
   * Upsert portal rows. Preserves existing tmdb_id/imdb_id when new values omitted.
   * @param {object[]} items
   * @returns {number} rows touched
   */
  upsertItems(items) {
    if (!this.db || !Array.isArray(items) || items.length === 0) return 0;

    const stmt = this.db.prepare(`
      INSERT INTO vod_items (
        id, raw_name, cleaned_title, year, category_id, category_title,
        language, kind, added, screenshot, director, actors,
        tmdb_id, imdb_id, resolved_title, resolved_year,
        last_seen_at, created_at
      ) VALUES (
        @id, @raw_name, @cleaned_title, @year, @category_id, @category_title,
        @language, @kind, @added, @screenshot, @director, @actors,
        @tmdb_id, @imdb_id, @resolved_title, @resolved_year,
        @last_seen_at, @created_at
      )
      ON CONFLICT(id) DO UPDATE SET
        raw_name = excluded.raw_name,
        cleaned_title = excluded.cleaned_title,
        year = excluded.year,
        category_id = excluded.category_id,
        category_title = excluded.category_title,
        language = excluded.language,
        kind = excluded.kind,
        added = excluded.added,
        screenshot = excluded.screenshot,
        director = excluded.director,
        actors = excluded.actors,
        tmdb_id = COALESCE(excluded.tmdb_id, vod_items.tmdb_id),
        imdb_id = COALESCE(excluded.imdb_id, vod_items.imdb_id),
        resolved_title = COALESCE(excluded.resolved_title, vod_items.resolved_title),
        resolved_year = COALESCE(excluded.resolved_year, vod_items.resolved_year),
        last_seen_at = excluded.last_seen_at
    `);

    const now = Date.now();
    const run = this.db.transaction((rows) => {
      let count = 0;
      for (const item of rows) {
        if (!item || item.id == null) continue;
        const rawName = item.raw_name != null ? String(item.raw_name) : (item.name != null ? String(item.name) : '');
        stmt.run({
          id: String(item.id),
          raw_name: rawName,
          cleaned_title: item.cleaned_title != null ? String(item.cleaned_title) : cleanTitleForApi(rawName),
          year: item.year != null && item.year !== '' ? String(item.year) : null,
          category_id: item.category_id != null ? String(item.category_id) : null,
          category_title: item.category_title != null ? String(item.category_title) : null,
          language: item.language || null,
          kind: item.kind || null,
          added: item.added != null ? String(item.added) : null,
          screenshot: item.screenshot || item.screenshot_uri || null,
          director: item.director || null,
          actors: item.actors || null,
          tmdb_id: item.tmdb_id != null ? Number(item.tmdb_id) : null,
          imdb_id: item.imdb_id || null,
          resolved_title: item.resolved_title || null,
          resolved_year: item.resolved_year != null ? String(item.resolved_year) : null,
          last_seen_at: now,
          created_at: now
        });
        count += 1;
      }
      return count;
    });

    try {
      return run(items);
    } catch (err) {
      console.error('[CATALOG CACHE] upsertItems failed:', err.message);
      return 0;
    }
  }

  /**
   * Store TMDB/IMDB match on a catalog row.
   * @param {string} id
   * @param {{ tmdb_id?: number|null, imdb_id?: string|null, resolved_title?: string|null, resolved_year?: string|null }} match
   */
  setMatchIds(id, match) {
    if (!this.db || id == null || !match) return false;
    try {
      this.db.prepare(`
        UPDATE vod_items SET
          tmdb_id = COALESCE(?, tmdb_id),
          imdb_id = COALESCE(?, imdb_id),
          resolved_title = COALESCE(?, resolved_title),
          resolved_year = COALESCE(?, resolved_year)
        WHERE id = ?
      `).run(
        match.tmdb_id != null ? Number(match.tmdb_id) : null,
        match.imdb_id || null,
        match.resolved_title || null,
        match.resolved_year != null ? String(match.resolved_year) : null,
        String(id)
      );
      return true;
    } catch (err) {
      console.error('[CATALOG CACHE] setMatchIds failed:', err.message);
      return false;
    }
  }

  /**
   * @param {string} categoryId
   * @returns {object|null}
   */
  getSyncState(categoryId) {
    if (!this.db || categoryId == null) return null;
    try {
      return this.db.prepare('SELECT * FROM sync_state WHERE category_id = ?').get(String(categoryId)) || null;
    } catch (err) {
      console.error('[CATALOG CACHE] getSyncState failed:', err.message);
      return null;
    }
  }

  /**
   * @param {object} state
   */
  setSyncState(state) {
    if (!this.db || !state || state.category_id == null) return;
    try {
      this.db.prepare(`
        INSERT INTO sync_state (
          category_id, category_title, language,
          last_sync_at, last_full_sync_at, newest_added, item_count, last_page
        ) VALUES (
          @category_id, @category_title, @language,
          @last_sync_at, @last_full_sync_at, @newest_added, @item_count, @last_page
        )
        ON CONFLICT(category_id) DO UPDATE SET
          category_title = excluded.category_title,
          language = excluded.language,
          last_sync_at = excluded.last_sync_at,
          last_full_sync_at = COALESCE(excluded.last_full_sync_at, sync_state.last_full_sync_at),
          newest_added = excluded.newest_added,
          item_count = excluded.item_count,
          last_page = excluded.last_page
      `).run({
        category_id: String(state.category_id),
        category_title: state.category_title || null,
        language: state.language || null,
        last_sync_at: state.last_sync_at || Date.now(),
        last_full_sync_at: state.last_full_sync_at != null ? state.last_full_sync_at : null,
        newest_added: state.newest_added || null,
        item_count: state.item_count != null ? Number(state.item_count) : 0,
        last_page: state.last_page != null ? Number(state.last_page) : 0
      });
    } catch (err) {
      console.error('[CATALOG CACHE] setSyncState failed:', err.message);
    }
  }

  /**
   * @param {string} id
   * @returns {object|null}
   */
  getItem(id) {
    if (!this.db || id == null) return null;
    try {
      return this.db.prepare('SELECT * FROM vod_items WHERE id = ?').get(String(id)) || null;
    } catch (err) {
      console.error('[CATALOG CACHE] getItem failed:', err.message);
      return null;
    }
  }

  /**
   * @param {{ language?: string, tmdb_id?: number, cleaned_title?: string, limit?: number }} [opts]
   * @returns {object[]}
   */
  findItems(opts = {}) {
    if (!this.db) return [];
    try {
      const clauses = [];
      const params = {};
      if (opts.language) {
        clauses.push('language = @language');
        params.language = opts.language;
      }
      if (opts.tmdb_id != null) {
        clauses.push('tmdb_id = @tmdb_id');
        params.tmdb_id = Number(opts.tmdb_id);
      }
      if (opts.cleaned_title) {
        clauses.push('cleaned_title = @cleaned_title');
        params.cleaned_title = opts.cleaned_title;
      }
      const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      const limit = opts.limit != null ? Math.max(1, Number(opts.limit)) : 500;
      return this.db.prepare(`SELECT * FROM vod_items ${where} ORDER BY added DESC LIMIT ${limit}`).all(params);
    } catch (err) {
      console.error('[CATALOG CACHE] findItems failed:', err.message);
      return [];
    }
  }

  /**
   * Lookup by TMDB id (playable intersection helper).
   * @param {number|string} tmdbId
   * @returns {object|null}
   */
  findByTmdbId(tmdbId) {
    if (!this.db || tmdbId == null) return null;
    try {
      return this.db.prepare('SELECT * FROM vod_items WHERE tmdb_id = ? LIMIT 1').get(Number(tmdbId)) || null;
    } catch (err) {
      console.error('[CATALOG CACHE] findByTmdbId failed:', err.message);
      return null;
    }
  }

  getStats() {
    if (!this.db) {
      return { ok: false, total: 0, byLanguage: {}, byKind: {}, matchedTmdb: 0, categories: 0, syncStates: [] };
    }
    try {
      const total = this.db.prepare('SELECT COUNT(*) AS c FROM vod_items').get().c;
      const matchedTmdb = this.db.prepare('SELECT COUNT(*) AS c FROM vod_items WHERE tmdb_id IS NOT NULL').get().c;
      const byLanguageRows = this.db.prepare(
        'SELECT language, COUNT(*) AS c FROM vod_items GROUP BY language'
      ).all();
      const byKindRows = this.db.prepare(
        'SELECT kind, COUNT(*) AS c FROM vod_items GROUP BY kind'
      ).all();
      const syncStates = this.db.prepare('SELECT * FROM sync_state ORDER BY language, category_title').all();
      const byLanguage = {};
      for (const row of byLanguageRows) {
        byLanguage[row.language || 'unknown'] = row.c;
      }
      const byKind = {};
      for (const row of byKindRows) {
        byKind[row.kind || 'unknown'] = row.c;
      }
      return {
        ok: true,
        total,
        matchedTmdb,
        byLanguage,
        byKind,
        categories: syncStates.length,
        syncStates
      };
    } catch (err) {
      console.error('[CATALOG CACHE] getStats failed:', err.message);
      return { ok: false, total: 0, byLanguage: {}, byKind: {}, matchedTmdb: 0, categories: 0, syncStates: [] };
    }
  }

  /**
   * Version stamp for rec_cache keys (max last_sync_at + total count).
   */
  getCatalogSyncVersion() {
    if (!this.db) return '0';
    try {
      const row = this.db.prepare(
        'SELECT COALESCE(MAX(last_sync_at), 0) AS max_sync, (SELECT COUNT(*) FROM vod_items) AS total FROM sync_state'
      ).get();
      return `${row.max_sync}:${row.total}`;
    } catch (err) {
      return '0';
    }
  }

  clearRecCache() {
    if (!this.db) return 0;
    try {
      const info = this.db.prepare('DELETE FROM rec_cache').run();
      return info.changes || 0;
    } catch (err) {
      console.error('[CATALOG CACHE] clearRecCache failed:', err.message);
      return 0;
    }
  }

  /**
   * @param {Array<string|number>} ids
   * @returns {number} deleted rows
   */
  removeWatchEventsByVodIds(ids) {
    if (!this.db) return 0;
    const list = (Array.isArray(ids) ? ids : [ids])
      .map((id) => (id == null || id === '' ? '' : String(id)))
      .filter(Boolean);
    if (list.length === 0) return 0;
    try {
      const placeholders = list.map(() => '?').join(',');
      const info = this.db.prepare(
        `DELETE FROM watch_events WHERE vod_id IN (${placeholders})`
      ).run(...list);
      if (info.changes > 0) this.clearRecCache();
      return info.changes || 0;
    } catch (err) {
      console.error('[CATALOG CACHE] removeWatchEventsByVodIds failed:', err.message);
      return 0;
    }
  }

  /**
   * @param {string} name
   * @returns {number} deleted rows
   */
  removeWatchEventsByNameLike(name) {
    if (!this.db || name == null || String(name).trim() === '') return 0;
    try {
      const info = this.db.prepare(
        'DELETE FROM watch_events WHERE lower(name) LIKE ?'
      ).run(`%${String(name).trim().toLowerCase()}%`);
      if (info.changes > 0) this.clearRecCache();
      return info.changes || 0;
    } catch (err) {
      console.error('[CATALOG CACHE] removeWatchEventsByNameLike failed:', err.message);
      return 0;
    }
  }

  watchEventVodIds() {
    if (!this.db) return [];
    try {
      return this.db.prepare(
        'SELECT DISTINCT vod_id FROM watch_events'
      ).all().map((row) => String(row.vod_id));
    } catch (_) {
      return [];
    }
  }

  /**
   * Client history is the taste source of truth: upsert submitted events and
   * delete watch_events that are no longer in the list (unwatch / accidental click).
   * @param {Array<object>} events
   * @param {number} [maxEvents=200]
   * @returns {number} rows kept
   */
  syncWatchEvents(events, maxEvents = 200) {
    if (!this.db) return 0;
    const rows = Array.isArray(events) ? events : [];
    const keepIds = new Set();
    for (const raw of rows) {
      if (!raw) continue;
      const vodId = raw.vod_id != null ? raw.vod_id : raw.id;
      if (vodId == null || vodId === '') continue;
      keepIds.add(String(vodId));
    }

    const before = this.watchEventVodIds().slice().sort().join('|');

    try {
      if (keepIds.size === 0) {
        this.db.exec('DELETE FROM watch_events');
      } else {
        const placeholders = [...keepIds].map(() => '?').join(',');
        this.db.prepare(
          `DELETE FROM watch_events WHERE vod_id NOT IN (${placeholders})`
        ).run(...keepIds);
      }
    } catch (err) {
      console.error('[CATALOG CACHE] syncWatchEvents delete failed:', err.message);
    }

    if (rows.length > 0) {
      this.upsertWatchEvents(rows, maxEvents);
    }

    const after = this.watchEventVodIds().slice().sort().join('|');
    if (before !== after) this.clearRecCache();
    return this.countWatchEvents();
  }

  /**
   * Upsert browser watch history into watch_events; keep newest ~maxEvents.
   * @param {Array<{id?: *, vod_id?: *, name?: *, year?: *, language?: *, kind?: *, type?: *, category_id?: *, category?: *, timestamp?: *, watched_at?: *}>} events
   * @param {number} [maxEvents=200]
   * @returns {number} rows kept after prune
   */
  upsertWatchEvents(events, maxEvents = 200) {
    if (!this.db || !Array.isArray(events) || events.length === 0) {
      return this.countWatchEvents();
    }

    const insert = this.db.prepare(`
      INSERT INTO watch_events (vod_id, name, year, language, kind, category_id, watched_at)
      VALUES (@vod_id, @name, @year, @language, @kind, @category_id, @watched_at)
    `);
    const deleteDup = this.db.prepare(
      'DELETE FROM watch_events WHERE vod_id = ? AND watched_at = ?'
    );

    const run = this.db.transaction((rows) => {
      for (const raw of rows) {
        if (!raw) continue;
        const vodId = raw.vod_id != null ? raw.vod_id : raw.id;
        if (vodId == null || vodId === '') continue;
        const watchedAt = Number(raw.watched_at != null ? raw.watched_at : raw.timestamp) || Date.now();
        const kind = raw.kind
          || (raw.type === 'series' ? 'series' : (raw.type === 'movie' ? 'movie' : null));
        deleteDup.run(String(vodId), watchedAt);
        insert.run({
          vod_id: String(vodId),
          name: raw.name != null ? String(raw.name) : null,
          year: raw.year != null && raw.year !== '' ? String(raw.year) : null,
          language: raw.language || null,
          kind,
          category_id: raw.category_id != null
            ? String(raw.category_id)
            : (raw.category != null ? String(raw.category) : null),
          watched_at: watchedAt
        });
      }
    });

    try {
      run(events);
      this.pruneWatchEvents(maxEvents);
      return this.countWatchEvents();
    } catch (err) {
      console.error('[CATALOG CACHE] upsertWatchEvents failed:', err.message);
      return this.countWatchEvents();
    }
  }

  /**
   * @param {number} [maxEvents=200]
   */
  pruneWatchEvents(maxEvents = 200) {
    if (!this.db) return;
    const keep = Math.max(1, Number(maxEvents) || 200);
    try {
      this.db.prepare(`
        DELETE FROM watch_events WHERE id NOT IN (
          SELECT id FROM watch_events ORDER BY watched_at DESC LIMIT ?
        )
      `).run(keep);
    } catch (err) {
      console.error('[CATALOG CACHE] pruneWatchEvents failed:', err.message);
    }
  }

  countWatchEvents() {
    if (!this.db) return 0;
    try {
      return this.db.prepare('SELECT COUNT(*) AS c FROM watch_events').get().c;
    } catch (_) {
      return 0;
    }
  }

  /**
   * @param {number} [limit=200]
   * @returns {object[]}
   */
  getWatchEvents(limit = 200) {
    if (!this.db) return [];
    try {
      const cap = Math.max(1, Number(limit) || 200);
      return this.db.prepare(
        'SELECT * FROM watch_events ORDER BY watched_at DESC LIMIT ?'
      ).all(cap);
    } catch (err) {
      console.error('[CATALOG CACHE] getWatchEvents failed:', err.message);
      return [];
    }
  }

  /**
   * @param {string} historySignature
   * @param {string} catalogSyncVersion
   * @returns {object|null} parsed payload or null
   */
  getRecCache(historySignature, catalogSyncVersion) {
    if (!this.db || !historySignature || !catalogSyncVersion) return null;
    try {
      const row = this.db.prepare(`
        SELECT payload_json FROM rec_cache
        WHERE history_signature = ? AND catalog_sync_version = ?
      `).get(String(historySignature), String(catalogSyncVersion));
      if (!row || !row.payload_json) return null;
      return JSON.parse(row.payload_json);
    } catch (err) {
      console.error('[CATALOG CACHE] getRecCache failed:', err.message);
      return null;
    }
  }

  /**
   * @param {string} historySignature
   * @param {string} catalogSyncVersion
   * @param {object} payload
   */
  setRecCache(historySignature, catalogSyncVersion, payload) {
    if (!this.db || !historySignature || !catalogSyncVersion || payload == null) return false;
    try {
      this.db.prepare(`
        INSERT INTO rec_cache (history_signature, catalog_sync_version, payload_json, created_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(history_signature, catalog_sync_version) DO UPDATE SET
          payload_json = excluded.payload_json,
          created_at = excluded.created_at
      `).run(
        String(historySignature),
        String(catalogSyncVersion),
        JSON.stringify(payload),
        Date.now()
      );
      return true;
    } catch (err) {
      console.error('[CATALOG CACHE] setRecCache failed:', err.message);
      return false;
    }
  }

  clear() {
    if (!this.db) return;
    try {
      this.db.exec('DELETE FROM vod_items');
      this.db.exec('DELETE FROM sync_state');
      this.db.exec('DELETE FROM watch_events');
      this.db.exec('DELETE FROM rec_cache');
    } catch (err) {
      console.error('[CATALOG CACHE] clear failed:', err.message);
    }
  }

  close() {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }
}

const catalogCache = new CatalogCache();

process.on('exit', () => {
  try {
    catalogCache.close();
  } catch (_) {
    // ignore
  }
});

module.exports = catalogCache;
module.exports.CatalogCache = CatalogCache;

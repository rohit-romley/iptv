/**
 * Series Cache Service
 * 
 * SQLite-based persistent cache for series hierarchy (seasons and episodes).
 * Reduces API calls to Stalker portal and speeds up M3U generation.
 */

const Database = require('better-sqlite3');
const { resolveDbDir, resolveDbPath } = require('./db-path');

const DB_DIR = resolveDbDir();
const DB_PATH = resolveDbPath('series.db');
const CACHE_TTL = 24 * 60 * 60 * 1000; // 24 hours for series hierarchy data

class SeriesCache {
  constructor() {
    this.db = null;
    this.init();
  }

  init() {
    try {
      this.db = new Database(DB_PATH);
      this.db.pragma('journal_mode = WAL');
      
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS series (
          id TEXT PRIMARY KEY,
          is_series INTEGER NOT NULL,
          cached_at INTEGER NOT NULL
        )
      `);

      this.db.exec(`
        CREATE TABLE IF NOT EXISTS seasons (
          id TEXT PRIMARY KEY,
          series_id TEXT NOT NULL,
          name TEXT,
          season_number INTEGER,
          episode_count INTEGER,
          cached_at INTEGER NOT NULL
        )
      `);

      this.db.exec(`
        CREATE TABLE IF NOT EXISTS episodes (
          id TEXT PRIMARY KEY,
          series_id TEXT NOT NULL,
          season_id TEXT NOT NULL,
          name TEXT,
          number TEXT,
          cached_at INTEGER NOT NULL
        )
      `);

      this.db.exec(`CREATE INDEX IF NOT EXISTS idx_seasons_series ON seasons(series_id)`);
      this.db.exec(`CREATE INDEX IF NOT EXISTS idx_episodes_season ON episodes(season_id)`);
      this.db.exec(`CREATE INDEX IF NOT EXISTS idx_episodes_series ON episodes(series_id)`);

      console.log('[SERIES CACHE] Database initialized:', DB_PATH);
    } catch (err) {
      console.error('[SERIES CACHE] Initialization failed:', err.message);
    }
  }

  getSeriesInfo(seriesId) {
    if (!this.db) return null;
    try {
      const row = this.db.prepare('SELECT * FROM series WHERE id = ?').get(seriesId);
      if (row && (Date.now() - row.cached_at < CACHE_TTL)) {
        return row.is_series === 1;
      }
      return null;
    } catch (err) {
      console.error('[SERIES CACHE] getSeriesInfo failed:', err.message);
      return null;
    }
  }

  setSeriesInfo(seriesId, isSeries) {
    if (!this.db) return;
    try {
      this.db.prepare('INSERT OR REPLACE INTO series (id, is_series, cached_at) VALUES (?, ?, ?)')
        .run(seriesId, isSeries ? 1 : 0, Date.now());
    } catch (err) {
      console.error('[SERIES CACHE] setSeriesInfo failed:', err.message);
    }
  }

  getSeasons(seriesId) {
    if (!this.db) return null;
    try {
      // Check if we have seasons for this series and if they are fresh
      const seasons = this.db.prepare('SELECT * FROM seasons WHERE series_id = ?').all(seriesId);
      if (seasons.length > 0 && (Date.now() - seasons[0].cached_at < CACHE_TTL)) {
        return seasons.map(s => ({
          id: s.id,
          video_id: s.series_id,
          name: s.name,
          season_number: s.season_number,
          episode_count: s.episode_count,
          is_season: true
        }));
      }
      return null;
    } catch (err) {
      console.error('[SERIES CACHE] getSeasons failed:', err.message);
      return null;
    }
  }

  setSeasons(seriesId, seasons) {
    if (!this.db) return;
    try {
      const deleteStmt = this.db.prepare('DELETE FROM seasons WHERE series_id = ?');
      const insertStmt = this.db.prepare(`
        INSERT INTO seasons (id, series_id, name, season_number, episode_count, cached_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      
      const now = Date.now();
      const transaction = this.db.transaction((items) => {
        deleteStmt.run(seriesId);
        for (const item of items) {
          insertStmt.run(item.id, seriesId, item.name, item.season_number, item.episode_count, now);
        }
      });
      
      transaction(seasons);
    } catch (err) {
      console.error('[SERIES CACHE] setSeasons failed:', err.message);
    }
  }

  getEpisodes(seriesId, seasonId) {
    if (!this.db) return null;
    try {
      const episodes = this.db.prepare('SELECT * FROM episodes WHERE season_id = ?').all(seasonId);
      if (episodes.length > 0 && (Date.now() - episodes[0].cached_at < CACHE_TTL)) {
        return episodes.map(e => ({
          id: e.id,
          season_id: e.season_id,
          number: e.number,
          name: e.name,
          ename: e.name,
          episode_id: e.id,
          is_episode: true,
          series: parseInt(e.number) || 0
        }));
      }
      return null;
    } catch (err) {
      console.error('[SERIES CACHE] getEpisodes failed:', err.message);
      return null;
    }
  }

  setEpisodes(seriesId, seasonId, episodes) {
    if (!this.db) return;
    try {
      const deleteStmt = this.db.prepare('DELETE FROM episodes WHERE season_id = ?');
      const insertStmt = this.db.prepare(`
        INSERT INTO episodes (id, series_id, season_id, name, number, cached_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      
      const now = Date.now();
      const transaction = this.db.transaction((items) => {
        deleteStmt.run(seasonId);
        for (const item of items) {
          insertStmt.run(item.id, seriesId, seasonId, item.name, item.number, now);
        }
      });
      
      transaction(episodes);
    } catch (err) {
      console.error('[SERIES CACHE] setEpisodes failed:', err.message);
    }
  }

  clear() {
    if (!this.db) return;
    try {
      this.db.exec('DELETE FROM series');
      this.db.exec('DELETE FROM seasons');
      this.db.exec('DELETE FROM episodes');
    } catch (err) {
      console.error('[SERIES CACHE] clear failed:', err.message);
    }
  }
}

module.exports = new SeriesCache();

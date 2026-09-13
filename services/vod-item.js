/**
 * Catalog-backed single VOD item lookup — `GET /api/vod/item/:id`.
 *
 * Deep links such as `#/home?title=277427` open the detail modal before any
 * row containing that item has been fetched, so the frontend needs a way to
 * resolve an id to a tile-shaped object without waiting on the portal. The
 * catalog SQLite (`services/catalog-cache.js`, table `vod_items`) already holds
 * every EN/HI title, so this route is a pure local read: no portal call, no
 * scheduler wait.
 */

/** Browser-side cache lifetime for item lookups (matches the list TTL). */
const VOD_ITEM_CACHE_CONTROL = 'private, max-age=300';

/**
 * Coerce a SQLite column to a string or `null`.
 * @param {*} value
 * @returns {string|null}
 */
function textOrNull(value) {
  if (value == null) return null;
  const str = String(value);
  return str === '' ? null : str;
}

/**
 * Map a `vod_items` row to the tile shape the frontend already understands
 * (the same fields `vod/get_ordered_list` returns per movie):
 *
 *   raw_name        → name
 *   screenshot      → screenshot_uri AND logo
 *   category_title  → category_name
 *
 * @param {object|null} row raw `vod_items` row from `catalogCache.getItem(id)`
 * @returns {{
 *   id: string, name: string, screenshot_uri: string, logo: string,
 *   year: string|null, category_id: string|null, category_name: string|null,
 *   director: string|null, actors: string|null, kind: 'movie'|'series'|null,
 *   tmdb_id: number|null, imdb_id: string|null, added: string|null
 * } | null}
 */
function catalogRowToVodItem(row) {
  if (!row || typeof row !== 'object') return null;
  const screenshot = row.screenshot == null ? '' : String(row.screenshot);
  const kind = row.kind === 'movie' || row.kind === 'series' ? row.kind : null;
  const tmdbId = Number(row.tmdb_id);
  return {
    id: String(row.id),
    name: row.raw_name == null ? '' : String(row.raw_name),
    screenshot_uri: screenshot,
    logo: screenshot,
    year: textOrNull(row.year),
    category_id: textOrNull(row.category_id),
    category_name: textOrNull(row.category_title),
    director: textOrNull(row.director),
    actors: textOrNull(row.actors),
    kind,
    tmdb_id: Number.isFinite(tmdbId) && row.tmdb_id != null ? tmdbId : null,
    imdb_id: textOrNull(row.imdb_id),
    added: textOrNull(row.added)
  };
}

/**
 * Validate a `:id` path param — portal VOD ids are plain decimal strings.
 * @param {*} raw
 * @returns {string|null} trimmed id, or null when unusable
 */
function normaliseVodId(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const id = String(raw).trim();
  return /^\d+$/.test(id) ? id : null;
}

/**
 * Build the Express handler for `GET /api/vod/item/:id`.
 *
 * Responses (all carry `Cache-Control: private, max-age=300`):
 *   - 200 `{ found: true, item }`  — see {@link catalogRowToVodItem}
 *   - 404 `{ found: false }`       — id not in the catalog
 *   - 400 `{ found: false, error }` — malformed id
 *   - 500 `{ found: false, error }` — catalog read threw
 *
 * @param {{ getItem?: (id: string) => object|null }} catalog `catalogCache`-like
 * @param {{ logger?: { error: Function } }} [options]
 * @returns {(req: object, res: object) => void}
 */
function handleVodItemRequest(catalog, { logger = console } = {}) {
  const getItem = catalog && typeof catalog.getItem === 'function'
    ? catalog.getItem.bind(catalog)
    : () => null;

  return function vodItemHandler(req, res) {
    res.set('Cache-Control', VOD_ITEM_CACHE_CONTROL);
    const id = normaliseVodId(req && req.params ? req.params.id : null);
    if (!id) {
      res.status(400).json({ found: false, error: 'invalid id' });
      return;
    }
    try {
      const item = catalogRowToVodItem(getItem(id));
      if (!item) {
        res.status(404).json({ found: false });
        return;
      }
      res.json({ found: true, item });
    } catch (err) {
      const message = err && err.message ? err.message : String(err);
      if (logger && typeof logger.error === 'function') {
        logger.error(`[VOD ITEM] lookup failed for ${id}: ${message}`);
      }
      res.status(500).json({ found: false, error: message });
    }
  };
}

module.exports = {
  VOD_ITEM_CACHE_CONTROL,
  catalogRowToVodItem,
  handleVodItemRequest,
  normaliseVodId
};

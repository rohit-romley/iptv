# API Reference

## Stream Endpoints

### `GET /stream/:id`
Live channel stream proxy.
- Looks up channel by `:id` in cached channel list
- Calls `createLiveStreamUrl(channel.cmd)` to get fresh stream URL
- Proxies HLS manifest with relative URL rewriting
- Falls through to piping for non-HLS content

### `GET /vod/:id`
VOD movie or episode stream proxy.
- **Movie**: `GET /vod/123`
- **Episode**: `GET /vod/123?season_id=456&episode_id=789`
- Optional: `?pin=0000` for adult content (player always sends this; server also defaults to `0000`)
- Uses file-list workaround (not `vod/create_link`)
- Tokenised URL served from `services/vod-link-cache.js` (200 s TTL, keyed by id+pin, in-flight dedupe). `?_refresh=<ts>` bypasses the URL cache and mints a fresh token (used by the player after a 403)
- Proxies HLS manifest with relative URL rewriting

## Playlist Endpoints

### `GET /playlist.m3u`
M3U playlist for live channels.
- Returns `Content-Type: application/vnd.apple.mpegurl`
- Each entry: `#EXTINF:-1 tvg-id="X" tvg-name="Name" tvg-logo="URL" group-title="Category",Name`
- Stream URLs point to proxy: `{baseUrl}/stream/{id}`

### `GET /vod-playlist.m3u`
M3U playlist for movies AND series episodes.
- Processes first 10 VOD categories, up to 20 items per category
- Series entries include all seasons and episodes
- Episode URLs: `{baseUrl}/vod/{seriesId}?season_id={seasonId}&episode_id={episodeId}`
- Can be slow due to series hierarchy fetching

## Content API Endpoints

### `GET /api/channels`
Paginated channel list.
- Query: `?page=1&limit=50`
- Returns: `{ channels, categories, pagination: { page, limit, total_items, total_pages, has_more } }`

### `GET /api/vod/categories`
VOD category list.
- Returns: `{ categories }` (array of `{ id, title, ... }`)

### `GET /api/vod/most-watched`
Portal-wide most watched VOD (Stalker `sortby=top` on category `*`).
- Query: `?page=1`
- Returns: `{ movies, total_items, max_page_items, page_count, current_page }`
- Movies include cached `rating` / `ratingProvider` from `ratings.db` when a real score is stored
- Registered before `/api/vod/:categoryId` so `most-watched` is not treated as a category id
- Items include portal play fields (`count`, `top`, `last_played`) when the portal sends them
- Home filters adult and CAM titles client-side (`censored` / adult or CAM category id / `category_name` / Cam quality tags on the item title)

### `POST /api/vod/catalog/sync`
Incremental EN/HI catalog log sync into `db/catalog.db`.
- Body/query: `full=true` / `?full=1` forces full reconcile (page every EN/HI category to the end)
- Without `full`: cold categories page to end; otherwise stop at first all-known-id page
- Weekly full reconcile also triggers when `last_full_sync_at` is older than 7 days (background scheduler)
- Language: category title starts with `ENGLISH` or `HINDI`; adult and CAM (`\bcam\b` on category title) excluded from sync. Item titles with a Cam quality tag are still dropped from recs / ratings / Most Watched via `isCamVodItem`.
- Returns: `{ ok, categories, upserted, pagesFetched, results, stats, catalogSyncVersion }`
- `409` if a sync is already running
- Registered before `/api/vod/:categoryId`

### `GET /api/vod/catalog/stats`
Catalog log stats + sync status.
- Returns: `{ stats, sync, catalogSyncVersion }`
- `stats`: total items, by language/kind, matched TMDB count, per-category `sync_state`

### `POST /api/vod/watch-events/remove`
Remove taste events (unwatch / accidental title) and clear `rec_cache`.
- Body: `{ ids?: string[], names?: string[] }`
- Returns: `{ ok, removed }`
- Registered before `/api/vod/:categoryId`

### `POST /api/vod/recommendations`
Playable personalized Home rows from browser watch history.
- Body: `{ history: [{ id, name, type, year, category_name?, timestamp? }], skipLlm?: boolean }`
- Syncs `watch_events` to the submitted taste history (deletes ids no longer present; keep ~200). Click-only plays must not be sent. `watched: false` / failing 30% or two-episode payloads are dropped.
- CAM category titles and Cam quality tags on `name` / `title` / `raw_name` are never included in For You / Because / Trending / OpenRouter candidates
- Ratings via existing OMDb/TMDB pipeline for watched + row tiles only (never CAM category or Cam-tagged titles); LLM may read cached stars but never invents them
- Optional free OpenRouter rerank of ≤20 candidates (one call per cache miss); falls back to deterministic order
- Cache: `rec_cache` keyed by `(historySignature, catalogSyncVersion)`; version appends `|tmdb=1` when TMDB is configured. Cache hits re-attach ratings.db stars.
- Returns: `{ groups: [{ id, title, items }], fromCache, historySignature, catalogSyncVersion, usedLlm }`
- Items are catalog-playable only (`id`, `name`, optional `rating`); never unknown portal IDs
- Registered before `/api/vod/:categoryId`
- `409` not used; empty history still returns trending/most-watched ∩ catalog when available

### `GET /api/vod/:categoryId`
VOD items with pagination and optional series detection.
- Query: `?page=1&search=query&detect_series=true&sortby=added|top|rating|name`
- `sortby` defaults to `added`. Unknown keys are ignored (fall back to `added`) so the portal does not silently return oldest-first
- `added` lists are re-sorted newest-first; `top` / `rating` / `name` keep portal order
- Returns: `{ movies, total_items, max_page_items, page_count, current_page }`
- Response header `X-Cache: HIT|MISS` — pages are cached 5 min in `services/vod-list-cache.js` keyed `${categoryId}:${page}:${sortby}:${search}`
- Movies include cached `rating` / `ratingProvider` from `ratings.db` when a real score is stored
- `detect_series=true` adds `is_series` boolean to each movie (expensive!). Skipped entirely for CAM categories; CAM items get `is_series: false` without a file-list probe.

### `GET /api/vod/:seriesId/seasons`
Get seasons for a series.
- Validates that the item is actually a series first
- Returns: `{ seasons }` (array of `{ id, video_id, name, season_number, episode_count, is_season }`)

### `GET /api/vod/:seriesId/seasons/:seasonId/episodes`
Get episodes for a season.
- Handles pagination to fetch ALL episodes across all pages
- Returns: `{ episodes }` (array of `{ id, season_id, number, name, episode_id, is_episode, series }`)

### `POST /api/vod/ratings/lookup`
Cache-only star ratings for a painted VOD list.
- Body: `{ ids: string[] }` (capped at 250, deduped)
- Reads `db/ratings.db` only — never calls OMDb/TMDB
- Skips CAM catalog items, seasons, and episodes
- Returns `{ ratings: { [id]: { rating, provider } }, hits }`
- Registered before `/api/vod/:categoryId`

### `GET /api/vod/:id/rating`
IMDB rating for VOD content.
- Query: `?title=` and `?year=` (preferred), optional `?category=` for CAM skip. Frontend should send the catalog title/year.
- CAM category items or Cam-tagged titles (`(Cam)` / `[Cam]` / standalone `\bcam\b`, not `camera`/`cameo`) return `{ rating: 'N/A' }` with no OMDb/TMDB call.
- Portal catalog metadata is fallback only. Never uses `movie_id` file-list names (audio tracks like `English /`).
- Titles are cleaned (`(English)`, `(4K)`, `(UHD)`, `(HD)`, `(Cam)`, language suffixes) before OMDb/TMDB.
- Cached `N/A` is honoured when the row's `query_title` matches the current cleaned title (3-day TTL); it is refetched only on title mismatch or legacy `NULL` `query_title`, so poisoned cache recovers once instead of on every request.
- Garbage titles (`English /`, language-only) are not cached as `N/A`.
- Returns: `{ rating, provider, imdbId?, votes?, genre?, plot?, poster? }`
- Returns `{ rating: 'N/A' }` if not found

### `GET /api/image?url=...`
CORS-safe image proxy.
- Only allows same-domain images (STB_HOSTNAME)
- Returns image with `Cache-Control: public, max-age=86400`
- Handles both absolute and relative URLs

### `GET /api/search`
Global search across VOD and live TV.
- Query: `?q=query&type=all|vod|live&limit=50`
- Returns: `{ vod: [...], live: [...], total, query }`
- VOD hits include cached `rating` / `ratingProvider` from `ratings.db` when a real score is stored
- VOD search uses server-side `search` parameter on `get_ordered_list` and aggregates portal pages per `searchPortalPageBudget(q)`: `<3` chars → 1 page, `3–4` → 2, else 4 (`SEARCH_MAX_PORTAL_PAGES`), then `.slice(0, limit)` — `batman` returns 56 hits instead of the first page's 14 (~4.7 s through the 500 ms gate; `ba` ≈ 2.6 s). The frontend debounces with `CONFIG.UI.SEARCH_DEBOUNCE` (500 ms) and drops stale responses via a request generation counter
- Live search is client-side filtering of channel names

## Subtitle Endpoints

### `GET /api/subtitles/search`
Search OpenSubtitles for subtitles.
- Query: `?vodId=X&title=Name&year=2024&season=1&episode=2&language=en&refresh=false`
- Checks local SQLite cache first
- OpenSubtitles query is built by `resolveSubtitleSearchParams`: title cleaned with `services/title-clean.js` (`RAGEBAIT (English) (4K)` → `RAGEBAIT`); year prefers `ratings.db`, else the portal year unless it is the current year or later (portal `year` is the *added* year for recent titles → omitted). Logged as `[SUBTITLES API] Query: "…" year=…`
- Returns: `{ cached, results: [{ fileId, language, release, ... }], quota }`

### `POST /api/subtitles/download`
Download and cache a subtitle.
- Body: `{ fileId, vodId, season, episode, language, releaseName, offsetMs }`
- Downloads SRT from OpenSubtitles, converts to WebVTT, caches in SQLite
- Returns: `{ cacheId, vttUrl: "/api/subtitles/serve/{id}", cached, quota }`

### `GET /api/subtitles/serve/:cacheId`
Serve cached subtitle as WebVTT.
- Returns `Content-Type: text/vtt; charset=utf-8`
- `Cache-Control: public, max-age=86400`

### `GET /api/subtitles/quota`
Get daily download quota info.
- Returns: `{ used, limit, resetAt }`

### `POST /api/subtitles/offset`
Update subtitle timing offset (NOT YET IMPLEMENTED - returns 501).

### `DELETE /api/subtitles/cache/:cacheId`
Delete a cached subtitle from SQLite.

## Debug Endpoints

### `GET /health`
Health check. Returns auth/stream token status and channel cache count.

### `GET /debug/token`
Expose current auth tokens, headers, and curl example for testing. Includes full auth token and config values.

### `GET /api/debug/stalker-subtitles`
Probe Stalker portal for subtitle-related data.
- Query: `?vodId=X&seasonId=Y&episodeId=Z`
- Tests: get_ordered_list, create_link_vod, various subtitle actions, HLS manifest check

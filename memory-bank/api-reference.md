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
- Registered before `/api/vod/:categoryId` so `most-watched` is not treated as a category id
- Items include portal play fields (`count`, `top`, `last_played`) when the portal sends them
- Home filters adult titles client-side (`censored` / adult category id)

### `GET /api/vod/:categoryId`
VOD items with pagination and optional series detection.
- Query: `?page=1&search=query&detect_series=true&sortby=added|top|rating|name`
- `sortby` defaults to `added`. Unknown keys are ignored (fall back to `added`) so the portal does not silently return oldest-first
- `added` lists are re-sorted newest-first; `top` / `rating` / `name` keep portal order
- Returns: `{ movies, total_items, max_page_items, page_count, current_page }`
- `detect_series=true` adds `is_series` boolean to each movie (expensive!)

### `GET /api/vod/:seriesId/seasons`
Get seasons for a series.
- Validates that the item is actually a series first
- Returns: `{ seasons }` (array of `{ id, video_id, name, season_number, episode_count, is_season }`)

### `GET /api/vod/:seriesId/seasons/:seasonId/episodes`
Get episodes for a season.
- Handles pagination to fetch ALL episodes across all pages
- Returns: `{ episodes }` (array of `{ id, season_id, number, name, episode_id, is_episode, series }`)

### `GET /api/vod/:id/rating`
IMDB rating for VOD content.
- Query: `?title=` and `?year=` (preferred). Frontend should send the catalog title/year.
- Portal catalog metadata is fallback only. Never uses `movie_id` file-list names (audio tracks like `English /`).
- Titles are cleaned (`(English)`, `(4K)`, `(UHD)`, `(HD)`, `(Cam)`, language suffixes) before OMDb/TMDB.
- Cached `N/A` is treated as a miss when a cleaned title is provided so poisoned cache can recover.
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
- VOD search uses server-side `search` parameter on `get_ordered_list`
- Live search is client-side filtering of channel names

## Subtitle Endpoints

### `GET /api/subtitles/search`
Search OpenSubtitles for subtitles.
- Query: `?vodId=X&title=Name&year=2024&season=1&episode=2&language=en&refresh=false`
- Checks local SQLite cache first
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

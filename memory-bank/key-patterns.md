# Key Patterns & Lessons Learned

## Stalker Portal API Patterns

### Always Include `JsHttpRequest=1-xml`
Every API request to the Stalker portal MUST include `JsHttpRequest=1-xml` as a query parameter. Without it, the portal returns errors.

### Accept Both HTTP 200 AND 206
The Stalker portal returns HTTP 206 for some successful responses (not just 200). Code must handle both as success.

### Device Fingerprinting (TVIP s605)
The portal is strict about device identification. Required headers:
```
User-Agent: Tvip/5.0.98 s605
X-User-Agent: Model: TVIP s605; Link: Ethernet
Cookie: mac={MAC}; stb_lang=en; timezone=UTC; PHPSESSID=null; sn={SERIAL}; device_id={DEVICE_ID};
Referer: http://{HOST}:{PORT}/{CONTEXT_PATH}/
Host: {HOST}:{PORT}
Range: bytes=0-
Accept-Charset: UTF-8,*;q=0.8
```

### Rate Limiting (429 Response)
When the portal returns 429, it expects exponential backoff (30s, 60s, 90s). The code implements this with `attempt * 30000` ms delays.

### VOD `create_link` is Broken
The `vod/create_link` action doesn't work properly for VOD content. The workaround is:
1. Call `vod/get_ordered_list` with `movie_id`, `season_id=0`, `episode_id=0`
2. Extract the stream URL from the file entry (fields: `cmd`, `url`, `path`, `stream_url`, `link`)
3. Append a fresh IPTV stream token to the URL

### Token Locking to URLs
Stream tokens are locked to specific stream URLs. For VOD and episodes, each request MUST force-refresh the token (`getStreamToken(true)`) because the token from a previous request won't work for a new URL.

### Token Expiry
Tokens expire in approximately 3-5 minutes. The code uses a 240-second (4 minute) TTL and refreshes before actual expiry.

## Subtitle Architecture

### Subtitles are NOT on the Stalker Portal
Subtitles are fetched from OpenSubtitles API and stored on THIS iptv-proxy server only (in `db/subtitles.db`). They are NOT stored on or served via the Stalker portal.

### Subtitle Caching Flow
1. `GET /api/subtitles/search` checks SQLite cache first (key: vodId + season + episode + language)
2. On cache miss, queries OpenSubtitles API
3. `POST /api/subtitles/download` downloads SRT, converts to WebVTT, stores in SQLite
4. Subsequent requests serve from local cache (no OpenSubtitles API quota used)

### Daily Quota
OpenSubtitles has a daily download limit (typically 20/day). The server tracks usage in SQLite and returns 429 when exceeded.

### WebVTT Offset
SubtitleManager UI allows users to adjust subtitle timing offset (in ms). This is applied during SRT-to-WebVTT conversion.

### Overlay CC button (`subtitleManager.showButton`)
The `#subtitle-btn` lives in overlay chrome and starts CSS-hidden (`display: none` on `.subtitle-btn`, no HTML `hidden` / inline display). `showButton` must set both the `hidden` attribute and `style.display` (`inline-flex` / `none`) because either leftover `hidden` or CSS display will keep the button invisible. Hide for live. Parent should call `subtitleManager.showButton(true, 'vod')` from `playVod` / `playEpisode` and `showButton(false)` for live (and overlay close).

## Series Detection Pattern
To check if a VOD item is a series (not a standalone movie):
1. Call `vod/get_ordered_list` with `movie_id=X`, `season_id=0`, `episode_id=0`
2. If the response contains entries with `is_season` flag or `season_number` without `url`/`cmd`, it's a series
3. Cache result in `db/series.db` for 24 hours

## SQLite Patterns

### WAL Mode
All SQLite databases use `journal_mode = WAL` for better concurrency:
```javascript
this.db.pragma('journal_mode = WAL');
```

### Transaction Batching
When inserting multiple rows, use transactions for performance:
```javascript
const transaction = this.db.transaction((items) => {
    deleteStmt.run(seriesId);
    for (const item of items) {
        insertStmt.run(...item values...);
    }
});
transaction(seasons);
```

### Cache TTL Check Pattern
```javascript
if (row && (Date.now() - row.cached_at < CACHE_TTL)) {
    return row.value;
}
return null; // Cache miss or expired
```

## Express Route Patterns

### Static File Serving
```javascript
const isDev = process.env.NODE_ENV !== 'production';
if (isDev) {
    app.use(express.static(path.join(__dirname, 'public')));
} else {
    app.use(express.static(path.join(__dirname, 'dist')));
}
```

### JSON Body Parsing (for POST endpoints)
```javascript
app.post('/api/subtitles/download', express.json(), async (req, res) => {
    // req.body is now parsed JSON
});
```

### Error with Custom Code
```javascript
const err = new Error('Adult verification required.');
err.code = 'PIN_REQUIRED';
throw err;
// Later: if (err.code === 'PIN_REQUIRED') return res.status(401).json(...)
```
Empty file-lists are currently classified as `PIN_REQUIRED`. The player no longer prompts; it always sends `CONFIG.API.DEFAULT_VOD_PIN` (`0000`) and surfaces a normal playback error if the portal still refuses the title.

## HLS Manifest URL Rewriting
The proxy rewrites relative URLs in HLS manifests to absolute:
```javascript
manifest = manifest.replace(/^(?!#)(?!http)(.+)$/gm, (match) => {
    if (match.startsWith('http')) return match;
    return (streamBase + match).replace(/^https:\/\//i, 'http://');
});
```

## Agent Logging (Telemetry)
The codebase contains `fetch` calls to `http://127.0.0.1:7243/ingest/...` for agent logging/telemetry. These are non-blocking (`.catch(() => {})`) and don't affect normal operation.

## Player UX (feat/netflix-player-ux, merged locally on main)
Frontend-only. Resume / Continue Watching / My List reuse existing `storage.js` localStorage keys (`iptv_watch_history`, `iptv_my_list`, `iptv_playback_positions`). Continue Watching treats a title as in-progress after 5s and finished at 90% duration. Keyboard shortcuts skip seek/play-pause while typing in search.

**Local git (2026-08-20):** `main` fast-forwarded to `4bcf620` (one commit ahead of `origin/main`). Not pushed. The other remote branch `cursor/demo-catalog-netflix-80ab` was not merged.

**Local run (2026-08-20):** `npm run dev:local` is up — use http://localhost:5173 for the player UI.

## Next episode (overlay Next)

`pickNextEpisode` advances by episode number (`number` / `series_number` / `episode_num`), not raw list order, so 1→2→3 still works if the season list is unsorted or several rows share an id.

Clicking Next calls `playEpisode(..., { startFromBeginning: true })`. That skips resume. `VideoPlayer.loadSource` must not copy the overlay `<video>` `currentTime` into the new source — that made the next episode start mid-stream and look like the same episode. Opening an episode from the catalog still resumes as before.

## VOD catalog freshness (2026-08-20)

Fixed: stale-while-revalidate now reaches the network. `resolveVodListCachePlan` (`src/utils/vod-cache.js`) forces `source: 'network'` when `useCache=false`, even if memory/localStorage are full. Memory cache older than 5 minutes (or missing `timestamp`) is shown then refreshed. Server `getVodList` is still not list-cached. Checked before the fix: UI had 2025-12-22 titles; live `/api/vod/5?page=1` had 2026-08-20 17:07 titles.

**Catalog flicker (2026-08-20):** Each stale category used to remount every Home/Movies/Series row (plus fadeIn + Swiper destroy) as portal refreshes landed ~500ms apart, often *before* the first full paint while Most Watched was still loading. `onRefresh` now only patches groups. `onRefreshSettled` paints once after `refreshingCategoryIds` is empty. The first paint uses `hydrateVodHomeGroupsFromCache`. Identical visible title ids skip the remount. `.catalog-ready` disables entrance animations after the first paint.

## Most Watched (2026-08-20)

Portal `vod/get_ordered_list` accepts `sortby=top`. On category `*` that is a real play ranking (`top` / `count` / `last_played`). English Latest Movies often has all zeros, so Home uses All + `top`, not one English category. `getVodList` must not re-sort `top` by `added`. Route is `GET /api/vod/most-watched` (before `:categoryId`). Home order: Continue Watching, My List, Most Watched, catalog rows. Adult titles are dropped via `censored` / adult category id. `watched` / `views` are not real sort keys (portal falls back to oldest-first).

## End-user QA (ego-browser, 2026-08-20)

Clicked through Home / Movies / Series / My List / Search / Live TV / player on http://localhost:5173.

Working: movie playback + transport + keyboard; More Info; My List add/remove on the detail sheet; search finds titles; live channel can play; series season list can appear.

**Fixes landed (2026-08-20), unit tests 69/69:**
- Season/episode routing: `vod-click.js` + `toSeasonTile`/`toEpisodeTile`; home fetches use `preserveViewMode: true`
- Movies/Series/Home: `catalog-filters.js` (adult hidden on Home/Movies; Series is all series categories; friendly row titles)
- Resume after `loadedmetadata`; watch history only on actual play
- Ratings: UI sends `?title=&year=`; never use file-list `English /`; skip stale N/A cache
- CC shown on VOD/episode play; hero volume hidden when there is no trailer; live sidebar uses genre names; Swiper taps fire card clicks
- Live status no longer says failed while video is playing; mini player appears after closing an in-progress VOD

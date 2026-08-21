# Key Patterns & Lessons Learned

## Demo Catalog (`DEMO_CATALOG=1`)

When the live portal is unreachable (for example cloud IPs get 403), set `DEMO_CATALOG=1`. `apiRequest()` returns the same `{js:...}` envelopes as Stalker `load.php` from `services/demo-portal.js`. `/api/*` parsers are unchanged. Portal list items must not invent `poster` or `is_series` — `is_series` is added only when `detect_series=true`.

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

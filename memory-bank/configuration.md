# Configuration

## Environment Variables

### Required (server will exit if missing)
| Variable | Description | Example |
|----------|-------------|---------|
| `STB_HOSTNAME` | Stalker Portal hostname | `tv.kiwi4k.me` |
| `STB_MAC` | Device MAC address | `10:27:BE:25:91:8D` |
| `STB_SERIAL_NUMBER` | Device serial number | (unique per device) |
| `STB_DEVICE_ID` | Device identifier | (unique per device) |

### Optional
| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3000` | Server port |
| `HOST` | `0.0.0.0` | Server bind address |
| `STB_PORT` | `80` | Stalker Portal port |
| `STB_CONTEXT_PATH` | `/stalker_portal` | Portal context path |
| `NODE_ENV` | (none) | Set to `production` for prod mode (serves from `dist/`) |
| `OMDB_API_KEY` | (none) | OMDb API key for IMDB ratings |
| `TMDB_API_KEY` | (none) | TMDB API key (fallback ratings) |
| `TMDB_READ_TOKEN` | (none) | TMDB read access token (alternative to API key) |
| `OPENSUBTITLES_API_KEY` | (none) | OpenSubtitles API key for subtitles |
| `CATALOG_SYNC_ON_START` | `true` | Background EN/HI catalog sync after server listen |
| `CATALOG_SYNC_START_DELAY_MS` | `45000` | Delay before first background catalog sync |
| `CATALOG_SYNC_INTERVAL_MS` | `21600000` (6h) | Interval between background catalog syncs |
| `OPENROUTER_API_KEY` | (none) | OpenRouter API key for free-model rec rerank |
| `OPENROUTER_HTTP_REFERER` | `http://localhost:5173` | Optional OpenRouter HTTP-Referer header |
| `OPENROUTER_APP_TITLE` | `IPTV Web Player` | Optional OpenRouter X-Title header |

## Runtime Configuration (server.js CONFIG object)

```javascript
CONFIG = {
    hostname,           // from STB_HOSTNAME
    port: 80,           // from STB_PORT
    contextPath: '/stalker_portal',  // from STB_CONTEXT_PATH
    mac,                // from STB_MAC
    userAgent: 'Tvip/5.0.98 s605',              // Hardcoded device fingerprint
    xUserAgent: 'Model: TVIP s605; Link: Ethernet',  // Hardcoded device fingerprint
    serialNumber,       // from STB_SERIAL_NUMBER
    deviceId,           // from STB_DEVICE_ID
    requestDelay: 500,  // ms between API requests (rate limiting)
    tokenExpiry: 240,   // seconds (4 min, tokens expire ~5 min)
}
```

## Derived Values

```javascript
BASE_URL = `http://${CONFIG.hostname}:${CONFIG.port}${CONFIG.contextPath}`
API_ENDPOINT = `${BASE_URL}/server/load.php`
```

## Frontend Configuration (src/config.js)

```javascript
CONFIG.API.DEFAULT_VOD_PIN = '0000'  // always attached to VOD/episode stream URLs; UI never prompts

CONFIG.PAGINATION.CHANNELS_PER_PAGE = 50
CONFIG.PAGINATION.VOD_PER_PAGE = 50
CONFIG.PAGINATION.LOAD_MORE_THRESHOLD = 0.8  // 80% scroll

CONFIG.VIDEO.HLS_CONFIG = {
    enableWorker: true,
    lowLatencyMode: true,
    debug: false,
    backBufferLength: 90
}

CONFIG.UI.HERO_CYCLE_INTERVAL = 30000   // 30s hero rotation
CONFIG.UI.SEARCH_DEBOUNCE = 500         // ms
CONFIG.UI.SKELETON_COUNT = 10

CONFIG.FEATURES = {
    ENABLE_MINI_PLAYER: true,
    ENABLE_WATCH_HISTORY: true,
    ENABLE_MY_LIST: true,
    ENABLE_PLAYBACK_RESUME: true,
    ENABLE_HTTPS_WARNING: true,
    ENABLE_BACKGROUND_VIDEO: true,
    ENABLE_SKELETON_LOADERS: true,
    ENABLE_MOST_WATCHED: true,
    ENABLE_RECOMMENDATIONS: true,
    ENABLE_TV_DEBUG_LOG: resolveTvDebugLogEnabled({ search, userAgent }) // true only with ?tvdebug=1 or a TV user-agent
}
```

`ENABLE_MINI_PLAYER` now controls the static **resume card** (`#mini-player.is-resume-card`, 30 s auto-dismiss) — there is no second `<video>` element any more.

### Build (`vite.config.js`)
- `build.rollupOptions.output.manualChunks`: `hls` (hls.js), `swiper`, `vendor` (other node_modules) → modern bundle `index` ≈ 224 kB + `hls` ≈ 532 kB + `swiper` ≈ 73 kB (was one 804 kB `index`).
- `@vitejs/plugin-legacy` with `modernPolyfills: false` (modern browsers no longer download the 108 kB polyfill chunk); legacy chunks/polyfills for `chrome 56` (TVIP) unchanged.
- Frontend `logger.js` persists only the last 50 WARN+ entries to `localStorage.iptv_logs`, debounced 1.5 s, without `url`/`userAgent` per entry (was 100 entries of every level re-serialised synchronously on each log call).

Vite API proxy target defaults to `http://localhost:3000`. Packaged **IPTV Web Player** (Electron) often binds `127.0.0.1:3000` first, so a bare `vite` / old `dev:local` 404s recommendations, ratings lookup, remote events, and can 500 most-watched.

`npm run dev:local` (`scripts/dev-local.cjs`) prefers Express on **3001** and Vite on **5173** with `VITE_API_TARGET` pointed at the live API port. Leave Electron on 3000.

- If `:3001` already serves a healthy `/health` (`{ status: "ok" }`), reuse it and only start Vite.
- If `:3001` is busy but unresponsive (or not this proxy), try `3002`, `3003`, … and point Vite at that port.
- An unresponsive `server.js` in this repo on `:3001` is SIGTERM'd so a fresh current server can bind `:3001`.
- Stale Vite from this repo on `:5173` / `:5174` is killed so the UI stays on **http://localhost:5173**.
- `node server.js` no longer treats `EADDRINUSE` as a silent exit 0 (that left Vite orphaned).

```bash
npm run dev:local
```

Or two terminals:

```bash
PORT=3001 CATALOG_SYNC_ON_START=false node server.js
VITE_API_TARGET=http://localhost:3001 npm run dev
```

Then open **http://localhost:5173**.

```bash
# 1. Create .env file with required variables
# 2. Install dependencies
npm install
```

**Local run (2026-09-09):** Electron on `:3000`. Current Express on `0.0.0.0:3001` (`/health` and `/api/vod/categories` 200). Vite on `http://localhost:5173/` via `npm run dev:local`.

## Production Deployment (Render.com)

See `render.yaml` for blueprint. Sensitive vars (STB_MAC, STB_SERIAL_NUMBER, STB_DEVICE_ID) must be set in Render dashboard, NOT committed to git.

## Windows Portable Package

```bash
cp packaging/windows-portable/app.env.example packaging/windows-portable/app.env.local
# Edit app.env.local with provider values
npm run package:windows-portable
```
Output: `release/IPTVProxyPortable-v20.18.3-win-x64/` and `.zip`

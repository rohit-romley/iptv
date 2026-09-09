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
    ENABLE_MOST_WATCHED: true
}
```

## Local Development Setup

Preferred one-command start (backend + Vite together):

```bash
npm run dev:local
```

Then open **http://localhost:5173** (Vite UI; API/stream proxied to Express on 3000).

```bash
# 1. Create .env file with required variables
# 2. Install dependencies
npm install
# 3. Alternative: start backend and frontend separately
npm start          # Express on port 3000
npm run dev        # Vite on port 5173
```

**Local run (2026-08-20):** `npm run dev:local` is running. Express `0.0.0.0:3000`, Vite `http://localhost:5173/` (LAN `http://10.0.0.59:5173/`). `.env` present. Node in this session was v24.15.0 (`.nvmrc` is 20.18.3).

## Production Deployment (Render.com)

See `render.yaml` for blueprint. Sensitive vars (STB_MAC, STB_SERIAL_NUMBER, STB_DEVICE_ID) must be set in Render dashboard, NOT committed to git.

## Windows Portable Package

```bash
cp packaging/windows-portable/app.env.example packaging/windows-portable/app.env.local
# Edit app.env.local with provider values
npm run package:windows-portable
```
Output: `release/IPTVProxyPortable-v20.18.3-win-x64/` and `.zip`

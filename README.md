# IPTV Streaming Proxy

A lightweight proxy server that handles Stalker Portal authentication and serves fresh-token URLs for IPTV streaming.

## Ownership

**Owner: Rohit Romley.** Owns everything end-to-end — both the backend and the frontend:

- **Backend**: Stalker Portal (`tv.kiwi4k.me`), streaming services, related infrastructure
- **Frontend**: Physical STB (TVIP s605), device credentials, and this web proxy/player

## Features

- 🔐 **Automatic Authentication** - Handles handshake and token management
- 🔄 **Fresh Tokens** - Tokens are refreshed automatically before expiration
- 📺 **Web Player** - Built-in web UI with HLS.js video player
- 📋 **M3U Playlist** - Generate playlists for VLC, IINA, etc.
- 🎬 **VOD Support** - Movies work via file-list workaround
- 📺 **Series Support** - Full support for TV series with seasons/episodes
- ⚡ **Redirect Model** - Video streams directly (doesn't use proxy bandwidth)

## Quick Start

### Local Development

```bash
# Install dependencies
npm install

# Start server
npm start

# Open browser
open http://localhost:3000
```

### Windows Portable Zip (Node + Chrome)

```bash
# 1) Copy baked config template and fill real provider values
cp packaging/windows-portable/app.env.example packaging/windows-portable/app.env.local

# 2) Build portable package + zip
npm run package:windows-portable
```

Output:
- `release/IPTVProxyPortable-v20.18.3-win-x64/`
- `release/IPTVProxyPortable-v20.18.3-win-x64.zip`

### Deploy to Render (Free)

1. Fork this repo or push to your own GitHub
2. Go to [render.com](https://render.com) and sign up
3. Click "New" → "Blueprint"
4. Connect your repo
5. Deploy!

Or manually:
1. Create new "Web Service" on Render
2. Connect your repo
3. Set:
   - Build Command: `npm install`
   - Start Command: `npm start`
   - Environment: Node

## Endpoints

| Endpoint | Description |
|----------|-------------|
| `/` | Web player UI |
| `/playlist.m3u` | M3U playlist for live channels |
| `/vod-playlist.m3u` | M3U playlist with movies AND series episodes |
| `/stream/:id` | Stream redirect (live channels) |
| `/vod/:id` | VOD redirect (movies) |
| `/vod/:id?season_id=X&episode_id=Y` | Play specific episode from series |
| `/api/channels` | JSON list of channels |
| `/api/vod/categories` | VOD categories |
| `/api/vod/:categoryId` | VOD list (add `?detect_series=true` for series flags) |
| `/api/vod/:seriesId/seasons` | Get seasons for a series |
| `/api/vod/:seriesId/seasons/:seasonId/episodes` | Get episodes for a season |
| `/health` | Health check |

### Series Support

iptv-proxy now fully supports TV series with multiple seasons and episodes! See the [Quick Series Guide](./QUICK-SERIES-GUIDE.md) for usage examples.

**Key Features:**
- ✅ Automatic series detection
- ✅ Hierarchical navigation (Series → Seasons → Episodes)
- ✅ M3U generation includes all episodes
- ✅ Compatible with QiTV implementation
- ✅ Works with all IPTV players (VLC, IPTV Smarters, TiviMate, etc.)

**Documentation:**
- [Quick Series Guide](./QUICK-SERIES-GUIDE.md) - User guide and API examples
- [Series Handling](./SERIES-HANDLING.md) - Technical implementation details
- [Testing Results](./TESTING-RESULTS.md) - Test results and validation
- [Complete Summary](./SERIES-FIX-SUMMARY.md) - Comprehensive overview

## Configuration

Set these environment variables:

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | 3000 | Server port |
| `STB_HOSTNAME` | tv.kiwi4k.me | Portal hostname |
| `STB_PORT` | 80 | Portal port |
| `STB_CONTEXT_PATH` | /stalker_portal | Portal context path |
| `STB_MAC` | 10:27:BE:25:91:8D | MAC address |
| `DEMO_CATALOG` | (off) | Set to `1` for a portal-shaped dummy catalog when the live portal is unreachable |

## How It Works

```
User Request → Proxy → STB Portal
     ↓           ↓          ↓
  Click Play   Get Token   Auth + create_link
     ↓           ↓          ↓
  302 Redirect ← Fresh URL ← Token
     ↓
  Video streams directly from STB server to user
  (Proxy is not in the video path!)
```

## Tech Stack

- **Backend**: Express.js
- **Frontend**: Vanilla JS + HLS.js
- **Video**: HLS streaming (HTTP Live Streaming)

## License

MIT


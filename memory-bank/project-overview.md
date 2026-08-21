# Project Overview

## Name
IPTV Streaming Proxy (`iptv-web-player`)

## Ownership
**Owner: Rohit Romley.** Owns everything end-to-end — both the backend and the frontend:

- **Backend**: Stalker Portal (`tv.kiwi4k.me`), streaming services, related infrastructure
- **Frontend**: Physical STB (TVIP s605), device credentials, and this web proxy/player

## Purpose
A lightweight Node.js proxy server that bridges the owner's Stalker Portal authentication and provides a Netflix-style web UI for browsing and watching live TV channels, movies (VOD), and TV series.

## Core Value Proposition
- Handles the complex Stalker Portal handshake/token management automatically
- Serves fresh-token streaming URLs without proxying video data (redirect model)
- Provides a modern web player and M3U playlists for external players

## Tech Stack
| Layer | Technology |
|-------|-----------|
| Backend | Express.js (Node 20.x via `.nvmrc`) |
| Frontend | Vanilla JS + Vite 5 + HLS.js + Swiper 11 |
| Database | better-sqlite3 (3 SQLite DBs in `db/`) |
| Build | Vite (config in `vite.config.js`) |
| Deployment | Render.com (free tier) via `render.yaml`, or Windows portable zip |

## Key Features
1. **Automatic Authentication** - Stalker Portal handshake, token refresh, device fingerprinting (TVIP s605)
2. **Live TV** - Channel listing with categories, M3U playlist, HLS proxying with URL rewriting
3. **VOD/Movies** - Browsable movie catalog with categories and pagination
4. **Series Support** - Hierarchical navigation (Series -> Seasons -> Episodes), M3U with all episodes
5. **IMDB Ratings** - OMDb (primary) + TMDB (fallback) with fuzzy title matching and SQLite caching
6. **Subtitles** - OpenSubtitles API search/download, SRT-to-WebVTT conversion, SQLite caching with daily quota
7. **M3U Playlists** - `/playlist.m3u` (live) and `/vod-playlist.m3u` (movies + series episodes)
8. **Image Proxy** - CORS-safe image fetching from the portal (same-domain only)
9. **Global Search** - Search across VOD and live TV channels
10. **Windows Portable** - Packaged Node + Chrome zip for non-technical users

## How It Works (Simplified)
```
User Request -> Proxy -> STB Portal (Stalker Middleware)
     |            |           |
  Click Play   Get Token   Auth + create_link
     |            |           |
  302 Redirect <- Fresh URL <- Token
     |
  Video streams directly from STB server to user
  (Proxy is NOT in the video path)
```

## Demo catalog
Set `DEMO_CATALOG=1` to browse a portal-shaped dummy catalog when the live Stalker portal returns 403 from cloud IPs. The portal client (`apiRequest`) is short-circuited; `/api/*` shapes stay the same.

## Project Status
- Active development with extensive documentation (10+ .md files)
- Has debug/diagnostic endpoints for pentesting
- Contains agent logging telemetry (calls to localhost:7243)
- Multiple UI test/verification scripts in root directory

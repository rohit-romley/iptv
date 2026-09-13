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
| Database | better-sqlite3 (SQLite DBs in `db/`: series, ratings, subtitles, catalog) |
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
8. **Image Proxy** - CORS-safe image fetching from the portal + allow-listed TMDB/YouTube image hosts (`services/image-allowlist.js`)
9. **Global Search** - Search across VOD and live TV channels
10. **Windows Portable** - Packaged Node + Chrome zip for non-technical users
11. **Netflix-style player UX** - Resume playback, Continue Watching row (`S1 · E3 · NN min left` + poster progress bar), static resume card after closing the player, Most Watched row (portal `sortby=top`), My List view, keyboard shortcuts (`M` mute, ±10 s skip buttons, `F` fullscreen), `h:mm:ss` clock, player title chrome, next-episode control, bounded 403 token-refresh with Retry
12. **Fast browse (Sep 2026 QA wave)** - Home/Movies/Series rows load 6 eager + lazy (IntersectionObserver) with skeletons and progressive per-row paint (warm tab switch ≈ 14 ms first row; was ~80 s for Series); Live TV auto-pages all 33 pages via a sentinel; server-side VOD list cache (SWR `HIT|STALE|MISS` + 240 s warmer → browse ≈ 7 ms), VOD stream-URL cache (200 s) and portal request scheduler; mobile (≤768 px) two-row nav and content-sized hero; code-split bundle (`index` / `hls` / `swiper`, no modern polyfills)
13. **Netflix-parity browse shell (Sep 2026)** - Hash router with deep links (`#/series?title=<id>&play=1`), Netflix-style detail modal (TMDB backdrop/logo, certification, cast, inline trailer, season picker with episode stills, More Like This from the playable catalog, Play/Resume, My List, Watched), Top 10 row, 16:9 live tiles with initials fallback, transparent→solid nav with grouped Categories dropdown, cleaned display titles, toasts with Undo, player chrome (auto-hide, speed menu, LIVE pill, next-episode countdown, full-bleed video), `GET /api/vod/item/:id` deep-link resolver, `db/meta.db` TMDB metadata cache
14. **Netflix QoL wave (Sep 2026)** - 400 ms hover-card jaw (Play / + / ℹ, no tile trailer), row edge fades + page-sized arrow jumps, search overlay sits under the still-visible nav, TMDB hero title logo, My List wrapping grid (no billboard), player pause card + skip zones + persisted volume + `?` help + `0–9` seek + `N` next, modal overview More + current-episode highlight, unified `parseDisplayTitle`, subtitle size/background, Wave 5 robustness (LOAD_SUPERSEDED, allow-list `endsWith`, meta id validation)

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

## Project Status
- Active development. Contracts: root `AGENTS.md` + `services/AGENTS.md`, `src/AGENTS.md`, `electron/AGENTS.md`; this memory bank is context and history
- Has debug/diagnostic endpoints for pentesting (the `[STALKER SUBTITLE DEBUG]` probe issues a `vod/create_link` and therefore drops the VOD URL cache)
- Agent logging telemetry to localhost:7243 was removed (Sep 2026); do not reintroduce
- Unit suite: `npm run test:unit` (node:test, `.cjs`) is the gate and prints the current pass/fail line; integration suite needs `CATALOG_SYNC_ON_START=false VOD_WARM_CACHE=false` (see `AGENTS.md` → Commands)
- Legacy Puppeteer UI scripts and their screenshots sit in the repo root (`comprehensive-ui-test.js`, `verify-ui.js`, …); not part of the gate

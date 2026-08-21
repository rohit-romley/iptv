# File Map

## Root Level

| File | Purpose |
|------|---------|
| `server.js` | Express backend — auth, token mgmt, API routes, stream proxy |
| `package.json` | npm config (name: `iptv-web-player`, version: 1.0.0) |
| `vite.config.js` | Vite config with API proxy (5173 -> 3000), CORS allowedHosts |
| `render.yaml` | Render.com blueprint for deployment |
| `.nvmrc` | Node.js version (`20.18.3`) |
| `index.html` | HTML entry point (served by Vite/dev or Express) |

## Server Services (`services/`)

| File | Purpose |
|------|---------|
| `demo-portal.js` | DEMO_CATALOG load.php fixtures (`{js:...}` envelopes, portal fields only) |
| `rating-service.js` | OMDb/TMDB rating fetching with caching |
| `rating-cache.js` | SQLite cache for ratings (`db/ratings.db`) |
| `series-cache.js` | SQLite cache for series hierarchy (`db/series.db`) |
| `subtitle-service.js` | OpenSubtitles API client |
| `subtitle-cache.js` | SQLite cache for subtitle VTT content (`db/subtitles.db`) |

## Frontend Source (`src/`)

### Main
| File | Purpose |
|------|---------|
| `main.js` | App entry point, `IPTVApp` class (3 VideoPlayers) |
| `config.js` | Frontend config constants, feature flags |

### Services (`src/services/`)
| File | Purpose |
|------|---------|
| `api.js` | API client for all `/api/*` endpoints |
| `video-player.js` | HLS.js wrapper class |
| `image-proxy.js` | Image loading via `/api/image` |
| `storage.js` | localStorage wrapper (watch history, my list, playback positions) |
| `subtitle-manager.js` | Subtitle UI management (track element, offset controls) |
| `rating-service.js` | Frontend rating display |

### State (`src/state/`)
| File | Purpose |
|------|---------|
| `store.js` | Central state store |
| `channels.js` | Channel state management |
| `vod.js` | VOD state management |

### Utils (`src/utils/`)
| File | Purpose |
|------|---------|
| `dom.js` | DOM helpers: `qs`, `qsa`, `copyToClipboard`, `debounce` |
| `logger.js` | Structured logging with categories and timers |
| `swiper-manager.js` | Swiper carousel initialization |

### Styles (`src/styles/`)
| File | Purpose |
|------|---------|
| `variables.css` | CSS custom properties (colors, spacing) |
| `base.css` | Base reset and typography |
| `layout.css` | Layout styles (header, sidebar, grid) |
| `components.css` | Component styles (cards, buttons, tabs) |
| `video.css` | Video player styles |
| `responsive.css` | Responsive breakpoints |
| `index.css` | Imports all style files |

## Build Output (`dist/`)

Production build output from `npm run build`. Served by Express when `NODE_ENV=production`.

## Databases (`db/`)

| File | Purpose |
|------|---------|
| `series.db` | SQLite for series hierarchy cache |
| `ratings.db` | SQLite for IMDB ratings cache |
| `subtitles.db` | SQLite for subtitle VTT content cache |

Each has `-shm` and `-wal` journal files.

## Static Assets

| File/Directory | Purpose |
|----------------|---------|
| `public/` | Extra static files copied by Vite (do not put a second `index.html` here) |
| `pentest/` | Security testing scripts |
| `packaging/windows-portable/` | Windows portable zip builder |

## Documentation (root .md files)

| File | Purpose |
|------|---------|
| `README.md` | Main project documentation |
| `DEPLOYMENT.md` | Render.com deployment guide |
| `CACHING-GUIDE.md` | Caching strategy documentation |
| `SERIES-HANDLING.md` | Series implementation details |
| `QUICK-SERIES-GUIDE.md` | User guide for series features |
| `SUBTITLE-SETUP.md` | Subtitle service configuration |
| `REFACTORING.md` | Refactoring notes |
| `FRONTEND-SERIES-FIX.md` | Frontend series bug fixes |

## Test/Debug Scripts (root)

| File | Purpose |
|------|---------|
| `comprehensive-ui-test.js` | Full UI test with Puppeteer |
| `final-ui-check.js` | UI verification script |
| `inspect-ui.js` | UI inspection script |
| `verify-ui.js` | UI verification |
| `ui-inspection-report.json` | UI inspection results |
| `ui-test-focused-report.json` | Focused test results |

## Key Dependencies (`package.json`)

**Dependencies:**
- `express` ^4.18.2 - Web framework
- `node-fetch` ^2.6.7 - HTTP client
- `hls.js` ^1.5.3 - HLS video playback
- `swiper` ^11.0.5 - Carousel component
- `better-sqlite3` ^11.8.1 - SQLite bindings
- `dotenv` ^16.6.1 - Environment variable loading

**Dev Dependencies:**
- `vite` ^5.0.0 - Build tool
- `puppeteer` ^24.34.0 - Browser automation for tests

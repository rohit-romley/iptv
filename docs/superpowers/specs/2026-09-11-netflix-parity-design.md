# Netflix parity — UI/UX & quality-of-life design (2026-09-11)

Owner: Rohit Romley. Scope: bring the IPTV web player (`iptv-proxy`) as close as practical to the Netflix web experience, with every feature verified in a real browser (ego-browser) and zero console/network errors.

Process note: brainstorming/approval gates were run autonomously (owner away, DND). Decisions below are the recorded design; the owner can override any item afterwards.

## 1. Baseline (measured on http://localhost:5173, Express :3001, 2026-09-11)

- Home paints 15 rows (Continue Watching, My List, For You EN/HI, Because you watched, Trending, Most Watched, 8 catalog rows). `load` event 6.9 s; the API critical path is `/api/vod/categories` 550 ms → `/api/vod/most-watched` 1.7 s → two category pages 1.9–2.4 s each (portal-bound, cache MISS).
- Warm tab switch Home→Movies 216 ms, Movies→Series 3.2 s (62 rows). Search "reacher" ≈ 1 s. Hero play → first frame 2.6 s. Live play → first frame 2.3 s.
- No JS errors, no failed API calls. 3 poster 404s from `/api/image` (portal data gap) render as broken images.

## 2. Netflix vs local — difference inventory

| # | Area | Netflix | Local today | Decision |
|---|------|---------|-------------|----------|
| 1 | Nav | Transparent over hero, solid on scroll; Home / TV Shows / Movies / My List; genre dropdown; inline expanding search | Always-solid bar; hamburger opens a sidebar with raw `ENGLISH \| SERIES` names; Live TV only via sidebar; search opens a full overlay | Nav goes transparent→solid on scroll; **Live TV** becomes a top tab; **Categories** dropdown (clean names, grouped English / Hindi / Other) replaces the sidebar on desktop; sidebar stays for ≤768 px |
| 2 | Tab switch | Page resets to top with hero | Scroll offset kept → row title hidden under nav | Scroll to top on tab change; restore scroll when returning from See all |
| 3 | URL / Back button | `/browse`, `?jbv=<id>` for the title modal; browser Back closes modal / player | No routing; Back leaves the app | Hash router: `#/home` `#/movies` `#/series` `#/my-list` `#/live` `#/search/<q>`, `?title=<id>` for the modal, `?play=1` for the player; Back closes player → modal → tab |
| 4 | Feedback | Toasts; `+` flips to `✓` | Native `alert()` for errors; no confirmation on My List / watched | Toast stack (info / success / error, action button); replace every `alert()` |
| 5 | Hero | Landscape backdrop art, gradient into rows, maturity badge, genre line, Play + More Info | Portrait poster stretched (faces cropped); meta `⭐ 5.6 TMDB \| 2026 \| Horror` | TMDB backdrop (`w1280`) when matched, portal poster fallback; genre pills, certification badge, runtime / seasons; crossfade on change; no blank hero after closing the player |
| 6 | Tiles | Landscape art, delayed hover expand with Play / + / 👍 / ⌄, meta (match, maturity, duration, HD) | Portrait poster + raw title `Reacher (Hindi) - HINDI \| DUBBED SERIES`; hover scale 1.15 with Play / + / ℹ + plot | Keep portrait posters (portal art). Clean display title + **4K** / language chips; hover shows year · runtime · rating; 300 ms hover-intent delay; poster 404 → initials fallback tile |
| 7 | Top 10 | Row with big rank numerals | Most Watched plain row | Most Watched renders as **Top 10** with rank numerals |
| 8 | Detail modal | ~850 px, backdrop, Play/+/mute, meta line, description, cast / genres, **episode list with season dropdown**, More Like This, trailer | Small card: title, year, cast, plot, Play, My List | Rebuild: backdrop + gradient, title, meta (year · runtime or seasons · ⭐ · cert · 4K), genre pills, tagline, overview, cast, Play/Resume (movie) or Play/Resume S1:E3 (series next-up), + My List, Trailer (YouTube embed), Mark watched, **Episodes** (season select, still / number / title / runtime / synopsis / progress), **More Like This** grid |
| 9 | Series browsing | Never leaves the page | Click → bare "Season 1" page → row of identical posters `Episode 1. 2026-09-11` | Any VOD tile click opens the modal; series episodes in the modal enriched from TMDB (names, stills, runtime, synopsis); legacy drill-down kept only as fallback when TMDB has no match (still inside the modal as plain rows) |
| 10 | Player | Controls + cursor auto-hide ≈3 s; click video toggles play with centre flash icon; double-click fullscreen; seek hover time; buffering spinner; speed; Next Episode; autoplay-next countdown | Controls never hide (measured); no click-to-toggle; no spinner; no seek tooltip; no speed; Next button only | Auto-hide (3 s) + `cursor:none`; click / double-click; centre flash; spinner after 300 ms buffering; seek tooltip; speed menu (0.5–2, persisted); Next-up countdown (10 s) when an episode ends; ↑/↓ volume keys; live mode hides seek / skip / speed and shows LIVE pill |
| 11 | Search | Inline, instant, grouped, recent searches | Overlay works; raw category suffix in titles; single flat grid | Group results **Series / Movies / Live TV**, clean titles, result count summary, recent searches (last 8) when the box is empty, ↑/↓/Enter keyboard navigation, Esc closes |
| 12 | Continue Watching | Progress bar; hover ✕ "Remove from row" | Progress bar exists; no remove | Add ✕ Remove from Continue Watching on CW tiles |
| 13 | My List | Grid; empty-state copy | Grid; blank when empty | Empty state: "Your list is empty — add titles with +" |
| 14 | Live TV | n/a (Netflix has no linear TV) | Portrait tiles, 📺 placeholder for 1548 / 1625 channels, seek bar shown for live | Landscape 16:9 channel tiles, logo `object-fit: contain`, initials avatar fallback (deterministic hue), LIVE pill, channel number; player live mode |
| 15 | Images | Fade-in, aspect boxes, never broken | Broken-image icons on 404 | `onerror` → fallback tile; `loading="lazy"`, `decoding="async"` |
| 16 | Speed | Instant Home (server-rendered lists) | Cold Home waits on 4 portal calls | Server-side **cache warmer**: categories, Most Watched, page 1 of every non-adult category at boot and every 4 min → `X-Cache: HIT` on the whole first paint; TMDB image proxy with 1-day `Cache-Control` |
| 17 | Accessibility | Focus trap in modal, aria | Partial | Focus trap + return focus in the modal; `aria-live` toasts; keyboard-operable dropdown |

Out of scope (no data or no value here): profiles, notifications bell, Skip Intro, autoplay trailers on tile hover, "Are you still watching", match %.

## 3. Architecture

### 3.1 Backend (Express, `server.js` + `services/`)

- `services/title-meta.js` — `getTitleMeta({ vodId, title, year, kind, categoryTitle })` and `getSeasonMeta({ vodId, title, year, seasonNumber })`. Resolves the portal title to TMDB with the existing strict matcher (`title-matcher.pickBestTmdbMatch` via `tmdb-client.searchBestMatch`), then fetches `/{movie|tv}/{id}?append_to_response=credits,videos,release_dates|content_ratings,recommendations,similar` and `/tv/{id}/season/{n}`. Maps TMDB recommendations onto playable portal ids via `catalog-cache` (`tmdb_id`, else cleaned title + year), pads with newest same-category items to ≥ 6. Writes back `tmdb_id`/`imdb_id` with `catalogCache.setMatchIds`.
- `services/title-meta-cache.js` — SQLite `db/meta.db`, table `title_meta(key TEXT PRIMARY KEY, vod_id TEXT, tmdb_id INTEGER, payload TEXT, fetched_at INTEGER)`. TTL 7 days for found, 1 day for not-found. Keys: `title:<vodId>` and `season:<vodId>:<n>`.
- Routes: `GET /api/vod/:id/meta`, `GET /api/vod/:id/meta/season/:number`. Both return `{ found:false }` (200) when unmatched; never 5xx for a miss.
- `/api/image` accepts absolute `https://image.tmdb.org/...` and `https://img.youtube.com/...` URLs (allow-list) with `Cache-Control: public, max-age=86400`.
- `services/vod-warm.js` — `startVodCacheWarmer({ getCategories, getVodList, getMostWatched, intervalMs, isAdult })`: sequential warm through the portal scheduler; boots 3 s after listen; repeats every `VOD_WARM_INTERVAL_MS` (default 240 000). Env `VOD_WARM_CACHE=false` disables.

### 3.2 Frontend modules (new, each independently unit-testable)

| Module | Responsibility | Interface |
|--------|----------------|-----------|
| `src/ui/player-chrome.js` | Auto-hide, click/double-click, flash icon, spinner, seek tooltip, speed menu, next-up countdown, live class | `createPlayerChrome({ overlay, video, transport, seekInput, onTogglePlay, onToggleFullscreen, onNextEpisode, idleMs })` → `{ setLive, setPaused, setBuffering, flash, showNextUpCountdown, hideNextUpCountdown, wake, destroy }` |
| `src/ui/detail-modal.js` | Netflix-style title modal incl. episodes + More Like This | `createDetailModal({ root, callbacks })` → `{ open(item, opts), close(), isOpen(), refresh() }` |
| `src/utils/detail-meta.js` | Pure formatting for modal / hero (runtime, meta line, play label, next-up pick) | `formatRuntime`, `buildMetaLine`, `playButtonLabel`, `pickNextUpEpisode` |
| `src/ui/toast.js` | Toast stack | `showToast(message, { type, duration, action })`, `dismissAllToasts()` |
| `src/ui/router.js` | Hash routing + history for tab / title / player / search | `createRouter({ onTab, onTitle, onPlayerClosed, onSearch })` → `{ start, setTab, openTitle, closeTitle, enterPlayer, exitPlayer, setSearch, current() }` |
| `src/ui/nav.js` | Scroll-solid nav, Categories dropdown | `initScrollSolidNav(navEl)`, `createCategoriesDropdown({ anchor, categories, onSelect })` |
| `src/utils/display-title.js` | Clean display title + chips | `parseDisplayTitle(raw)` → `{ title, language, quality, year, categorySuffix }`, `titleChipsHtml(parsed)` |
| `src/utils/live-tiles.js` | Landscape channel tile html + initials fallback | `channelTileHtml(channel, { logoUrl })`, `channelInitials(name)`, `channelHue(name)` |
| `src/utils/search-results.js` | Grouping / ranking / summary / recent searches | `groupSearchResults`, `rankSearchResults`, `formatSearchSummary`, `readRecentSearches`, `pushRecentSearch` |
| `src/utils/top10.js` | Top 10 rank items + badge html | `top10RowItems(items)`, `rankBadgeHtml(rank)` |
| Styles | `src/styles/player-chrome.css`, `detail-modal.css`, `nav.css`, `toast.css`, `live.css`, `top10.css` imported from `index.css` | — |

`src/main.js` (IPTVApp) stays the composition root: it wires modules to state / storage / api. Integration happens in two sequential tasks so no two agents edit `main.js` at once.

### 3.3 Data flow — title modal

tile click / More Info / hero More Info → `router.openTitle(id)` → `detailModal.open(item)` → paints portal data immediately (title, plot, poster backdrop, cast) → `api.fetchTitleMeta` → patches backdrop, genres, runtime, certification, trailer, More Like This → for series `fetchSeasons` (portal) in parallel with `fetchSeasonMeta` (TMDB) → episode rows merged by episode number → Play resolves next-up from `storage` episode progress.

### 3.4 Error handling

- Every network call in the modal / hero is guarded: TMDB miss → portal-only rendering (no spinner left behind). `/meta` never throws to the UI.
- Player errors keep the existing pill + Retry; toasts for non-fatal failures replace `alert()`.
- Poster 404 → fallback tile; never a broken image glyph.

### 3.5 Testing

- Unit (node:test `.cjs`): every pure helper and module contract (DOM modules tested with a minimal DOM stub as existing tests do).
- Browser (ego-browser): human-style regression of all 17 rows in §2 plus a console / failed-request sweep on Home, Movies, Series, My List, Live, Search, modal, player, mobile (390 px). Acceptance: 0 uncaught errors, 0 failed API requests (image 404 fallbacks allowed), no visible layout breakage.
- Performance targets: Home first row < 1 s warm (`X-Cache: HIT`), tab switch < 300 ms warm, no long task > 200 ms on row paint (use existing rAF flush).

# services — AGENTS.md

## Purpose
Server-side modules required by `server.js`: the portal request scheduler, in-memory and SQLite caches, catalog sync and recommendations, and the clients for TMDB, OMDb, OpenSubtitles, and OpenRouter. Everything here is CommonJS, runs in Node and inside the Electron main process, and must work with no browser globals.

## Ownership
- Owns: every file under `services/` (one-line purposes in `memory-bank/file-map.md`), the SQLite schemas they create under `db/` (location resolved by `services/db-path.js`), and the shared CJS twins of frontend helpers (`services/title-clean.js`, `services/watch-status.js`, `services/catalog-lang.js`).
- Does not own (see): `server.js` — route wiring, `CONFIG`, `apiRequest()`, `setStreamToken()`, `getStreamToken()`, `createVodStreamUrl()`; `src/AGENTS.md` — the ESM twins in `src/utils/`; `electron/AGENTS.md` — where `db/` lives when packaged.

## Local Contracts
- Every portal call goes through `apiRequest()` in `server.js`, which appends `JsHttpRequest=1-xml`, sends the TVIP s605 headers, accepts HTTP 200 **and** 206, and is spaced by `services/portal-scheduler.js` (`createPortalScheduler`, ≥ `CONFIG.requestDelay` between request starts; pinned by `tests/unit/portal-scheduler.test.cjs`). Never add an unconditional `sleep()` or a second scheduler.
- **One stream token per account.** `setStreamToken()` in `server.js` is the only assignment site and must call `vodLinkCache.dropAllStreams()` on change. VOD/episode URLs come from the file-list workaround (`vod/get_ordered_list`), never `vod/create_link`. Tokenised URLs live in `services/vod-link-cache.js` (`tests/unit/vod-link-cache.test.cjs`); upstream manifest fetches go through `services/vod-manifest-fetch.js` with the timeout + one in-request re-mint (`tests/unit/vod-manifest-fetch.test.cjs`).
- VOD list pages and categories are served from `services/vod-list-cache.js` (SWR, `X-Cache: HIT|STALE|MISS`) and kept warm by `services/vod-warm.js`; both are env-gated per `memory-bank/configuration.md`. Cache keys include `sortby` and `search` (`tests/unit/vod-list-cache.test.cjs`, `tests/unit/vod-warm.test.cjs`).
- Adult and CAM filtering: `services/catalog-lang.js` owns `ADULT_RE`, `isCamCategory`, `isCamVodItem`; the ESM mirror in `src/utils/catalog-filters.js` must stay byte-identical for `ADULT_RE` (`tests/unit/catalog-lang-adult.test.cjs`). Adult/CAM titles are never sent to TMDB/OMDb/OpenSubtitles/OpenRouter and never enter `vod_items`, recs, ratings, or Most Watched.
- Title ↔ TMDB matching uses `services/title-matcher.js` (cleaned title + year, year-less near-exact fallback); never `results[0]` (`tests/unit/title-matcher.test.cjs`, `tests/unit/title-meta.test.cjs`, `tests/unit/rating-service-tmdb.test.cjs`).
- Ratings: `services/rating-service.js` + `services/rating-cache.js`. Cached `N/A` rows carry `query_title` and `reason`; garbage titles are never cached; no network when `OMDB_API_KEY` / TMDB keys are absent; no telemetry calls (`tests/unit/rating-na-cache.test.cjs`).
- SQLite: every store opens with `journal_mode = WAL`, batches writes in a transaction, and checks TTL with `Date.now() - cached_at`. Schema changes are additive — `ALTER TABLE … ADD COLUMN` guarded by `PRAGMA table_info` as in `services/rating-cache.js` — because `db/*.db` files persist across deploys and inside user profiles.
- `services/image-allowlist.js` is the only place `/api/image` hosts are allowed; match on `endsWith('.' + host)` or equality, never substring (`tests/unit/image-proxy-allowlist.test.cjs`). Adding a host is a security-boundary change → ask first.
- `services/remote-commands.js` and `services/tv-debug-log.js` validate and sanitise every field they store (allow-listed command types and actions, capped sizes). New command types must be added to `SUPPORTED_COMMANDS` and mirrored in `tests/unit/remote-commands.test.cjs` and `tests/unit/remote-frontend-contract.test.cjs`.
- OpenRouter (`services/openrouter/`): never send `reasoning: { effort: "high" }`; rerank payload ≤ 20 candidates, low temperature, capped `max_tokens`; any returned id outside the candidate set is dropped; missing key → deterministic order (`tests/unit/openrouter-*.test.cjs`).
- Modules export plain functions or factories that accept injectable `fetchImpl` / `now` / `sleep` so tests never touch the network.

## Work Guidance
- New cache or store: add the file here, document TTL and key shape in `memory-bank/architecture.md` → Caching Strategy and the purpose line in `memory-bank/file-map.md`, and add a `tests/unit/<name>.test.cjs` using `tests/helpers/load-cjs-with-mocks.cjs` for its requires.
- New env var: follow `AGENTS.md` → Environment Variables.
- Log with a bracketed prefix (`[VOD CACHE]`, `[CATALOG SYNC]`, `[SUBTITLES API]`); never log tokens or keys.

## Verification
- `npm run test:unit`; domain suites: `tests/unit/portal-scheduler.test.cjs`, `tests/unit/vod-link-cache.test.cjs`, `tests/unit/vod-list-cache.test.cjs`, `tests/unit/vod-manifest-fetch.test.cjs`, `tests/unit/vod-warm.test.cjs`, `tests/unit/catalog-sync.test.cjs`, `tests/unit/rec-engine.test.cjs`, `tests/unit/title-meta*.test.cjs`, `tests/unit/rating-*.test.cjs`, `tests/unit/openrouter-*.test.cjs`.
- Contract suites (never loosened): `tests/unit/catalog-lang-adult.test.cjs`, `tests/unit/rating-na-cache.test.cjs`, `tests/unit/image-proxy-allowlist.test.cjs`, `tests/unit/remote-commands.test.cjs`.

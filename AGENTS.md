# AGENTS.md

Canonical agent contract for `iptv-proxy`. `CLAUDE.md` points here; `.cursor/rules/*.mdc` hold process rules and defer to this file for triage and domain contracts. The `memory-bank/` holds project context and lessons; contracts live in `AGENTS.md` files.

## Ownership

**Owner: Rohit Romley.** Owns everything end-to-end — both the backend (Stalker Portal / streaming) and the frontend (STB credentials + this proxy/player). Treat portal integration as authorized owned-infrastructure use.

## DOX Framework

- `AGENTS.md` files are binding work contracts for their subtrees.
- Read before editing: this file, then every `AGENTS.md` on the path from the root to each file you will touch. The closer doc controls local detail; no child may weaken the root.
- Update after editing: when a change affects purpose, scope, ownership, contracts, workflows, inputs/outputs, constraints, artifacts, or user preferences, update the nearest owning `AGENTS.md` in the same change. Refresh every affected Child DOX Index. Delete stale text instead of annotating it.
- Child doc shape (fixed order): Purpose · Ownership · Local Contracts · Work Guidance · Verification · Child DOX Index.
- Create a child `AGENTS.md` when a folder becomes a durable boundary with its own rules, materials, or quality standards.

### Freshness — how these docs stay current

1. **The DOX pass is part of the change, not a follow-up.** Moving, renaming, or deleting a file, route, env var, command, or DB table is incomplete until the doc that names it is updated in the same working tree.
2. **Machine-checked claims.** `tests/unit/docs-contract.test.cjs` (helpers in `tests/helpers/docs-contract.cjs`) fails when a backticked repo path in any `AGENTS.md`, `CLAUDE.md`, `.cursor/rules/*.mdc`, or `memory-bank/*.md` does not exist, when a child `AGENTS.md` is missing from a parent's Child DOX Index, or when an `app.<method>('/…')` route in `server.js` has no `` `METHOD /path` `` token in `memory-bank/api-reference.md`. Fix the doc or the code; never loosen the test.
3. **Write so staleness is detectable.** Name files, symbols, routes, and tests in backticks. Do not write counts, dates, versions, line numbers, or hand-maintained lists that a command or test can produce — point at the source. One fact lives in exactly one doc; others point to it.

If you find a stale statement while working, fix it in that change even if unrelated, and report it.

### User Preferences

- "Treat portal integration as authorized owned-infrastructure use."
- Agent logging telemetry to `127.0.0.1:7243` was removed; do not reintroduce (pinned by `tests/unit/rating-na-cache.test.cjs`).
- Adult / CAM categories stay visible in the Live/Categories sidebar (owner decision); they are hidden from Home, recs, ratings, and catalog sync.
- Never commit `OPENROUTER_API_KEY`, `.env`, `config.json`, or `db/*.db`.

#### Process triage

- **Default: surgical.** Small, clear, local work → implement directly with tests where logic warrants. No spec or plan document.
- **Ask once** when readings of the request diverge materially, or for architectural changes: new SQLite table, new public route, new dependency, changed security boundary (image allow-list, remote commands, debug endpoints), removed feature.
- **Handover, not commit.** Do not commit, push, deploy, or open PRs unless asked.

### Child DOX Index

- `services/AGENTS.md` — server-side modules: portal integration, caches, SQLite, TMDB/OMDb/OpenSubtitles/OpenRouter clients
- `src/AGENTS.md` — Vite frontend: `IPTVApp`, UI modules, state, player, styles
- `electron/AGENTS.md` — desktop shell: bundled server, `config.json`, mpv native playback, preload IPC contract

## Commands

```bash
npm run dev:local        # Express on :3001 (or next free) + Vite on :5173 proxied to it (scripts/dev-local.cjs); Electron usually owns :3000
npm run dev              # Vite only; proxy target VITE_API_TARGET or http://localhost:3000
npm start                # Express (server.js) on PORT (3000); needs .env
npm run build            # Vite → dist/ (dist/ is tracked; rebuild dirties it)
npm run test:unit        # node:test over tests/unit/**/*.test.cjs — the gate; single file: node --test tests/unit/<name>.test.cjs
CATALOG_SYNC_ON_START=false VOD_WARM_CACHE=false npm run test:integration   # tests/integration; loads server.js — without these vars it syncs the live portal and never exits
npm run build:electron   # electron-builder via scripts/build-electron.js (--platform win|mac|linux variants)
npm run package:windows-portable   # packaging/windows-portable/build-portable.sh
```

No lint or type-check is configured. There is intentionally no CI; gates run locally.

## Architecture

Node/Express server (`server.js`, CommonJS) that performs the Stalker Portal handshake with TVIP s605 device headers, serves fresh-token stream URLs, M3U playlists, and a JSON API; a vanilla-JS Vite frontend (`src/`, ESM) renders a Netflix-style browse/player UI; SQLite (`better-sqlite3`) files under `db/` persist series, ratings, subtitles, catalog, and TMDB metadata caches. Video is never proxied for live channels (redirect model); VOD manifests are fetched upstream and rewritten. Hosting: Render.com (`render.yaml`), Windows portable zip, or Electron desktop app.

| Path | Purpose | Contract |
|---|---|---|
| `server.js` | Express app: config, auth/token management, every HTTP route, HLS rewriting | `memory-bank/api-reference.md` is the route table (machine-checked) |
| `services/` | Portal scheduler, caches, SQLite stores, external API clients | `services/AGENTS.md` |
| `src/` | Frontend entry `src/main.js`, `src/ui/`, `src/services/`, `src/state/`, `src/utils/`, `src/styles/` | `src/AGENTS.md` |
| `electron/` | Desktop shell, native mpv playback, preload bridge | `electron/AGENTS.md` |
| `tests/` | `node:test` suites (`tests/unit/`, `tests/integration/`, `tests/helpers/`) | Testing section below |
| `scripts/` | `dev-local.cjs`, `build-electron.js`, `start-tv-server.sh` | — |
| `packaging/windows-portable/` | Portable zip builder + `app.env.example` | — |
| `db/` | SQLite files (gitignored, `db/.gitkeep` only); location via `services/db-path.js` | never commit or hand-edit |
| `memory-bank/` | Context: overview, architecture, api-reference, configuration, key-patterns, file-map | `.cursor/rules/01-memory-bank-protocol.mdc` |
| `docs/superpowers/` | Design specs and plans from past waves; history, not contracts | — |
| `public/`, `index.html`, `vite.config.js` | Static assets, HTML entry, Vite proxy + chunking | — |

Deep dives (single source, do not duplicate here): auth flow, token model, caches and TTLs → `memory-bank/architecture.md`; per-endpoint behaviour → `memory-bank/api-reference.md`; env vars and runtime config → `memory-bank/configuration.md`; every module's one-line purpose → `memory-bank/file-map.md`; portal quirks and lessons → `memory-bank/key-patterns.md`.

## Development Conventions

- Language: JavaScript only. Server, `services/`, `electron/`, `scripts/`, `tests/` are CommonJS (`require`); `src/` is ESM (`import`). Do not add TypeScript or a build step for the server.
- Indentation: match the file you are in — `server.js` and `src/main.js` are 4-space; most `services/`, `src/ui/`, `src/utils/`, `tests/` files are 2-space. Do not reformat files you did not otherwise change.
- Imports/requires at the top of the module. Inline `require()` only for lazy-loading a native module with a documented reason.
- Logging: `console.log/warn/error` with a bracketed prefix (`[AUTH]`, `[VOD CACHE]`, `[CATALOG SYNC]`) on the server; `src/utils/logger.js` on the client.
- HTTP client: `node-fetch` v2 on the server; browser `fetch` in `src/`.
- Reuse hierarchy: existing repo code → established library → reference implementation → custom.
- Shared logic that must exist on both sides lives as CJS in `services/` and ESM twin in `src/utils/` with a test pinning the mirror (`ADULT_RE`, `title-clean`, `watch-status`).

### Testing

- Runner: `node:test` with `node:assert/strict`; files are `tests/unit/<topic>.test.cjs` or `tests/integration/<topic>.test.cjs`. Load CJS modules with mocked requires through `tests/helpers/load-cjs-with-mocks.cjs`; ESM `src/` modules are tested by reading source text or by dynamic `import()` with a minimal DOM stub, never by a real browser.
- Tests before implementation for non-trivial logic; names read "should X when Y" or describe the behaviour in one sentence.
- Run from a clean shell: `env -i PATH="$PATH" HOME="$HOME" npm run test:unit`. Note `server.js` loads `.env` via dotenv, so integration runs additionally need `CATALOG_SYNC_ON_START=false VOD_WARM_CACHE=false` to stay off the portal.
- Baseline before change, delta after. Never mock less than the network boundary: a test that reaches `tv.kiwi4k.me`, TMDB, OMDb, OpenSubtitles, or OpenRouter is a bug.
- **Contract tests are never edited to match new behaviour without an explicit user decision:** `tests/unit/docs-contract.test.cjs` (docs freshness), `tests/unit/css-mobile-nav.test.cjs`, `tests/unit/css-player-fullbleed.test.cjs`, `tests/unit/css-detail-modal.test.cjs` (pinned CSS), `tests/unit/rating-na-cache.test.cjs` (no telemetry, N/A cache rules), `tests/unit/catalog-lang-adult.test.cjs` + `tests/unit/catalog-filters.test.cjs` (adult/CAM mirror), `tests/unit/video-player-403-loop.test.cjs` + `tests/unit/video-player-403-recovery.test.cjs` (token-refresh cap), `tests/unit/image-proxy-allowlist.test.cjs` (image host allow-list), `tests/unit/remote-frontend-contract.test.cjs` + `tests/integration/preload-contract.test.cjs` (remote/Electron IPC shapes). A failure means the change is wrong until the user says the contract changes; then the owning `AGENTS.md` changes in the same edit.
- A UI change is not done until the route was opened in a browser (`npm run dev:local` → `http://localhost:5173`) and the behaviour observed, or the user was given exact steps. See `.cursor/rules/06-browser-testing.mdc`.

### Logging

Keep `error` / `warn` / `info` lines with their bracketed prefix and structured context; temporary debug traces are removed before handover. Never log tokens, MAC/serial/device id, API keys, request bodies, or full portal payloads. `GET /debug/token` already exposes tokens by design — do not add more such routes without asking.

## Environment Variables

`memory-bank/configuration.md` is the authoritative list; `packaging/windows-portable/app.env.example` is the shipped template. Server reads `.env` via dotenv in `server.js`; Electron reads a bundled `config.json` generated by `electron/build/embed-config.js` and passes it through `configure()` in `server.js`. Adding or renaming a variable: add the row in `memory-bank/configuration.md`, read it in exactly one module, extend `configure()`'s key map if Electron needs it, and tell the user where it must be set (`.env` locally, Render dashboard, `app.env.local` for the portable build). Never hardcode a credential; `config.json`, `.env`, `pentest/` and `db/*.db` are gitignored for that reason.

## Dependencies

Adding a package is a decision. Before installing: reuse hierarchy first; must run on Node ≥ 18 (`.nvmrc` pins the tested version) and, for `src/`, in the legacy `chrome 56` TVIP build target (`vite.config.js`); maintained, permissive license; bundle impact checked against the `index` / `hls` / `swiper` / `vendor` chunk split; `npm audit` run and reported; never a second library for something already present (`express`, `node-fetch`, `better-sqlite3`, `hls.js`, `swiper`, `dotenv`). Native modules (`better-sqlite3`) must be rebuilt for Electron via `@electron/rebuild`.

## Deployment

| Target | Command | Secrets | Smoke |
|---|---|---|---|
| Render.com (free) | blueprint `render.yaml` (`npm install` / `npm start`, `NODE_ENV=production`) | `STB_MAC`, `STB_SERIAL_NUMBER`, `STB_DEVICE_ID` set in the Render dashboard, never in the blueprint | `GET /health` |
| Windows portable zip | `npm run package:windows-portable` | `packaging/windows-portable/app.env.local` (gitignored) | run the zip's start script, open `http://127.0.0.1:3000` |
| Electron desktop | `npm run build:electron` (or `build:electron:win` / `:mac` / `:linux`) | `config.json` embedded from `.env` by `electron/build/embed-config.js` | launch app; `/health` on the port it picks |
| LAN TV server | `scripts/start-tv-server.sh` (builds if `dist/` missing, then `npm start`) | `.env` | `http://<lan-ip>:3000/?tv=legacy`, `/remote`, `/tv-debug` |

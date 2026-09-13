# electron — AGENTS.md

## Purpose
Desktop shell ("IPTV Web Player Neo") that runs `server.js` in-process, loads the built `dist/` UI, and can hand playback to a native mpv process over an IPC socket when the browser engine cannot decode a stream.

## Ownership
- Owns: `electron/main.js` (single-instance lock, config discovery, port selection, window), `electron/preload.js` (`window.electronAPI` bridge), `electron/native-playback.js` + `electron/native-playback-manager.js` + `electron/native-playback-errors.js` (mpv discovery, spawn, IPC, error codes), `electron/build/` (icons, `installer.nsh`, `embed-config.js`, `rebuild-native-modules.js`, `verify-config.js`), `electron-builder.yml`, and `scripts/build-electron.js`.
- Does not own (see): `services/AGENTS.md` — server modules (bundled as-is, `asarUnpack`ed); `src/AGENTS.md` — `src/services/playback-engine.js` / `playback-engine-manager.js`, the renderer side of the native-playback contract.

## Local Contracts
- Config comes from a bundled `config.json` written by `electron/build/embed-config.js` from `.env`; `REQUIRED_CONFIG_KEYS` in `electron/main.js` must match `validateEnvVars()` in `server.js`. `config.json` is gitignored and contains credentials — never commit it or print its values.
- The preload API surface (`window.electronAPI` channel names, method names, listener shapes) is pinned by `tests/integration/preload-contract.test.cjs`; the manager state machine and null-stream handling by `tests/integration/native-playback-manager.test.cjs` and `tests/integration/native-playback-null-streams.test.cjs`; the telemetry envelope by `tests/integration/telemetry-envelope.test.cjs`. A change to any of these is a contract change → ask first and update the renderer twin in the same edit.
- mpv is optional: discovery order is `MPV_PATH`, then platform candidates in `electron/native-playback.js`; absence must surface a typed `NativePlaybackError` and fall back to browser playback, never crash the app.
- The embedded server binds `127.0.0.1` on the first free port from `3000` upward (`findAvailablePort` in `electron/main.js`, which sets `HOST`, `PORT`, `NODE_ENV=production`, and `DB_DIR` under `app.getPath('userData')` before requiring `server.js`); it commonly holds `:3000`, which is why `npm run dev:local` prefers `:3001`.
- SQLite files must not live inside `app.asar`; `services/db-path.js` redirects to the per-user data directory when the primary path is inside the archive. Native modules are rebuilt by `electron/build/rebuild-native-modules.js` (`@electron/rebuild`).
- Logging goes through the `log()` helper in `electron/main.js` (appends to `/tmp/iptv-app.log`); no credentials in log lines.

## Work Guidance
- Process spawning takes an injectable implementation (`options.spawn` → `spawnImpl` in `electron/native-playback.js`) and Electron modules are mocked through `tests/helpers/load-cjs-with-mocks.cjs`, so the integration tests run without Electron or mpv installed.
- Build with `npm run build:electron` (or the `:win` / `:mac` / `:linux` scripts); `electron/build/verify-config.js` rejects a missing key or placeholder value (`YOUR_`, `CHANGE_ME`, `REPLACE_`) in `config.json` before packaging.

## Verification
- `CATALOG_SYNC_ON_START=false VOD_WARM_CACHE=false npm run test:integration` (hermetic with those vars; see `AGENTS.md` → Commands).
- Contract suites (never loosened): `tests/integration/preload-contract.test.cjs`, `tests/integration/native-playback-manager.test.cjs`, `tests/integration/native-playback-null-streams.test.cjs`, `tests/integration/telemetry-envelope.test.cjs`.

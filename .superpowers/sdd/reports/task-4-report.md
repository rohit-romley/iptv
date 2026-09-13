# Task 4 Report: Meta id validation + hoist rating require (M2, M6)

**Date:** 2026-09-11  
**Branch context:** feat/netflix-parity (QoL wave)  
**TDD:** Red → green on `tests/unit/vod-item-route.test.cjs`  
**Commit:** None (per brief)

## Summary

Implemented M2 (validate VOD ids on TMDB meta routes using exported `normaliseVodId`) and M6 (hoist `rating-service` require to module top). Meta miss contract stays HTTP 200 with `{ found: false, reason: 'invalid_id' }` for bad ids or season numbers — no 5xx from malformed path params.

## Requirements checklist

| # | Requirement | Status |
|---|-------------|--------|
| 1 | Export `normaliseVodId` from `services/vod-item.js` | Done |
| 2 | `GET /api/vod/:id/meta` — invalid id → 200 `{ found: false, reason: 'invalid_id' }` | Done |
| 3 | `GET /api/vod/:id/meta/season/:number` — invalid id or non–positive-integer season → same body | Done |
| 4 | Hoist `require('./services/rating-service')` to top of `server.js` | Done |

## TDD flow

1. **Red:** Added three tests before implementation:
   - `normaliseVodId` export (`'12'` ok, `'../x'` / `'abc'` null)
   - Source contract: meta block uses `normaliseVodId(req.params.id)` and `invalid_id`; season route validates season
   - Source contract: `rating-service` in top-of-file requires, not inside rating route handler
2. **Green:** Export + server route guards + require hoist.
3. **Verify:** `node --test tests/unit/vod-item-route.test.cjs` — **15/15 pass**.

## Code changes

### `services/vod-item.js`

- Added `normaliseVodId` to `module.exports` (function unchanged: trim + `/^\d+$/`).

### `server.js`

- Import: `{ handleVodItemRequest, normaliseVodId }` from `./services/vod-item`.
- Top-level: `const ratingService = require('./services/rating-service');`
- Added `normaliseSeasonNumber(raw)` — reuses digit-only check via `normaliseVodId`, then requires integer ≥ 1.
- **`/api/vod/:id/meta`:** Early return `res.json({ found: false, reason: 'invalid_id' })` when `normaliseVodId` is null; passes normalised `vodId` to `getTitleMeta`.
- **`/api/vod/:id/meta/season/:number`:** Same invalid-id guard; also rejects bad season with same payload; passes numeric `seasonNumber` to `getSeasonMeta`.
- **`/api/vod/:id/rating`:** Removed inline `require`; uses hoisted `ratingService`.

### `tests/unit/vod-item-route.test.cjs`

- Import and unit-test `normaliseVodId`.
- Static analysis tests on `server.js` for meta validation and rating require placement.

## Behaviour notes

- **Item route unchanged:** `GET /api/vod/item/:id` still returns **400** for invalid ids (existing contract).
- **Meta routes:** Invalid path params never call `titleMetaService`; TMDB is not hit for `../x`, `abc`, season `0`, etc.
- **Season `01`:** Accepted as season `1` (digit-only normalisation).
- **Rating route:** Still accepts any `req.params.id` string for portal lookup; only the require location changed (M6 scope).

## Test command

```bash
node --test tests/unit/vod-item-route.test.cjs
```

**Result:** 15 passed, 0 failed.

## Concerns / follow-ups

- Meta invalid-id responses are source-tested, not HTTP integration-tested against full `server.js` (would need env/portal bootstrap). Behaviour is straightforward early-return before async work.
- `normaliseSeasonNumber` lives only in `server.js`; could move to `vod-item.js` later if other routes need the same rule.
- No change to rating route id validation (out of M2/M6 scope).

## Files touched (exclusive list)

- `server.js`
- `services/vod-item.js`
- `tests/unit/vod-item-route.test.cjs`

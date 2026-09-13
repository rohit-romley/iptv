# Task 4: Meta id validation + hoist rating require (M2, M6)

Exclusive files:
- `server.js`
- `services/vod-item.js`
- `tests/unit/vod-item-route.test.cjs`

Do not commit. TDD. Report: `.superpowers/sdd/reports/task-4-report.md`

## M2

`GET /api/vod/:id/meta` and `GET /api/vod/:id/meta/season/:number` (around server.js 1782–1814) pass `req.params.id` straight through. `normaliseVodId` already exists in `services/vod-item.js` (`/^\d+$/`) but is **not exported**.

## M6

`server.js` ~1959: `const ratingService = require('./services/rating-service');` inside the rating route. Hoist to the top of the file with the other `require`s.

## Required

1. Export `normaliseVodId` from `services/vod-item.js`.
2. Both meta routes: if `normaliseVodId(req.params.id)` is null, respond **200** `{ found: false, reason: 'invalid_id' }` (never 5xx for a bad id; `/meta` miss contract is 200).
3. Season number: if not a positive integer, same `{ found: false, reason: 'invalid_id' }`.
4. Hoist rating-service require.

## Tests (write first)

Extend `tests/unit/vod-item-route.test.cjs` to assert `normaliseVodId` export (`'12'` ok, `'../x'` null, `'abc'` null).

If that file only tests the item handler, add a small extra test there — do not create a new test file (exclusive list).

Run: `node --test tests/unit/vod-item-route.test.cjs`

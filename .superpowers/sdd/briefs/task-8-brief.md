# Task 8: Modal title parser + episode highlight + overview clamp (I5)

Exclusive files:
- `src/ui/detail-modal.js`
- `src/styles/detail-modal.css`
- `src/utils/detail-meta.js`
- `src/utils/display-title.js`
- `tests/unit/detail-meta.test.cjs`
- `tests/unit/display-title.test.cjs`
- `tests/unit/detail-modal.test.cjs`

Do not commit. TDD. Report: `.superpowers/sdd/reports/task-8-report.md`

## I5

`parseTitleTags` in `detail-meta.js` only strips single-token `(Hindi)`/`(4K)` and **keeps** ` - HINDI | DUBBED SERIES`. Tiles use `parseDisplayTitle`.

## Required

1. In `detail-modal.js`, stop importing `parseTitleTags`. Use `parseDisplayTitle` from `display-title.js` for `renderPortal` heading and `renderSimilar` titles (`parsed.title`).
2. Keep `parseTitleTags` exported from `detail-meta.js` as a thin wrapper around `parseDisplayTitle` mapped to `{ title, language, quality }` (language/quality as `''` when null) so existing detail-meta tests that call it still pass — **or** update those tests to `parseDisplayTitle` and delete `parseTitleTags` if nothing else in exclusive files needs it. Prefer wrapper to limit fallout.
3. Add `hdr` to `QUALITIES` in `display-title.js` (`hdr: 'HDR'`).
4. **Overview clamp:** `.dm-overview` defaults to `-webkit-line-clamp: 3`. A `.dm-overview-more` button ("More") expands to full text. Toggle label More/Less.
5. **Current episode:** `renderEpisodes` adds `.is-current` to the next-up / in-progress episode (use existing `nextUp` / progress helpers). After paint, `scrollIntoView({ block: 'nearest' })` on that row if the method exists.
6. **Episode skeletons:** when episodes are loading, render 4 placeholder `.dm-episode.is-skeleton` rows instead of an empty list.

## Tests (write first)

- `parseDisplayTitle('Reacher (Hindi) - HINDI | DUBBED SERIES').title === 'Reacher'`
- `parseDisplayTitle('Dune (HDR)').quality === 'HDR'`
- detail-meta wrapper (if kept) matches that title
- detail-modal test: open with a long overview → More button exists; episode with progress gets `.is-current` if you can stub it

Read existing detail-modal tests for the DOM stub.

Run: `node --test tests/unit/detail-meta.test.cjs tests/unit/display-title.test.cjs tests/unit/detail-modal.test.cjs`

# Task 11: Subtitle appearance + search overlay under nav

Exclusive files:
- `src/services/subtitle-manager.js`
- `src/styles/video.css`
- `tests/unit/subtitle-modal-escape.test.cjs`

Do not commit. TDD. Report: `.superpowers/sdd/reports/task-11-report.md`

## Subtitles

1. Persist appearance in localStorage:
   - `iptv_subtitle_size` (`small|medium|large`, default medium)
   - `iptv_subtitle_bg` (`0|1`, default 1)
2. Apply CSS variables on `document.documentElement` or `#video-overlay`:
   - `--cue-size: 1rem | 1.25rem | 1.5rem`
   - `--cue-bg: rgba(0,0,0,.65) | transparent`
3. Add `video::cue` rules in `video.css` using those variables.
4. In the subtitle modal, add a Size select + Background checkbox. Wire change handlers.
5. Escape any `innerHTML` interpolations (release names etc.) — tests already cover some of this; keep them green and add a case if a hole remains.

## Search overlay (CSS only in this file)

`#search-overlay` currently `position: fixed; inset: 0; z-index: 1300` covering the nav.

Change to:
- `top: var(--nav-height, 68px)` (or 70px to match existing header) so the **nav stays visible**
- `z-index: 900` (nav is 1000)
- background still `#141414` / `--bg`
- Keep input at the top of the overlay body

Do not edit `index.html` or `main.js`.

## Tests

Read `tests/unit/subtitle-modal-escape.test.cjs` and extend for size/bg persistence if the module is testable. If the test file is CSS/source-scan only, add assertions that `video.css` contains `video::cue` and `#search-overlay` uses `top:` not `inset: 0`.

Run: `node --test tests/unit/subtitle-modal-escape.test.cjs`

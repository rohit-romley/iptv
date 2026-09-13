# Task 6 Report: Netflix hover-card jaw (400 ms)

**Status:** Complete  
**Date:** 2026-09-11  
**Branch context:** feat/netflix-parity (SDD Wave 1, T6)  
**Brief:** `.superpowers/sdd/briefs/task-6-brief.md`

## Summary

New exclusive module `createHoverCard` shows a Netflix-style `#hover-card` jaw after a 400 ms dwell on a `.content-card`. The jaw is positioned over the poster (`position: fixed`, `transform: scale(1.35)`, `z-index: 40`) with Play / My List / More Info, plus Remove on Continue Watching cards. Touch is gated by injected `canHover()`. No `<video>` is created. `main.js` / `index.css` / `components.css` were not edited (Wave 3 wires; Wave 7 may import the CSS).

## Requirements mapping

| Requirement | Implementation |
|-------------|---------------|
| `attach(container)` listens for `mouseover`/`mouseout` on `.content-card` descendants | Delegated listeners on the attached container; `event.target.closest('.content-card')` |
| Ignore `.is-season`, `.is-episode`, `.is-channel`, `.skeleton` | `IGNORE_CLASSES` skip in `onContainerOver` |
| After `delayMs` (default 400) with pointer still on the card, show `#hover-card` `role="dialog"` | Injected `setTimeoutFn`; cancelled on leave |
| Position over `getBoundingClientRect()`, scale ~1.35, box-shadow, z-index 40 | Inline `position/left/top/width/zIndex/transform`; CSS shadow |
| Title from `.content-card-name` or `img[alt]` | `cardTitle()` |
| Buttons: Play, My List, More Info; Remove if `[data-continue-watching]` or `.content-card-preview-remove` | Always-present buttons; Remove `hidden` unless `hasRemove(card)` |
| Moving onto the jaw keeps it open; leaving card+jaw starts a 150 ms hide timer | Jaw `mouseover`/`mouseout` + `relatedTarget` containment |
| `canHover()` false → never show | Early return in over + show timer |
| Click Play/List/Info/Remove → callback `{ id, card }` from `dataset.id`; `stopPropagation` | `fire()` |
| `destroy()` unbinds and removes the node | `unbindAll()` + `removeChild` |
| Never create a `<video>` | Markup is div/button only |

## API

```js
createHoverCard({
  root, delayMs = 400, canHover = () => true,
  onPlay, onList, onInfo, onRemove,
  now = () => Date.now(),
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout
}) → { attach(container), hide(), destroy(), isVisible(), getElement() }
```

## Files created

### `src/ui/hover-card.js`

Factory builds `#hover-card.hover-card` (hidden + `.is-hidden`) under `root`, with `.hover-card-title` and action buttons. Timers and `canHover` are injected for the jsdom-free unit stub.

### `src/styles/hover-card.css`

Dark `#181818` card, `border-radius: 4px`, heavy shadow, `z-index: 40`, `pointer-events: auto`, `scale(1.35)`. White Play pill; circular + / ℹ / ✕. No `gap` (Chrome 56 / TVIP). Hidden via `[hidden]` and `.is-hidden`. Not imported from `index.css` (Wave 7).

### `tests/unit/hover-card.test.cjs`

Hand-rolled document stub (classList, dataset, closest, querySelector, getBoundingClientRect, injected clock). Same style as `toast.test.cjs` / `nav.test.cjs`.

## TDD workflow

1. Wrote `tests/unit/hover-card.test.cjs` first (10 cases covering the brief’s four required behaviours plus ignore classes, alt fallback, 150 ms hide / jaw keep, callbacks, Remove gating, CSS contract).
2. Ran `node --test tests/unit/hover-card.test.cjs` — **RED**: `ERR_MODULE_NOT_FOUND` for `hover-card.js`, `ENOENT` for `hover-card.css`.
3. Implemented `src/ui/hover-card.js` and `src/styles/hover-card.css`.
4. Re-ran the same command — **GREEN**: 10/10 pass.

## Verification

```bash
node --test tests/unit/hover-card.test.cjs
```

**Result:** 10 tests, 10 passed, 0 failed (exit code 0).

| Test | Result |
|------|--------|
| after attach + mouseover, jaw is not visible until delay fires | pass |
| after delay, jaw is visible with the card title | pass |
| canHover false → never visible | pass |
| destroy unbinds listeners, cancels timers, and removes the node | pass |
| season, episode, channel and skeleton cards never open the jaw | pass |
| title falls back to img[alt] when `.content-card-name` is missing | pass |
| leaving card+jaw starts a 150 ms hide; moving onto the jaw keeps it open | pass |
| Play / List / Info / Remove call through with `{ id, card }` and stopPropagation | pass |
| Remove is omitted unless the card is continue-watching | pass |
| hover-card.css is a Netflix-like dark jaw (hidden by default, z-index 40) | pass |

## Out of scope (per brief)

- No edits to `src/main.js`, `src/styles/index.css`, or `src/styles/components.css`
- No git commit
- Wave 3 must `attach()` a browse root and pass `canHover` / action callbacks
- Wave 7 may `@import './hover-card.css'`

## Residual risks / notes

- **z-index 40** matches the brief but is below the in-tile `.content-card-preview` (120–130) and below the detail overlay. Until Wave 7 suppresses the in-tile preview, both chromes can appear. Once the jaw is `position: fixed` on `document.body`, 40 is still below nav (`layout.css` also uses 40 in places). Wave 3/7 may need to raise the jaw if it paints under the nav or player.
- **`now() - started < delayMs` guard** inside the show timer is extra (leave already `clearTimeout`s). With real `Date.now` + `setTimeout` it should be `>= delayMs` when the timer fires; injected clock ticks are exact.
- **One attached container at a time.** A second `attach()` unbinds the previous container. Wave 3 should attach a stable browse root that contains all rows.
- **No scroll/resize reposition.** The jaw is placed from the card’s rect at show time. Scrolling a row under an open jaw will desync until hide. Acceptable for v1; Wave 3 can call `hide()` on row scroll if needed.
- **`MODULE_TYPELESS_PACKAGE_JSON` warning** on import: same as other `src/ui/*.js` ESM files; `package.json` has no `"type": "module"`. Out of exclusive-file scope.

## Concerns

Jaw is not visible in the app until Wave 3 wires `createHoverCard` and Wave 7 imports the CSS (and likely disables the existing in-tile preview). `z-index: 40` may need a bump after wiring if the jaw sits under nav or leftover tile overlays.

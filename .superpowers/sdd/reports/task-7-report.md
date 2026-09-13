# Task 7 Report: Browse CSS — fades, Explore All, fade-in posters, nav, touch

**Status:** DONE_WITH_CONCERNS  
**Date:** 2026-09-11  
**Brief:** `.superpowers/sdd/briefs/task-7-brief.md`  
**Commit:** none (owner rule: do not commit)

## Summary

CSS-only Netflix browse polish in the four exclusive stylesheets. No JS. Locked mobile-nav values (`--mobile-nav-height: 104px`, two-row tab strip, hamburger visibility) were not changed.

## What landed

1. **`index.css`** — `@import './hover-card.css';` after `top10.css` (T6 file).
2. **Row edge fades** — `.content-row .swiper::before` / `::after`, 56px, `#141414` → transparent, `pointer-events: none`, `z-index: 5`. Swiper arrows `z-index: 10`.
3. **Explore All** — `.see-all-btn` opacity 0.7; row-title `:hover` / `:focus-within` → opacity 1 / `#fff`. `::after { content: ' >'; }` (HTML label still “See all”). Row title `#e5e5e5` → `#fff` on hover.
4. **Poster fade-in** — `.content-card-inner > img` `opacity: 0`; `.is-loaded` and `[data-loaded]` `opacity: 1` with `transition: opacity 280ms ease`. No `img[complete]`.
5. **Touch** — card scale (`1.15` / season `1.04` / mobile `1.1`) and in-tile preview reveal wrapped in `@media (hover: hover) and (pointer: fine)`. `@media (hover: none)` forces `transform: none` and keeps `.content-card-preview` hidden (also at the end of `responsive.css` so it wins over the ≤768px scale).
6. **Nav** — removed `.top-nav-tab.active::after` red underline (layout + leftover mobile `bottom: 0`). Active `#fff`, inactive `#e5e5e5`.
7. **Hero left fade** — `.hero-banner::before` left-to-right dim; existing `::after` bottom fade kept. Mobile `::before` height matches `--mobile-hero-media-height`.
8. **Search** — `#search-toggle-btn svg` sized 20×20 for the wave-3 SVG; HTML unchanged.

## Files changed

- `src/styles/index.css`
- `src/styles/layout.css`
- `src/styles/components.css`
- `src/styles/responsive.css`

## TDD

Not required (brief: no exclusive test file). Did not add tests. Guarded existing selectors via the locked suite.

## Verification

```bash
node --test tests/unit/css-mobile-nav.test.cjs
```

**Result:** 6/6 passing, exit 0.

| Test | Result |
|------|--------|
| H4: mobile nav two-row / `--mobile-nav-height` | pass |
| H5: mobile hero content-sized | pass |
| desktop hero / row stacking unchanged (incl. `.content-card:hover` `scale(1.15)`) | pass |
| H6: tiles / progress / channel logos | pass |
| H7: resume card | pass |
| H8: transport row ≤480px | pass |

`--mobile-nav-height: 104px` and two-row nav rules are unchanged. Hamburger hide at `min-width: 769px` untouched.

## Self-review

- Desktop `scale(1.15)` still present on `.content-card:hover` so the text-assert in `css-mobile-nav.test.cjs` still matches (rule lives inside `(hover: hover) and (pointer: fine)`).
- Fade overlays sit on `.swiper`, not `.content-row`, so row titles are not dimmed.
- Did not invent `--bg` (not in exclusive `variables.css`); used the brief’s `#141414` fallback (`--bg-dark`).

## Concerns

1. **Posters stay `opacity: 0` until T13** adds `.is-loaded` / `[data-loaded]` (or equivalent) on decode. Cached images have no CSS `img[complete]` hook. Browse tiles will look empty between this wave and `main.js` wiring.
2. **Chevron duplication risk:** `::after { content: ' >'; }` assumes the button text stays “See all”. If T13 sets the label to `Explore All >`, the chevron doubles. T13 should either keep “See all” / “Explore All” without a trailing `>` or drop this `::after`.
3. **Edge fade vs page background:** fades use `#141414`; `body` is `--netflix-black` (`#000`). A faint gray vignette may show on true black.
4. **`(hover: none)` vs coarse pointer with hover:** hybrid devices that match `(hover: hover) and (pointer: fine)` still get scale + in-tile preview. Matches the brief; the T6 jaw is a separate layer.

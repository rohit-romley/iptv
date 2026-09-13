# Task 7: Browse CSS — fades, Explore All, fade-in posters, nav, touch

Exclusive files:
- `src/styles/components.css`
- `src/styles/layout.css`
- `src/styles/responsive.css`
- `src/styles/index.css`

Do not commit. Report: `.superpowers/sdd/reports/task-7-report.md`

No JS. Add a CSS-only test? Not required (no exclusive test file). Be careful not to break existing selectors used by `tests/unit/css-mobile-nav.test.cjs` (do not change `--mobile-nav-height` or the two-row mobile nav rules those tests lock).

## Required CSS

1. **`index.css`**: add `@import './hover-card.css';` after `top10.css`.

2. **Row edge fades** on `.content-row` (or `.swiper`): left/right linear-gradient masks or `::before`/`::after` overlays, `pointer-events: none`, width ~48–64px, z-index above slides but below `.swiper-button-*` (buttons stay clickable). Fade from `--bg` / `#141414` to transparent.

3. **Explore All**: `.see-all-btn` default opacity 0.7. `.content-row-title:hover .see-all-btn` / `:focus-within` full white. Use `::after { content: ' >'; }` if the label stays "See all". Optionally `font-size` of `.content-row-title` brightens on hover.

4. **Poster fade-in**: `.content-card-inner > img` starts `opacity: 0`; `.content-card-inner > img.is-loaded` (and `[data-loaded]`) `opacity: 1` with 280ms ease. Also `img[complete]` cannot be selected in CSS — rely on class. Add `img` transition.

5. **Touch**: wrap hover scale + in-tile preview reveal in `@media (hover: hover) and (pointer: fine)`. Under `@media (hover: none)`: no `transform: scale`, `.content-card-preview` stays hidden.

6. **Nav**: remove `.top-nav-tab.active::after` red underline (layout.css). Active tab is `color: #fff`; inactive `#e5e5e5` / current dim.

7. **Hero left fade**: `.hero-banner::before` (or extra) left-to-right dim so title stays readable over faces. Keep existing bottom fade.

8. **Search icon**: do not change HTML here (wave 3). You may size `#search-toggle-btn` for an SVG.

Do not change mobile nav height or hamburger visibility rules.

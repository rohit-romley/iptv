# Netflix QoL wave — remaining UI/UX gaps (2026-09-11)

Owner: Rohit Romley. Process: brainstorming/approval gates skipped (DND). This is the recorded design for the second Netflix-closeness wave after `docs/superpowers/specs/2026-09-11-netflix-parity-design.md`.

## 1. What already matches Netflix

Measured on `http://localhost:5173/#/home` (Express `:3001`, ego-browser space 7):

- Transparent→solid nav; Home / Movies / Series / My List / Live TV / Categories
- Billboard hero (TMDB backdrop, year · seasons · rating · cert, genre pills, Play + More Info)
- Continue Watching, My List, For You, Because you watched, Trending, Top 10
- Detail modal (backdrop, Play/Resume, My List, trailer, episodes, More Like This)
- Player chrome (auto-hide, flash, seek tooltip, speed, LIVE pill, next-up countdown)
- Hash routes, toasts, cleaned display titles, 16:9 live tiles

## 2. Remaining differences (implement this wave)

| # | Area | Netflix | Local now | Decision |
|---|------|---------|-----------|----------|
| 1 | Tile hover | ~400 ms delay, jaw popover grows *outside* the poster with Play / + / ℹ | Instant in-tile overlay, scale 1.15, clips neighbors | New hover-card jaw; 400 ms; disabled on `(hover: none)` |
| 2 | Rows | Edge fades; chevron jumps a *page* of titles | Hard clip; free-scroll; arrows move ~1 slide | CSS masks + Swiper page jump (`width - peek`) |
| 3 | Row header | Title brightens; **Explore All >** on hover | Always-visible "See all" | CSS hover treatment + label |
| 4 | Search | Inline expand in the still-visible nav; results replace the body | Full-screen overlay covering nav | Overlay becomes a page layer under the nav; reuse browse tiles; skeletons |
| 5 | Hero | Left-to-right dim; title-treatment logo; no "Welcome" flash | Bottom fade only; unused `meta.logo`; HTML "Welcome" | Left gradient + logo + hide placeholder until first title |
| 6 | My List | Wrapping poster grid, no billboard | One Swiper row + hero | `layout: 'grid'` from `buildMyListView` |
| 7 | Posters | Fade-in after decode | Pop in; see-all uses emoji fallback | Opacity fade + initials fallback everywhere |
| 8 | Nav chrome | White active tab, no underline; SVG search | Red underline; 🔍 + "Ready" | Drop underline; SVG search icon |
| 9 | Player | Pause title card; L/R skip zones; persist volume; 0–9 seek; N next; ? help; Watch credits | None of these | Add in player-chrome + keyboard resolver |
| 10 | Modal | Current episode highlighted; overview clamp + More; same title parser as tiles | Full overview; `parseTitleTags` leaves category tails | Unify on `parseDisplayTitle`; clamp + scroll-to-next-up |
| 11 | Robustness | n/a | Unfixed Wave 5 findings C1, I1–I5, M1, M2, M5, M6 | Fix all of them |

Out of scope (still no data / no value): profiles, notifications, match %, Skip Intro, tile trailer autoplay, EPG now-playing, thumbs.

## 3. Architecture

New modules (unit-testable, no `main.js` ownership in wave 1):

- `src/ui/hover-card.js` + `src/styles/hover-card.css` — delayed jaw popover
- Keyboard types: `seek-percent`, `next-episode`, `toggle-help`
- Player chrome additions stay in `createPlayerChrome` (volume persist, skip zones, pause card, help overlay, Watch credits label)

`src/main.js` is the last wave only: wire hover card, keyboard, chrome callbacks, hero logo, category-route leak, attribute-safe `escapeHtml`, `positionPersistLocked` reset, search-under-nav, My List grid.

## 4. Error handling / performance

- Hover card never starts a second stream (portal one-token rule).
- Hover disabled on touch.
- Image fade uses CSS only (`img.loaded` / `onload`).
- No new portal endpoints.

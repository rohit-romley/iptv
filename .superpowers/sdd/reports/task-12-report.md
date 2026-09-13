# Task 12 Report: My List grid + hero logo helper

**Status:** Complete  
**Date:** 2026-09-11  
**Exclusive files touched:** `src/utils/my-list-view.js`, `src/utils/hero-text.js`, `tests/unit/my-list-view.test.cjs`, `tests/unit/hero-text.test.cjs`

## Summary

Extended `buildMyListView` with grid layout metadata and `hideHero: true` for My List (no billboard). Added `heroLogoUrl` and `heroPlaceholderVisible` pure helpers for wave-3 hero wiring in `main.js`.

## Requirements (from brief)

| Requirement | Done |
|-------------|------|
| `layout: 'grid'` when items exist | Yes |
| `layout: 'empty'` when no items | Yes |
| `hideHero: true` always | Yes |
| `row.layout = 'grid'` when row present | Yes |
| Empty: `row: null` (unchanged) | Yes |
| `heroLogoUrl` from `logo` / `logoUrl` / `logo_path` | Yes |
| `heroLogoUrl({}) === ''` | Yes |
| `heroPlaceholderVisible(hasTitle)` → boolean | Yes |
| Keep existing My List count tests | Yes |
| Do not edit `main.js` | Yes |

## Implementation

### `buildMyListView` (`src/utils/my-list-view.js`)

Return shape now includes:

- `layout`: `'grid'` if filtered items length > 0, else `'empty'`
- `hideHero`: always `true`
- `row`: when non-null, includes `layout: 'grid'` alongside `id`, `title`, `items`
- Existing fields unchanged: `items`, `statusText`, `groups`, `row` null when empty

### Hero helpers (`src/utils/hero-text.js`)

- **`heroLogoUrl(meta)`** — first truthy of `meta.logo`, `meta.logoUrl`, `meta.logo_path`, coerced with `String()`; `''` if meta missing or no logo field.
- **`heroPlaceholderVisible(hasTitle)`** — `Boolean(hasTitle)` so empty/false hides Welcome placeholder; any truthy title shows placeholder slot behavior for wave 3.

Both exported on default export object with existing hero utilities.

## Tests (TDD)

### Added assertions (`my-list-view.test.cjs`)

- Two-item view: `layout === 'grid'`, `hideHero === true`, `row.layout === 'grid'`
- Empty view: `layout === 'empty'`, `hideHero === true`

### New tests (`hero-text.test.cjs`)

- `heroLogoUrl` — TMDB URL, `logoUrl`, `logo_path`, empty object, null
- `heroPlaceholderVisible` — false/true/string/empty string

### Unchanged integration-style tests

- `toggleMyList` / `refreshMyListAfterToggle` / `loadVodHomeRows` still assert `main.js` uses `buildMyListView` (read-only scan of `main.js`).

## Test run

```bash
node --test tests/unit/my-list-view.test.cjs tests/unit/hero-text.test.cjs
```

**Result:** 10 passed, 0 failed

## Follow-up (wave 3, out of scope)

- Wire `layout === 'grid'` and `hideHero` in browse rendering (`main.js` / row renderer).
- Use `heroLogoUrl` / `heroPlaceholderVisible` when painting hero title/logo.

## Concerns

- **`logo` vs `logoUrl` vs `logo_path` priority** — implementation matches brief order (`logo` first). If portal sends multiple fields with different semantics, first wins; document when wiring `/meta`.
- **`row.layout`** — new field on row object; any code that assumes a fixed row shape should tolerate extra keys (typically fine in JS).
- **Grid UI** — this task only exposes metadata; actual grid CSS/layout is not implemented here.

## Git

No commit (per task instructions).

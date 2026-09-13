# Task 8 report: Modal title parser + episode highlight + overview clamp (I5)

Status: **DONE** (no commit, per brief)

## What I implemented

- Modal heading (`renderPortal`) and More Like This titles (`renderSimilar`) use `parseDisplayTitle` instead of `parseTitleTags`, so category tails like ` - HINDI | DUBBED SERIES` are stripped.
- `parseTitleTags` in `detail-meta.js` is a thin wrapper around `parseDisplayTitle` mapped to `{ title, language, quality }` with `''` for null fields. Existing callers keep working.
- `QUALITIES` in `display-title.js` includes `hdr: 'HDR'`.
- `.dm-overview` clamps to 3 lines. Sibling `.dm-overview-more` toggles More/Less and `.is-expanded`.
- `renderEpisodes` marks the next-up episode (via `nextUp()` / `pickNextUpEpisode`) with `.is-current` and calls `scrollIntoView({ block: 'nearest' })` after paint when the method exists.
- While a season is fetching, the list shows 4 `.dm-episode.is-skeleton` rows instead of staying empty.

## What I tested

Command:

```bash
node --test tests/unit/detail-meta.test.cjs tests/unit/display-title.test.cjs tests/unit/detail-modal.test.cjs
```

GREEN result: **46/46 passing**, fail 0. Pre-existing Node warnings only (`NO_COLOR` vs `FORCE_COLOR`, `MODULE_TYPELESS_PACKAGE_JSON` — not introduced here).

New coverage:

- `parseDisplayTitle('Reacher (Hindi) - HINDI | DUBBED SERIES').title === 'Reacher'`
- `parseDisplayTitle('Dune (HDR)').quality === 'HDR'`
- wrapper `parseTitleTags` matches that title / HDR quality
- modal: Reacher heading + similar title without category tail
- long overview → More → Less toggle + `.is-expanded`
- in-progress next-up row gets `.is-current` and `scrollIntoView({ block: 'nearest' })`
- pending `fetchEpisodes` → 4 skeleton rows, then real rows after resolve

## TDD evidence

### RED

Same command as above, **before** production changes. 40 pass / **6 fail**. Failures were the missing feature, not typos:

| Test | Expected failure |
|------|------------------|
| `parseTitleTags` year + Reacher | `title: 'Dune (2021)'` (old parser keeps years / category tails) |
| `parseDisplayTitle: HDR` | `quality` is `null`, not `'HDR'` |
| heading/similar category tails | heading `'Reacher (Hindi) - HINDI \| DUBBED SERIES'` |
| long overview More | `querySelector('.dm-overview-more')` is `null` |
| `.is-current` | next-up row class is false |
| episode skeletons | `0 !== 4` skeleton rows |

Relevant RED excerpts:

```
✖ parseTitleTags splits language/quality suffixes from the display title
  actual: { title: 'Dune (2021)', … }  expected: { title: 'Dune', … }

✖ parseDisplayTitle: HDR is a recognised quality (I5)
  null !== 'HDR'

✖ I5: heading and similar titles strip category tails via parseDisplayTitle
  actual: 'Reacher (Hindi) - HINDI | DUBBED SERIES'  expected: 'Reacher'

✖ I5: a long overview shows More…
  AssertionError: More button exists  actual: null

✖ I5: next-up in-progress episode is .is-current…
  false !== true

✖ I5: loading episodes renders four .dm-episode.is-skeleton rows
  0 !== 4
```

### GREEN

After implementation, same command: **46/46 pass**, fail 0, ~350–385 ms.

## Files changed

- `src/ui/detail-modal.js`
- `src/styles/detail-modal.css`
- `src/utils/detail-meta.js`
- `src/utils/display-title.js`
- `tests/unit/detail-meta.test.cjs`
- `tests/unit/display-title.test.cjs`
- `tests/unit/detail-modal.test.cjs`

Not committed.

## Self-review

- Spec items 1–6 are all present.
- More button is a sibling of `.dm-overview` (not inside it) so existing `overview.textContent` assertions stay valid.
- Chrome 56: `.is-current:hover` and `:focus-visible` are separate rules, matching the existing episode hover split.
- Did not edit files outside the exclusive list (report path excepted, as required).

## Concerns

1. **More visibility:** `.dm-overview-more` is shown for any non-empty overview. The unit DOM cannot measure line-clamp overflow (`scrollHeight`/`clientHeight`), so there is no “only if truncated” gate. Short blurbs (e.g. “Prison drama.”) get a More button that does not change visible text. Browser QA can later hide it when `scrollHeight <= clientHeight`.
2. **`parseTitleTags` semantics:** wrapping `parseDisplayTitle` now strips years (`Dune (2021)` → `Dune`) and uses the tile parser’s language/quality tables (Spanish etc. are no longer tags; `UHD`/`1080p` map to `4K`/`HD`). Intentional unification; the year assertion in `detail-meta.test.cjs` was updated.
3. **`scrollIntoView` timing:** uses `requestAnimationFrame` when present, otherwise runs immediately (Node unit tests).
4. Pre-existing Node warnings (`MODULE_TYPELESS_PACKAGE_JSON`, `NO_COLOR`) remain; out of exclusive-file scope.

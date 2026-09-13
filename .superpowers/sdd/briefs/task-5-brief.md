# Task 5: Netflix player keyboard (0–9, N, ?)

Exclusive files:
- `src/utils/keyboard-shortcuts.js`
- `tests/unit/keyboard-shortcuts.test.cjs`

Do not commit. TDD. Report: `.superpowers/sdd/reports/task-5-report.md`

`resolveKeyboardShortcut` is a pure resolver. Do not wire main.js.

## Add types (player open, not typing, no modifier)

| Key | type | extra | notes |
|-----|------|-------|-------|
| `0`–`9` | `seek-percent` | `percent: 0..90` (key 1 = 10%, 9 = 90%, 0 = 0%) | skip if `ui.isLive` |
| `n` / `N` | `next-episode` | | skip if `ui.isLive` |
| `?` | `toggle-help` | | also when player closed? **Only when `ui.playerOpen`** |

All set `preventDefault: true`.

Digits while typing still `none`. Live: digits and N → `none`.

Keep existing Esc / F / M / Space / K / J / L / arrows.

## Tests (write first)

- `1` + playerOpen → `{ type: 'seek-percent', percent: 10 }`
- `0` → percent 0
- `9` → percent 90
- `n` + playerOpen → `next-episode`
- `?` + playerOpen → `toggle-help`
- digit while typing → `none`
- digit when live → `none`

Run: `node --test tests/unit/keyboard-shortcuts.test.cjs`

# Task 10: Player chrome — pause card, skip zones, volume persist, help, Watch credits

Exclusive files:
- `src/ui/player-chrome.js`
- `src/styles/player-chrome.css`
- `tests/unit/player-chrome.test.cjs`

Do not commit. TDD. Report: `.superpowers/sdd/reports/task-10-report.md`

Read existing `createPlayerChrome` and tests first. Keep all current behaviors (auto-hide 3s, flash, spinner, seek tooltip, speed, LIVE, next-up).

## Add to `createPlayerChrome` options

```js
onSeekBy,          // (deltaSeconds) => void
onSeekPercent,     // (percent 0-90) => void  — optional
storage,           // already present
```

Add callbacks defaulting to noop. Volume keys already exist in main; you persist volume here.

## Required features

1. **Volume persist**
   - Keys: `iptv_playback_volume` (0–1 number string), `iptv_playback_muted` (`'1'`/`'0'`).
   - On create: read storage and apply to `video.volume` / `video.muted` and `#video-volume` if present.
   - On `volumechange`: write both keys.
   - Clamp volume to [0, 1].

2. **Skip zones**
   - Left ⅓ of the video click = seek -10 and flash `back`.
   - Right ⅓ = seek +10 and flash `forward`.
   - Center ⅓ keeps current click-to-toggle / double-click fullscreen.
   - If `ui` live: `setLive(true)` already hides seek — skip zones must no-op when live (check overlay class `is-live` or an internal live flag).
   - Call `onSeekBy(-10)` / `onSeekBy(10)`.

3. **Double-tap mobile skip**
   - If a touch on left/right third happens while chrome is already awake (not the wake-only tap), treat as skip ±10 instead of play toggle.
   - Keep existing “first tap wakes chrome” behavior.

4. **Pause title card**
   - `setTitleCard({ title, subtitle, remaining })` public method.
   - When paused (and not live), show `.player-pause-card` with title, optional subtitle, remaining text.
   - Hide on play. `setTitleCard` can be called anytime; visibility follows pause.
   - Create the node lazily inside overlay.

5. **Watch credits**
   - Next-up cancel button label: **Watch credits** (keep class `.player-next-up-cancel`).

6. **Help overlay**
   - `toggleHelp()` / `hideHelp()` public methods.
   - `#player-help` listing: Space/K play, J/L or ←/→ ±10s, ↑/↓ volume, M mute, F fullscreen, 0–9 seek, N next, Esc close, ? help.
   - Esc while help open should close help first — if you can intercept on overlay keydown; otherwise `toggleHelp` is enough for main.js.

7. Return value must include: existing methods PLUS `setTitleCard`, `toggleHelp`, `hideHelp`, `isHelpOpen`.

## CSS

Pause card: bottom-left, large title, scrim. Help: centered dim panel, max-width 420px, list of kbd + action. z-index above transport.

## Tests (write first)

Follow existing fake DOM in player-chrome.test.cjs.

- storage volume 0.4 applied on create
- volumechange writes `iptv_playback_volume`
- click left third calls onSeekBy(-10)
- click center calls onTogglePlay (after timer — advance fake timers if the test harness has them)
- setTitleCard then setPaused(true) shows title text
- next-up cancel text is Watch credits (if the test already creates the next-up card)
- toggleHelp adds #player-help

Run: `node --test tests/unit/player-chrome.test.cjs`

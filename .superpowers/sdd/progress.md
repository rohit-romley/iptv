# SDD Progress Ledger — Netflix QoL (2026-09-11)

Branch: feat/netflix-parity. Plan: docs/superpowers/plans/2026-09-11-netflix-qol.md. Spec: docs/superpowers/specs/2026-09-11-netflix-qol-design.md. Browser space: ego-browser taskSpace(7).

Prior Netflix-parity wave was already on this branch. This ledger is the QoL follow-up.

## Wave 1 — DONE
T1 fetch I1/I2/M1 · T2 allow-list I4 · T3 LOAD_SUPERSEDED · T4 meta id + hoist require · T5 keys 0-9/N/? · T6 hover-card · T7 browse CSS · T8 modal I5 · T9 swiper page jump

## Wave 2 — DONE
T10 player-chrome (pause card, skip zones, volume persist, help, Watch credits) · T11 subtitle appearance + search under nav · T12 My List grid + heroLogoUrl

## Wave 3 — DONE
T13 main.js + index.html wiring. Follow-up: playChannel swallows LOAD_SUPERSEDED; hero-logo CSS; poster fade is CSS animation (not opacity 0); hover jaw includes poster art, z-index 1100.

## Wave 4 — browser QA (space 7, :5173 / :3001)
Verified: Home TMDB logo (Reacher wordmark), no Welcome, SVG search, hover jaw Play/+ /ℹ, modal More + current episode + similar, movie Play (North Shore first frame 0.7 s), L +10 s, digit 5 → 50%, pause card, ? help + Esc, search under nav (z 900 / nav 1000) grouped results, My List grid (no swiper, hero hidden), Live play + LIVE class, Series rows, Categories 3-col mega menu, mobile 390 no overflow. Console JS errors: 0 uncaught. One Family Guy S11E1 stream failed with manifestIncompatibleCodecsError (title-specific codec, movie + live played). Failed API: 0 (image 404s allowed).

## Tests
`npm run test:unit` → 751/751 pass after aligning hover-card z-index contract.

No commits (owner rule: commit only when asked).

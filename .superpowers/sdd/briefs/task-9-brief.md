# Task 9: Swiper page-sized arrow jumps

Exclusive files:
- `src/utils/swiper-registry.js`
- `tests/unit/swiper-registry.test.cjs`

Do not commit. TDD. Report: `.superpowers/sdd/reports/task-9-report.md`

## Required

Netflix row arrows jump by roughly one viewport of titles, leaving a peek of the next.

Add and export:

```js
export function pageJumpTranslate(currentTranslate, direction, viewportWidth, peekPx = 80) {
  // direction: 1 = next (more negative translate), -1 = prev
  // return currentTranslate - direction * Math.max(40, viewportWidth - peekPx)
}
```

Wire it in `buildRowSwiperOptions`:

- Keep `slidesPerView: 'auto'`.
- Keep `freeMode: true` so trackpad still pans.
- Add `on: { navigationNext(swiper) { ... }, navigationPrev(swiper) { ... } }` that uses `pageJumpTranslate(swiper.getTranslate(), ±1, swiper.width || swiper.el.clientWidth, 80)` then `swiper.setTranslate` + `swiper.setTransition(400)` + progress/index updates if those methods exist.

If Swiper still also applies its default 1-slide navigation, prefer `navigation: { ... }` plus `on.click` — or set `slidesPerGroupAuto: true` AND custom handlers. The test should lock `pageJumpTranslate` math:

- translate 0, next, width 1000, peek 80 → `-920`
- that result, prev → `0`

Do not break `createSwiperRegistry` idempotency tests.

Run: `node --test tests/unit/swiper-registry.test.cjs`

# Task 6: Netflix hover-card jaw (400 ms)

Exclusive files (create these):
- `src/ui/hover-card.js`
- `src/styles/hover-card.css`
- `tests/unit/hover-card.test.cjs`

Do not commit. TDD. Report: `.superpowers/sdd/reports/task-6-report.md`

Do **not** edit `main.js` or `components.css`. Wave 3 wires this. Wave 7 may add the index.css import — you do **not** touch index.css.

## API

```js
export function createHoverCard({
  root,                 // Element to append the jaw into (usually document.body)
  delayMs = 400,
  canHover = () => true, // inject matchMedia('(hover: hover)').matches in tests
  onPlay, onList, onInfo, onRemove,
  now = () => Date.now(),
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout
} = {})
```

Returns `{ attach(container), hide(), destroy(), isVisible(), getElement() }`.

## Behavior

1. `attach(container)` listens for `mouseover`/`mouseout` (or mouseenter/leave) on `.content-card` descendants. Ignore `.is-season`, `.is-episode`, `.is-channel`, `.skeleton`.
2. After `delayMs` with the pointer still on the card, show a jaw `#hover-card` (role="dialog") positioned over the card's `getBoundingClientRect()`, scaled ~1.35, box-shadow, z-index 40. Copy title from `.content-card-name` or `img[alt]`. Include buttons: Play, My List, More Info. If the card has `[data-continue-watching]` or `.content-card-preview-remove`, also a Remove button.
3. Moving onto the jaw keeps it open. Leaving card+jaw starts a 150 ms hide timer.
4. If `canHover()` is false, never show.
5. Click Play/List/Info/Remove calls the callback with `{ id, card }` from `card.dataset.id`. Stop propagation so the card click does not also fire.
6. `destroy()` unbinds and removes the node.
7. Never create a `<video>` in the jaw.

## CSS (`hover-card.css`)

Netflix-like dark card, rounded 4px, heavy shadow, white Play pill, circular + / ℹ. Pointer-events on the jaw. Hidden by default (`hidden` attr or `.is-hidden`).

## Tests (minimal DOM stub, write first)

Follow `tests/unit/toast.test.cjs` / `detail-modal.test.cjs` style (jsdom-free: fake elements with classList, dataset, addEventListener).

- after attach + mouseover, jaw is not visible until delay fires
- after delay, visible with title
- canHover false → never visible
- destroy unbinds

Run: `node --test tests/unit/hover-card.test.cjs`

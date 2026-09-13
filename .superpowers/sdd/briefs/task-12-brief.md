# Task 12: My List grid + hero logo helper

Exclusive files:
- `src/utils/my-list-view.js`
- `src/utils/hero-text.js`
- `tests/unit/my-list-view.test.cjs`
- `tests/unit/hero-text.test.cjs`

Do not commit. TDD. Report: `.superpowers/sdd/reports/task-12-report.md`

## My List

`buildMyListView(list)` must also return:

```js
{
  layout: items.length ? 'grid' : 'empty',
  hideHero: true,   // My List never uses the billboard
  groups, items, statusText, row  // keep existing
}
```

When items exist, `row` stays for back-compat but add `row.layout = 'grid'`.

Empty: `layout: 'empty'`, `hideHero: true`, `row: null`.

## Hero

Add:

```js
export function heroLogoUrl(meta) {
  // meta.logo is a path or absolute URL from TMDB via /meta
  // return '' when missing
  const raw = meta && (meta.logo || meta.logoUrl || meta.logo_path);
  return raw ? String(raw) : '';
}

export function heroPlaceholderVisible(hasTitle) {
  return Boolean(hasTitle);
}
```

`heroPlaceholderVisible(false)` → hide Welcome placeholder; `true` when a real title is set.

Do not edit main.js (wave 3 wires `layout === 'grid'` and logo).

## Tests (write first)

- two items → `layout === 'grid'`, `hideHero === true`
- empty → `layout === 'empty'`
- `heroLogoUrl({ logo: 'https://image.tmdb.org/t/p/w500/x.png' })` returns that string
- `heroLogoUrl({}) === ''`

Keep existing My List count tests passing.

Run: `node --test tests/unit/my-list-view.test.cjs tests/unit/hero-text.test.cjs`

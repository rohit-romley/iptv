# Task 2: Image allow-list host matching (I4)

Exclusive files:
- `services/image-allowlist.js`
- `tests/unit/image-proxy-allowlist.test.cjs`

Do not commit. TDD. Report: `.superpowers/sdd/reports/task-2-report.md`

## Bug

```js
return host === portal || host.includes(portal);
```

`xtv.example.net` and `tv.example.net.evil.com` pass when portal is `tv.example.net`.

## Required

```js
return host === portal || host.endsWith('.' + portal);
```

Keep exact TMDB/YouTube hosts. Empty portal still never allow-alls.

## Tests to add (write first)

- `isAllowedImageHost('xtv.example.net', 'tv.example.net') === false`
- `isAllowedImageHost('tv.example.net.evil.com', 'tv.example.net') === false`
- existing positives still pass: exact portal, `cdn.tv.example.net`, case-insensitive

Update the test title that says "subdomain containment" if it implied `includes`.

Run: `node --test tests/unit/image-proxy-allowlist.test.cjs`

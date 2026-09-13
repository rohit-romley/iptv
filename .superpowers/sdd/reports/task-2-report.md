# Task 2 Report: Image allow-list host matching (I4)

**Status:** Complete  
**Date:** 2026-09-11  
**Branch context:** feat/netflix-parity (SDD Wave 1, T2)  
**Brief:** `.superpowers/sdd/briefs/task-2-brief.md`

## Summary

Fixed a substring-based portal host check in `isAllowedImageHost` that incorrectly allowed look-alike hostnames. Replaced `host.includes(portal)` with suffix matching `host.endsWith('.' + portal)` so only the portal host and true subdomains are permitted. TMDB/YouTube exact external hosts and empty-portal behavior are unchanged.

## Problem

Previous logic:

```js
return host === portal || host.includes(portal);
```

When `portal` is `tv.example.net`, any hostname containing that string was allowed, including:

| Host | Why it wrongly passed |
|------|------------------------|
| `xtv.example.net` | Portal string appears after leading `x` |
| `tv.example.net.evil.com` | Portal string is a prefix of a longer malicious domain |

This is a host allow-list bypass for the `/api/image` proxy same-domain rule.

## Solution

```js
return host === portal || host.endsWith('.' + portal);
```

- **Exact match:** `tv.example.net` → allowed  
- **Subdomain:** `cdn.tv.example.net` → allowed (ends with `.tv.example.net`)  
- **Look-alikes:** `xtv.example.net`, `tv.example.net.evil.com` → blocked  
- **Normalization:** Existing `normalizeHost` (trim, lower case) unchanged  
- **External hosts:** `EXTERNAL_IMAGE_HOSTS` Set unchanged (`image.tmdb.org`, `img.youtube.com`, `i.ytimg.com`)  
- **Empty portal:** Still returns `false` for non-external hosts (no allow-all)

## Files changed

### `services/image-allowlist.js`

- Updated module comment: “subdomain containing it” → “subdomain ending with `.portal`”
- `isAllowedImageHost`: `includes(portal)` → `endsWith('.' + portal)`

### `tests/unit/image-proxy-allowlist.test.cjs`

- Renamed test: “subdomain containment” → “portal subdomain suffix”
- Added assertions:
  - `isAllowedImageHost('xtv.example.net', PORTAL) === false`
  - `isAllowedImageHost('tv.example.net.evil.com', PORTAL) === false`
- Existing positive cases retained: exact portal, `cdn.tv.example.net`, case-insensitive portal host

## TDD workflow

1. Extended unit test with failing expectations for the two bypass hosts (would fail on old `includes` logic).
2. Implemented suffix match in `image-allowlist.js`.
3. Ran full allowlist test file.

## Verification

```bash
node --test tests/unit/image-proxy-allowlist.test.cjs
```

**Result:** 5 tests, 5 passed, 0 failed (exit code 0).

| Test | Result |
|------|--------|
| same-domain rule (exact host and portal subdomain suffix) | pass |
| TMDB and YouTube thumbnail hosts | pass |
| look-alike and unrelated hosts blocked | pass |
| empty portal never allow-all | pass |
| isExternalImageHost | pass |

## Out of scope (per brief)

- No changes outside the two exclusive files
- No git commit

## Residual risks / notes

- **Internationalized domain names:** Hostnames are compared after `normalizeHost` only (lowercase/trim). Punycode / IDNA normalization is not added in this task; if portal or image URLs use IDNA, behavior depends on upstream URL parsing.
- **Single-label portals:** For a hypothetical portal host with no dots (e.g. `localhost`), suffix rule still works: `foo.localhost` ends with `.localhost`.
- **IPv6 / literal hosts:** Not covered by these tests; same as prior behavior.

## Concerns

None blocking. The fix is minimal, fully covered by existing plus new unit assertions, and aligns with the brief’s required one-line change.

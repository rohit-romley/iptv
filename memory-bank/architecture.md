# Architecture

## System Architecture

```
Browser / IPTV Player
    |
    v
iptv-proxy (Express on PORT 3000)
    |-- Web UI (Vite dev on 5173, or dist/ in prod)
    |-- API Routes (/api/*)
    |-- Stream Routes (/stream/*, /vod/*)
    |-- Image Proxy (/api/image)
    |
    v
Stalker Portal (STB_HOSTNAME:STB_PORT/STB_CONTEXT_PATH)
    |-- Authentication (handshake, get_profile)
    |-- Channel listing (itv/get_all_channels)
    |-- VOD listing (vod/get_ordered_list)
    |-- Stream link creation (itv/create_link)
    |
    v
Video CDN (HLS streams with token auth)
```

## Authentication Flow

1. **Handshake**: `POST /server/load.php?type=stb&action=handshake` with random pre-token
2. **Token Response**: Portal returns auth token, stored in `authToken`
3. **Profile Verification**: `POST /server/load.php?type=stb&action=get_profile` to verify auth
4. **Token Caching**: Auth token cached for 240s (4 min), auto-refreshed on expiry

## Token Management (Two Tokens)

| Token | Purpose | TTL | Storage |
|-------|---------|-----|---------|
| Auth Token | API request authorization | 240s (4 min) | In-memory (`authToken`, `authTokenTime`) |
| Stream Token | Appended to stream URLs for playback | 240s (4 min) | In-memory (`streamToken`, `streamTokenTime`) |

- Both tokens checked via `isAuthTokenExpired()` / `isStreamTokenExpired()`
- Stream token obtained by calling `itv/create_link` on first channel
- **CRITICAL**: VOD/episode requests force-refresh the stream token (`getStreamToken(true)`) because tokens are locked to specific URLs

## Stream URL Generation

### Live Channels
1. `createLiveStreamUrl(channelCmd)` -> `itv/create_link` with channel's `cmd` field
2. Returns URL with embedded token
3. Proxy rewrites relative URLs in HLS manifests to absolute

### VOD Movies
1. `createVodStreamUrl(movieId)` -> Uses file-list workaround (NOT `vod/create_link` which is broken)
2. Gets file list via `vod/get_ordered_list` with `movie_id`
3. Extracts stream URL from file entry (fields: `cmd`, `url`, `path`, `stream_url`, `link`)
4. Appends fresh IPTV token to URL
5. Returns tokenized URL

### VOD Episodes (Series)
1. `createEpisodeStreamUrl(seriesId, seasonId, episodeId)` -> Same file-list workaround
2. Gets file list with `movie_id`, `season_id`, `episode_id`
3. Extracts stream URL and appends fresh token
4. PIN parameter supported (default: '0000')

## Caching Strategy

### In-Memory Cache (server.js)
| Data | TTL | Variables |
|------|-----|-----------|
| Channels list | 5 min | `channelsCache`, `channelsCacheTime` |
| Categories (per type) | 5 min | `categoriesCache[cacheKey]` |
| Auth token | 4 min | `authToken`, `authTokenTime` |
| Stream token | 4 min | `streamToken`, `streamTokenTime` |

### SQLite Persistent Cache (services/)
| Database | Tables | TTL | Purpose |
|----------|--------|-----|---------|
| `db/series.db` | series, seasons, episodes | 24h | Series hierarchy |
| `db/ratings.db` | ratings | Permanent | IMDB ratings from OMDb/TMDB |
| `db/subtitles.db` | subtitle_cache, quota | Permanent + daily quota | Subtitle VTT content |

## Request Flow Details

### Demo catalog short-circuit
When `DEMO_CATALOG=1`, `apiRequest()` returns `services/demo-portal.js` envelopes instead of calling the live `load.php`. Existing `/api/*` and stream helpers keep the same parsers. Portal objects stay field-faithful (`screenshot_uri`/`logo` are host-relative; `is_series` is added later only if `detect_series=true`).

### API Request Pipeline (`apiRequest()`)
1. If `DEMO_CATALOG` is on, return fixture `{js:...}` and skip the live portal
2. Append `JsHttpRequest=1-xml` to query params (CRITICAL: always required by portal)
3. Rate limiting delay: 500ms between requests
4. Set exact headers matching TVIP s605 device (User-Agent, X-User-Agent, Cookie, etc.)
5. Accept both HTTP 200 and 206 as success (portal returns 206)
6. On 429 (rate limit): exponential backoff (30s, 60s, 90s)
7. On other errors: retry up to 3 times with 1s, 2s, 3s delays

### HLS Manifest Handling
- For `.m3u8` responses, proxy rewrites relative URLs to absolute
- Preserves token in URLs
- Forces HTTP (replaces `https://` with `http://`) for compatibility

## Frontend Architecture

### Entry Point: `src/main.js`
- Class `IPTVApp` with three `VideoPlayer` instances (main, hero, mini)
- Default tab: 'vod' (Movies & Shows)
- Feature flags in `src/config.js` (mini player, watch history, my list, playback resume, etc.)

### State Management: `src/state/`
- `store.js` - Central state store
- `channels.js` - Channel state
- `vod.js` - VOD state

### Frontend Services: `src/services/`
- `api.js` - API client
- `video-player.js` - HLS.js wrapper
- `image-proxy.js` - Image loading via `/api/image`
- `storage.js` - localStorage wrapper (watch history, my list, playback positions)
- `subtitle-manager.js` - Subtitle UI management
- `rating-service.js` - Frontend rating display

### Development vs Production
- **Dev**: Vite dev server on port 5173, proxies API calls to Express on port 3000
- **Prod**: Express serves built files from `dist/`, static files from `public/`

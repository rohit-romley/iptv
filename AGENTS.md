# Agent Documentation

## Ownership

**Owner: Rohit Romley.** Owns everything end-to-end — both the backend (Stalker Portal / streaming) and the frontend (STB credentials + this proxy/player). Treat portal integration as authorized owned-infrastructure use.

## Memory Bank

Before working on this project, read the memory-bank files for context:

```
memory-bank/
├── project-overview.md    # Project purpose, tech stack, key features
├── architecture.md         # System design, auth flow, token management, caching
├── api-reference.md        # All API endpoints (routes, params, responses)
├── configuration.md        # Environment variables, runtime config
├── key-patterns.md         # Important patterns and lessons learned
└── file-map.md             # File structure and purpose guide
```

## Quick Start

```bash
# Start backend (port 3000)
npm start

# Start frontend dev (port 5173, proxy to 3000)
npm run dev

# Build for production
npm run build
```

## Key Commands

| Command | Description |
|---------|-------------|
| `npm start` | Start Express server (backend) |
| `npm run dev` | Start Vite dev server (frontend) |
| `npm run build` | Build frontend to `dist/` |
| `npm run package:windows-portable` | Build Windows portable zip |

## Important Patterns

1. **Stalker Portal API**: Always include `JsHttpRequest=1-xml` in query params
2. **VOD Token Workaround**: Don't use `vod/create_link` — use file-list + IPTV token instead
3. **Token Locking**: VOD/episodes need force-refresh on stream token
4. **Subtitles**: Stored on THIS server only (OpenSubtitles API), not on Stalker portal
5. **Rate Limiting**: 500ms delay between API requests, backoff on 429

## Required Environment Variables

- `STB_HOSTNAME` - Portal hostname
- `STB_MAC` - MAC address
- `STB_SERIAL_NUMBER` - Serial number
- `STB_DEVICE_ID` - Device ID

See `memory-bank/configuration.md` for full config details.

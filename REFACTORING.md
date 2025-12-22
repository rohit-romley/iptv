# IPTV Web Player Refactoring

## Overview

The IPTV Web Player has been refactored from a monolithic 3966-line HTML file into a modern, modular application with comprehensive logging capabilities.

## What Changed

### Before
- **Single file**: `public/index.html` (3966 lines)
  - 1416 lines of CSS
  - 2397 lines of JavaScript
  - 153 lines of HTML
- No logging system
- Difficult to debug and maintain

### After
- **Modular architecture**: 20+ focused files
- **Comprehensive logging**: Debug mode with structured logging
- **Build system**: Vite for fast development and optimized production builds
- **Maintainable**: Clear separation of concerns

## New Structure

```
iptv-proxy/
├── index.html                  # Minimal HTML template (~150 lines)
├── package.json                # Dependencies and scripts
├── vite.config.js              # Vite configuration
├── server.js                   # Updated to work with Vite
│
├── src/
│   ├── main.js                 # Application entry point
│   ├── config.js               # Configuration constants
│   │
│   ├── styles/                 # Modular CSS files
│   │   ├── index.css           # Main CSS import
│   │   ├── variables.css       # CSS custom properties
│   │   ├── base.css            # Reset, body, typography
│   │   ├── layout.css          # Top nav, sidebar, main layout
│   │   ├── components.css      # Buttons, cards, modals
│   │   ├── video.css           # Player, overlay, mini-player
│   │   └── responsive.css      # Media queries
│   │
│   ├── services/               # Business logic services
│   │   ├── api.js              # API client with logging
│   │   ├── video-player.js     # HLS player management
│   │   ├── storage.js          # localStorage wrapper
│   │   └── image-proxy.js      # Image URL handling
│   │
│   ├── state/                  # State management
│   │   ├── store.js            # Observable state store
│   │   ├── channels.js         # Channel state & pagination
│   │   └── vod.js              # VOD state & pagination
│   │
│   └── utils/                  # Utility functions
│       ├── logger.js           # Comprehensive logging system
│       ├── dom.js              # DOM helpers
│       └── swiper-manager.js   # Swiper carousel management
```

## Getting Started

### 1. Install Dependencies

```bash
cd iptv-proxy
npm install
```

### 2. Development Mode

Start the Vite development server:

```bash
npm run dev
```

Then in another terminal, start the Express server:

```bash
node server.js
```

The app will be available at `http://localhost:3000` with hot module replacement (HMR).

### 3. Production Build

Build the optimized production bundle:

```bash
npm run build
```

Then serve the production build:

```bash
NODE_ENV=production node server.js
```

## Logging System

The new logging system provides comprehensive debugging capabilities:

### Features

- **Multiple log levels**: TRACE, DEBUG, INFO, WARN, ERROR
- **Contextual logging**: API, VIDEO, UI, STATE, NETWORK contexts
- **Performance tracking**: Built-in timers for operations
- **Persistent storage**: Logs saved to localStorage
- **Export capability**: Download logs as JSON for bug reports
- **Automatic error capture**: Global error and promise rejection handlers

### Usage in Code

```javascript
import { logger } from './utils/logger.js';

// Context-specific logging
logger.api.info('Fetching channels', { page: 1, limit: 50 });
logger.video.debug('HLS manifest parsed', { url, bitrates });
logger.ui.error('Failed to render component', { error, context });

// Performance tracking
const timer = logger.startTimer('loadChannels');
// ... async operation
timer.end({ channelsLoaded: 100 });
```

### Browser Console

The logger is exposed on `window.iptvLogger`:

```javascript
// Get logs
iptvLogger.getLogs()

// Get logs filtered by level
iptvLogger.getLogs({ level: 'ERROR' })

// Get logs filtered by context
iptvLogger.getLogs({ context: 'API' })

// Search logs
iptvLogger.getLogs({ search: 'channel' })

// Export logs to JSON file
iptvLogger.exportLogs()

// Get statistics
iptvLogger.getStats()

// Clear logs
iptvLogger.clearLogs()

// Change log level
iptvLogger.setLevel(LOG_LEVELS.TRACE)
```

### Log Output

Every major operation logs detailed information:

**API Calls:**
```
[2024-01-15T10:30:00.123Z] [API] [INFO] → GET /api/channels { page: 1, limit: 50 }
[2024-01-15T10:30:00.368Z] [API] [DEBUG] ← Response { status: 200, count: 50, timing: '245ms' }
```

**Video Playback:**
```
[2024-01-15T10:30:05.000Z] [VIDEO] [INFO] Playing channel { id: 123, name: 'BBC News' }
[2024-01-15T10:30:05.250Z] [VIDEO] [DEBUG] HLS manifest loaded { levels: 3, duration: 0 }
```

**User Interactions:**
```
[2024-01-15T10:30:10.500Z] [UI] [TRACE] User clicked play button { channelId: 123, channelName: 'BBC News' }
[2024-01-15T10:30:15.750Z] [UI] [INFO] Search query { query: 'news', resultCount: 12, timing: '12ms' }
```

**State Changes:**
```
[2024-01-15T10:30:20.000Z] [STATE] [DEBUG] Channels loaded { count: 50, totalPages: 20 }
[2024-01-15T10:30:25.000Z] [STATE] [INFO] Tab switched { from: 'live', to: 'vod' }
```

## Benefits

### Maintainability
- **Clear separation**: Each file has a single responsibility
- **Easy navigation**: Find code quickly by feature
- **Better IDE support**: Autocomplete, go-to-definition, refactoring

### Developer Experience
- **Hot Module Replacement**: See changes instantly without page reload
- **Source maps**: Debug original code, not compiled output
- **Modern tooling**: ESM modules, tree-shaking, minification

### Debugging
- **Comprehensive logs**: Every operation tracked
- **Performance metrics**: Timing for all async operations
- **Error tracking**: Full stack traces with context
- **Export capability**: Share logs for troubleshooting

### Performance
- **Code splitting**: Load only what's needed
- **Tree shaking**: Remove unused code
- **Minification**: Smaller bundle size
- **Caching**: Better browser caching with separate files

## Migration Notes

- ✅ All original functionality preserved
- ✅ No changes to server API endpoints
- ✅ HTTPS detection still works
- ✅ HLS playback unchanged
- ✅ Search and pagination maintained
- ✅ localStorage keys unchanged (no data loss)
- ✅ Responsive design preserved

## Original File Backup

The original monolithic `public/index.html` file has been preserved for reference. The new simplified `index.html` is in the root directory.

## Troubleshooting

### Vite not starting
- Ensure `package.json` dependencies are installed: `npm install`
- Check if port 5173 is available (Vite default)
- Check console for error messages

### Styles not loading
- Verify `src/styles/index.css` exists
- Check browser console for CSS errors
- Clear browser cache

### Logging not working
- Open browser console
- Check `window.iptvLogger` exists
- Verify log level is not set to NONE

### HMR not working
- Ensure you're running `npm run dev`
- Check Vite console for errors
- Try refreshing the browser

## Future Enhancements

Possible improvements now that the codebase is modular:

1. **Unit tests**: Easy to test individual modules
2. **TypeScript**: Add type safety with gradual migration
3. **Component framework**: Integrate React, Vue, or Svelte
4. **Advanced logging**: Remote log aggregation, analytics
5. **Performance monitoring**: Real User Monitoring (RUM)
6. **Code splitting**: Lazy load features on demand

## Questions?

Check the code comments in `src/` files for detailed implementation notes. Each module includes comprehensive JSDoc comments and logging statements.


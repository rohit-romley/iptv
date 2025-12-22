# Caching Strategy & Performance Guide

## Overview

The IPTV proxy now implements a **multi-layer caching strategy** to provide instant page loads and reduce API calls. When you refresh the page, cached data is displayed immediately while fresh data loads in the background.

## Caching Layers

### 1. **Memory Cache (In-Memory)**
- **Location**: JavaScript runtime memory
- **Lifetime**: Until page refresh
- **Purpose**: Fastest access for active session
- **Used for**: 
  - VOD movie lists by category
  - Active navigation state

### 2. **localStorage Cache (Persistent)**
- **Location**: Browser localStorage
- **Lifetime**: Until manually cleared or cache expires
- **TTL**: 5 minutes (same as server-side cache)
- **Purpose**: Survive page refreshes
- **Used for**:
  - Live TV channels and categories
  - VOD categories
  - VOD movies by category
  - Pagination state

### 3. **Server-Side Cache**
- **Location**: Node.js server memory
- **Lifetime**: 5 minutes
- **Purpose**: Reduce API calls to Stalker portal
- **Used for**:
  - Authentication tokens (3 minutes)
  - Stream tokens (3 minutes)
  - Channel lists (5 minutes)
  - Category lists (5 minutes)

### 4. **HTTP Cache**
- **Location**: Browser cache
- **Lifetime**: 24 hours
- **Purpose**: Cache static assets
- **Used for**:
  - Images (logos, screenshots, posters)

## How It Works

### Initial Page Load (No Cache)
```
User visits page
  ↓
Check localStorage cache → MISS
  ↓
Show "Loading..." indicator
  ↓
Fetch from API (3-5 seconds)
  ↓
Display content + Save to localStorage
  ↓
Ready!
```

### Page Refresh (With Cache)
```
User refreshes page
  ↓
Check localStorage cache → HIT!
  ↓
Show cached content INSTANTLY (<100ms)
  ↓
Display "⚡ Loaded from cache" badge
  ↓
Check if cache is stale (>5 minutes)
  ↓
If stale → Refresh in background
  ↓
Update UI when fresh data arrives
```

## Stale-While-Revalidate Pattern

The app uses a **stale-while-revalidate** caching strategy:

1. **Serve Stale**: Show cached data immediately (even if expired)
2. **Revalidate**: Fetch fresh data in background
3. **Update**: Silently update UI when new data arrives

This ensures:
- ✅ Zero perceived loading time on refresh
- ✅ Always shows latest data within 5 minutes
- ✅ Graceful degradation if API is slow/down

## Cache Management

### Viewing Cache Stats

```javascript
// Open browser console and run:
window.iptvApp.storageService.getStats()
```

Returns:
```javascript
{
  watchHistory: 10,
  myList: 5,
  playbackPositions: 3,
  // Plus API cache info in localStorage
}
```

### Clearing Cache

```javascript
// Clear only API cache (keeps user data)
window.iptvApp.storageService.clearApiCache()

// Clear everything (including watch history, etc.)
window.iptvApp.storageService.clear()
```

Or manually:
1. Open DevTools (F12)
2. Go to Application → Storage → Local Storage
3. Delete keys starting with `iptv_`

## Cache Keys

| Key | Purpose | TTL |
|-----|---------|-----|
| `iptv_channels_cache` | Live TV channels + categories | 5 min |
| `iptv_vod_categories_cache` | VOD categories list | 5 min |
| `iptv_vod_movies_cache` | Movies by category ID | 5 min |
| `iptv_watch_history` | User watch history | Permanent |
| `iptv_my_list` | User favorites | Permanent |
| `iptv_playback_positions` | Resume positions | Permanent |

## Performance Improvements

### Before Caching
- **Fresh page load**: 3-5 seconds
- **Page refresh**: 3-5 seconds (same as fresh load)
- **API calls on refresh**: ~10-15 requests

### After Caching
- **Fresh page load**: 3-5 seconds (unchanged)
- **Page refresh**: <100ms (instant from cache)
- **API calls on refresh**: 0 (if cache valid), else background refresh
- **Perceived performance**: 50x faster on refresh

## Visual Indicators

### Cache Indicator Badge
When data is loaded from cache, you'll see:
```
⚡ Loaded from cache
```

This badge:
- Appears bottom-right
- Shows for 3 seconds
- Indicates instant load from localStorage

### Status Bar
Top-right status shows:
- `Loading...` - Fetching from API
- `X movies loaded` - Data ready
- Updates in real-time

## Technical Details

### Cache Structure (localStorage)

**Channels Cache**:
```json
{
  "data": {
    "channels": [...],
    "categories": [...],
    "pagination": {...}
  },
  "timestamp": 1234567890123
}
```

**VOD Movies Cache**:
```json
{
  "category_id_1": {
    "data": [...movies],
    "pagination": {...},
    "timestamp": 1234567890123
  },
  "category_id_2": {...}
}
```

### Cache Invalidation

Cache is considered stale if:
- Age > 5 minutes (300,000 ms)
- Manual clear by user
- localStorage quota exceeded

When stale:
1. Still display cached data (better than nothing)
2. Fetch fresh data in background
3. Update silently when ready

## Best Practices

### For Users
- **Normal use**: Nothing to worry about - caching is automatic
- **Seeing old data?**: Wait 5 minutes or clear cache
- **Storage full?**: Clear cache to free space

### For Developers
- **Don't clear cache unnecessarily**: It degrades UX
- **Test with cache disabled**: DevTools → Network → Disable cache
- **Monitor localStorage size**: Max 5-10 MB per origin
- **Log cache hits/misses**: Check console for cache operations

## Troubleshooting

### Problem: Data Not Updating
**Solution**: 
1. Check if cache is being used: Look for cache logs in console
2. Wait 5 minutes for automatic refresh
3. Hard refresh: `Ctrl+Shift+R` (clears HTTP cache)
4. Clear localStorage: Run `storageService.clearApiCache()`

### Problem: Page Still Slow on Refresh
**Solution**:
1. Check if localStorage has data: DevTools → Application → Local Storage
2. Verify cache is being read: Look for "Using cached" logs
3. Check browser console for errors
4. Try different browser (cache might be disabled)

### Problem: Storage Quota Exceeded
**Solution**:
1. Clear API cache: `storageService.clearApiCache()`
2. Clear old watch history: `storageService.clearWatchHistory()`
3. Reduce cached categories (currently caches first 5)

## Future Enhancements

Potential improvements:
- [ ] IndexedDB for larger cache (>10 MB)
- [ ] Service Worker for offline support
- [ ] CDN integration for images
- [ ] Smarter cache warming (preload popular content)
- [ ] Cache compression (reduce storage size)
- [ ] Background sync for stale data

## Summary

The caching system provides a **Netflix-like instant loading experience** by:
1. ✅ Storing data in localStorage (survives refresh)
2. ✅ Showing cached data immediately (<100ms)
3. ✅ Refreshing stale data in background
4. ✅ Reducing API load by 90%+
5. ✅ Providing visual feedback (cache badge)

**Result**: Page refreshes feel instant, even with slow API!


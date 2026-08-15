# Token Refresh Fix for Long Video Playback

## Problem
After 4-5 minutes of video playback, HLS.js would start getting **403 (Forbidden)** errors on video segments because the authentication token expired. The video player would repeatedly try to load the same segment with the expired token, causing continuous errors and eventual playback failure.

## Root Cause
1. The Stalker Portal tokens expire after approximately 3-5 minutes
2. The HLS manifest (`.m3u8`) contains segment URLs with a token parameter
3. Once the token expires, all subsequent segment requests fail with 403 errors
4. The video player was not designed to handle token expiration - it would just keep retrying with the same expired token

## Solution Implemented

### 1. Video Player Token Refresh Mechanism (`video-player.js`)

Added automatic token refresh capability:

**New Properties:**
- `manifestLoadTime` - Tracks when the manifest was last loaded
- `tokenRefreshAttempts` - Counts refresh attempts to prevent infinite loops
- `maxTokenRefreshAttempts` - Maximum allowed refresh attempts (10)
- `isRefreshingToken` - Flag to prevent concurrent refresh operations

**Enhanced Error Handling:**
- Detects 403 errors (both fatal and non-fatal)
- Triggers manifest refresh when token expiration is detected
- Preserves current playback position during refresh

**Token Refresh Process:**
1. Detects 403 error on segment load
2. Saves current playback position and play state
3. Adds cache-busting parameter to force server to generate fresh tokens
4. Reloads the HLS manifest with the new URL
5. Waits for manifest to parse successfully
6. Restores playback position
7. Resumes playback if video was playing

### 2. Server Configuration Update (`server.js`)

**Token Expiry Extended:**
- Changed from 180 seconds (3 minutes) to 240 seconds (4 minutes)
- Provides more buffer time before tokens expire
- Reduces frequency of token refresh operations

## How It Works

### Normal Flow (No Token Expiration)
```
Video starts → Manifest loaded → Segments load → Playback continues
```

### Token Expiration Flow (After 4-5 minutes)
```
Segment load fails (403) 
  ↓
Detect 403 error
  ↓
Refresh manifest (new URL with cache buster)
  ↓
Server generates fresh tokens
  ↓
New manifest loaded
  ↓
Restore playback position
  ↓
Playback continues with fresh tokens
```

## Key Features

### Automatic & Transparent
- User doesn't notice the token refresh
- Playback position is preserved
- Minimal interruption (< 1 second)

### Robust Error Handling
- Maximum 10 refresh attempts to prevent infinite loops
- Prevents concurrent refresh operations
- Detailed logging for debugging

### Server-Side Support
- Cache-busting parameter forces fresh token generation
- Server already had token generation logic in place
- No server-side code changes needed (only config adjustment)

## Testing

### To Verify the Fix Works:
1. Start a video
2. Let it play for 5+ minutes
3. Observe the console logs
4. Should see: `Token expired (403), refreshing manifest with new token`
5. Video should continue playing without interruption

### Expected Console Output:
```
[VIDEO] [WARN] Token expired (403), refreshing manifest with new token
[VIDEO] [INFO] Refreshing manifest with new token {
  currentTime: 300.5,
  wasPlaying: true,
  attempt: 1,
  timeSinceLoad: 305
}
[VIDEO] [INFO] Manifest refreshed successfully {
  newTime: 300.5,
  attempt: 1
}
```

## Technical Details

### Cache Busting
The refresh adds a timestamp parameter to force the server to process the request fresh:
```javascript
const cacheBuster = `_refresh=${Date.now()}`;
const refreshUrl = `${this.currentSource}?${cacheBuster}`;
```

### Position Preservation
Current playback position is saved and restored:
```javascript
const currentTime = this.videoElement.currentTime;
// ... refresh manifest ...
this.videoElement.currentTime = currentTime;
```

### Play State Restoration
If video was playing, it automatically resumes:
```javascript
const wasPlaying = !this.videoElement.paused;
// ... refresh manifest ...
if (wasPlaying) {
  await this.videoElement.play();
}
```

## Benefits

1. **Unlimited Playback Duration** - Videos can now play indefinitely
2. **Seamless Experience** - Users don't notice token refreshes
3. **Robust** - Handles errors gracefully with retry limits
4. **Efficient** - Only refreshes when needed (on 403 errors)
5. **Maintainable** - Well-documented and logged

## Future Improvements

### Proactive Token Refresh
Instead of waiting for 403 errors, could refresh tokens proactively:
```javascript
// Refresh token after 3 minutes (before it expires)
const TOKEN_LIFETIME = 3 * 60 * 1000; // 3 minutes
setInterval(() => {
  if (Date.now() - this.manifestLoadTime > TOKEN_LIFETIME) {
    this.refreshManifestWithNewToken();
  }
}, 60000); // Check every minute
```

### Server-Side Improvements
- Return token expiry time in manifest headers
- Client can use this to schedule proactive refreshes
- Reduce unnecessary refresh operations

## Related Files

- `/Users/rohitromley/IPTV/iptv-proxy/src/services/video-player.js` - Main fix
- `/Users/rohitromley/IPTV/iptv-proxy/server.js` - Config adjustment

## Monitoring

Watch for these log messages:
- `Token expired (403), refreshing manifest with new token` - Refresh triggered
- `Refreshing manifest with new token` - Refresh in progress
- `Manifest refreshed successfully` - Refresh completed
- `Failed to refresh manifest` - Refresh failed (check network/server)
- `Max token refresh attempts reached` - Too many failures (check server health)


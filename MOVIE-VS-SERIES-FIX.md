# Movie vs Series Detection Fix

## Problem
The frontend was throwing 400 Bad Request errors when clicking on standalone movies because it tried to load seasons for every VOD item. The server correctly returns a 400 error with the message "This is not a series", but the frontend wasn't reading the actual error message from the response body.

## Root Cause
1. The API service (`src/services/api.js`) was throwing a generic error (`HTTP 400: Bad Request`) without reading the response body
2. The error handling in `main.js` was checking for "not a series" in the error message, but it never received that message
3. This caused the fallback logic (play movie directly) to never trigger

## Solution
### 1. Added Error Message Extraction (`src/services/api.js`)
- Created a new helper method `getErrorMessage()` that extracts the actual error message from the response body
- Updated `fetchSeasons()` and `fetchEpisodes()` to use this helper
- Now the error message "This is not a series" is properly captured and thrown
- Changed logging: "This is not a series" is logged at DEBUG level, not ERROR (since it's expected behavior)

### 2. Improved Error Handling (`src/main.js`)
- Enhanced `handleVodItemClick()` to check for both "not a series" and "This is not a series"
- Added try/catch around the movie playback fallback to handle any playback errors
- Suppressed error logging for "This is not a series" since it's expected behavior for movies
- Improved logging for better debugging

### 3. Cleaned Up Logging (`src/state/vod.js`)
- Updated `loadSeasons()` to log "This is not a series" at DEBUG level instead of ERROR
- This reduces console noise since this is expected behavior when clicking on movies

## How It Works Now
1. User clicks on a VOD item
2. Frontend tries to load seasons
3. If server returns 400 with "This is not a series":
   - The actual error message is extracted from the response body
   - Frontend catches the error and recognizes it's a movie
   - Movie plays directly without showing an error
4. If it's actually a series:
   - Seasons load normally
   - User selects season → episodes load → user plays episode

## Testing
To verify the fix works:
1. Click on a standalone movie (e.g., "Springsteen: Deliver Me from Nowhere")
   - Should play directly without errors
   - No red ERROR logs in console
2. Click on a TV series
   - Should show seasons list
3. Check browser console logs
   - Should see "Item is a movie, playing directly" at DEBUG level for movies
   - Should see "Item is not a series" at DEBUG level (not ERROR)
   - Movies should play smoothly without any error messages to the user
   - The 400 request is still made (visible in Network tab) but not logged as an error

## Files Changed
- `src/services/api.js`: Added `getErrorMessage()` helper, updated `fetchSeasons()` and `fetchEpisodes()`, changed logging level for expected errors
- `src/state/vod.js`: Updated `loadSeasons()` to log expected errors at DEBUG level
- `src/main.js`: Improved error handling in `handleVodItemClick()` and `loadSeriesSeasons()`, suppressed error logging for expected cases

## Related
This is NOT a token expiry issue. Token expiry would show:
- 401 Unauthorized or 403 Forbidden errors
- Authentication failures
- Errors across ALL endpoints, not just seasons

This was specifically a movie/series detection issue where the frontend wasn't properly reading the server's error messages.


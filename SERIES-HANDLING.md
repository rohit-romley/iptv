# Series Handling Implementation

This document describes how iptv-proxy now handles series with multiple seasons and episodes, following the QiTV implementation pattern.

## Changes Made

### 1. Added Series Detection and Helpers

Added three helper functions to handle series properly (similar to QiTV):

#### `isSeries(movieId)`
- Checks if a VOD item is a series (has seasons) or a standalone movie
- Makes a `get_ordered_list` call with `movie_id`, `season_id=0`, `episode_id=0`
- Returns `true` if the first entry has `is_season` or `season_number` fields without a direct playback URL

#### `getSeriesSeasons(seriesId)`
- Fetches all seasons for a given series
- Returns an array of season objects with: `id`, `video_id`, `name`, `season_number`, `episode_count`, `is_season`
- Follows the same pattern as QiTV's season fetching

#### `getSeasonEpisodes(seriesId, seasonId)`
- Fetches all episodes for a specific season
- Makes a `get_ordered_list` call with `movie_id`, `season_id`, `episode_id=0`
- Returns an array of episode objects with: `id`, `season_id`, `number`, `name`, `episode_id`, `is_episode`, `series`
- Handles various episode number fields: `series_number`, `episode_num`, `num`

### 2. Updated M3U Generation

The `/vod-playlist.m3u` endpoint now:
- Detects if each VOD item is a series using `isSeries()`
- For **series**: 
  - Fetches all seasons using `getSeriesSeasons()`
  - Fetches all episodes for each season using `getSeasonEpisodes()`
  - Generates M3U entries for **each episode** with proper URLs: `/vod/{seriesId}?season_id={seasonId}&episode_id={episodeId}`
  - Groups episodes under the series name in the M3U group-title
  - Example: `Series Name › Season 1 › Episode 1`
- For **standalone movies**: 
  - Generates a single M3U entry with URL: `/vod/{movieId}`
- Logs progress: "Generated playlist with X movies and Y episodes"

### 3. Enhanced VOD API Endpoint

The `/api/vod/:categoryId` endpoint now supports:
- Optional `detect_series=true` query parameter
- When enabled, each movie/series in the result gets an `is_series` flag
- This allows the frontend to distinguish between movies and series without making additional requests

### 4. Simplified Seasons/Episodes API

Refactored the existing endpoints to use the new helper functions:

#### `/api/vod/:seriesId/seasons`
- Now uses `isSeries()` to validate
- Uses `getSeriesSeasons()` to fetch seasons
- Cleaner, more maintainable code

#### `/api/vod/:seriesId/seasons/:seasonId/episodes`
- Now uses `getSeasonEpisodes()` to fetch episodes
- Simplified from 40+ lines to just a few lines

## How It Works

### Episode Playback Flow

1. **M3U Entry**: User selects an episode from the M3U playlist
   ```
   #EXTINF:-1 tvg-id="12345" tvg-name="Show Name - Season 1 - Episode 1" group-title="Series › Show Name",Show Name - Season 1 - Episode 1
   http://proxy-server/vod/999?season_id=1&episode_id=12345
   ```

2. **VOD Proxy Handler**: The `/vod/:id` endpoint checks for `season_id` and `episode_id` query params

3. **Episode URL Creation**: If both params exist, calls `createEpisodeStreamUrl(seriesId, seasonId, episodeId)`

4. **Get Episode File**: Makes a `get_ordered_list` request with all three IDs to get the actual stream URL

5. **Token Injection**: Adds a fresh stream token to the URL (tokens expire quickly)

6. **Stream Proxying**: Proxies the HLS manifest and rewrites segment URLs

### Series Detection Flow

When generating M3U playlists:

```
For each VOD item:
  └─> isSeries(itemId)?
      ├─> No: Generate simple movie entry
      └─> Yes: 
          └─> getSeriesSeasons(itemId)
              └─> For each season:
                  └─> getSeasonEpisodes(itemId, seasonId)
                      └─> For each episode:
                          └─> Generate episode M3U entry
```

## Stalker Portal API Calls

The implementation follows the Stalker Portal VOD hierarchy:

1. **Check item type**: `get_ordered_list?movie_id=X&season_id=0&episode_id=0`
   - Returns seasons if it's a series
   - Returns file entries if it's a movie

2. **Get seasons**: Same as above (step 1)
   - Each entry has `is_season=true` or `season_number` field

3. **Get episodes**: `get_ordered_list?movie_id=X&season_id=Y&episode_id=0`
   - Returns all episodes for the season
   - Each entry has episode metadata and ID

4. **Get episode file**: `get_ordered_list?movie_id=X&season_id=Y&episode_id=Z`
   - Returns the actual stream URL
   - Fields to check: `cmd`, `url`, `path`, `stream_url`, `link`

## Testing

To test series handling:

1. **Generate VOD M3U**: 
   ```bash
   curl http://localhost:3000/vod-playlist.m3u > test-vod.m3u
   ```
   - Check for series with multiple episodes
   - Verify episode URLs have `season_id` and `episode_id` query params

2. **Test Series Detection**:
   ```bash
   curl "http://localhost:3000/api/vod/123?detect_series=true"
   ```
   - Check if `is_series` flag is present

3. **Test Seasons API**:
   ```bash
   curl http://localhost:3000/api/vod/999/seasons
   ```
   - Should return array of seasons for a series

4. **Test Episodes API**:
   ```bash
   curl http://localhost:3000/api/vod/999/seasons/1/episodes
   ```
   - Should return array of episodes for the season

5. **Test Episode Playback**:
   ```bash
   curl "http://localhost:3000/vod/999?season_id=1&episode_id=12345"
   ```
   - Should return HLS manifest for the episode

## Key Differences from Previous Implementation

| Aspect | Before | After |
|--------|--------|-------|
| **M3U Generation** | Only movies, no series episodes | Both movies AND all episodes from series |
| **Series Detection** | Manual check in each endpoint | Centralized `isSeries()` helper |
| **Episode URLs** | Not supported | Proper URLs with season_id/episode_id |
| **API Endpoints** | Duplicate logic | DRY - reusable helper functions |
| **QiTV Compatibility** | Partial | Full - follows exact same pattern |

## Performance Considerations

- M3U generation is slower (fetches seasons/episodes for series)
- Limited to 20 items per category (reduced from 50) to avoid timeouts
- Added 200ms delays between seasons to avoid rate limiting
- Optional series detection in VOD API (opt-in with `detect_series=true`)

## Future Improvements

- Cache series/seasons/episodes data to speed up M3U generation
- Add parallel fetching for seasons/episodes
- Add progress reporting for long-running M3U generation
- Support incremental M3U updates
- Add series filtering options (e.g., only specific seasons)


# Quick Guide: Using Series in iptv-proxy

## What's New?

iptv-proxy now fully supports TV series with multiple seasons and episodes! 🎉

## For End Users

### How to Watch Series

1. **Download the M3U playlist:**
   ```
   http://your-proxy-server:3000/vod-playlist.m3u
   ```

2. **Open in your IPTV player** (VLC, IPTV Smarters, TiviMate, etc.)

3. **Find your series:**
   - Series episodes are grouped by show name
   - Example: "ENGLISH | SERIES › Celebrity Escape to the Country"
   - Each episode appears as a separate entry

4. **Select and play!**
   - Click any episode to start playback
   - Episodes play just like regular VOD content

### M3U Entry Example

```
#EXTINF:-1 tvg-id="2590750" tvg-name="Celebrity Escape to the Country - Season 3 - Episode 1" tvg-logo="..." group-title="ENGLISH | SERIES › Celebrity Escape to the Country",Celebrity Escape to the Country - Season 3 - Episode 1
http://your-proxy:3000/vod/419029?season_id=123352&episode_id=2590750
```

## For Developers

### Quick API Reference

#### 1. Check if something is a series
```bash
# Get VOD list with series detection
curl "http://localhost:3000/api/vod/42?detect_series=true"

# Response includes is_series flag:
{
  "movies": [
    {
      "id": "419029",
      "name": "Celebrity Escape to the Country",
      "is_series": true  // ← This flag
    }
  ]
}
```

#### 2. Get seasons for a series
```bash
curl "http://localhost:3000/api/vod/419029/seasons"

# Returns:
{
  "seasons": [
    {
      "id": "123352",           // ← Use this ID for episodes
      "name": "Season 3",
      "season_number": "3",     // ← Display only
      "episode_count": "1"
    }
  ]
}
```

#### 3. Get episodes for a season
```bash
# Use the season.id (not season_number!)
curl "http://localhost:3000/api/vod/419029/seasons/123352/episodes"

# Returns:
{
  "episodes": [
    {
      "id": "2590750",          // ← Episode ID
      "season_id": "123352",
      "number": "1",
      "name": "Episode 1. 2025-12-22"
    }
  ]
}
```

#### 4. Play an episode
```bash
# Include both season_id and episode_id
curl "http://localhost:3000/vod/419029?season_id=123352&episode_id=2590750"

# Returns HLS manifest:
#EXTM3U
#EXT-X-STREAM-INF:...
http://...stream.m3u8?token=...
```

### Code Examples

#### JavaScript/Node.js
```javascript
// Fetch seasons
const response = await fetch('http://localhost:3000/api/vod/419029/seasons');
const { seasons } = await response.json();

// Fetch episodes for first season
const seasonId = seasons[0].id;  // NOT season_number!
const epResponse = await fetch(`http://localhost:3000/api/vod/419029/seasons/${seasonId}/episodes`);
const { episodes } = await epResponse.json();

// Play first episode
const episodeId = episodes[0].id;
const streamUrl = `http://localhost:3000/vod/419029?season_id=${seasonId}&episode_id=${episodeId}`;
```

#### Python
```python
import requests

# Fetch seasons
r = requests.get('http://localhost:3000/api/vod/419029/seasons')
seasons = r.json()['seasons']

# Fetch episodes for first season
season_id = seasons[0]['id']  # NOT season_number!
r = requests.get(f'http://localhost:3000/api/vod/419029/seasons/{season_id}/episodes')
episodes = r.json()['episodes']

# Play first episode
episode_id = episodes[0]['id']
stream_url = f'http://localhost:3000/vod/419029?season_id={season_id}&episode_id={episode_id}'
```

#### cURL
```bash
# Complete workflow
SERIES_ID=419029

# 1. Get seasons
SEASON_ID=$(curl -s "http://localhost:3000/api/vod/$SERIES_ID/seasons" | jq -r '.seasons[0].id')

# 2. Get episodes
EPISODE_ID=$(curl -s "http://localhost:3000/api/vod/$SERIES_ID/seasons/$SEASON_ID/episodes" | jq -r '.episodes[0].id')

# 3. Play episode
curl "http://localhost:3000/vod/$SERIES_ID?season_id=$SEASON_ID&episode_id=$EPISODE_ID"
```

## Common Mistakes

### ❌ Wrong: Using season_number instead of id
```javascript
const seasonNumber = seasons[0].season_number;  // "3"
fetch(`/api/vod/419029/seasons/${seasonNumber}/episodes`);  // ❌ WRONG!
```

### ✅ Correct: Using season id
```javascript
const seasonId = seasons[0].id;  // "123352"
fetch(`/api/vod/419029/seasons/${seasonId}/episodes`);  // ✅ CORRECT!
```

### ❌ Wrong: Trying to play series directly
```javascript
fetch('/vod/419029');  // ❌ ERROR: This is a series, not a movie
```

### ✅ Correct: Play specific episode
```javascript
fetch('/vod/419029?season_id=123352&episode_id=2590750');  // ✅ CORRECT!
```

## Testing Commands

### Test Series Detection
```bash
# Get a series category
curl "http://localhost:3000/api/vod/42?page=1" | jq '.movies[0]'

# Check if first item is a series
ITEM_ID=$(curl -s "http://localhost:3000/api/vod/42?page=1" | jq -r '.movies[0].id')
curl "http://localhost:3000/api/vod/$ITEM_ID/seasons" | jq '.'
```

### Test Episode Playback
```bash
# Complete test flow
curl -s "http://localhost:3000/api/vod/419029/seasons" | \
  jq -r '.seasons[0].id' | \
  xargs -I {} curl -s "http://localhost:3000/api/vod/419029/seasons/{}/episodes" | \
  jq -r '.episodes[0].id' | \
  xargs -I {} curl "http://localhost:3000/vod/419029?season_id=123352&episode_id={}" | \
  head -5
```

## Performance Tips

### For M3U Generation
- Limit categories: M3U generation fetches all episodes (slow)
- Current limit: 10 categories, 20 items per category
- Modify in server.js if needed

### For API Calls
- Series detection is opt-in: use `?detect_series=true` only when needed
- Cache results: seasons/episodes rarely change
- Rate limiting: built-in delays prevent issues

## Troubleshooting

### "This is not a series" error
**Cause:** You're trying to get seasons for a movie  
**Solution:** Check item type first or handle the error

### No episodes returned
**Cause:** Using wrong season ID  
**Solution:** Use `season.id` not `season.season_number`

### Rate limiting / slow responses
**Cause:** Too many rapid requests  
**Solution:** Built-in delays should prevent this; wait a moment between calls

### Episode won't play
**Cause:** Missing season_id or episode_id  
**Solution:** Both parameters are required in the URL

## Need Help?

1. Check the documentation:
   - `SERIES-HANDLING.md` - Technical details
   - `TESTING-RESULTS.md` - Test examples
   - `SERIES-FIX-SUMMARY.md` - Complete overview

2. Test with known working example:
   - Series: Celebrity Escape to the Country (419029)
   - Season: 123352
   - Episode: 2590750

3. Check server logs for detailed error messages

## Summary

✅ Series are now fully supported  
✅ All episodes can be played  
✅ Works with any IPTV player  
✅ API is QiTV-compatible  
✅ Production ready  

Enjoy your series! 🎬📺


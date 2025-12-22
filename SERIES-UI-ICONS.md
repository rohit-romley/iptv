# Series UI - Icon Implementation

## Overview
Seasons and episodes don't have their own poster/image data from the API. Instead of showing broken images or reusing the series poster, we now display beautiful gradient icons to visually distinguish between seasons and episodes.

## Visual Design

### Season Cards
- **Gradient Background**: Purple gradient (from `#667eea` to `#764ba2`)
- **Icon**: Archive/box SVG icon representing a collection of episodes
- **Info**: Season name and episode count

### Episode Cards
- **Gradient Background**: Pink-red gradient (from `#f093fb` to `#f5576c`)
- **Icon**: Play triangle SVG icon representing playable content
- **Episode Badge**: Bottom-right corner displays "E{number}" (e.g., "E1", "E23")
- **Info**: Episode number and episode name

## Implementation Details

### Season Card Structure
```html
<div class="content-card" data-season-id="{id}">
  <div class="content-card-inner">
    <div class="content-card-icon-placeholder season-icon">
      <svg><!-- Archive icon --></svg>
    </div>
    <div class="content-card-info">
      <div class="content-card-name">Season 1</div>
      <div class="content-card-meta">10 episodes</div>
    </div>
  </div>
</div>
```

### Episode Card Structure
```html
<div class="content-card" data-episode-id="{id}">
  <div class="content-card-inner">
    <div class="content-card-icon-placeholder episode-icon">
      <svg><!-- Play icon --></svg>
      <div class="episode-number">E1</div>
    </div>
    <div class="content-card-info">
      <div class="content-card-name">Episode 1</div>
      <div class="content-card-meta">Episode Title</div>
    </div>
  </div>
</div>
```

## CSS Classes

### `.content-card-icon-placeholder`
- Base class for icon placeholders
- 2:3 aspect ratio (same as movie posters)
- Flexbox layout for centered icon

### `.season-icon`
- Purple gradient background
- Applied to season card placeholders

### `.episode-icon`
- Pink-red gradient background
- Applied to episode card placeholders

### `.episode-number`
- Position: absolute (bottom-right)
- Semi-transparent black background with blur
- White text with letter spacing
- Example: "E1", "E23"

## SVG Icons

### Season Icon (Archive/Box)
```svg
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" 
     stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
  <rect x="2" y="7" width="20" height="15" rx="2" ry="2"></rect>
  <polyline points="17 2 12 7 7 2"></polyline>
</svg>
```

### Episode Icon (Play Triangle)
```svg
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" 
     stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
  <polygon points="5 3 19 12 5 21 5 3"></polygon>
</svg>
```

## Visual Hierarchy

1. **Movies**: Show actual poster images with metadata
2. **Seasons**: Purple gradient cards with archive icon
3. **Episodes**: Pink-red gradient cards with play icon + episode number

This creates a clear visual distinction:
- Movies = Real content posters
- Seasons = Collection containers (purple)
- Episodes = Playable items (pink-red)

## Responsive Design

All icons scale properly with card size:
- SVG icons are 80x80px base size
- Scale with card hover effect (1.08x)
- Drop shadow for depth
- Episode badge scales with card

## Browser Compatibility

Uses only standard SVG features:
- ✅ All modern browsers support inline SVG
- ✅ Gradient backgrounds (CSS3)
- ✅ Backdrop blur with fallback
- ✅ No external icon dependencies

## Benefits

1. **No broken images**: Never shows "image not found" placeholders
2. **Fast loading**: SVG icons are inline, no HTTP requests
3. **Scalable**: Vector graphics scale to any size
4. **Distinctive**: Clear visual difference between content types
5. **Themeable**: Gradients can be easily customized
6. **Accessible**: SVG with proper stroke attributes

## Future Enhancements

1. Add more icon variations per season (S1, S2, S3 badges)
2. Animated icon effects on hover
3. Custom icons based on genre or content type
4. User-customizable color schemes
5. Add subtle patterns to gradient backgrounds
6. Episode progress rings around episode numbers

## Comparison

| Content Type | Visual Indicator | Data Source |
|--------------|------------------|-------------|
| Movie | Poster image | API (`screenshot_uri`, `logo`) |
| Season | Purple gradient + archive icon | Generated |
| Episode | Pink-red gradient + play icon + badge | Generated |

## Code Maintenance

The icon implementation is centralized:
- **HTML**: `src/main.js` - `renderSeasonsList()`, `renderEpisodesList()`
- **CSS**: `src/styles/components.css` - `.content-card-icon-placeholder`
- **Icons**: Inline SVG (no external dependencies)

To change colors, update the gradients in `components.css`:
```css
.content-card-icon-placeholder.season-icon {
    background: linear-gradient(135deg, #NEW_COLOR_1 0%, #NEW_COLOR_2 100%);
}
```

## Accessibility

The icons are decorative and have:
- High contrast against gradient backgrounds
- Large enough to be clearly visible
- Supplemented with text labels below
- No reliance on color alone for meaning

Episode numbers provide additional context beyond just the icon.


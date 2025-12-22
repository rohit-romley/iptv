# Visual Guide - Series UI

## Content Type Visual Indicators

### 🎬 Movies
```
┌─────────────┐
│             │
│   [POSTER]  │
│   [IMAGE]   │
│             │
│             │
├─────────────┤
│ Movie Title │
│ 2024 • 2h   │
└─────────────┘
```
- Real poster images from API
- Shows movie metadata below

---

### 📦 Seasons
```
┌─────────────┐
│  ╔═══════╗  │
│  ║   📦  ║  │
│  ║ PURPLE║  │
│  ║   🗃️  ║  │
│  ╚═══════╝  │
├─────────────┤
│  Season 1   │
│ 10 episodes │
└─────────────┘
```
- **Purple gradient** background
- **Archive/box icon** (SVG)
- Episode count displayed
- Color: `#667eea → #764ba2`

---

### ▶️ Episodes  
```
┌─────────────┐
│  ╔═══════╗  │
│  ║  PINK ║  │
│  ║   ▶️  ║  │
│  ║      E1║  │
│  ╚═══════╝  │
├─────────────┤
│  Episode 1  │
│ Pilot       │
└─────────────┘
```
- **Pink-red gradient** background
- **Play triangle icon** (SVG)
- **Episode badge** (E1, E2, etc.) in bottom-right
- Episode name displayed
- Color: `#f093fb → #f5576c`

---

## Navigation Flow Visual

```
┌──────────────────────────────────────────────────────┐
│  MOVIES GRID (Category: ENGLISH | SERIES)            │
├──────────────────────────────────────────────────────┤
│  [Movie 1]  [Movie 2]  [SERIES 1]  [Movie 3]        │
│  [Poster]   [Poster]   [Poster]    [Poster]         │
│                           ↓ Click                     │
└──────────────────────────────────────────────────────┘
                            │
                            ▼
┌──────────────────────────────────────────────────────┐
│  ← Back to Movies                                     │
│  SERIES 1 - SEASONS                                   │
├──────────────────────────────────────────────────────┤
│  [Season 1]  [Season 2]  [Season 3]                  │
│  [Purple  ]  [Purple  ]  [Purple  ]                  │
│  [ 📦 10 ]   [ 📦 12 ]   [ 📦 8  ]                   │
│                ↓ Click                                │
└──────────────────────────────────────────────────────┘
                            │
                            ▼
┌──────────────────────────────────────────────────────┐
│  ← Back to Seasons                                    │
│  SERIES 1 - Season 2                                  │
├──────────────────────────────────────────────────────┤
│  [Episode 1] [Episode 2] [Episode 3] [Episode 4]     │
│  [Pink   E1] [Pink   E2] [Pink   E3] [Pink   E4]     │
│  [  ▶️    ]  [  ▶️    ]  [  ▶️    ]  [  ▶️    ]      │
│                ↓ Click                                │
└──────────────────────────────────────────────────────┘
                            │
                            ▼
                    [VIDEO PLAYER]
                   Episode plays
```

## Color Palette

### Season Cards
```
Top:    #667eea (Bright Purple Blue)
        ↓ Gradient 135°
Bottom: #764ba2 (Deep Purple)
Icon:   White with opacity 0.9
Text:   White
```

### Episode Cards
```
Top:    #f093fb (Bright Pink)
        ↓ Gradient 135°
Bottom: #f5576c (Coral Red)
Icon:   White with opacity 0.9
Badge:  Black background (0.7 opacity) + White text
Text:   White
```

## Hover Effects

### All Cards
```
Normal State:
- Scale: 1.0
- Shadow: 0 4px 8px rgba(0, 0, 0, 0.3)

Hover State:
- Scale: 1.08
- Shadow: 0 16px 48px rgba(0, 0, 0, 0.7)
- z-index: 100
- Transition: 0.3s ease
```

## Icon Specifications

### Season Icon (Archive/Box)
- **Size**: 80x80px
- **Stroke Width**: 2px
- **Style**: Outline/stroke only
- **Color**: White (rgba(255, 255, 255, 0.9))
- **Effect**: Drop shadow

### Episode Icon (Play Triangle)  
- **Size**: 80x80px
- **Stroke Width**: 2px
- **Style**: Outline/stroke only
- **Color**: White (rgba(255, 255, 255, 0.9))
- **Effect**: Drop shadow

### Episode Badge
- **Position**: Bottom-right, 1rem from edges
- **Background**: Black (rgba(0, 0, 0, 0.7))
- **Text**: White, 0.875rem, bold
- **Padding**: 0.25rem × 0.75rem
- **Border Radius**: 4px
- **Effect**: Backdrop blur (10px)

## Responsive Behavior

### Mobile (< 768px)
- Cards stack vertically
- Maintain aspect ratio (2:3)
- Icons scale proportionally
- Touch-friendly tap targets

### Tablet (768px - 1024px)
- 2-3 cards per row
- Same visual styling
- Hover effects still active

### Desktop (> 1024px)
- 4-6 cards per row
- Full hover effects
- Smooth animations

## Accessibility

### Visual Indicators
- ✅ High contrast icons on gradient backgrounds
- ✅ Text labels supplement icon meaning
- ✅ Episode numbers provide additional context
- ✅ Color is not the only indicator (icons + text)

### Keyboard Navigation
- Cards are focusable
- Enter/Space to activate
- Back buttons accessible via keyboard

### Screen Readers
- Semantic HTML structure
- Proper ARIA labels (could be enhanced)
- Text content describes purpose

## Design Rationale

### Why Gradients?
1. **Visual Distinction**: Clearly different from movie posters
2. **Modern Aesthetic**: Matches Netflix/Disney+ design trends  
3. **No Loading Time**: Instant rendering, no image requests
4. **Scalable**: Vector graphics work at any resolution

### Why These Colors?
1. **Purple (Seasons)**: Represents "collection" or "container"
2. **Pink-Red (Episodes)**: Represents "action" or "playback"
3. **Complementary**: Different enough to not confuse, similar enough to feel cohesive

### Why Icons?
1. **Universal**: Play and archive icons are universally recognized
2. **Lightweight**: Inline SVG, no HTTP requests
3. **Crisp**: Vector graphics scale perfectly
4. **Fast**: No image loading, decoding, or caching needed

## Implementation Stats

- **Bundle Size Impact**: ~1KB (inline SVG)
- **HTTP Requests**: 0 additional
- **Render Performance**: Instant (no image decode)
- **Browser Support**: 100% (standard SVG)
- **Accessibility Score**: High (icons + text labels)

## Future Iterations

### Potential Enhancements
1. **Animated Icons**: Subtle pulse on hover
2. **Season Badges**: S1, S2, S3 overlays
3. **Progress Indicators**: Watched episode tracking
4. **Custom Gradients**: Per-genre color schemes
5. **Texture Overlays**: Subtle patterns on gradients
6. **Episode Thumbnails**: If API adds them later


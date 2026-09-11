/**
 * Live channel tiles — pure helpers for the Netflix-like landscape (16:9)
 * channel card. Most portal channels (≈95%) ship without a logo, so the
 * initials fallback (two bold letters on a deterministic hue) is the common
 * case, not an edge case.
 *
 * Markup contract (styled by src/styles/live.css):
 *
 *   <div class="content-card is-channel[ is-playing]" data-id="…"[ aria-current="true"]>
 *     <div class="content-card-inner channel-tile" style="--channel-hue: 210">
 *       <img class="channel-logo" src="…" alt="" loading="lazy" decoding="async" onerror="this.remove()">  (only with logoUrl)
 *       <div class="channel-initials" aria-hidden="true">CN</div>
 *       <span class="live-pill">LIVE</span>
 *       <span class="channel-number">123</span>                                                        (only with channel.number)
 *       <div class="content-card-info">
 *         <div class="content-card-name">CNN NEWS</div>
 *         <div class="content-card-meta">News · English</div>                                          (only with meta)
 *       </div>
 *     </div>
 *   </div>
 *
 * The logo <img> precedes the initials so `.channel-logo + .channel-initials`
 * hides them while a logo exists; `onerror="this.remove()"` drops a broken
 * logo and the initials become visible again with no JS wiring.
 */

// Whitespace and punctuation split words; letters/digits in any script stay
// (no `\p{…}` escapes — Chrome 56 legacy TVs).
const WORD_SPLIT_RE = /[\s\-_:|/\\.,;()[\]{}&+'"!?*#@~^=<>]+/;

function fallbackEscapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function text(value) {
  if (value == null) return '';
  return String(value).trim();
}

/**
 * 'CNN NEWS' → 'CN', 'BBC WORLD NEWS' → 'BW', '4K Sports' → '4S'.
 * Single-word names use their first two characters ('HBO' → 'HB') so the
 * tile still shows two letters; one-character names yield one; anything
 * without letters or digits yields '?'.
 */
export function channelInitials(name) {
  const words = text(name).split(WORD_SPLIT_RE).filter(Boolean);
  if (words.length === 0) return '?';
  const initials = words.length >= 2
    ? Array.from(words[0])[0] + Array.from(words[1])[0]
    : Array.from(words[0]).slice(0, 2).join('');
  return initials.toUpperCase();
}

/**
 * Deterministic hue (0–359) from the channel name (FNV-1a over UTF-16 code
 * units). Same name → same colour on every device and every render.
 */
export function channelHue(name) {
  const value = text(name);
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    // 32-bit FNV prime multiply without BigInt: (hash * 16777619) mod 2^32.
    hash = (hash + (hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24)) >>> 0;
  }
  return hash % 360;
}

/**
 * Renders one live channel tile. `logoUrl` is the already-proxied image URL
 * (empty/undefined → initials fallback); `meta` is an optional second line
 * such as 'News · English'; `isPlaying` marks the channel currently on air
 * in the player (adds `is-playing` + aria-current).
 */
export function channelTileHtml(channel, { logoUrl = '', escapeHtml = fallbackEscapeHtml, isPlaying = false, meta = '' } = {}) {
  const source = channel || {};
  const name = text(source.name);
  const safeName = escapeHtml(name);
  const safeId = escapeHtml(text(source.id));
  const number = text(source.number);
  const metaText = text(meta);

  const cardClass = isPlaying ? 'content-card is-channel is-playing' : 'content-card is-channel';
  const currentAttr = isPlaying ? ' aria-current="true"' : '';
  const logoHtml = logoUrl
    ? `<img class="channel-logo" src="${escapeHtml(String(logoUrl))}" alt="" loading="lazy" decoding="async" onerror="this.remove()">`
    : '';
  const numberHtml = number ? `<span class="channel-number">${escapeHtml(number)}</span>` : '';
  const metaHtml = metaText ? `<div class="content-card-meta">${escapeHtml(metaText)}</div>` : '';

  return `<div class="${cardClass}" data-id="${safeId}"${currentAttr}>`
    + `<div class="content-card-inner channel-tile" style="--channel-hue: ${channelHue(name)}">`
    + logoHtml
    + `<div class="channel-initials" aria-hidden="true">${escapeHtml(channelInitials(name))}</div>`
    + '<span class="live-pill">LIVE</span>'
    + numberHtml
    + `<div class="content-card-info"><div class="content-card-name">${safeName}</div>${metaHtml}</div>`
    + '</div></div>';
}

export default { channelInitials, channelHue, channelTileHtml };

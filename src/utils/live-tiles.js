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
 * The logo <img> precedes the initials so live.css'
 * `.content-card.is-channel .channel-logo + .channel-initials` hides them
 * while a logo exists; `onerror="this.remove()"` drops a broken logo and the
 * initials become visible again with no JS wiring.
 */

// Whitespace and punctuation split words; letters/digits in any script stay
// (no `\p{…}` escapes — Chrome 56 legacy TVs).
const WORD_SPLIT_RE = /[\s\-_:|/\\.,;()[\]{}&+'"!?*#@~^=<>]+/;

// Attribute values are ALWAYS escaped with this (quotes included), no matter
// which `escapeHtml` the caller injects: the app's DOM-based escaper
// (textContent → innerHTML) leaves `"` alone, which is fine for text nodes
// but lets a portal value close a `data-id="…"` / `src="…"` attribute.
function escapeAttr(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const fallbackEscapeHtml = escapeAttr;

// Anything with a scheme other than http(s). Protocol-relative (`//cdn/…`)
// and path-relative (`/api/image?…`, `logos/x.png`) URLs have no scheme.
const URL_SCHEME_RE = /^([a-z][a-z0-9+.-]*):/i;
// Browsers strip tabs/newlines inside a scheme (`java\nscript:`), so any
// control character anywhere disqualifies the URL outright.
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

/**
 * Returns the logo URL if it may be used as an <img src>, else ''. Only
 * http(s) and relative URLs pass; `data:`, `javascript:`, `blob:`, `file:`
 * and friends are dropped (the image proxy passes `data:` URLs through
 * untouched, so a portal logo field is not trusted here).
 */
function safeLogoUrl(value) {
  if (typeof value !== 'string') return '';
  const url = value.trim();
  if (!url || CONTROL_CHAR_RE.test(url)) return '';
  const scheme = URL_SCHEME_RE.exec(url);
  if (!scheme) return url;
  const name = scheme[1].toLowerCase();
  return name === 'http' || name === 'https' ? url : '';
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
 *
 * Words are uppercased BEFORE slicing and sliced by code point, so
 * expansions like 'ß' → 'SS' and astral characters never push the result
 * past two code points (ZWJ emoji sequences fall back to their first code
 * point — authored channel names carry no emoji).
 */
export function channelInitials(name) {
  const words = text(name).split(WORD_SPLIT_RE).filter(Boolean);
  if (words.length === 0) return '?';
  const first = Array.from(words[0].toUpperCase());
  if (words.length >= 2) {
    const second = Array.from(words[1].toUpperCase());
    return first[0] + second[0];
  }
  return first.slice(0, 2).join('');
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
 * (empty/undefined/non-http(s) → initials fallback); `meta` is an optional
 * second line such as 'News · English'; `isPlaying` marks the channel
 * currently on air in the player (adds `is-playing` + aria-current).
 *
 * `escapeHtml` is used for text nodes only; attribute values go through the
 * local attribute-safe escaper regardless of what the caller passes.
 */
export function channelTileHtml(channel, { logoUrl = '', escapeHtml = fallbackEscapeHtml, isPlaying = false, meta = '' } = {}) {
  const source = channel || {};
  const name = text(source.name);
  const safeName = escapeHtml(name);
  const safeId = escapeAttr(text(source.id));
  const number = text(source.number);
  const metaText = text(meta);
  const hue = channelHue(name);
  const logoSrc = safeLogoUrl(logoUrl);

  const cardClass = isPlaying ? 'content-card is-channel is-playing' : 'content-card is-channel';
  const currentAttr = isPlaying ? ' aria-current="true"' : '';
  const logoHtml = logoSrc
    ? `<img class="channel-logo" src="${escapeAttr(logoSrc)}" alt="" loading="lazy" decoding="async" onerror="this.remove()">`
    : '';
  const numberHtml = number ? `<span class="channel-number">${escapeHtml(number)}</span>` : '';
  const metaHtml = metaText ? `<div class="content-card-meta">${escapeHtml(metaText)}</div>` : '';

  return `<div class="${cardClass}" data-id="${safeId}"${currentAttr}>`
    + `<div class="content-card-inner channel-tile" style="--channel-hue: ${escapeAttr(hue)}">`
    + logoHtml
    + `<div class="channel-initials" aria-hidden="true">${escapeHtml(channelInitials(name))}</div>`
    + '<span class="live-pill">LIVE</span>'
    + numberHtml
    + `<div class="content-card-info"><div class="content-card-name">${safeName}</div>${metaHtml}</div>`
    + '</div></div>';
}

export default { channelInitials, channelHue, channelTileHtml };

/**
 * Display-title parser for portal names.
 *
 * Portal VOD names carry tags the UI should not show verbatim:
 *   "Reacher (Hindi) - HINDI | DUBBED SERIES"  → title "Reacher", language Hindi, category suffix
 *   "RAGEBAIT (English) (4K)"                  → title "RAGEBAIT", language English, quality 4K
 *   "Kill (2024)"                              → title "Kill", year 2024
 *   "Some Movie [Cam]"                         → title "Some Movie", quality CAM
 *
 * Only a *trailing chain* of bracketed tags whose every token is a known
 * language / quality / year is stripped, so "Rocky (Part 2) (Hindi)" keeps
 * "(Part 2)" and "Novak Djokovic: The Wolf in Winter (English)" never collapses
 * to "English". Case of the remaining title is preserved (never Title-Cased).
 */

/** Recognised language tags → canonical label. */
const LANGUAGES = {
  english: 'English',
  eng: 'English',
  hindi: 'Hindi',
  hin: 'Hindi',
  tamil: 'Tamil',
  telugu: 'Telugu',
  punjabi: 'Punjabi',
  malayalam: 'Malayalam',
  kannada: 'Kannada',
  bengali: 'Bengali',
  marathi: 'Marathi',
  gujarati: 'Gujarati',
  urdu: 'Urdu'
};

/** Recognised quality tags → canonical chip label. */
const QUALITIES = {
  '4k': '4K',
  uhd: '4K',
  '2160p': '4K',
  hd: 'HD',
  fhd: 'HD',
  '1080p': 'HD',
  '720p': 'HD',
  cam: 'CAM',
  hdcam: 'CAM',
  hdr: 'HDR'
};

/** Tokens inside a tag that carry no information of their own ("Hindi Dubbed"). */
const FILLER_TOKENS = new Set(['dub', 'dubbed', 'audio', 'version']);

const YEAR_RE = /^(19|20)\d{2}$/;
/** Trailing bracketed tag: "(...)" or "[...]" at the very end; brackets must match ("(Cam]" is not a tag). */
const TRAILING_TAG_RE = /\s*(?:\(([^()\[\]]*)\)|\[([^()\[\]]*)\])\s*$/;
/** Trailing " - ALL CAPS | CATEGORY" tail added by some portal lists. */
const CATEGORY_SUFFIX_RE = /\s+-\s+([^a-z|]*\|[^a-z|]*)$/;
/** Dangling separators left behind after stripping tags. */
const TRAILING_SEPARATOR_RE = /[\s\-–—|/:]+$/;

function emptyResult() {
  return { title: '', language: null, quality: null, year: null, categorySuffix: null };
}

function collapseSpaces(text) {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Classify one bracketed tag. Returns null when any token is unknown (the tag
 * is then part of the title), otherwise the parts it contributed.
 */
function classifyTag(inner) {
  const tokens = inner
    .split(/[\s,/+]+/)
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean);
  if (!tokens.length) return null;
  const found = { language: null, quality: null, year: null };
  let informative = false;
  for (const token of tokens) {
    if (LANGUAGES[token]) {
      found.language = found.language || LANGUAGES[token];
      informative = true;
    } else if (QUALITIES[token]) {
      found.quality = found.quality || QUALITIES[token];
      informative = true;
    } else if (YEAR_RE.test(token)) {
      found.year = found.year || token;
      informative = true;
    } else if (!FILLER_TOKENS.has(token)) {
      return null;
    }
  }
  return informative ? found : null;
}

/**
 * @param {string|number|null|undefined} rawName
 * @returns {{ title: string, language: string|null, quality: string|null, year: string|null, categorySuffix: string|null }}
 */
export function parseDisplayTitle(rawName) {
  const result = emptyResult();
  if (rawName == null) return result;
  const raw = collapseSpaces(String(rawName));
  if (!raw) return result;

  let rest = raw;
  const suffix = CATEGORY_SUFFIX_RE.exec(rest);
  if (suffix && /[A-Z]/.test(suffix[1])) {
    result.categorySuffix = collapseSpaces(suffix[1]);
    rest = rest.slice(0, suffix.index);
  }

  // Peel trailing tags right-to-left; the leftmost (first written) tag wins on conflicts.
  for (;;) {
    const match = TRAILING_TAG_RE.exec(rest);
    if (!match) break;
    const parts = classifyTag(match[1] != null ? match[1] : match[2]);
    if (!parts) break;
    if (parts.language) result.language = parts.language;
    if (parts.quality) result.quality = parts.quality;
    if (parts.year) result.year = parts.year;
    rest = rest.slice(0, match.index);
  }

  const title = collapseSpaces(rest.replace(TRAILING_SEPARATOR_RE, ''));
  result.title = title || raw;
  return result;
}

/**
 * Clean title for an item (`name`, then `title`) or a raw string.
 * @param {object|string|null|undefined} itemOrName
 * @returns {string}
 */
export function displayTitle(itemOrName) {
  if (itemOrName == null) return '';
  if (typeof itemOrName === 'object') {
    const name = itemOrName.name || itemOrName.title || '';
    return parseDisplayTitle(name).title;
  }
  return parseDisplayTitle(itemOrName).title;
}

/**
 * Chips for a parsed title: quality first, then language. Values come from the
 * fixed tables above, so no escaping is needed.
 * @param {ReturnType<typeof parseDisplayTitle>|null|undefined} parsed
 * @param {{ showLanguage?: boolean }} [options]
 * @returns {string} '' when there is nothing to show
 */
export function titleChipsHtml(parsed, { showLanguage = true } = {}) {
  if (!parsed) return '';
  let html = '';
  if (parsed.quality) html += `<span class="title-chip title-chip-quality">${parsed.quality}</span>`;
  if (showLanguage && parsed.language) html += `<span class="title-chip">${parsed.language}</span>`;
  return html;
}

export default { parseDisplayTitle, displayTitle, titleChipsHtml };

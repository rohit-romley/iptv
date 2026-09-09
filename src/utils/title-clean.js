/**
 * Strip portal quality/language tags before OMDb/TMDB lookups.
 * Only removes known suffixes — never extracts a parenthetical as the title
 * (e.g. "Novak Djokovic: The Wolf in Winter (English)" must not become "English").
 */

const LANGUAGE_NAMES = [
  'english', 'spanish', 'french', 'german', 'italian', 'portuguese',
  'hindi', 'russian', 'arabic', 'korean', 'japanese', 'chinese',
  'mandarin', 'cantonese', 'turkish', 'polish', 'dutch', 'swedish',
  'norwegian', 'danish', 'finnish', 'greek', 'hebrew', 'thai',
  'vietnamese', 'indonesian', 'malay', 'ukrainian', 'romanian',
  'hungarian', 'czech', 'slovak', 'latin', 'urdu', 'punjabi',
  'eng', 'spa', 'fre', 'ger', 'ita', 'por', 'rus', 'jpn', 'kor'
];

const QUALITY_TAGS = ['4k', 'uhd', 'hd', 'cam', '1080p', '720p', 'hdr'];

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parenTagPattern(tags) {
  const inner = tags.map(escapeRegExp).join('|');
  return new RegExp(String.raw`\s*[(\[]\s*(?:${inner})\s*[)\]]\s*`, 'gi');
}

const LANGUAGE_ALT = LANGUAGE_NAMES.map(escapeRegExp).join('|');

/**
 * @param {string|null|undefined} title
 * @returns {string}
 */
export function cleanTitleForApi(title) {
  if (title == null) return '';

  let cleaned = String(title);
  // Build regexes per call so the /g lastIndex cannot leak across titles.
  cleaned = cleaned.replace(parenTagPattern(QUALITY_TAGS), ' ');
  cleaned = cleaned.replace(parenTagPattern(LANGUAGE_NAMES), ' ');
  cleaned = cleaned.replace(
    new RegExp(String.raw`\s*[/|–—-]\s*(?:${LANGUAGE_ALT})\s*$`, 'i'),
    ''
  );
  cleaned = cleaned.replace(/\s*[/|]+\s*$/g, '');
  cleaned = cleaned.replace(/\s+/g, ' ').trim();
  return cleaned;
}

/**
 * True for empty, audio-track labels ("English /"), language-only strings,
 * or titles with fewer than 2 letters after cleaning.
 * @param {string|null|undefined} title
 * @returns {boolean}
 */
export function isGarbageRatingTitle(title) {
  if (title == null) return true;

  const raw = String(title).trim();
  if (!raw) return true;

  const cleaned = cleanTitleForApi(raw);
  if (!cleaned) return true;

  const letterCount = (cleaned.match(/[A-Za-z]/g) || []).length;
  if (letterCount < 2) return true;

  const parts = cleaned
    .split(/\s*[/|]\s*/)
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);

  return parts.length > 0 && parts.every((part) => LANGUAGE_NAMES.includes(part));
}

export default { cleanTitleForApi, isGarbageRatingTitle };

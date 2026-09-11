/**
 * Browse-tab and row-title helpers for the VOD catalog.
 * Portal category titles look like "ENGLISH | SERIES", "ADULT | GENERAL", or "ENGLISH | CAM".
 */

/**
 * Adult category markers: "adult" / "adults", "adults only", "18+" / "(18+)", "xxx",
 * "porn" / "porno" / "pornography", "erotic*". Word boundaries on both sides so
 * "2018", "Adultery", "Pornichet", "XXXTentacion" do not match.
 * Mirror any change in the CJS twin `services/catalog-lang.js`.
 */
const ADULT_RE = /\b(?:adults?|xxx\b|porn(?:o|ography)?|erotic\w*|18\+)(?!\w)/i;
const CAM_RE = /\bcam\b/i;
const SERIES_RE = /\b(series|web\s*series|anime|drama|tv\b|standup|stand-up|documentary|kids\s+series|rhymes|learning)\b/i;
const MOVIE_RE = /\b(movie|movies|cinema|telefilm|cam)\b/i;
const SPECIAL_HOME_ROW_IDS = [
  'continue-watching',
  'my-list',
  'most-watched',
  'for-you-en',
  'for-you-hi',
  'trending-now',
  'seasons',
  'episodes'
];

function isSpecialHomeRowId(groupId) {
  const sid = String(groupId || '');
  if (SPECIAL_HOME_ROW_IDS.includes(sid)) return true;
  return sid.startsWith('because-watched-');
}

export function classifyVodCategory(title) {
  const text = String(title || '');
  if (ADULT_RE.test(text)) return 'adult';
  if (SERIES_RE.test(text) && !MOVIE_RE.test(text)) return 'series';
  if (MOVIE_RE.test(text)) return 'movie';
  if (SERIES_RE.test(text)) return 'series';
  return 'other';
}

export function isAdultCategory(title) {
  return classifyVodCategory(title) === 'adult';
}

export function isAdultVodItem(item, categories = []) {
  if (!item) return false;
  const censored = item.censored;
  if (censored === 1 || censored === '1' || censored === true) return true;
  if (isAdultCategory(item.category_name)) return true;
  const match = (categories || []).find((category) => String(category.id) === String(item.category_id));
  return !!(match && isAdultCategory(match.title));
}

/** Category title is a CAM row (e.g. "ENGLISH | CAM"). */
export function isCamCategory(title) {
  return CAM_RE.test(String(title || ''));
}

/**
 * Cam quality tag on a display title: (Cam), [Cam], " Cam)", " | Cam", standalone cam.
 * Does not match camera / cameo / cambridge.
 */
export function titleHasCamQualityTag(title) {
  return CAM_RE.test(String(title || ''));
}

export function isCamVodItem(item, categories = []) {
  if (!item) return false;
  if (
    titleHasCamQualityTag(item.name)
    || titleHasCamQualityTag(item.title)
    || titleHasCamQualityTag(item.raw_name)
  ) {
    return true;
  }
  if (isCamCategory(item.category_name) || isCamCategory(item.category_title)) return true;
  const match = (categories || []).find((category) => String(category.id) === String(item.category_id));
  return !!(match && isCamCategory(match.title));
}

export function shouldShowVodSeeAll(groupId) {
  if (groupId == null || groupId === '') return false;
  return !isSpecialHomeRowId(groupId);
}

/** Tokens kept upper-case when Title-Casing a portal category name. */
const TITLE_ACRONYMS = new Set([
  '4K', 'UHD', 'FHD', 'HD', 'SD', 'TV', 'MTV', 'DD', 'CAM', 'USA', 'UK', 'NCIS',
  'HBO', 'BBC', 'CNN', 'ESPN', 'WWE', 'UFC', 'NBA', 'NFL', 'IPL', 'DVD', 'VOD', '3D'
]);
/** Short roman numerals (II, III, IV, ..., XII) - single "I" is handled by plain Title Case. */
const ROMAN_NUMERAL_RE = /^X{0,3}(?:IX|IV|V?I{0,3})$/;
/** Leading / trailing punctuation around a word, e.g. "(18+)" or "kids," */
const TOKEN_EDGE_RE = /^([(\["']*)(.*?)([)\]"',:;!?.]*)$/;
/** Ordinal digit tokens: 1ST, 2ND, 3RD, 4TH -> 1st, 2nd, 3rd, 4th */
const ORDINAL_RE = /^\d+(?:st|nd|rd|th)$/i;
/** Dotted initialisms stay upper-case: S.W.A.T, U.S.A */
const INITIALISM_RE = /^[a-z](?:\.[a-z])+$/i;

function capitalize(part) {
  return part ? part.charAt(0).toUpperCase() + part.slice(1).toLowerCase() : part;
}

function titleCaseWord(word) {
  if (!word) return word;
  const upper = word.toUpperCase();
  if (TITLE_ACRONYMS.has(upper)) return upper;
  if (INITIALISM_RE.test(word)) return upper;
  if (ORDINAL_RE.test(word)) return word.toLowerCase();
  if (/\d/.test(word)) return upper;
  if (word.length >= 2 && ROMAN_NUMERAL_RE.test(upper)) return upper;
  if (!/[a-z]/i.test(word)) return word;
  return word
    .split('/')
    .map((segment) => segment.split('-').map(capitalize).join('-'))
    .join('/');
}

/**
 * Title-Case an ALL CAPS portal category name while preserving acronyms / tokens
 * such as 4K, UHD, HD, TV, MTV, DD, CAM, USA, UK, NCIS, "&", "(18+)" and roman
 * numerals. "LATEST MOVIES 4K UHD" -> "Latest Movies 4K UHD"; "ZEE TV" -> "Zee TV".
 * Input that already contains lowercase letters ("Because you watched The Boys",
 * "iZombie") is human-cased and is returned unchanged, so the function is
 * idempotent on its own output.
 */
export function titleCaseCategory(text) {
  const raw = String(text || '').trim();
  if (!raw) return '';
  if (raw !== raw.toUpperCase()) return raw;
  return raw
    .split(/\s+/)
    .map((token) => {
      const match = TOKEN_EDGE_RE.exec(token);
      if (!match) return titleCaseWord(token);
      const [, lead, core, trail] = match;
      return `${lead}${titleCaseWord(core)}${trail}`;
    })
    .join(' ');
}

/**
 * Row title for a portal category: Title-Case name, " · ", Title-Case language.
 * "ENGLISH | LATEST MOVIES 4K UHD" -> "Latest Movies 4K UHD · English".
 * Titles without "|" are Title-Cased with no suffix.
 */
export function formatCategoryRowTitle(title) {
  const raw = String(title || '').trim();
  if (!raw) return '';
  const parts = raw.split('|').map((part) => part.trim()).filter(Boolean);
  if (parts.length >= 2) {
    const [language, ...rest] = parts;
    return [...rest, language].map(titleCaseCategory).join(' · ');
  }
  return titleCaseCategory(raw);
}

const HOME_ROW_LIMIT = 8;

/** Language prefix before "|" (lower-cased), or "" when the title has no prefix. */
function categoryLanguage(title) {
  const raw = String(title || '');
  const idx = raw.indexOf('|');
  if (idx === -1) return '';
  return raw.slice(0, idx).trim().toLowerCase();
}

/**
 * Home rows: alternate English / Hindi (each side in portal order), then any other
 * language in portal order if fewer than `limit` rows were produced.
 */
export function interleaveHomeCategories(categories, limit = HOME_ROW_LIMIT) {
  const english = [];
  const hindi = [];
  const other = [];
  for (const category of categories || []) {
    const lang = categoryLanguage(category && category.title);
    if (lang === 'english') english.push(category);
    else if (lang === 'hindi') hindi.push(category);
    else other.push(category);
  }

  const out = [];
  let en = 0;
  let hi = 0;
  while (out.length < limit && (en < english.length || hi < hindi.length)) {
    if (en < english.length) out.push(english[en++]);
    if (out.length < limit && hi < hindi.length) out.push(hindi[hi++]);
  }
  for (const category of other) {
    if (out.length >= limit) break;
    out.push(category);
  }
  return out;
}

export function filterCategoriesForTab(categories, tab) {
  const list = (categories || []).filter((category) => category && String(category.id) !== '*');
  const browsable = list.filter((category) => (
    !isAdultCategory(category.title) && !isCamCategory(category.title)
  ));

  if (tab === 'series') {
    return browsable.filter((category) => classifyVodCategory(category.title) === 'series');
  }
  if (tab === 'movies') {
    return browsable.filter((category) => classifyVodCategory(category.title) !== 'series');
  }
  return interleaveHomeCategories(browsable, HOME_ROW_LIMIT);
}

export function resolveLiveGenreLabel(channel, categories) {
  const genreId = channel && (channel.tv_genre_id ?? channel.category_id);
  if (genreId == null || genreId === '') return 'Live TV';
  const match = (categories || []).find((category) => String(category.id) === String(genreId));
  if (match && match.title) return formatCategoryRowTitle(match.title) || match.title;
  const asNumber = Number(genreId);
  if (Number.isFinite(asNumber) && String(genreId) === String(asNumber)) {
    return 'Live TV';
  }
  return String(genreId);
}

export default {
  classifyVodCategory,
  isAdultCategory,
  isAdultVodItem,
  isCamCategory,
  titleHasCamQualityTag,
  isCamVodItem,
  titleCaseCategory,
  formatCategoryRowTitle,
  interleaveHomeCategories,
  filterCategoriesForTab,
  resolveLiveGenreLabel,
  shouldShowVodSeeAll
};

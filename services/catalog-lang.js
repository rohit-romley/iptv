/**
 * CJS helpers for EN/HI catalog language + adult/CAM filtering.
 * Mirrors src/utils/catalog-filters.js adult/series/CAM classification.
 */

// Adult category markers: "ADULT | GENERAL", "adults only", "(18+)", "XXX",
// porn/porno/pornography, erotic/erotica. Word-ish boundaries: "18+" needs a
// word boundary before it so "MOVIES 2018" is not adult.
// Exact mirror of ADULT_RE in src/utils/catalog-filters.js — keep in sync.
const ADULT_RE = /\b(?:adults?|xxx\b|porn(?:o|ography)?|erotic\w*|18\+)(?!\w)/i;
const CAM_RE = /\bcam\b/i;
const SERIES_RE = /\b(series|web\s*series|anime|drama|tv\b|standup|stand-up|documentary|kids\s+series|rhymes|learning)\b/i;
const MOVIE_RE = /\b(movie|movies|cinema|telefilm|cam)\b/i;

function classifyVodCategory(title) {
  const text = String(title || '');
  if (ADULT_RE.test(text)) return 'adult';
  if (SERIES_RE.test(text) && !MOVIE_RE.test(text)) return 'series';
  if (MOVIE_RE.test(text)) return 'movie';
  if (SERIES_RE.test(text)) return 'series';
  return 'other';
}

function isAdultCategory(title) {
  return classifyVodCategory(title) === 'adult';
}

/** Category title is a CAM row (e.g. "ENGLISH | CAM"). */
function isCamCategory(title) {
  return CAM_RE.test(String(title || ''));
}

/**
 * Cam quality tag on a display title: (Cam), [Cam], " Cam)", " | Cam", standalone cam.
 * Does not match camera / cameo / cambridge.
 */
function titleHasCamQualityTag(title) {
  return CAM_RE.test(String(title || ''));
}

function isCamVodItem(item, categories = []) {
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

/**
 * Language from category title prefix: "ENGLISH | ..." / "HINDI | ..."
 * @param {string|null|undefined} title
 * @returns {'en'|'hi'|null}
 */
function detectCatalogLanguage(title) {
  const text = String(title || '').trim().toUpperCase();
  if (!text || isAdultCategory(title) || isCamCategory(title)) return null;
  if (text.startsWith('ENGLISH')) return 'en';
  if (text.startsWith('HINDI')) return 'hi';
  return null;
}

/**
 * @param {string|null|undefined} title
 * @returns {'movie'|'series'|'other'}
 */
function detectCatalogKind(title) {
  const kind = classifyVodCategory(title);
  if (kind === 'series') return 'series';
  if (kind === 'movie') return 'movie';
  return 'other';
}

/**
 * EN/HI non-adult, non-CAM VOD categories only.
 * Interleaves en/hi so Hindi is not stuck behind a long English-only portal order
 * (For You · Hindi stays empty mid-sync otherwise).
 * @param {Array<{id?: *, title?: string}>} categories
 * @returns {Array<{id: string, title: string, language: 'en'|'hi', kind: string}>}
 */
function filterEnHiCategories(categories) {
  const en = [];
  const hi = [];
  for (const category of categories || []) {
    if (!category || category.id == null || String(category.id) === '*') continue;
    const title = category.title || '';
    const language = detectCatalogLanguage(title);
    if (!language) continue;
    const row = {
      id: String(category.id),
      title: String(title),
      language,
      kind: detectCatalogKind(title)
    };
    if (language === 'hi') hi.push(row);
    else en.push(row);
  }
  const out = [];
  const max = Math.max(en.length, hi.length);
  for (let i = 0; i < max; i += 1) {
    if (i < en.length) out.push(en[i]);
    if (i < hi.length) out.push(hi[i]);
  }
  return out;
}

module.exports = {
  classifyVodCategory,
  isAdultCategory,
  isCamCategory,
  titleHasCamQualityTag,
  isCamVodItem,
  detectCatalogLanguage,
  detectCatalogKind,
  filterEnHiCategories
};

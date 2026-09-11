/**
 * Free-LLM rerank of a short candidate list for VOD recommendations.
 * Returns ordered portal IDs, or null so callers fall back to deterministic rank.
 */

const {
  OPENROUTER_RERANK_CANDIDATE_LIMIT,
  OPENROUTER_RERANK_MAX_TOKENS,
  OPENROUTER_RERANK_TEMPERATURE
} = require('./constants');
const { OpenRouterClient } = require('./client');

const SYSTEM_PROMPT =
  'You reorder IPTV catalog recommendations. Reply with JSON only: ' +
  '{"ids":["portalId",...]} using only candidate ids, best first. ' +
  'Do not invent ids, titles, plots, or ratings.';

/**
 * @typedef {{ id: string|number, title?: string, cleanedTitle?: string, year?: string|number|null, language?: string|null, rating?: string|number|null }} RecItem
 */

/**
 * Normalize a watch or candidate row for the prompt (compact fields only).
 * @param {RecItem} item
 * @returns {{ id: string, title: string, year: string|null, language: string|null, rating: number|null } | null}
 */
function normalizeItem(item) {
  if (!item || item.id === undefined || item.id === null) return null;
  const id = String(item.id).trim();
  if (!id) return null;
  const title = String(item.cleanedTitle || item.title || '').trim();
  const yearRaw = item.year;
  const year =
    yearRaw === undefined || yearRaw === null || yearRaw === ''
      ? null
      : String(yearRaw).trim();
  const language =
    item.language === undefined || item.language === null || item.language === ''
      ? null
      : String(item.language).trim();
  let rating = null;
  if (item.rating !== undefined && item.rating !== null && item.rating !== '') {
    const n = Number(item.rating);
    rating = Number.isFinite(n) ? n : null;
  }
  return { id, title, year, language, rating };
}

/**
 * Parse model content into an ordered list of portal id strings.
 * Accepts {"ids":[...]}, a bare JSON array, or newline/comma separated tokens.
 * @param {string} content
 * @returns {string[]}
 */
function parseOrderedIds(content) {
  const text = String(content || '').trim();
  if (!text) return [];

  const tryParse = (raw) => {
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  };

  let parsed = tryParse(text);
  if (parsed === null) {
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) parsed = tryParse(fenced[1].trim());
  }
  if (parsed === null) {
    const objectMatch = text.match(/\{[\s\S]*\}/);
    if (objectMatch) parsed = tryParse(objectMatch[0]);
  }
  if (parsed === null) {
    const arrayMatch = text.match(/\[[\s\S]*\]/);
    if (arrayMatch) parsed = tryParse(arrayMatch[0]);
  }

  let ids = [];
  if (Array.isArray(parsed)) {
    ids = parsed;
  } else if (parsed && typeof parsed === 'object' && Array.isArray(parsed.ids)) {
    ids = parsed.ids;
  } else {
    ids = text.split(/[\s,]+/).filter(Boolean);
  }

  return ids
    .map((id) => String(id).trim())
    .filter((id) => id.length > 0);
}

/**
 * Keep only ids that appear in the candidate set; preserve model order; dedupe.
 * Append any missing candidate ids in original order (passthrough tail).
 * @param {string[]} orderedIds
 * @param {string[]} candidateIds
 * @returns {string[]}
 */
function applyHallucinationGuard(orderedIds, candidateIds) {
  const allowed = new Set(candidateIds);
  const seen = new Set();
  const out = [];

  for (const id of orderedIds) {
    if (!allowed.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }

  for (const id of candidateIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }

  return out;
}

/**
 * Rerank ≤20 candidates given a compact watch list.
 *
 * @param {{
 *   watchList?: RecItem[],
 *   candidates?: RecItem[],
 *   client?: OpenRouterClient|null,
 *   passthroughOnFailure?: boolean
 * }} input
 * @returns {Promise<string[]|null>} Ordered portal IDs, or null when unavailable
 *   (missing key / all models fail). When `passthroughOnFailure` is true (default),
 *   returns candidate ids in input order instead of null so callers can use a
 *   deterministic fallback without branching.
 */
async function rerankCandidates(input = {}) {
  const passthroughOnFailure = input.passthroughOnFailure !== false;
  const watchList = Array.isArray(input.watchList) ? input.watchList : [];
  const rawCandidates = Array.isArray(input.candidates) ? input.candidates : [];

  const candidates = [];
  const seenCandidate = new Set();
  for (const row of rawCandidates) {
    if (candidates.length >= OPENROUTER_RERANK_CANDIDATE_LIMIT) break;
    const normalized = normalizeItem(row);
    if (!normalized || seenCandidate.has(normalized.id)) continue;
    seenCandidate.add(normalized.id);
    candidates.push(normalized);
  }

  const candidateIds = candidates.map((c) => c.id);
  const deterministic = () => (passthroughOnFailure ? candidateIds.slice() : null);

  if (candidateIds.length === 0) {
    return deterministic();
  }

  if (!process.env.OPENROUTER_API_KEY && !input.client) {
    return deterministic();
  }

  let client = input.client;
  if (!client) {
    try {
      client = new OpenRouterClient();
    } catch {
      return deterministic();
    }
  }

  const watched = [];
  const seenWatch = new Set();
  for (const row of watchList) {
    const normalized = normalizeItem(row);
    if (!normalized || seenWatch.has(normalized.id)) continue;
    seenWatch.add(normalized.id);
    watched.push(normalized);
  }

  const userPayload = {
    watched,
    candidates
  };

  try {
    const response = await client.createChatCompletion(
      [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: JSON.stringify(userPayload) }
      ],
      {
        temperature: OPENROUTER_RERANK_TEMPERATURE,
        max_tokens: OPENROUTER_RERANK_MAX_TOKENS
        // reasoning omitted — never effort: high
      }
    );

    const content =
      response &&
      response.choices &&
      response.choices[0] &&
      response.choices[0].message &&
      response.choices[0].message.content;

    const ordered = parseOrderedIds(content);
    if (ordered.length === 0) {
      return deterministic();
    }

    return applyHallucinationGuard(ordered, candidateIds);
  } catch (error) {
    console.warn('OpenRouter rerank failed; using deterministic order', {
      message: error instanceof Error ? error.message : String(error)
    });
    return deterministic();
  }
}

module.exports = {
  SYSTEM_PROMPT,
  normalizeItem,
  parseOrderedIds,
  applyHallucinationGuard,
  rerankCandidates
};

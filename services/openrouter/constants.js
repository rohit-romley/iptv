/**
 * Approved OpenRouter free text-to-text slugs.
 * Inkling is first; the rest are tried in order when it is unavailable or rate-limited.
 * Ported from Eduable; referer/title default to this IPTV player.
 */

const OPENROUTER_FREE_MODELS = [
  'thinkingmachines/inkling:free',
  'z-ai/glm-5.2:free',
  'nvidia/nemotron-3-ultra-550b-a55b:free',
  'nvidia/nemotron-3.5-lightning:free',
  'minimax/minimax-m3:free',
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
  'google/gemma-4-31b-it:free'
];

const OPENROUTER_DEFAULT_MODEL = OPENROUTER_FREE_MODELS[0];

/**
 * Rerank must not burn reasoning tokens.
 * Prefer omitting `reasoning` entirely; if a caller opts in, only `{ exclude: true }` is allowed.
 * Never send Eduable's `{ effort: "high" }`.
 */
const OPENROUTER_REASONING_EXCLUDE = Object.freeze({ exclude: true });

const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';

const OPENROUTER_DEFAULT_REFERER = 'http://localhost:5173';

const OPENROUTER_DEFAULT_TITLE = 'IPTV Web Player';

const OPENROUTER_TIMEOUT_MS = 30_000;

/** OpenRouter rejects a `models` array longer than 3. */
const OPENROUTER_MODELS_PAYLOAD_MAX = 3;

const OPENROUTER_RETRYABLE_STATUS_CODES = Object.freeze([404, 408, 429, 502, 503, 504]);

/** Defaults for recommendation rerank (ordered portal IDs only). */
const OPENROUTER_RERANK_TEMPERATURE = 0.1;

const OPENROUTER_RERANK_MAX_TOKENS = 256;

const OPENROUTER_RERANK_CANDIDATE_LIMIT = 20;

module.exports = {
  OPENROUTER_FREE_MODELS,
  OPENROUTER_DEFAULT_MODEL,
  OPENROUTER_REASONING_EXCLUDE,
  OPENROUTER_API_URL,
  OPENROUTER_DEFAULT_REFERER,
  OPENROUTER_DEFAULT_TITLE,
  OPENROUTER_TIMEOUT_MS,
  OPENROUTER_MODELS_PAYLOAD_MAX,
  OPENROUTER_RETRYABLE_STATUS_CODES,
  OPENROUTER_RERANK_TEMPERATURE,
  OPENROUTER_RERANK_MAX_TOKENS,
  OPENROUTER_RERANK_CANDIDATE_LIMIT
};

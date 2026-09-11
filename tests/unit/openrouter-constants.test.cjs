const test = require('node:test');
const assert = require('node:assert/strict');

const {
  OPENROUTER_API_URL,
  OPENROUTER_DEFAULT_MODEL,
  OPENROUTER_DEFAULT_REFERER,
  OPENROUTER_DEFAULT_TITLE,
  OPENROUTER_FREE_MODELS,
  OPENROUTER_MODELS_PAYLOAD_MAX,
  OPENROUTER_REASONING_EXCLUDE,
  OPENROUTER_RETRYABLE_STATUS_CODES,
  OPENROUTER_RERANK_MAX_TOKENS,
  OPENROUTER_RERANK_TEMPERATURE,
  OPENROUTER_TIMEOUT_MS
} = require('../../services/openrouter/constants');

test('OPENROUTER_FREE_MODELS defaults to Inkling then cycles approved free slugs', () => {
  assert.equal(OPENROUTER_DEFAULT_MODEL, 'thinkingmachines/inkling:free');
  assert.deepEqual(OPENROUTER_FREE_MODELS, [
    'thinkingmachines/inkling:free',
    'z-ai/glm-5.2:free',
    'nvidia/nemotron-3-ultra-550b-a55b:free',
    'nvidia/nemotron-3.5-lightning:free',
    'minimax/minimax-m3:free',
    'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    'google/gemma-4-31b-it:free'
  ]);
});

test('OpenRouter URL, timeout, models cap, and retryable statuses match Eduable client', () => {
  assert.equal(OPENROUTER_API_URL, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(OPENROUTER_TIMEOUT_MS, 30_000);
  assert.equal(OPENROUTER_MODELS_PAYLOAD_MAX, 3);
  assert.deepEqual([...OPENROUTER_RETRYABLE_STATUS_CODES], [404, 408, 429, 502, 503, 504]);
});

test('defaults target IPTV player and never enable high reasoning effort', () => {
  assert.equal(OPENROUTER_DEFAULT_REFERER, 'http://localhost:5173');
  assert.equal(OPENROUTER_DEFAULT_TITLE, 'IPTV Web Player');
  assert.deepEqual(OPENROUTER_REASONING_EXCLUDE, { exclude: true });
  assert.equal('effort' in OPENROUTER_REASONING_EXCLUDE, false);
  assert.equal(OPENROUTER_RERANK_TEMPERATURE, 0.1);
  assert.equal(OPENROUTER_RERANK_MAX_TOKENS, 256);
});

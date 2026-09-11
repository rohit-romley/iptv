const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const CLIENT_PATH = path.resolve(__dirname, '../../services/openrouter/client.js');
const ERRORS_PATH = path.resolve(__dirname, '../../services/openrouter/errors.js');
const CONSTANTS_PATH = path.resolve(__dirname, '../../services/openrouter/constants.js');

function loadFresh() {
  delete require.cache[CLIENT_PATH];
  delete require.cache[ERRORS_PATH];
  delete require.cache[CONSTANTS_PATH];
  const { OpenRouterClient } = require(CLIENT_PATH);
  const errors = require(ERRORS_PATH);
  const { OPENROUTER_FREE_MODELS } = require(CONSTANTS_PATH);
  return { OpenRouterClient, ...errors, OPENROUTER_FREE_MODELS };
}

function jsonResponse(status, body, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name) => headers[String(name).toLowerCase()] || null
    },
    json: async () => body
  };
}

const messages = [
  { role: 'system', content: 'You reorder titles' },
  { role: 'user', content: '{"ids":[]}' }
];

test('OpenRouterClient throws when OPENROUTER_API_KEY is missing', () => {
  const original = process.env.OPENROUTER_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  try {
    const { OpenRouterClient, OpenRouterConfigurationError } = loadFresh();
    assert.throws(() => new OpenRouterClient(), OpenRouterConfigurationError);
  } finally {
    if (original === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = original;
  }
});

test('createChatCompletion sends capped models payload without reasoning effort', async () => {
  const original = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = 'test-openrouter-key';
  delete process.env.OPENROUTER_HTTP_REFERER;
  delete process.env.OPENROUTER_APP_TITLE;

  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return jsonResponse(200, {
      id: 'or-1',
      model: 'thinkingmachines/inkling:free',
      choices: [{ message: { role: 'assistant', content: '{"ids":["1"]}' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 8, completion_tokens: 4, total_tokens: 12 }
    });
  };

  try {
    const { OpenRouterClient, OPENROUTER_FREE_MODELS } = loadFresh();
    const client = new OpenRouterClient({ fetchImpl });
    const result = await client.createChatCompletion(messages, {
      temperature: 0.1,
      max_tokens: 256
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://openrouter.ai/api/v1/chat/completions');
    assert.equal(calls[0].init.method, 'POST');
    assert.equal(calls[0].init.headers.Authorization, 'Bearer test-openrouter-key');
    assert.equal(calls[0].init.headers['HTTP-Referer'], 'http://localhost:5173');
    assert.equal(calls[0].init.headers['X-Title'], 'IPTV Web Player');

    const payload = JSON.parse(calls[0].init.body);
    assert.equal(payload.model, 'thinkingmachines/inkling:free');
    assert.deepEqual(payload.models, OPENROUTER_FREE_MODELS.slice(0, 3));
    assert.equal(payload.models.length, 3);
    assert.equal(payload.temperature, 0.1);
    assert.equal(payload.max_tokens, 256);
    assert.equal(payload.stream, false);
    assert.equal(Object.prototype.hasOwnProperty.call(payload, 'reasoning'), false);
    assert.notEqual(JSON.stringify(payload).includes('"effort"'), true);

    assert.equal(result.id, 'or-1');
    assert.equal(result.choices[0].message.content, '{"ids":["1"]}');
  } finally {
    if (original === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = original;
  }
});

test('createChatCompletion may send exclude-only reasoning when requested', async () => {
  const calls = [];
  const fetchImpl = async (_url, init) => {
    calls.push(init);
    return jsonResponse(200, {
      id: 'or-ex',
      model: 'thinkingmachines/inkling:free',
      choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }]
    });
  };

  const { OpenRouterClient } = loadFresh();
  const client = new OpenRouterClient({ apiKey: 'k', fetchImpl });
  await client.createChatCompletion(messages, { reasoning: { exclude: true } });
  const payload = JSON.parse(calls[0].body);
  assert.deepEqual(payload.reasoning, { exclude: true });
  assert.equal(Object.prototype.hasOwnProperty.call(payload.reasoning, 'effort'), false);
});

test('createChatCompletion cycles to next free model on retryable 404', async () => {
  const calls = [];
  const fetchImpl = async (_url, init) => {
    calls.push(JSON.parse(init.body));
    if (calls.length === 1) {
      return jsonResponse(404, { error: { message: 'No endpoints found', code: 404 } });
    }
    return jsonResponse(200, {
      id: 'or-2',
      model: 'z-ai/glm-5.2:free',
      choices: [{ message: { role: 'assistant', content: 'fallback-ok' }, finish_reason: 'stop' }]
    });
  };

  const { OpenRouterClient } = loadFresh();
  const client = new OpenRouterClient({ apiKey: 'k', fetchImpl });
  const result = await client.createChatCompletion(messages);

  assert.equal(calls.length, 2);
  assert.equal(calls[1].model, 'z-ai/glm-5.2:free');
  assert.equal(calls[1].models[0], 'z-ai/glm-5.2:free');
  assert.equal(calls[1].models.length, 3);
  assert.equal(calls[1].models.includes('thinkingmachines/inkling:free'), false);
  assert.equal(result.choices[0].message.content, 'fallback-ok');
});

test('createChatCompletion throws rate limit after every free model 429s', async () => {
  const fetchImpl = async () =>
    jsonResponse(429, { error: { message: 'Rate limit exceeded', code: 429 } }, { 'retry-after': '12' });

  const { OpenRouterClient, OpenRouterRateLimitError, OPENROUTER_FREE_MODELS } = loadFresh();
  const client = new OpenRouterClient({ apiKey: 'k', fetchImpl });
  await assert.rejects(() => client.createChatCompletion(messages), OpenRouterRateLimitError);
});

test('createChatCompletion stops immediately on 401 without cycling', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return jsonResponse(401, { error: { message: 'Invalid key', code: 401 } });
  };

  const { OpenRouterClient, OpenRouterAPIError } = loadFresh();
  const client = new OpenRouterClient({ apiKey: 'k', fetchImpl });
  await assert.rejects(() => client.createChatCompletion(messages), OpenRouterAPIError);
  assert.equal(calls, 1);
});

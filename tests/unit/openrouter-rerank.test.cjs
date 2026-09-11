const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const RERANK_PATH = path.resolve(__dirname, '../../services/openrouter/rerank.js');

function loadRerank() {
  delete require.cache[RERANK_PATH];
  return require(RERANK_PATH);
}

test('parseOrderedIds accepts JSON object, array, and fenced content', () => {
  const { parseOrderedIds } = loadRerank();
  assert.deepEqual(parseOrderedIds('{"ids":["a","b"]}'), ['a', 'b']);
  assert.deepEqual(parseOrderedIds('["x","y"]'), ['x', 'y']);
  assert.deepEqual(parseOrderedIds('```json\n{"ids":["1"]}\n```'), ['1']);
});

test('applyHallucinationGuard drops unknown ids and appends missing candidates', () => {
  const { applyHallucinationGuard } = loadRerank();
  assert.deepEqual(applyHallucinationGuard(['2', '999', '1', '2'], ['1', '2', '3']), ['2', '1', '3']);
});

test('rerankCandidates returns deterministic passthrough when API key missing', async () => {
  const original = process.env.OPENROUTER_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  try {
    const { rerankCandidates } = loadRerank();
    const ordered = await rerankCandidates({
      watchList: [{ id: 'w1', cleanedTitle: 'Watched', year: 2020 }],
      candidates: [
        { id: '1', cleanedTitle: 'A', year: 2021, language: 'en', rating: 7.1 },
        { id: '2', cleanedTitle: 'B', year: 2022, language: 'hi', rating: 8 }
      ]
    });
    assert.deepEqual(ordered, ['1', '2']);
  } finally {
    if (original === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = original;
  }
});

test('rerankCandidates returns null when passthrough disabled and key missing', async () => {
  const original = process.env.OPENROUTER_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  try {
    const { rerankCandidates } = loadRerank();
    const ordered = await rerankCandidates({
      passthroughOnFailure: false,
      candidates: [{ id: '1', cleanedTitle: 'A' }]
    });
    assert.equal(ordered, null);
  } finally {
    if (original === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = original;
  }
});

test('rerankCandidates uses mock client output and guards hallucinations', async () => {
  const { rerankCandidates } = loadRerank();
  const mockClient = {
    createChatCompletion: async () => ({
      choices: [{ message: { content: '{"ids":["2","hallucinated","1"]}' } }]
    })
  };

  const ordered = await rerankCandidates({
    client: mockClient,
    watchList: [{ id: 'w1', cleanedTitle: 'Old Hit', year: 2018, language: 'en', rating: 8.2 }],
    candidates: [
      { id: '1', cleanedTitle: 'Alpha', year: 2020, language: 'en', rating: 7 },
      { id: '2', cleanedTitle: 'Beta', year: 2021, language: 'hi', rating: 6.5 },
      { id: '3', cleanedTitle: 'Gamma', year: 2022, language: 'en', rating: 9 }
    ]
  });

  assert.deepEqual(ordered, ['2', '1', '3']);
});

test('rerankCandidates caps candidates at 20 and falls back when client throws', async () => {
  const { rerankCandidates, OPENROUTER_RERANK_CANDIDATE_LIMIT } = (() => {
    const r = loadRerank();
    const { OPENROUTER_RERANK_CANDIDATE_LIMIT } = require('../../services/openrouter/constants');
    return { ...r, OPENROUTER_RERANK_CANDIDATE_LIMIT };
  })();

  const candidates = Array.from({ length: 25 }, (_, i) => ({
    id: String(i + 1),
    cleanedTitle: `Title ${i + 1}`,
    year: 2000 + i
  }));

  let seenCandidateCount = 0;
  const mockClient = {
    createChatCompletion: async (msgs) => {
      const user = JSON.parse(msgs[1].content);
      seenCandidateCount = user.candidates.length;
      throw new Error('boom');
    }
  };

  const ordered = await rerankCandidates({ client: mockClient, candidates });
  assert.equal(seenCandidateCount, OPENROUTER_RERANK_CANDIDATE_LIMIT);
  assert.equal(ordered.length, OPENROUTER_RERANK_CANDIDATE_LIMIT);
  assert.equal(ordered[0], '1');
  assert.equal(ordered[19], '20');
});

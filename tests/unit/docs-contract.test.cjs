// Contract test: agent docs stay true to the tree (AGENTS.md → Freshness).
// Never loosen these assertions; fix the doc or the code instead.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  REPO_ROOT,
  listAgentsDocs,
  listRuleDocs,
  listMemoryBankDocs,
  extractBacktickedRepoPaths,
  findMissingRepoPaths,
  findUnindexedAgentsDocs,
  listServerRoutes,
  findUndocumentedRoutes
} = require('../helpers/docs-contract.cjs');

test('extractBacktickedRepoPaths skips fences, globs, placeholders and prose', () => {
  const text = [
    'Read `src/main.js` and `services/vod-link-cache.js`.',
    'Glob `src/utils/*.js` and placeholder `src/<domain>/AGENTS.md` are ignored.',
    '```',
    'node `scripts/not-a-real-file.cjs`',
    '```',
    '`tests/unit/docs-contract.test.cjs → something` has prose, ignored.'
  ].join('\n');
  assert.deepEqual(extractBacktickedRepoPaths(text), ['src/main.js', 'services/vod-link-cache.js']);
});

test('findUndocumentedRoutes reports routes without a METHOD /path token', () => {
  const routes = ['GET /health', 'POST /api/subtitles/download', 'GET /api/image'];
  const doc = '### `GET /health`\n### `GET /api/image?url=...`\n';
  assert.deepEqual(findUndocumentedRoutes(routes, doc), ['POST /api/subtitles/download']);
});

test('root AGENTS.md and CLAUDE.md exist', () => {
  assert.ok(fs.existsSync(path.join(REPO_ROOT, 'AGENTS.md')));
  assert.ok(fs.existsSync(path.join(REPO_ROOT, 'CLAUDE.md')));
});

test('every backticked repo path in AGENTS.md, CLAUDE.md and .cursor rules exists', () => {
  const docs = [...listAgentsDocs(), ...listRuleDocs()];
  assert.ok(docs.length >= 2, 'expected at least root AGENTS.md + CLAUDE.md');
  assert.deepEqual(findMissingRepoPaths(docs), []);
});

test('every backticked repo path in memory-bank/*.md exists', () => {
  const docs = listMemoryBankDocs();
  assert.ok(docs.length > 0, 'memory-bank/*.md missing');
  assert.deepEqual(findMissingRepoPaths(docs), []);
});

test('every child AGENTS.md is listed in a parent Child DOX Index', () => {
  assert.deepEqual(findUnindexedAgentsDocs(listAgentsDocs()), []);
});

test('every server.js route has a row in memory-bank/api-reference.md', () => {
  const routes = listServerRoutes();
  assert.ok(routes.length > 10, 'route regex found suspiciously few routes');
  const apiRef = fs.readFileSync(path.join(REPO_ROOT, 'memory-bank', 'api-reference.md'), 'utf8');
  assert.deepEqual(findUndocumentedRoutes(routes, apiRef), []);
});

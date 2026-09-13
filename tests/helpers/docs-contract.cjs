/**
 * Freshness gate for agent docs (see AGENTS.md → Freshness).
 *
 * Pure helpers; the assertions live in tests/unit/docs-contract.test.cjs.
 * Rules:
 *   1. Every backticked token that starts with a REPO_PATH_PREFIXES entry and
 *      contains no NON_PATH_MARKERS character must exist on disk.
 *      Fenced code blocks are ignored.
 *   2. Every child AGENTS.md must be listed under a "Child DOX Index" heading
 *      in some AGENTS.md.
 *   3. Every Express route registered in server.js must have a
 *      `METHOD /path` token in memory-bank/api-reference.md.
 */
const fs = require('node:fs');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '..', '..');

const REPO_PATH_PREFIXES = [
  'src/',
  'services/',
  'tests/',
  'scripts/',
  'electron/',
  'packaging/',
  'memory-bank/',
  'docs/',
  '.cursor/',
  'public/'
];

const NON_PATH_MARKERS = ['*', '<', '>', '…', '{', '}', '(', ')', ' ', '|', '$(', ':', ',', '→'];
const EXT_FALLBACKS = ['.js', '.cjs', '.mjs', '.md', '/index.js'];
const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'release', 'db', '.superpowers', '.firecrawl', '.kilo',
  'ui-screenshots', 'ui-screenshots-final', 'ui-screenshots-focused', 'pentest'
]);

const BACKTICK = /`([^`\n]+)`/g;
const FENCE = /^\s*(```|~~~)/;
const HEADING = /^#{1,6}\s+(.*)$/;
const ROUTE = /^\s*app\.(get|post|put|delete|patch)\(\s*'([^']+)'/gm;

function rel(p) {
  return path.relative(REPO_ROOT, p).split(path.sep).join('/');
}

function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(path.join(dir, entry.name), out);
    } else {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

function listAgentsDocs() {
  return walk(REPO_ROOT, [])
    .filter((p) => path.basename(p) === 'AGENTS.md')
    .sort((a, b) => rel(a).split('/').length - rel(b).split('/').length || rel(a).localeCompare(rel(b)));
}

function listRuleDocs() {
  const out = [];
  const claude = path.join(REPO_ROOT, 'CLAUDE.md');
  if (fs.existsSync(claude)) out.push(claude);
  for (const [folder, ext] of [['.cursor/rules', '.mdc'], ['.cursor/commands', '.md']]) {
    const dir = path.join(REPO_ROOT, folder);
    if (!fs.existsSync(dir)) continue;
    for (const p of walk(dir, [])) if (p.endsWith(ext)) out.push(p);
  }
  return out.sort();
}

function listMemoryBankDocs() {
  const dir = path.join(REPO_ROOT, 'memory-bank');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((name) => name.endsWith('.md'))
    .map((name) => path.join(dir, name))
    .sort();
}

function linesOutsideFences(text) {
  const kept = [];
  let inFence = false;
  for (const line of text.split('\n')) {
    if (FENCE.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (!inFence) kept.push(line);
  }
  return kept;
}

function extractBacktickedRepoPaths(text) {
  const found = [];
  for (const line of linesOutsideFences(text)) {
    for (const match of line.matchAll(BACKTICK)) {
      let token = match[1].trim();
      if (!REPO_PATH_PREFIXES.some((prefix) => token.startsWith(prefix))) continue;
      if (NON_PATH_MARKERS.some((marker) => token.includes(marker))) continue;
      if (token.endsWith('/')) token = token.slice(0, -1);
      found.push(token);
    }
  }
  return found;
}

function repoPathExists(relPath) {
  const base = path.join(REPO_ROOT, relPath);
  if (fs.existsSync(base)) return true;
  return EXT_FALLBACKS.some((ext) => fs.existsSync(base + ext));
}

function findMissingRepoPaths(docs) {
  const missing = new Set();
  for (const doc of docs) {
    const text = fs.readFileSync(doc, 'utf8');
    for (const relPath of extractBacktickedRepoPaths(text)) {
      if (!repoPathExists(relPath)) missing.add(`${rel(doc)} → ${relPath}`);
    }
  }
  return [...missing].sort();
}

function extractChildDoxIndexEntries(text) {
  const entries = new Set();
  let inIndex = false;
  for (const line of linesOutsideFences(text)) {
    const heading = line.match(HEADING);
    if (heading) {
      inIndex = heading[1].toLowerCase().includes('child dox index');
      continue;
    }
    if (!inIndex) continue;
    for (const match of line.matchAll(BACKTICK)) {
      const token = match[1].trim().replace(/\/$/, '');
      if (token.endsWith('AGENTS.md')) entries.add(token);
    }
  }
  return [...entries];
}

function findUnindexedAgentsDocs(agentsDocs) {
  const indexed = new Set();
  for (const doc of agentsDocs) {
    for (const entry of extractChildDoxIndexEntries(fs.readFileSync(doc, 'utf8'))) indexed.add(entry);
  }
  return agentsDocs
    .map(rel)
    .filter((relPath) => relPath !== 'AGENTS.md' && !indexed.has(relPath))
    .sort();
}

function listServerRoutes(serverSource = fs.readFileSync(path.join(REPO_ROOT, 'server.js'), 'utf8')) {
  const routes = [];
  for (const match of serverSource.matchAll(ROUTE)) {
    routes.push(`${match[1].toUpperCase()} ${match[2]}`);
  }
  return routes;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findUndocumentedRoutes(routes, apiReferenceText) {
  const text = linesOutsideFences(apiReferenceText).join('\n');
  return routes.filter((route) => {
    const pattern = new RegExp('`' + escapeRegExp(route) + '(?=[`?\\s])');
    return !pattern.test(text);
  });
}

module.exports = {
  REPO_ROOT,
  REPO_PATH_PREFIXES,
  NON_PATH_MARKERS,
  listAgentsDocs,
  listRuleDocs,
  listMemoryBankDocs,
  extractBacktickedRepoPaths,
  findMissingRepoPaths,
  extractChildDoxIndexEntries,
  findUnindexedAgentsDocs,
  listServerRoutes,
  findUndocumentedRoutes
};

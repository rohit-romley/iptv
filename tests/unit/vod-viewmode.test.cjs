const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const VOD_JS_PATH = path.resolve(__dirname, '../../src/state/vod.js');

function read(filePath) {
  return fs.readFileSync(filePath, 'utf8');
}

function extractMethod(source, methodName) {
  const asyncStart = source.indexOf('\n  async ' + methodName + '(');
  const syncStart = source.indexOf('\n  ' + methodName + '(');
  const start = asyncStart !== -1 ? asyncStart + 1 : (syncStart !== -1 ? syncStart + 1 : -1);
  if (start === -1) return null;
  // Skip default-param objects like options = {} so we open on the function body
  const paren = source.indexOf('(', start);
  let parenDepth = 0;
  let closeParen = -1;
  for (let i = paren; i < source.length; i += 1) {
    if (source[i] === '(') parenDepth += 1;
    if (source[i] === ')') {
      parenDepth -= 1;
      if (parenDepth === 0) {
        closeParen = i;
        break;
      }
    }
  }
  if (closeParen === -1) return null;
  const brace = source.indexOf('{', closeParen);
  if (brace === -1) return null;
  let depth = 0;
  for (let i = brace; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  return null;
}

test('loadMoviesInCategory honors preserveViewMode and still sets movies by default', () => {
  const source = read(VOD_JS_PATH);
  const method = extractMethod(source, 'loadMoviesInCategory');
  assert.ok(method, 'loadMoviesInCategory must exist');
  assert.match(
    method,
    /loadMoviesInCategory\(\s*category\s*,\s*initialPage\s*=\s*1\s*,\s*useCache\s*=\s*true\s*,\s*options\s*=\s*\{\}\s*\)/,
    'signature must be loadMoviesInCategory(category, initialPage = 1, useCache = true, options = {})'
  );
  assert.match(method, /options\.preserveViewMode\s*!==\s*true/);

  const assignmentRe = /this\.viewMode\s*=\s*['"]movies['"]/g;
  const assignmentIndexes = [];
  let match;
  while ((match = assignmentRe.exec(method)) !== null) {
    assignmentIndexes.push(match.index);
  }
  assert.equal(assignmentIndexes.length, 3, 'must still have three movies viewMode assignments (mem/storage/network)');

  for (const idx of assignmentIndexes) {
    const preceding = method.slice(Math.max(0, idx - 80), idx);
    assert.match(
      preceding,
      /if\s*\(\s*shouldSetMoviesView\s*\)/,
      'every this.viewMode = \'movies\' in loadMoviesInCategory must be gated by preserveViewMode'
    );
  }

  assert.match(method, /_scheduleCategoryRefresh\(\s*category\s*,\s*initialPage\s*,\s*options\s*\)/);

  const refresh = extractMethod(source, '_scheduleCategoryRefresh');
  assert.ok(refresh, '_scheduleCategoryRefresh must exist');
  assert.match(
    refresh,
    /loadMoviesInCategory\(\s*category\s*,\s*initialPage\s*,\s*false\s*,\s*options\s*\)/,
    'stale-cache refresh must forward options so preserveViewMode survives the background fetch'
  );
});

test('loadSeasons, loadEpisodes, and goBack* still set viewMode themselves', () => {
  const source = read(VOD_JS_PATH);

  const seasons = extractMethod(source, 'loadSeasons');
  assert.ok(seasons, 'loadSeasons must exist');
  assert.match(seasons, /this\.viewMode\s*=\s*['"]seasons['"]/);
  assert.equal(seasons.includes('preserveViewMode'), false);

  const episodes = extractMethod(source, 'loadEpisodes');
  assert.ok(episodes, 'loadEpisodes must exist');
  assert.match(episodes, /this\.viewMode\s*=\s*['"]episodes['"]/);
  assert.equal(episodes.includes('preserveViewMode'), false);

  const backCategories = extractMethod(source, 'goBackToCategories');
  assert.match(backCategories, /this\.viewMode\s*=\s*['"]categories['"]/);

  const backMovies = extractMethod(source, 'goBackToMovies');
  assert.match(backMovies, /this\.viewMode\s*=\s*['"]movies['"]/);

  const backSeasons = extractMethod(source, 'goBackToSeasons');
  assert.match(backSeasons, /this\.viewMode\s*=\s*['"]seasons['"]/);
});

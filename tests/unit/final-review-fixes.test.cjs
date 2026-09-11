const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Wave 2 final review fixes (frontend + repo hygiene). Source-level checks on
// src/main.js follow the pattern of browse-shell-ux.test.cjs.

const ROOT = path.resolve(__dirname, '../..');
const MAIN_JS = path.join(ROOT, 'src/main.js');
const VIDEO_PLAYER = path.join(ROOT, 'src/services/video-player.js');
const VIDEO_CSS = path.join(ROOT, 'src/styles/video.css');
const COMPONENTS_CSS = path.join(ROOT, 'src/styles/components.css');
const PACKAGE_JSON = path.join(ROOT, 'package.json');

const read = (file) => fs.readFileSync(file, 'utf8');

function extractMethod(source, methodName) {
  const asyncStart = source.indexOf('\n  async ' + methodName + '(');
  const syncStart = source.indexOf('\n  ' + methodName + '(');
  const start = asyncStart !== -1 ? asyncStart + 1 : (syncStart !== -1 ? syncStart + 1 : -1);
  if (start === -1) return null;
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

function cssRule(css, selector) {
  const start = css.indexOf(selector + ' {');
  if (start === -1) return null;
  return css.slice(start, css.indexOf('}', start) + 1);
}

// Item 2 (frontend): search overlay debounce + stale-response guard.
test('search overlay input is debounced with CONFIG.UI.SEARCH_DEBOUNCE, not a hard-coded 300', () => {
  const source = read(MAIN_JS);
  const overlayLine = source.split('\n').find((line) => line.includes('searchOverlayInput?.addEventListener(\'input\''));
  assert.ok(overlayLine, 'search overlay input listener must exist');
  assert.match(overlayLine, /CONFIG\.UI\.SEARCH_DEBOUNCE/);
  assert.doesNotMatch(overlayLine, /,\s*300\)/);
});

test('handleSearchOverlay drops responses from superseded requests', () => {
  const source = read(MAIN_JS);
  const method = extractMethod(source, 'handleSearchOverlay');
  assert.ok(method, 'handleSearchOverlay must exist');
  // A per-call token is taken before the await and compared after it.
  const bump = method.indexOf('this.searchOverlayRequestId += 1');
  assert.notEqual(bump, -1, 'increments this.searchOverlayRequestId per call');
  const awaitIdx = method.indexOf('await apiService.globalSearch(');
  assert.notEqual(awaitIdx, -1);
  assert.ok(bump < awaitIdx, 'token is taken before the request is issued');
  const guard = method.indexOf('!== this.searchOverlayRequestId) return');
  assert.ok(guard > awaitIdx, 'stale check happens after the response arrives, before painting');
  assert.match(source, /this\.searchOverlayRequestId = 0;/, 'counter is initialised in the constructor');
});

// Item 6: dead code.
test('groupChannelsByCategory is gone from main.js', () => {
  assert.doesNotMatch(read(MAIN_JS), /groupChannelsByCategory/);
});

test('.quota-badge rule is gone from video.css while .quota-low (still used by subtitle-manager) stays', () => {
  const css = read(VIDEO_CSS);
  assert.doesNotMatch(css, /\.quota-badge\s*\{/);
  assert.match(css, /\.quota-low\s*\{/);
});

// Item 7: empty-state drill-down branches tear down Swipers like the non-empty ones.
test('renderSeasonsList / renderEpisodesList empty states call swiperManager.destroyAll() before replacing #content-rows', () => {
  const source = read(MAIN_JS);
  for (const name of ['renderSeasonsList', 'renderEpisodesList']) {
    const method = extractMethod(source, name);
    assert.ok(method, `${name} must exist`);
    const emptyBranch = method.indexOf('.length === 0) {');
    assert.notEqual(emptyBranch, -1, `${name} has an empty-state branch`);
    const firstPaint = method.indexOf('this.elements.contentRows.innerHTML =', emptyBranch);
    const destroy = method.indexOf('swiperManager.destroyAll()', emptyBranch);
    assert.notEqual(destroy, -1, `${name} empty state calls destroyAll`);
    assert.ok(destroy < firstPaint, `${name}: destroyAll runs before the innerHTML replacement`);
  }
});

// Item 9: skeleton cards must not rely on aspect-ratio (Chrome 56 legacy TVs).
test('skeletonCardsHtml has no inline aspect-ratio and the CSS fallback keeps a 2:3 box', () => {
  const method = extractMethod(read(MAIN_JS), 'skeletonCardsHtml');
  assert.ok(method);
  assert.doesNotMatch(method, /style="[^"]*aspect-ratio/, 'no inline aspect-ratio on the skeleton card');
  assert.match(method, /class="content-card skeleton"/);
  const rule = cssRule(read(COMPONENTS_CSS), '.content-card.skeleton .content-card-inner');
  assert.ok(rule, 'skeleton inner rule exists');
  assert.match(rule, /height:\s*0;/);
  assert.match(rule, /padding-bottom:\s*150%;/);
});

// Item 10: the ratings observer is part of the Home teardown.
test('disconnectHomeObservers also disconnects the lazy ratings observer', () => {
  const method = extractMethod(read(MAIN_JS), 'disconnectHomeObservers');
  assert.ok(method);
  assert.match(method, /this\.ratingObserver\.disconnect\(\)/);
  assert.match(method, /this\.ratingObserver = null/);
});

// Item 1 (docblock): retryLastSource is wired to the Retry button now.
test('retryLastSource docblock no longer claims there is no Retry control', () => {
  const source = read(VIDEO_PLAYER);
  const start = source.indexOf('async retryLastSource(');
  assert.notEqual(start, -1);
  const docStart = source.lastIndexOf('/**', start);
  const doc = source.slice(docStart, start);
  assert.doesNotMatch(doc, /there is none in the overlay markup/);
  assert.match(doc, /appendRetryButton/);
});

// Item 5: structuredClone in services/vod-list-cache.js needs Node >= 17.
test('package.json declares engines.node >= 18', () => {
  const pkg = JSON.parse(read(PACKAGE_JSON));
  assert.ok(pkg.engines, 'engines field present');
  assert.equal(pkg.engines.node, '>=18');
});

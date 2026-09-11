const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const MAIN_JS = path.resolve(__dirname, '../../src/main.js');
const COMPONENTS_CSS = path.resolve(__dirname, '../../src/styles/components.css');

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

function cssBlock(source, selector) {
  const needle = '\n' + selector + ' {';
  const start = source.indexOf(needle);
  if (start === -1) return null;
  const brace = source.indexOf('{', start);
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

function cssZIndex(block) {
  const match = String(block || '').match(/z-index:\s*(-?\d+)/);
  return match ? Number(match[1]) : null;
}

test('See-all grid cards include the same hover Play / My List / More info chrome as rows', () => {
  const source = fs.readFileSync(MAIN_JS, 'utf8');
  const renderGrid = extractMethod(source, 'renderContentGrid');
  const renderRows = extractMethod(source, 'renderContentRows');
  const previewHelper = extractMethod(source, 'contentCardPreviewHtml');

  assert.ok(renderGrid, 'renderContentGrid must exist');
  assert.ok(renderRows, 'renderContentRows must exist');

  const gridHasPreview = /content-card-preview/.test(renderGrid)
    || (previewHelper && /contentCardPreviewHtml\s*\(/.test(renderGrid));
  assert.ok(gridHasPreview, 'renderContentGrid must emit content-card-preview');

  const previewSource = previewHelper || renderGrid;
  assert.match(previewSource, /content-card-preview-btn play/);
  assert.match(previewSource, /content-card-preview-btn my-list/);
  assert.match(previewSource, /content-card-preview-btn more-info/);

  const rowTile = extractMethod(source, 'contentCardHtml') || renderRows;
  assert.match(rowTile, /content-card-preview|contentCardPreviewHtml\s*\(/);
  assert.match(renderGrid, /content-card-preview-btn|contentCardPreviewHtml\s*\(/);
});

test('See-all grid click handler routes hover action buttons', () => {
  const source = fs.readFileSync(MAIN_JS, 'utf8');
  const renderGrid = extractMethod(source, 'renderContentGrid');
  const clickHelper = extractMethod(source, 'handleContentCardClick');
  const clickSource = clickHelper || renderGrid;

  assert.ok(renderGrid, 'renderContentGrid must exist');
  assert.match(clickSource, /content-card-preview-btn/);
  assert.match(clickSource, /contains\('play'\)/);
  assert.match(clickSource, /my-list/);
  assert.match(clickSource, /more-info/);
  assert.match(clickSource, /openDetailOverlay|toggleMyList/);
  assert.match(renderGrid, /content-card-preview-btn|handleContentCardClick\s*\(/);
});

test('Hover preview sits above watched and rating badges', () => {
  const css = fs.readFileSync(COMPONENTS_CSS, 'utf8');
  const preview = cssBlock(css, '.content-card-preview');
  const hoverPreview = cssBlock(css, '.content-card:hover .content-card-preview');
  const watched = cssBlock(css, '.watched-badge');
  const rating = cssBlock(css, '.rating-badge');

  assert.ok(preview, 'content-card-preview rules must exist');
  assert.ok(hoverPreview, 'hover preview rules must exist');
  assert.match(hoverPreview, /opacity:\s*1/);
  assert.match(hoverPreview, /visibility:\s*visible/);
  assert.match(hoverPreview, /pointer-events:\s*auto/);

  const previewZ = cssZIndex(preview);
  const watchedZ = cssZIndex(watched);
  const ratingZ = cssZIndex(rating);
  assert.ok(previewZ != null && watchedZ != null && ratingZ != null);
  assert.ok(previewZ > watchedZ, 'preview must stack above the watched check');
  assert.ok(previewZ > ratingZ, 'preview must stack above the rating star');
});

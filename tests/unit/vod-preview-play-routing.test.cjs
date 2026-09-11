const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const MAIN_JS_PATH = path.resolve(__dirname, '../../src/main.js');

function extractPreviewPlayBlock(source) {
  const marker = "if (btn.classList.contains('play')) {";
  const markerIndex = source.indexOf(marker);
  if (markerIndex === -1) return null;

  const blockStart = markerIndex + marker.length;
  let depth = 1;
  let i = blockStart;
  while (i < source.length && depth > 0) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    if (ch === '}') depth -= 1;
    i += 1;
  }

  if (depth !== 0) return null;
  return source.slice(blockStart, i - 1);
}

test('VOD preview play button routes through handleVodItemClick (regression guard)', () => {
  const source = fs.readFileSync(MAIN_JS_PATH, 'utf8');
  const block = extractPreviewPlayBlock(source);

  assert.ok(block, 'Could not locate preview play handler block in src/main.js');
  assert.equal(
    block.includes('this.playVod('),
    false,
    'Preview play handler must not call this.playVod directly'
  );
  assert.ok(
    /this\.handleVodItemClick\((movie|item)\)/.test(block),
    'Preview play handler must route through this.handleVodItemClick'
  );
});

test('Card click path still routes through handleVodItemClick', () => {
  const source = fs.readFileSync(MAIN_JS_PATH, 'utf8');
  const cardClickPattern = /if\s*\(type\s*===\s*'vod'\)\s*\{\s*await\s+this\.handleVodItemClick\((movie|item)\);/;
  assert.ok(
    cardClickPattern.test(source),
    'Card click handler must call this.handleVodItemClick for VOD cards'
  );
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const MAIN_JS_PATH = path.resolve(__dirname, '../../src/main.js');

function read(filePath) {
  return fs.readFileSync(filePath, 'utf8');
}

function extractMethod(source, methodName) {
  const asyncStart = source.indexOf('\n  async ' + methodName + '(');
  const syncStart = source.indexOf('\n  ' + methodName + '(');
  const start = asyncStart !== -1 ? asyncStart + 1 : (syncStart !== -1 ? syncStart + 1 : -1);
  if (start === -1) return null;
  const brace = source.indexOf('{', start);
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

const twoItems = [
  {
    id: '1001',
    type: 'vod',
    name: 'Nebula Nights',
    screenshot_uri: '/screenshots/demo/nebula-nights.jpg',
    year: '2023',
    category_name: 'Sci-Fi'
  },
  {
    id: '1003',
    type: 'vod',
    name: 'Iron Circuit',
    screenshot_uri: '/screenshots/demo/iron-circuit.jpg',
    year: '2024',
    category_name: 'Action'
  }
];

test('My List view count and tiles update immediately after a remove', async () => {
  const { buildMyListView } = await import('../../src/utils/my-list-view.js');

  const before = buildMyListView(twoItems);
  assert.equal(before.statusText, '2 in My List');
  assert.equal(before.items.length, 2);
  assert.equal(before.layout, 'grid');
  assert.equal(before.hideHero, true);
  assert.equal(before.row.id, 'my-list');
  assert.equal(before.row.title, 'My List');
  assert.equal(before.row.layout, 'grid');
  assert.deepEqual(before.items.map((item) => item.id), ['1001', '1003']);

  const after = buildMyListView(twoItems.filter((item) => String(item.id) !== '1001'));
  assert.equal(after.statusText, '1 in My List');
  assert.equal(after.items.length, 1);
  assert.equal(after.items[0].id, '1003');
  assert.equal(after.items[0].name, 'Iron Circuit');
  assert.ok(after.groups.mylist);
  assert.equal(after.groups.mylist.items.length, 1);
});

test('empty My List view reports empty status and no row', async () => {
  const { buildMyListView } = await import('../../src/utils/my-list-view.js');
  const view = buildMyListView([]);
  assert.equal(view.statusText, 'My List is empty');
  assert.equal(view.items.length, 0);
  assert.equal(view.layout, 'empty');
  assert.equal(view.hideHero, true);
  assert.equal(view.row, null);
  assert.deepEqual(view.groups, {});
});

test('toggleMyList persists then immediately refreshes My List view/count', () => {
  const method = extractMethod(read(MAIN_JS_PATH), 'toggleMyList');
  assert.ok(method, 'toggleMyList must exist');
  assert.match(method, /addToMyList|removeFromMyList/);
  assert.match(
    method,
    /refreshMyListAfterToggle/,
    'After persist, My List row/count must re-render without a page refresh'
  );
});

test('refreshMyListAfterToggle applies built view to the My List browse rows and count', () => {
  const source = read(MAIN_JS_PATH);
  const method = extractMethod(source, 'refreshMyListAfterToggle');
  assert.ok(method, 'refreshMyListAfterToggle must exist so My List does not stay stale');
  assert.match(method, /buildMyListView/);
  assert.match(method, /getMyList/);
  assert.match(
    method,
    /applyMyListBrowseView|renderContentRows/,
    'Must paint the updated My List tiles immediately'
  );
  assert.match(method, /statusText|applyMyListBrowseView/, 'Must update the "N in My List" header count');
});

test('loadVodHomeRows builds the My List tab from buildMyListView', () => {
  const method = extractMethod(read(MAIN_JS_PATH), 'loadVodHomeRows');
  assert.ok(method, 'loadVodHomeRows must exist');
  assert.match(method, /buildMyListView/);
});

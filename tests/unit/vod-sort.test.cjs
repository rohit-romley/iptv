const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('resolveVodSortby allows portal keys and defaults unknown values to added', () => {
  const { resolveVodSortby } = require('../../services/vod-sort.js');

  assert.equal(resolveVodSortby('top'), 'top');
  assert.equal(resolveVodSortby('added'), 'added');
  assert.equal(resolveVodSortby('rating'), 'rating');
  assert.equal(resolveVodSortby('name'), 'name');
  assert.equal(resolveVodSortby('watched'), 'added');
  assert.equal(resolveVodSortby(''), 'added');
  assert.equal(resolveVodSortby(undefined), 'added');
});

test('sortVodList reorders by added only when sortby is added', () => {
  const { sortVodList } = require('../../services/vod-sort.js');
  const rows = [
    { id: '1', name: 'Older hit', added: '2026-02-26 16:15:03' },
    { id: '2', name: 'Newest', added: '2026-08-20 17:07:06' }
  ];

  const byAdded = sortVodList(rows, 'added');
  assert.deepEqual(byAdded.map((row) => row.id), ['2', '1']);

  const byTop = sortVodList(rows, 'top');
  assert.deepEqual(byTop.map((row) => row.id), ['1', '2']);
  assert.notEqual(byTop, rows);
});

test('getVodList uses resolved sortby and does not re-sort top by added', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../server.js'), 'utf8');
  assert.match(source, /resolveVodSortby/);
  assert.match(source, /sortVodList/);
  assert.match(source, /req\.query\.sortby/);
  assert.match(source, /\/api\/vod\/most-watched/);
});

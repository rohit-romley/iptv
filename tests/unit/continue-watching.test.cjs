const test = require('node:test');
const assert = require('node:assert/strict');

test('Continue Watching row appears for in-progress history with tile fields', async () => {
  const { buildContinueWatchingRow } = await import('../../src/services/continue-watching.js');

  const history = [
    {
      id: '1003',
      type: 'vod',
      name: 'Iron Circuit',
      screenshot_uri: '/screenshots/demo/iron-circuit.jpg',
      logo: '/screenshots/demo/iron-circuit.jpg',
      description: 'A retired mechanic is forced back onto an illegal street-racing grid.',
      year: '2024',
      category_name: 'Action'
    }
  ];

  const row = buildContinueWatchingRow({
    history,
    getPosition: (id, type) => {
      if (String(id) === '1003' && type === 'vod') {
        return { position: 14, duration: 634 };
      }
      return null;
    }
  });

  assert.ok(row, 'row must be returned when history has an in-progress VOD title');
  assert.equal(row.id, 'continue-watching');
  assert.equal(row.title, 'Continue Watching');
  assert.equal(row.items.length, 1);
  assert.equal(row.items[0].id, '1003');
  assert.equal(row.items[0].name, 'Iron Circuit');
  assert.equal(row.items[0].screenshot_uri, '/screenshots/demo/iron-circuit.jpg');
  assert.equal(row.items[0].type, 'vod');
});

test('Continue Watching omits finished titles and items missing tile identity', async () => {
  const { buildContinueWatchingRow } = await import('../../src/services/continue-watching.js');

  const row = buildContinueWatchingRow({
    history: [
      { id: '1003', type: 'vod', name: 'Iron Circuit', screenshot_uri: '/screenshots/demo/iron-circuit.jpg' },
      { id: '1001', type: 'vod', name: 'Nebula Nights', screenshot_uri: '/screenshots/demo/nebula-nights.jpg' },
      { type: 'vod', name: 'No Id Title', screenshot_uri: '/screenshots/demo/missing.jpg' }
    ],
    getPosition: (id) => {
      if (String(id) === '1003') return { position: 14, duration: 634 };
      if (String(id) === '1001') return { position: 620, duration: 630 };
      return null;
    }
  });

  assert.ok(row, 'in-progress Iron Circuit must still produce a row');
  assert.deepEqual(row.items.map((item) => item.id), ['1003']);
  assert.equal(row.items[0].name, 'Iron Circuit');
  assert.ok(row.items[0].screenshot_uri);
});


test('Continue Watching omits click-only titles with no real progress', async () => {
  const { buildContinueWatchingRow } = await import('../../src/services/continue-watching.js');
  const row = buildContinueWatchingRow({
    history: [
      { id: 'kill', type: 'vod', name: 'Kill', screenshot_uri: '/k.jpg' }
    ],
    getPosition: () => null
  });
  assert.equal(row, null);
});

test('Continue Watching is the first Home content row when history has in-progress items', async () => {
  const { buildContinueWatchingRow, orderVodHomeGroups } = await import('../../src/services/continue-watching.js');

  const continueRow = buildContinueWatchingRow({
    history: [
      {
        id: '1003',
        type: 'vod',
        name: 'Iron Circuit',
        screenshot_uri: '/screenshots/demo/iron-circuit.jpg'
      }
    ],
    getPosition: (id, type) => {
      if (String(id) === '1003' && type === 'vod') {
        return { position: 37, duration: 634 };
      }
      return null;
    }
  });

  // Same insertion order as loadVodHomeRows: CW first, then numeric Stalker category ids.
  const movieGroups = {};
  movieGroups['continue-watching'] = continueRow;
  movieGroups['10'] = { id: '10', title: 'Movies', items: [{ id: '1001', name: 'Nebula Nights' }] };
  movieGroups['11'] = { id: '11', title: 'Series', items: [{ id: '2001', name: 'Night Shift' }] };
  movieGroups['14'] = { id: '14', title: 'Drama', items: [{ id: '1002', name: 'Harbor Lights' }] };
  movieGroups['15'] = { id: '15', title: 'Comedy', items: [{ id: '1006', name: 'Glass Orchard' }] };

  const ordered = orderVodHomeGroups(movieGroups);

  assert.equal(ordered[0].id, 'continue-watching');
  assert.equal(ordered[0].title, 'Continue Watching');
  assert.deepEqual(ordered.slice(1).map((group) => group.title), ['Movies', 'Series', 'Drama', 'Comedy']);
});

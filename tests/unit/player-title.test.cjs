const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const MAIN_JS_PATH = path.resolve(__dirname, '../../src/main.js');
const INDEX_HTML_PATH = path.resolve(__dirname, '../../index.html');

test('movie title uses the portal name', async () => {
  const { formatPlayerTitle } = await import('../../src/utils/player-title.js');
  assert.equal(
    formatPlayerTitle({ movie: { name: 'Iron Circuit' } }),
    'Iron Circuit'
  );
});

// QA D-1: language / quality tags never reach the player chrome.
test('movie and series titles are cleaned of language / quality suffixes', async () => {
  const { formatPlayerTitle } = await import('../../src/utils/player-title.js');
  assert.equal(
    formatPlayerTitle({ movie: { name: 'A Boyfriend to Die For (English)' } }),
    'A Boyfriend to Die For'
  );
  assert.equal(
    formatPlayerTitle({ movie: { name: 'RAGEBAIT (English) (4K)' } }),
    'RAGEBAIT'
  );
  assert.equal(
    formatPlayerTitle({
      series: { name: 'Reacher (Hindi) - HINDI | DUBBED SERIES' },
      season: { season_number: 1 },
      episode: { number: 4, name: 'Episode 4', tmdb: { name: 'In a Tree' } }
    }),
    'Reacher · S1:E4 In a Tree'
  );
});

test('episode label is S{n}:E{m} plus the best available episode name', async () => {
  const { formatPlayerTitle } = await import('../../src/utils/player-title.js');
  // TMDB name attached to the episode wins over the portal name.
  assert.equal(
    formatPlayerTitle({
      series: { name: 'Reacher (English)' },
      season: { season_number: 1 },
      episode: { number: 4, name: 'Episode 4', tmdb: { name: 'In a Tree' } }
    }),
    'Reacher · S1:E4 In a Tree'
  );
  // An explicit `episodeName` (season-meta cache lookup in main.js) wins over everything.
  assert.equal(
    formatPlayerTitle({
      series: { name: 'Reacher (English)' },
      season: { season_number: 1 },
      episode: { number: 4, name: 'Episode 4' },
      episodeName: 'In a Tree'
    }),
    'Reacher · S1:E4 In a Tree'
  );
  // Without TMDB the portal name is used (trailing dates stripped), else `Episode N`.
  assert.equal(
    formatPlayerTitle({
      series: { name: 'Reacher (English)' },
      season: { season_number: 1 },
      episode: { number: 4, name: 'Episode 4' }
    }),
    'Reacher · S1:E4 Episode 4'
  );
  assert.equal(
    formatPlayerTitle({
      series: { name: 'Reacher' },
      season: { season_number: 1 },
      episode: { number: 4 }
    }),
    'Reacher · S1:E4 Episode 4'
  );
  assert.equal(
    formatPlayerTitle({
      series: { name: 'Signal Lost' },
      season: { season_number: 2 },
      episode: { number: 2, name: 'Night Watch - 2024-01-03' }
    }),
    'Signal Lost · S2:E2 Night Watch'
  );
  // Legacy `ename` field is still honoured.
  assert.equal(
    formatPlayerTitle({
      series: { name: 'Signal Lost' },
      season: { season_number: 2 },
      episode: { number: 2, ename: 'Night Watch' }
    }),
    'Signal Lost · S2:E2 Night Watch'
  );
});

test('missing optional fields are omitted from the player title', async () => {
  const { formatPlayerTitle } = await import('../../src/utils/player-title.js');

  // No season → no `S` part.
  assert.equal(
    formatPlayerTitle({
      series: { name: 'Signal Lost' },
      episode: { number: 2, ename: 'Night Watch' }
    }),
    'Signal Lost · E2 Night Watch'
  );
  // No episode number → name only.
  assert.equal(
    formatPlayerTitle({
      series: { name: 'Signal Lost' },
      episode: { ename: 'Night Watch' }
    }),
    'Signal Lost · Night Watch'
  );
  assert.equal(
    formatPlayerTitle({
      series: { name: 'Signal Lost' },
      season: { season_number: 2 },
      episode: { name: 'Night Watch' }
    }),
    'Signal Lost · S2 Night Watch'
  );
  // No series → label only (next-up card).
  assert.equal(
    formatPlayerTitle({
      season: { season_number: 1 },
      episode: { episode_id: 5, name: 'Episode 5', tmdb: { name: 'No Apologies' } }
    }),
    'S1:E5 No Apologies'
  );
  assert.equal(
    formatPlayerTitle({
      episode: { episode_id: 3, name: 'Call Signs' }
    }),
    'E3 Call Signs'
  );
  assert.equal(formatPlayerTitle({ movie: {} }), '');
  assert.equal(formatPlayerTitle({}), '');
  assert.equal(formatPlayerTitle(), '');
});

test('player overlay wires formatter into chrome and hides the fake CC badge', () => {
  const main = fs.readFileSync(MAIN_JS_PATH, 'utf8');
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');

  assert.match(main, /formatPlayerTitle/);
  assert.match(main, /video-player-title/);
  assert.match(html, /id="video-player-title"/);
  assert.match(
    main,
    /subtitleManager\.showButton\(\s*true,\s*['"]vod['"]\s*\)/,
    'VOD/episode play must show the real CC control'
  );
  assert.match(main, /subtitleManager\.showButton\(\s*false/);
});

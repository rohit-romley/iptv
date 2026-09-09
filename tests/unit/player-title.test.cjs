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

test('episode with number and ename uses series name plus episode label', async () => {
  const { formatPlayerTitle } = await import('../../src/utils/player-title.js');
  assert.equal(
    formatPlayerTitle({
      series: { name: 'Signal Lost' },
      episode: { number: 2, ename: 'Night Watch' }
    }),
    'Signal Lost · E2 Night Watch'
  );
  assert.equal(
    formatPlayerTitle({
      series: { name: 'Signal Lost' },
      season: { season_number: 2 },
      episode: { number: 2, ename: 'Night Watch' }
    }),
    'Signal Lost · S2 E2 Night Watch'
  );
});

test('missing optional fields are omitted from the player title', async () => {
  const { formatPlayerTitle } = await import('../../src/utils/player-title.js');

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
      episode: { number: 2 }
    }),
    'Signal Lost · E2'
  );
  assert.equal(
    formatPlayerTitle({
      series: { name: 'Signal Lost' },
      season: { season_number: 2 },
      episode: { name: 'Night Watch' }
    }),
    'Signal Lost · S2 Night Watch'
  );
  assert.equal(
    formatPlayerTitle({
      episode: { episode_id: 3, name: 'Call Signs' }
    }),
    'E3 Call Signs'
  );
  assert.equal(formatPlayerTitle({ movie: {} }), '');
  assert.equal(formatPlayerTitle({}), '');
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

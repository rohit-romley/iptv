const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const MAIN_JS_PATH = path.resolve(__dirname, '../../src/main.js');
const INDEX_HTML_PATH = path.resolve(__dirname, '../../index.html');
const VIDEO_CSS_PATH = path.resolve(__dirname, '../../src/styles/video.css');

const SIGNAL_LOST_S2 = [
  { id: '3105', name: 'Relay', series_number: 1 },
  { id: '3106', name: 'Night Watch', series_number: 2 },
  { id: '3107', name: 'Landfall', series_number: 3 }
];

test('given season episodes and current id, picker returns the next episode or null', async () => {
  const { pickNextEpisode } = await import('../../src/utils/next-episode.js');

  const next = pickNextEpisode(SIGNAL_LOST_S2, '3106');
  assert.ok(next);
  assert.equal(String(next.id), '3107');
  assert.equal(next.name, 'Landfall');

  assert.equal(pickNextEpisode(SIGNAL_LOST_S2, '3107'), null);
  assert.equal(pickNextEpisode(SIGNAL_LOST_S2, '9999'), null);
  assert.equal(pickNextEpisode([], '3106'), null);
  assert.equal(pickNextEpisode(null, '3106'), null);
});

test('picker matches current episode by id or episode_id and uses list order', async () => {
  const { pickNextEpisode } = await import('../../src/utils/next-episode.js');

  const mapped = [
    { id: '3105', episode_id: '3105', name: 'Relay', number: '1' },
    { id: '3106', episode_id: '3106', name: 'Night Watch', number: '2' },
    { id: '3107', episode_id: '3107', name: 'Landfall', number: '3' }
  ];

  const next = pickNextEpisode(mapped, 3106);
  assert.equal(String(next.id), '3107');

  const byEpisodeId = pickNextEpisode(
    [
      { episode_id: 'a', name: 'One' },
      { episode_id: 'b', name: 'Two' }
    ],
    'a'
  );
  assert.equal(byEpisodeId.name, 'Two');
});

test('picker advances 1 to 2 to 3 by episode number even when the list is unsorted', async () => {
  const { pickNextEpisode } = await import('../../src/utils/next-episode.js');

  const reversed = [
    { id: '3107', name: 'Landfall', number: '3' },
    { id: '3106', name: 'Night Watch', number: '2' },
    { id: '3105', name: 'Relay', number: '1' }
  ];

  const fromOne = pickNextEpisode(reversed, '3105', {
    currentEpisode: reversed[2]
  });
  assert.equal(String(fromOne.id), '3106');
  assert.equal(fromOne.name, 'Night Watch');

  const fromTwo = pickNextEpisode(reversed, '3106', {
    currentEpisode: reversed[1]
  });
  assert.equal(String(fromTwo.id), '3107');
  assert.equal(fromTwo.name, 'Landfall');

  assert.equal(
    pickNextEpisode(reversed, '3107', { currentEpisode: reversed[0] }),
    null
  );
});

test('picker uses current episode number when several rows share the same id', async () => {
  const { pickNextEpisode } = await import('../../src/utils/next-episode.js');

  const sharedId = [
    { id: '4401', number: '1', name: 'Pilot' },
    { id: '4401', number: '2', name: 'Second' },
    { id: '4401', number: '3', name: 'Third' }
  ];

  const next = pickNextEpisode(sharedId, '4401', { currentEpisode: sharedId[1] });
  assert.ok(next);
  assert.equal(next.name, 'Third');
});

test('next-season fallback prefers the lowest episode number, not raw list[0]', async () => {
  const { pickNextEpisode } = await import('../../src/utils/next-episode.js');

  const season1 = [
    { id: '1', number: '1', name: 'One' },
    { id: '2', number: '2', name: 'Two' }
  ];
  const season2 = [
    { id: '4', number: '2', name: 'S2E2' },
    { id: '3', number: '1', name: 'S2E1' }
  ];

  const next = pickNextEpisode(season1, '2', { nextSeasonEpisodes: season2 });
  assert.ok(next);
  assert.equal(next.name, 'S2E1');
});

test('picker returns first episode of the next season when that list is already provided', async () => {
  const { pickNextEpisode } = await import('../../src/utils/next-episode.js');

  const season1 = [
    { id: '3101', name: 'The Opening Signal' },
    { id: '3104', name: 'The Empty Frequency' }
  ];
  const season2 = [
    { id: '3105', name: 'Relay' },
    { id: '3106', name: 'Night Watch' }
  ];

  const next = pickNextEpisode(season1, '3104', { nextSeasonEpisodes: season2 });
  assert.ok(next);
  assert.equal(String(next.id), '3105');
  assert.equal(next.name, 'Relay');

  assert.equal(pickNextEpisode(season1, '3104', { nextSeasonEpisodes: [] }), null);
});

test('player overlay wires a Next control that plays the next episode', () => {
  const main = fs.readFileSync(MAIN_JS_PATH, 'utf8');
  const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8');
  const css = fs.readFileSync(VIDEO_CSS_PATH, 'utf8');

  assert.match(main, /pickNextEpisode/);
  assert.match(main, /video-next-episode/);
  assert.match(html, /id="video-next-episode"/);
  assert.match(css, /video-next-episode/);
  assert.match(main, /playEpisode/);
});

function extractMethod(source, methodName) {
  const asyncStart = source.indexOf('\n  async ' + methodName + '(');
  const syncStart = source.indexOf('\n  ' + methodName + '(');
  const start = asyncStart !== -1 ? asyncStart + 1 : (syncStart !== -1 ? syncStart + 1 : -1);
  if (start === -1) return null;
  const paren = source.indexOf('(', start);
  if (paren === -1) return null;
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

test('Next plays the following episode from the start, not the previous timestamp', () => {
  const main = fs.readFileSync(MAIN_JS_PATH, 'utf8');
  const playNext = extractMethod(main, 'playNextEpisode');
  const playEpisode = extractMethod(main, 'playEpisode');
  const resolve = extractMethod(main, 'resolveNextEpisodeTarget');

  assert.ok(playNext, 'playNextEpisode must exist');
  assert.ok(playEpisode, 'playEpisode must exist');
  assert.match(playNext, /startFromBeginning:\s*true/);
  assert.match(playEpisode, /options\s*=\s*options\s*\|\|\s*\{\}/);
  assert.match(
    playEpisode,
    /if\s*\(\s*!options\.startFromBeginning\s*\)[\s\S]*restorePlaybackPosition/
  );
  assert.match(resolve, /currentEpisode/);
});

test('loadSource starts a new episode at 0 instead of copying the current video time', () => {
  const player = fs.readFileSync(path.resolve(__dirname, '../../src/services/video-player.js'), 'utf8');
  const loadSource = extractMethod(player, 'loadSource');
  assert.ok(loadSource, 'loadSource must exist');
  assert.equal(
    /getCurrentTime\s*\(/.test(loadSource),
    false,
    'Reusing the overlay video element must not carry currentTime into a new source'
  );
});

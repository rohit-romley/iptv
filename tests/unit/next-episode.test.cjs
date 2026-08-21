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

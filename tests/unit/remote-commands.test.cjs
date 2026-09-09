const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const REMOTE_COMMANDS_PATH = path.resolve(__dirname, '../../services/remote-commands.js');

function loadFreshQueue() {
  delete require.cache[REMOTE_COMMANDS_PATH];
  return require(REMOTE_COMMANDS_PATH);
}

test('remote command queue enqueues commands with increasing sequence ids', () => {
  const queue = loadFreshQueue();

  const first = queue.enqueueCommand('play-vod', { id: '101', name: 'Movie A', extra: 'ignored' });
  const second = queue.enqueueCommand('play-live', { id: '202', name: 'Channel A' });

  assert.equal(first.seq, 1);
  assert.equal(second.seq, 2);
  assert.deepEqual(queue.getEventsAfter(0).map(command => command.seq), [1, 2]);
  assert.deepEqual(queue.getEventsAfter(1).map(command => command.seq), [2]);
});

test('remote command queue rejects unknown command types', () => {
  const queue = loadFreshQueue();

  assert.throws(
    () => queue.enqueueCommand('delete-everything', { id: '101' }),
    /Unsupported remote command/
  );
});

test('remote command queue sanitizes payloads to playback-safe fields', () => {
  const queue = loadFreshQueue();

  const command = queue.enqueueCommand('play-vod', {
    id: 101,
    name: 'Movie A',
    screenshot_uri: 'http://example.test/poster.jpg',
    logo: 'http://example.test/logo.jpg',
    cmd: 'secret stream command',
    token: 'secret token',
    nested: { unsafe: true }
  });

  assert.deepEqual(command.payload, {
    id: '101',
    name: 'Movie A',
    screenshot_uri: 'http://example.test/poster.jpg',
    logo: 'http://example.test/logo.jpg'
  });
});

test('remote command queue supports episode playback commands', () => {
  const queue = loadFreshQueue();

  const command = queue.enqueueCommand('play-episode', {
    seriesId: 10,
    seriesName: 'Show',
    seasonId: 20,
    seasonName: 'Season 1',
    episodeId: 30,
    episodeName: 'Pilot',
    unsafe: 'ignored'
  });

  assert.deepEqual(command.payload, {
    seriesId: '10',
    seriesName: 'Show',
    seasonId: '20',
    seasonName: 'Season 1',
    episodeId: '30',
    episodeName: 'Pilot'
  });
});

test('episode command keeps startFromBeginning as a boolean', () => {
  const queue = loadFreshQueue();

  const command = queue.enqueueCommand('play-episode', {
    seriesId: 10,
    seasonId: 20,
    episodeId: 30,
    startFromBeginning: true,
    unsafe: 'ignored'
  });

  assert.equal(command.payload.startFromBeginning, true);
  assert.equal(command.payload.unsafe, undefined);

  const defaultStart = queue.enqueueCommand('play-episode', {
    seriesId: 10,
    seasonId: 20,
    episodeId: 31
  });
  assert.equal(defaultStart.payload.startFromBeginning, undefined);
});

test('remote command queue supports player control commands', () => {
  const queue = loadFreshQueue();

  const pause = queue.enqueueCommand('player-control', { action: 'pause' });
  const seek = queue.enqueueCommand('player-control', { action: 'seek', time: 42 });
  const relativeSeek = queue.enqueueCommand('player-control', { action: 'seek-relative', delta: -30 });
  const fullscreen = queue.enqueueCommand('player-control', { action: 'fullscreen-toggle' });
  const mute = queue.enqueueCommand('player-control', { action: 'mute-toggle' });

  assert.deepEqual(pause.payload, { action: 'pause' });
  assert.deepEqual(seek.payload, { action: 'seek', time: 42 });
  assert.deepEqual(relativeSeek.payload, { action: 'seek-relative', delta: -30 });
  assert.deepEqual(fullscreen.payload, { action: 'fullscreen-toggle' });
  assert.deepEqual(mute.payload, { action: 'mute-toggle' });
  assert.throws(
    () => queue.enqueueCommand('player-control', { action: 'seek', time: -1 }),
    /Seek command requires/
  );
  assert.throws(
    () => queue.enqueueCommand('player-control', { action: 'seek-relative', delta: 'nope' }),
    /Relative seek command requires/
  );
});

test('remote playback status can be updated and read', () => {
  const queue = loadFreshQueue();

  const status = queue.updatePlaybackStatus({
    state: 'playing',
    title: 'Movie A',
    subtitle: '2026',
    type: 'vod',
    currentTime: 12.5,
    duration: 90,
    muted: true,
    isFullscreen: true
  });

  assert.equal(status.state, 'playing');
  assert.equal(status.title, 'Movie A');
  assert.equal(status.currentTime, 12.5);
  assert.equal(queue.getPlaybackStatus().duration, 90);
  assert.equal(queue.getPlaybackStatus().muted, true);
  assert.equal(queue.getPlaybackStatus().isFullscreen, true);
});

test('remote playback status can clear previous text values', () => {
  const queue = loadFreshQueue();

  queue.updatePlaybackStatus({
    state: 'playing',
    title: 'Movie A',
    subtitle: '2026',
    type: 'vod'
  });
  const status = queue.updatePlaybackStatus({
    state: 'idle',
    title: '',
    subtitle: '',
    type: '',
    currentTime: 0,
    duration: 0
  });

  assert.equal(status.title, '');
  assert.equal(status.subtitle, '');
  assert.equal(status.type, '');
});

test('remote command queue caps retained history', () => {
  const queue = loadFreshQueue();

  for (let i = 0; i < 125; i += 1) {
    queue.enqueueCommand('ping', { id: i });
  }

  const events = queue.getEventsAfter(0);
  assert.equal(events.length, 100);
  assert.equal(events[0].seq, 26);
  assert.equal(events[events.length - 1].seq, 125);
});

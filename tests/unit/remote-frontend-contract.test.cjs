const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const MAIN_JS_PATH = path.resolve(__dirname, '../../src/main.js');

test('remote mode is detected from /remote path', () => {
  const source = fs.readFileSync(MAIN_JS_PATH, 'utf8');
  assert.match(source, /pathname\s*===\s*['"]\/remote['"]/);
});

test('remote mode sends VOD and live playback commands instead of local playback', () => {
  const source = fs.readFileSync(MAIN_JS_PATH, 'utf8');

  assert.match(source, /sendRemoteCommand\(['"]play-vod['"]/);
  assert.match(source, /sendRemoteCommand\(['"]play-live['"]/);
  assert.match(source, /isRemoteController[\s\S]{0,250}sendRemoteCommand\(['"]play-live['"]/);
});

test('tv receiver polls remote events and dispatches playback commands', () => {
  const source = fs.readFileSync(MAIN_JS_PATH, 'utf8');

  assert.match(source, /startRemoteReceiver/);
  assert.match(source, /\/api\/remote\/events\?after=/);
  assert.match(source, /case ['"]play-vod['"]/);
  assert.match(source, /case ['"]play-live['"]/);
  assert.match(source, /case ['"]play-episode['"]/);
  assert.match(source, /case ['"]player-control['"]/);
  assert.match(source, /case ['"]close-player['"]/);
});

test('remote page polls playback status and exposes transport controls', () => {
  const source = fs.readFileSync(MAIN_JS_PATH, 'utf8');

  assert.match(source, /createRemoteStatusPanel/);
  assert.match(source, /startRemoteStatusPolling/);
  assert.match(source, /\/api\/remote\/status/);
  assert.match(source, /remote-toggle-play-btn/);
  assert.match(source, /remote-stop-btn/);
  assert.match(source, /remote-seek-range/);
  assert.match(source, /remote-back-30-btn/);
  assert.match(source, /remote-forward-30-btn/);
  assert.match(source, /remote-mute-btn/);
  assert.match(source, /remote-fullscreen-btn/);
});

test('tv receiver handles enhanced remote player controls', () => {
  const source = fs.readFileSync(MAIN_JS_PATH, 'utf8');

  assert.match(source, /case ['"]seek-relative['"]/);
  assert.match(source, /case ['"]mute-toggle['"]/);
  assert.match(source, /case ['"]fullscreen-toggle['"]/);
  assert.match(source, /enterRemoteFullscreen/);
  assert.match(source, /exitRemoteFullscreen/);
});

test('tv receiver handles remote autoplay blocking without alerting', () => {
  const source = fs.readFileSync(MAIN_JS_PATH, 'utf8');

  assert.match(source, /startVideoPlayback/);
  assert.match(source, /isAutoplayBlockedError/);
  assert.match(source, /setupTvPlaybackActivation/);
  assert.match(source, /tv-playback-activation/);
  assert.match(source, /armTvPlaybackActivation/);
  assert.match(source, /showRemotePlaybackPrompt/);
  assert.match(source, /resumeBlockedPlaybackFromTv/);
  assert.match(source, /remotePlaybackResumeInProgress/);
  assert.match(source, /remotePlaybackCommandActive/);
  assert.match(source, /isTvActivationKey/);
  assert.match(source, /29443/);
  assert.match(source, /Press OK on the TV to start/);
  assert.match(source, /The TV still blocked playback/);
});

test('tv receiver reports browser video diagnostics back to the server', () => {
  const mainSource = fs.readFileSync(MAIN_JS_PATH, 'utf8');
  const videoPlayerSource = fs.readFileSync(path.resolve(__dirname, '../../src/services/video-player.js'), 'utf8');

  assert.match(mainSource, /setupTvDebugLogging/);
  assert.match(mainSource, /sendTvDebugLog/);
  assert.match(mainSource, /\/api\/tv-debug\/log/);
  assert.match(mainSource, /video-heartbeat/);
  assert.match(mainSource, /'waiting'/);
  assert.match(mainSource, /'stalled'/);
  assert.match(mainSource, /readyState/);
  assert.match(mainSource, /networkState/);
  assert.match(mainSource, /iptv-hls-event/);
  assert.match(videoPlayerSource, /emitHlsDebugEvent/);
  assert.match(videoPlayerSource, /manifest-loaded/);
  assert.match(videoPlayerSource, /level-switched/);
});

test('legacy tv mode prefers native HLS over HLS.js MSE playback', () => {
  const videoPlayerSource = fs.readFileSync(path.resolve(__dirname, '../../src/services/video-player.js'), 'utf8');
  const serverSource = fs.readFileSync(path.resolve(__dirname, '../../server.js'), 'utf8');

  assert.match(videoPlayerSource, /shouldPreferNativeHls/);
  assert.match(videoPlayerSource, /get\(['"]tv['"]\)\s*===\s*['"]legacy['"]/);
  assert.match(videoPlayerSource, /getNativeHlsSourceUrl/);
  assert.match(videoPlayerSource, /\/vod-native\/\$\{match\[1\]\}\.m3u8/);
  assert.match(videoPlayerSource, /loadNativeHlsSource/);
  assert.match(videoPlayerSource, /native-hls-selected/);
  assert.match(videoPlayerSource, /native-hls-failed/);
  assert.match(videoPlayerSource, /legacy_tv_mode/);
  assert.match(serverSource, /\/vod-native\/:id\.m3u8/);
  assert.match(serverSource, /stripSubtitles/);
  assert.match(serverSource, /TYPE=SUBTITLES/);
});

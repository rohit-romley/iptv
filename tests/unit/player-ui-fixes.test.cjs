const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Task A — Player UI fixes (A1..A5). Static contract tests: video-player.js
// cannot be imported in Node (logger touches `window` at module load), so we
// assert on source text following tests/unit/content-card-preview.test.cjs.

const VIDEO_PLAYER = path.resolve(__dirname, '../../src/services/video-player.js');
const VIDEO_CSS = path.resolve(__dirname, '../../src/styles/video.css');
const COMPONENTS_CSS = path.resolve(__dirname, '../../src/styles/components.css');
const INDEX_HTML = path.resolve(__dirname, '../../index.html');

function extractMethod(source, methodName) {
  const asyncStart = source.indexOf('\n  async ' + methodName + '(');
  const syncStart = source.indexOf('\n  ' + methodName + '(');
  const start = asyncStart !== -1 ? asyncStart + 1 : (syncStart !== -1 ? syncStart + 1 : -1);
  if (start === -1) return null;
  const paren = source.indexOf('(', start);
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

function cssBlock(source, selector) {
  const needle = '\n' + selector + ' {';
  const start = source.indexOf(needle);
  if (start === -1) return null;
  const brace = source.indexOf('{', start);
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

// A1. CC/Subtitles button must be clickable inside the pointer-events:none controls bar.
test('A1: subtitle button re-enables pointer events', () => {
  const css = fs.readFileSync(VIDEO_CSS, 'utf8');
  const btn = cssBlock(css, '.subtitle-btn');
  assert.ok(btn, '.subtitle-btn rules must exist');
  assert.match(btn, /pointer-events:\s*auto/);
});

test('A1: controls bar still passes through clicks; close button stays outside it', () => {
  const css = fs.readFileSync(VIDEO_CSS, 'utf8');
  const controls = cssBlock(css, '.video-overlay-controls');
  assert.ok(controls, '.video-overlay-controls rules must exist');
  assert.match(controls, /pointer-events:\s*none/);

  const html = fs.readFileSync(INDEX_HTML, 'utf8');
  const closeIdx = html.indexOf('id="video-overlay-close"');
  const controlsIdx = html.indexOf('<div class="video-overlay-controls">');
  assert.ok(closeIdx !== -1 && controlsIdx !== -1);
  assert.ok(closeIdx < controlsIdx, 'close button must live outside the controls container');
});

// A2. Fatal stream failures must render a visible message inside #video-overlay.
test('A2: overlay markup has a hidden player-message element', () => {
  const html = fs.readFileSync(INDEX_HTML, 'utf8');
  assert.match(html, /id="video-error-message"/);
  assert.match(html, /id="video-error-message"[^>]*class="player-message"/);
  assert.match(html, /id="video-error-message"[^>]*hidden/);
});

test('A2: error message is styled and hidden by default', () => {
  const css = fs.readFileSync(VIDEO_CSS, 'utf8');
  const block = cssBlock(css, '#video-error-message');
  assert.ok(block, '#video-error-message rules must exist');
  assert.match(block, /position:\s*absolute/);
  assert.match(css, /#video-error-message\[hidden\]\s*\{[^}]*display:\s*none/);
});

test('A2: loadSource failure surfaces a visible error and keeps console logging', () => {
  const source = fs.readFileSync(VIDEO_PLAYER, 'utf8');
  const loadSource = extractMethod(source, 'loadSource');
  assert.ok(loadSource, 'loadSource must exist');
  assert.match(loadSource, /clearPlayerError\s*\(/);
  assert.match(loadSource, /showPlayerError\s*\(/);
  assert.match(loadSource, /logger\.video\.error\('Failed to load video source'/);
});

test('A2: unrecoverable fatal HLS errors surface a visible error', () => {
  const source = fs.readFileSync(VIDEO_PLAYER, 'utf8');
  const handlers = extractMethod(source, 'setupHlsEventHandlers');
  assert.ok(handlers, 'setupHlsEventHandlers must exist');
  assert.match(handlers, /Unrecoverable HLS error/);
  assert.match(handlers, /showPlayerError\s*\(/);

  const refresh = extractMethod(source, 'refreshManifestWithNewToken');
  assert.ok(refresh, 'refreshManifestWithNewToken must exist');
  assert.match(refresh, /showPlayerError\s*\(/);
});

test('A2: error message states host/status and suggests retry', () => {
  const source = fs.readFileSync(VIDEO_PLAYER, 'utf8');
  const formatter = extractMethod(source, 'formatStreamErrorMessage');
  assert.ok(formatter, 'formatStreamErrorMessage must exist');
  // Behavioral: the formatter is pure (params + URL only), so evaluate it.
  const bodyStart = formatter.indexOf('{');
  const body = formatter.slice(bodyStart + 1, formatter.lastIndexOf('}'));
  assert.doesNotMatch(body, /this\./, 'formatter must stay pure for behavioral testing');
  const format = new Function('sourceUrl', 'error', body);

  const withHostStatus = format('http://stream.example.com:8080/vod/123', { response: { status: 500 } });
  assert.ok(withHostStatus.includes('stream.example.com:8080'), 'message must name the failing host: ' + withHostStatus);
  assert.ok(withHostStatus.includes('(HTTP 500)'), 'message must carry the status shape "(HTTP NNN)": ' + withHostStatus);
  assert.ok(/retry/i.test(withHostStatus), 'message must suggest retry: ' + withHostStatus);

  const codeForm = format('http://stream.example.com/vod/123', { response: { code: 403 } });
  assert.ok(codeForm.includes('(HTTP 403)'), 'response.code must also feed the status: ' + codeForm);

  const withDetails = format('http://stream.example.com/vod/123', { details: 'manifestLoadError' });
  assert.ok(withDetails.includes('manifestLoadError'), 'known failure detail must be stated: ' + withDetails);

  const unknown = format('/vod/123', {});
  assert.ok(!/\(HTTP/.test(unknown), 'no status invented when unknown: ' + unknown);
  assert.ok(/retry/i.test(unknown), 'retry hint present even without host/status: ' + unknown);
  assert.ok(unknown.startsWith('Stream failed to load'), 'generic fallback wording: ' + unknown);
});

test('Finding 1: consecutive fatal network errors are bounded and surfaced', () => {
  const source = fs.readFileSync(VIDEO_PLAYER, 'utf8');
  assert.match(source, /consecutiveFatalNetworkErrors\s*=\s*0/);
  assert.match(source, /maxConsecutiveFatalNetworkErrors\s*=\s*\d+/);

  const handlers = extractMethod(source, 'setupHlsEventHandlers');
  assert.ok(handlers, 'setupHlsEventHandlers must exist');
  const networkBranch = handlers.slice(handlers.indexOf('NETWORK_ERROR'));
  assert.match(networkBranch, /consecutiveFatalNetworkErrors\s*\+=\s*1/);
  assert.match(networkBranch, /consecutiveFatalNetworkErrors\s*===\s*this\.maxConsecutiveFatalNetworkErrors/);
  assert.match(networkBranch, /showPlayerError\s*\(/);
  // Recovery still attempted; 403 token-refresh path untouched.
  assert.match(networkBranch, /this\.hls\.startLoad\(\)/);
  assert.match(networkBranch, /refreshManifestWithNewToken\(\)/);
  // Streak resets on healthy progress.
  const resets = handlers.match(/consecutiveFatalNetworkErrors\s*=\s*0/g) || [];
  assert.ok(resets.length >= 2, 'streak must reset on manifest + fragment loads');
});

test('Finding 1: 403 refresh and media-error recovery stay silent', () => {
  const source = fs.readFileSync(VIDEO_PLAYER, 'utf8');
  const handlers = extractMethod(source, 'setupHlsEventHandlers');
  assert.ok(handlers, 'setupHlsEventHandlers must exist');
  const tokenLine = handlers.indexOf('Token expired (403)');
  const refreshCall = handlers.indexOf('refreshManifestWithNewToken()', tokenLine);
  const refresh = handlers.slice(tokenLine, refreshCall + 'refreshManifestWithNewToken()'.length);
  assert.ok(refresh.length > 0, '403 refresh sub-branch must exist');
  assert.doesNotMatch(refresh, /showPlayerError/);
  assert.doesNotMatch(refresh, /consecutiveFatalNetworkErrors/);
  const mediaBranch = handlers.slice(handlers.indexOf('MEDIA_ERROR'), handlers.indexOf('Unrecoverable HLS error'));
  assert.ok(mediaBranch.length > 0, 'media-error branch must exist');
  assert.doesNotMatch(mediaBranch, /showPlayerError/);
  assert.match(mediaBranch, /recoverMediaError\(\)/);
});

// A3. User-gesture plays must start unmuted; mute only for autoplay-without-gesture.
test('A3: gesture-initiated plays start unmuted with volume preserved', () => {
  const source = fs.readFileSync(VIDEO_PLAYER, 'utf8');
  const loadSource = extractMethod(source, 'loadSource');
  const playHtml = extractMethod(source, 'playHtmlVideo');
  const helper = extractMethod(source, 'ensureUnmutedForUserGesture');
  const gesture = extractMethod(source, 'hasUserGesture');
  assert.ok(loadSource && playHtml && helper && gesture, 'loadSource/playHtmlVideo/helpers must exist');
  assert.match(loadSource, /ensureUnmutedForUserGesture\s*\(/);
  assert.match(playHtml, /ensureUnmutedForUserGesture\s*\(/);
  assert.match(helper, /hasUserGesture\s*\(\)/);
  assert.match(gesture, /userActivation/);
  assert.match(gesture, /isActive/);
  assert.match(helper, /\.muted\s*=\s*false/);
  assert.doesNotMatch(helper, /\.volume\s*=/);
});

test('A3: video-player never force-mutes outside the explicit mute() action', () => {
  const source = fs.readFileSync(VIDEO_PLAYER, 'utf8');
  const mute = extractMethod(source, 'mute');
  assert.ok(mute, 'mute() must exist');
  const rest = source.replace(mute, '');
  assert.doesNotMatch(rest, /\.muted\s*=\s*true/);
});

// A4. Pause with no video element is benign — no ERROR spam.
test('A4: pauseHtmlVideo downgrades the no-element guard', () => {
  const source = fs.readFileSync(VIDEO_PLAYER, 'utf8');
  const pause = extractMethod(source, 'pauseHtmlVideo');
  assert.ok(pause, 'pauseHtmlVideo must exist');
  assert.doesNotMatch(pause, /logger\.video\.error/);
  assert.match(pause, /logger\.video\.debug/);
  assert.match(pause, /\.pause\(\)/);
});

// A5. Hover preview must stay contained without breaking reveal/buttons.
test('A5: hover preview is contained within its own card', () => {
  const css = fs.readFileSync(COMPONENTS_CSS, 'utf8');
  const preview = cssBlock(css, '.content-card-preview');
  assert.ok(preview, '.content-card-preview rules must exist');
  assert.match(preview, /max-height:\s*100%/);
  assert.match(preview, /overflow:\s*hidden/);
});

test('A5: hover reveal and action buttons still work', () => {
  const css = fs.readFileSync(COMPONENTS_CSS, 'utf8');
  const hover = cssBlock(css, '.content-card:hover .content-card-preview');
  assert.ok(hover, 'hover preview rules must exist');
  assert.match(hover, /opacity:\s*1/);
  assert.match(hover, /visibility:\s*visible/);
  assert.match(hover, /pointer-events:\s*auto/);
});

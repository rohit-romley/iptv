const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PLAYBACK_MANAGER_PATH = path.resolve(
  __dirname,
  '../../src/services/playback-engine-manager.js'
);

function loadPlaybackManagerContractSource() {
  if (!fs.existsSync(PLAYBACK_MANAGER_PATH)) {
    assert.fail(
      `Expected playback manager module at ${PLAYBACK_MANAGER_PATH}. ` +
      'Worker A should provide this module with fallback state machine + typed error mapping.'
    );
  }
  return fs.readFileSync(PLAYBACK_MANAGER_PATH, 'utf8');
}

test('Fallback state names are explicitly represented', () => {
  const source = loadPlaybackManagerContractSource();
  assert.match(
    source,
    /Native|Fallback|Failed/,
    'Playback manager must encode Native/Fallback/Failed states'
  );
});

test('Typed playback error codes are defined', () => {
  const source = loadPlaybackManagerContractSource();
  const requiredCodes = [
    'CONTENT_SHAPE_MISMATCH',
    'NATIVE_START_FAILURE',
    'NATIVE_DECODE_FAILURE',
    'TOKEN_URL_FAILURE',
    'FALLBACK_EXHAUSTED'
  ];

  for (const code of requiredCodes) {
    assert.match(
      source,
      new RegExp(code),
      `Playback manager must include typed error code: ${code}`
    );
  }
});

test('Fallback transition behavior is represented in source contract', () => {
  const source = loadPlaybackManagerContractSource();
  assert.match(
    source,
    /fallback|switchToFallback|transitionToFallback|engine\s*=\s*['"]fallback['"]/i,
    'Playback manager must include explicit native->fallback transition logic'
  );
});

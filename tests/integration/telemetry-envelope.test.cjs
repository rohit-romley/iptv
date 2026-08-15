const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const CANDIDATE_FILES = [
  path.resolve(__dirname, '../../src/services/playback-telemetry.js'),
  path.resolve(__dirname, '../../src/services/playback-engine-manager.js'),
  path.resolve(__dirname, '../../electron/native-playback-manager.js')
];

test('playback telemetry envelope includes required fields (if implemented)', (t) => {
  const existing = CANDIDATE_FILES.filter((file) => fs.existsSync(file));
  if (existing.length === 0) {
    t.skip('No playback telemetry module present yet');
    return;
  }

  const combinedSource = existing.map((file) => fs.readFileSync(file, 'utf8')).join('\n');
  const requiredFields = [
    'contentId',
    'categoryId',
    'isSeries',
    'seasonId',
    'episodeId',
    'engine',
    'errorCode',
    'manifestInfo',
    'fallbackUsed'
  ];

  for (const field of requiredFields) {
    assert.match(
      combinedSource,
      new RegExp(field),
      `Telemetry envelope should include field: ${field}`
    );
  }
});

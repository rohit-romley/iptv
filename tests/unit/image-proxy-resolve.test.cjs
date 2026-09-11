const test = require('node:test');
const assert = require('node:assert/strict');

// Task C (C2): channel logos arrive as bare filenames and must resolve to the
// portal's misc/logos dir (verified live: .../misc/logos/{120,320,original}/
// all return 200; 120px is smallest and suits tiles).
const server = require('../../server.js');

server.configure({
  STB_HOSTNAME: 'tv.example.com',
  STB_PORT: '80',
  STB_CONTEXT_PATH: '/stalker_portal'
});
const { resolveImageUrl, resolveLogoFallbackUrl } = server;

test('bare logo filenames resolve to misc/logos/120 under the context path', () => {
  assert.equal(
    resolveImageUrl('73942.jpeg').toString(),
    'http://tv.example.com/stalker_portal/misc/logos/120/73942.jpeg'
  );
  assert.equal(
    resolveImageUrl('73924.png').toString(),
    'http://tv.example.com/stalker_portal/misc/logos/120/73924.png'
  );
});

test('portal-absolute paths (VOD screenshots) keep host-root resolution', () => {
  assert.equal(
    resolveImageUrl('/stalker_portal/screenshots/4946/494524.jpg').toString(),
    'http://tv.example.com/stalker_portal/screenshots/4946/494524.jpg'
  );
});

test('absolute URLs pass through untouched', () => {
  assert.equal(
    resolveImageUrl('http://other.com/x.jpg').toString(),
    'http://other.com/x.jpg'
  );
});

test('already-qualified misc/logos refs are not double-prefixed', () => {
  assert.equal(
    resolveImageUrl('misc/logos/320/73942.jpeg').toString(),
    'http://tv.example.com/stalker_portal/misc/logos/320/73942.jpeg'
  );
});

test('bare filenames get an original-size fallback; qualified refs do not', () => {
  assert.equal(
    resolveLogoFallbackUrl('73942.jpeg'),
    'http://tv.example.com/stalker_portal/misc/logos/original/73942.jpeg'
  );
  assert.equal(resolveLogoFallbackUrl('/stalker_portal/screenshots/4946/494524.jpg'), null);
  assert.equal(resolveLogoFallbackUrl('http://other.com/x.jpg'), null);
  assert.equal(resolveLogoFallbackUrl('misc/logos/120/73942.jpeg'), null);
});

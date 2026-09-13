const test = require('node:test');
const assert = require('node:assert/strict');

const {
  isAllowedImageHost,
  isExternalImageHost,
  EXTERNAL_IMAGE_HOSTS,
  EXTERNAL_IMAGE_CACHE_CONTROL
} = require('../../services/image-allowlist.js');

const PORTAL = 'tv.example.net';

test('same-domain rule is preserved (exact host and portal subdomain suffix)', () => {
  assert.equal(isAllowedImageHost('tv.example.net', PORTAL), true);
  assert.equal(isAllowedImageHost('cdn.tv.example.net', PORTAL), true);
  assert.equal(isAllowedImageHost('TV.EXAMPLE.NET', PORTAL), true);
  assert.equal(isAllowedImageHost('xtv.example.net', PORTAL), false);
  assert.equal(isAllowedImageHost('tv.example.net.evil.com', PORTAL), false);
});

test('TMDB and YouTube thumbnail hosts are allowed by exact hostname', () => {
  assert.equal(isAllowedImageHost('image.tmdb.org', PORTAL), true);
  assert.equal(isAllowedImageHost('img.youtube.com', PORTAL), true);
  assert.equal(isAllowedImageHost('i.ytimg.com', PORTAL), true);
  assert.deepEqual([...EXTERNAL_IMAGE_HOSTS].sort(), ['i.ytimg.com', 'image.tmdb.org', 'img.youtube.com']);
});

test('look-alike and unrelated hosts are blocked', () => {
  assert.equal(isAllowedImageHost('evil-image.tmdb.org.attacker.com', PORTAL), false);
  assert.equal(isAllowedImageHost('image.tmdb.org.evil.com', PORTAL), false);
  assert.equal(isAllowedImageHost('notimage.tmdb.org', PORTAL), false);
  assert.equal(isAllowedImageHost('www.themoviedb.org', PORTAL), false);
  assert.equal(isAllowedImageHost('youtube.com', PORTAL), false);
  assert.equal(isAllowedImageHost('example.com', PORTAL), false);
  assert.equal(isAllowedImageHost('', PORTAL), false);
  assert.equal(isAllowedImageHost(null, PORTAL), false);
});

test('an empty portal hostname never turns the same-domain rule into allow-all', () => {
  assert.equal(isAllowedImageHost('example.com', ''), false);
  assert.equal(isAllowedImageHost('example.com', null), false);
  assert.equal(isAllowedImageHost('image.tmdb.org', ''), true);
});

test('isExternalImageHost flags only the allow-listed third-party hosts', () => {
  assert.equal(isExternalImageHost('image.tmdb.org'), true);
  assert.equal(isExternalImageHost('I.YTIMG.COM'), true);
  assert.equal(isExternalImageHost(PORTAL), false);
  assert.equal(EXTERNAL_IMAGE_CACHE_CONTROL, 'public, max-age=86400, immutable');
});

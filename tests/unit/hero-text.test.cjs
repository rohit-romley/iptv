const test = require('node:test');
const assert = require('node:assert/strict');

// Task G fix round 1: hero copy + render-token guard are pure functions.

test('hero render guard: only the latest token may paint', async () => {
  const { createHeroRenderGuard, isCurrentHeroRender } = await import('../../src/utils/hero-text.js');
  const guard = createHeroRenderGuard();
  const first = guard.next();
  const second = guard.next();
  assert.notEqual(first, second);
  assert.equal(guard.isCurrent(first), false, 'older render result is ignored');
  assert.equal(guard.isCurrent(second), true);
  assert.equal(isCurrentHeroRender(1, 2), false);
  assert.equal(isCurrentHeroRender(2, 2), true);

  // Simulates a slow rating fetch for hero #1 resolving after hero #2 rendered.
  const painted = [];
  const paint = (token, text) => { if (guard.isCurrent(token)) painted.push(text); };
  paint(first, 'old rating');
  paint(second, 'new rating');
  assert.deepEqual(painted, ['new rating']);
});

test('heroDescriptionText never falls back to "Watch X now" and prefers portal plot, then TMDB plot, then year · genre', async () => {
  const { heroDescriptionText } = await import('../../src/utils/hero-text.js');
  const content = { name: 'Dune (2021)', year: '2021', category_name: 'ENGLISH | LATEST MOVIES' };

  assert.equal(heroDescriptionText({ ...content, description: 'Paul Atreides...' }, 'vod'), 'Paul Atreides...');
  assert.equal(heroDescriptionText(content, 'vod', { plot: 'A noble family...' }), 'A noble family...');
  assert.equal(heroDescriptionText(content, 'vod', { plot: 'N/A', year: '2021', genre: 'Sci-Fi, Adventure' }), '2021 · Sci-Fi');
  assert.equal(heroDescriptionText({ name: 'X' }, 'vod'), '');
  assert.doesNotMatch(heroDescriptionText({ name: 'X' }, 'vod'), /Watch X now/);
  assert.equal(heroDescriptionText({ name: 'CNN' }, 'live', null, { liveGenre: 'News' }), 'Live TV · News');
  assert.equal(heroDescriptionText({ name: 'CNN' }, 'live'), 'Live TV');
});

test('heroMetaText uses ratingData.year when the item has none and the provider badge when rated', async () => {
  const { heroMetaText, heroGenreLine } = await import('../../src/utils/hero-text.js');
  const content = { name: 'Dune', category_name: 'ENGLISH | LATEST MOVIES', genres_str: 'Sci-Fi, Adventure' };

  assert.equal(heroGenreLine(content), 'Sci-Fi');
  assert.equal(heroGenreLine(content, { genre: 'Drama, War' }), 'Drama');
  assert.equal(heroGenreLine({ category_name: 'ENGLISH | LATEST MOVIES', genres_str: 'Action | Drama' }), 'Latest Movies · English');

  assert.equal(heroMetaText(content), 'Sci-Fi');
  assert.equal(heroMetaText(content, { year: '2021' }), '2021 | Sci-Fi');
  assert.equal(
    heroMetaText(content, { rating: '8.1', provider: 'tmdb', year: '2021' }, { providerBadge: () => 'TMDB' }),
    '⭐ 8.1 TMDB | 2021 | Sci-Fi'
  );
  assert.equal(heroMetaText(content, { rating: 'N/A' }), 'Sci-Fi');
  assert.equal(heroMetaText({ name: 'Nothing' }), 'Movie');
});

test('heroLogoUrl returns logo path or URL from meta, empty when missing', async () => {
  const { heroLogoUrl } = await import('../../src/utils/hero-text.js');
  const url = 'https://image.tmdb.org/t/p/w500/x.png';
  assert.equal(heroLogoUrl({ logo: url }), url);
  assert.equal(heroLogoUrl({ logoUrl: '/logos/foo.svg' }), '/logos/foo.svg');
  assert.equal(heroLogoUrl({ logo_path: '/tmdb/logo.png' }), '/tmdb/logo.png');
  assert.equal(heroLogoUrl({}), '');
  assert.equal(heroLogoUrl(null), '');
});

test('heroPlaceholderVisible hides Welcome when no title, shows when title set', async () => {
  const { heroPlaceholderVisible } = await import('../../src/utils/hero-text.js');
  assert.equal(heroPlaceholderVisible(false), false);
  assert.equal(heroPlaceholderVisible(true), true);
  assert.equal(heroPlaceholderVisible('Dune'), true);
  assert.equal(heroPlaceholderVisible(''), false);
});

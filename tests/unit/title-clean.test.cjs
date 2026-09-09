const test = require('node:test');
const assert = require('node:assert/strict');

test('strips (English) without collapsing the title to English', async () => {
  const { cleanTitleForApi } = await import('../../src/utils/title-clean.js');
  assert.equal(
    cleanTitleForApi('Novak Djokovic: The Wolf in Winter (English)'),
    'Novak Djokovic: The Wolf in Winter'
  );
});

test('treats audio-track labels like English / as garbage', async () => {
  const { isGarbageRatingTitle } = await import('../../src/utils/title-clean.js');
  assert.equal(isGarbageRatingTitle('English /'), true);
});

test('strips (English) from series titles', async () => {
  const { cleanTitleForApi } = await import('../../src/utils/title-clean.js');
  assert.equal(
    cleanTitleForApi('Rizzoli & Isles (English)'),
    'Rizzoli & Isles'
  );
});

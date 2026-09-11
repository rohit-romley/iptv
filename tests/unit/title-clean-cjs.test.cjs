const test = require('node:test');
const assert = require('node:assert/strict');

const { cleanTitleForApi, isGarbageRatingTitle } = require('../../services/title-clean.js');

test('CJS title-clean matches ESM behavior for portal tags', () => {
  assert.equal(
    cleanTitleForApi('Novak Djokovic: The Wolf in Winter (English)'),
    'Novak Djokovic: The Wolf in Winter'
  );
  assert.equal(cleanTitleForApi('Film (Hindi) (4K)'), 'Film');
  assert.equal(isGarbageRatingTitle('English /'), true);
  assert.equal(isGarbageRatingTitle('Real Title'), false);
});

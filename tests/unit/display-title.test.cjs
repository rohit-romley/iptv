const test = require('node:test');
const assert = require('node:assert/strict');

// Task D: display-title parser (portal names -> clean title + chips).

const CASES = [
  ['Reacher (Hindi) - HINDI | DUBBED SERIES', { title: 'Reacher', language: 'Hindi', quality: null, year: null, categorySuffix: 'HINDI | DUBBED SERIES' }],
  ['RAGEBAIT (English) (4K)', { title: 'RAGEBAIT', language: 'English', quality: '4K', year: null, categorySuffix: null }],
  ['Moana (English)', { title: 'Moana', language: 'English', quality: null, year: null, categorySuffix: null }],
  ['Mardaani 3 (English) (4K)', { title: 'Mardaani 3', language: 'English', quality: '4K', year: null, categorySuffix: null }],
  ['Kill (2024)', { title: 'Kill', language: null, quality: null, year: '2024', categorySuffix: null }],
  ['Bhooth Bangla (English)', { title: 'Bhooth Bangla', language: 'English', quality: null, year: null, categorySuffix: null }],
  ['Star Trek: Strange New Worlds (Hindi)', { title: 'Star Trek: Strange New Worlds', language: 'Hindi', quality: null, year: null, categorySuffix: null }],
  ['Some Movie (Cam)', { title: 'Some Movie', language: null, quality: 'CAM', year: null, categorySuffix: null }],
  ['Some Movie [Cam]', { title: 'Some Movie', language: null, quality: 'CAM', year: null, categorySuffix: null }],
  ['Family Guy (English)', { title: 'Family Guy', language: 'English', quality: null, year: null, categorySuffix: null }],
  ['Movie (Tamil) (HD)', { title: 'Movie', language: 'Tamil', quality: 'HD', year: null, categorySuffix: null }],
  ['Movie (Telugu) (UHD)', { title: 'Movie', language: 'Telugu', quality: '4K', year: null, categorySuffix: null }],
  ['Movie (Punjabi) (1080p)', { title: 'Movie', language: 'Punjabi', quality: 'HD', year: null, categorySuffix: null }],
  ['Movie (Hindi Dubbed) (2023) (4K) - ENGLISH | LATEST MOVIES 4K UHD', { title: 'Movie', language: 'Hindi', quality: '4K', year: '2023', categorySuffix: 'ENGLISH | LATEST MOVIES 4K UHD' }],
  ['Bhooth Bangla (English) - ENGLISH | LATEST MOVIES 4K UHD', { title: 'Bhooth Bangla', language: 'English', quality: null, year: null, categorySuffix: 'ENGLISH | LATEST MOVIES 4K UHD' }],
  ['  Double   Space   (English)  ', { title: 'Double Space', language: 'English', quality: null, year: null, categorySuffix: null }]
];

test('parseDisplayTitle: live portal samples', async () => {
  const { parseDisplayTitle } = await import('../../src/utils/display-title.js');
  for (const [raw, expected] of CASES) {
    assert.deepEqual(parseDisplayTitle(raw), expected, raw);
  }
});

test('parseDisplayTitle: unknown parentheticals stay in the title', async () => {
  const { parseDisplayTitle } = await import('../../src/utils/display-title.js');
  assert.equal(parseDisplayTitle('Novak Djokovic: The Wolf in Winter (English)').title, 'Novak Djokovic: The Wolf in Winter');
  assert.equal(parseDisplayTitle('Rocky (Part 2) (Hindi)').title, 'Rocky (Part 2)');
  assert.equal(parseDisplayTitle('Rocky (Part 2) (Hindi)').language, 'Hindi');
  // A bare " - " that is not an ALL-CAPS category is part of the title.
  const cheers = parseDisplayTitle('Cheers - Friends. Reunion. Goa. (Hindi)');
  assert.equal(cheers.title, 'Cheers - Friends. Reunion. Goa.');
  assert.equal(cheers.categorySuffix, null);
  // Year-like numbers in the title body are not years.
  assert.equal(parseDisplayTitle('2012 (English)').title, '2012');
  assert.equal(parseDisplayTitle('2012 (English)').year, null);
});

test('parseDisplayTitle: mismatched brackets are not a tag (fix round 1)', async () => {
  const { parseDisplayTitle } = await import('../../src/utils/display-title.js');
  assert.deepEqual(parseDisplayTitle('Some Movie (Cam]'), { title: 'Some Movie (Cam]', language: null, quality: null, year: null, categorySuffix: null });
  assert.equal(parseDisplayTitle('Some Movie [Hindi)').title, 'Some Movie [Hindi)');
  assert.equal(parseDisplayTitle('Some Movie [Hindi] (4K)').quality, '4K');
  assert.equal(parseDisplayTitle('Some Movie [Hindi] (4K)').language, 'Hindi');
  assert.equal(parseDisplayTitle('Some Movie [Hindi] (4K)').title, 'Some Movie');
});

test('parseDisplayTitle: never returns an empty title', async () => {
  const { parseDisplayTitle } = await import('../../src/utils/display-title.js');
  assert.equal(parseDisplayTitle('(English)').title, '(English)');
  assert.equal(parseDisplayTitle('(English)').language, 'English');
  assert.equal(parseDisplayTitle('(4K)').title, '(4K)');
  assert.deepEqual(parseDisplayTitle(''), { title: '', language: null, quality: null, year: null, categorySuffix: null });
  assert.deepEqual(parseDisplayTitle(null), { title: '', language: null, quality: null, year: null, categorySuffix: null });
  assert.equal(parseDisplayTitle(42).title, '42');
});

test('displayTitle accepts a string or an item (name, then title)', async () => {
  const { displayTitle } = await import('../../src/utils/display-title.js');
  assert.equal(displayTitle('Reacher (Hindi) - HINDI | DUBBED SERIES'), 'Reacher');
  assert.equal(displayTitle({ name: 'RAGEBAIT (English) (4K)' }), 'RAGEBAIT');
  assert.equal(displayTitle({ title: 'Moana (English)' }), 'Moana');
  assert.equal(displayTitle({ name: '', title: 'Fallback (Hindi)' }), 'Fallback');
  assert.equal(displayTitle({}), '');
  assert.equal(displayTitle(null), '');
});

test('parseDisplayTitle: HDR is a recognised quality (I5)', async () => {
  const { parseDisplayTitle } = await import('../../src/utils/display-title.js');
  assert.equal(parseDisplayTitle('Reacher (Hindi) - HINDI | DUBBED SERIES').title, 'Reacher');
  assert.equal(parseDisplayTitle('Dune (HDR)').quality, 'HDR');
  assert.equal(parseDisplayTitle('Dune (HDR)').title, 'Dune');
});

test('titleChipsHtml renders quality then language, empty when nothing', async () => {
  const { parseDisplayTitle, titleChipsHtml } = await import('../../src/utils/display-title.js');
  assert.equal(
    titleChipsHtml(parseDisplayTitle('Reacher (Hindi) (4K)')),
    '<span class="title-chip title-chip-quality">4K</span><span class="title-chip">Hindi</span>'
  );
  assert.equal(
    titleChipsHtml(parseDisplayTitle('Reacher (Hindi) (4K)'), { showLanguage: false }),
    '<span class="title-chip title-chip-quality">4K</span>'
  );
  assert.equal(titleChipsHtml(parseDisplayTitle('Moana (English)')), '<span class="title-chip">English</span>');
  assert.equal(titleChipsHtml(parseDisplayTitle('Some Movie (Cam)')), '<span class="title-chip title-chip-quality">CAM</span>');
  assert.equal(titleChipsHtml(parseDisplayTitle('Kill (2024)')), '');
  assert.equal(titleChipsHtml(null), '');
});

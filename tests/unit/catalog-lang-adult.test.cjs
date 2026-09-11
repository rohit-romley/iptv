const test = require('node:test');
const assert = require('node:assert/strict');

const {
  classifyVodCategory,
  isAdultCategory,
  detectCatalogLanguage,
  filterEnHiCategories
} = require('../../services/catalog-lang.js');

test('adult regex matches 18+, xxx, porn, erotic, adults only', () => {
  const adult = [
    'ADULT | GENERAL',
    'HINDI | WEB SERIES (18+)',
    'ENGLISH | 18+ MOVIES',
    'ENGLISH | XXX',
    'HINDI | PORN',
    'HINDI | PORNO',
    'ENGLISH | PORNOGRAPHY',
    'ENGLISH | EROTIC THRILLERS',
    'HINDI | EROTICA',
    'ENGLISH | ADULTS ONLY'
  ];
  for (const title of adult) {
    assert.equal(classifyVodCategory(title), 'adult', title);
    assert.equal(isAdultCategory(title), true, title);
    assert.equal(detectCatalogLanguage(title), null, title);
  }
});

test('adult regex does not match years or ordinary words', () => {
  const clean = [
    'ENGLISH | MOVIES 2018',
    'HINDI | COLLECTION 2018+',
    'ENGLISH | LATEST MOVIES 4K UHD',
    'HINDI | WEB SERIES',
    'ENGLISH | ADULTHOOD DRAMAS',
    'ENGLISH | TRIPLE X-MEN',
    'FRENCH | PORNICHET',
    'ENGLISH | XXXTENTACION DOCS'
  ];
  for (const title of clean) {
    assert.notEqual(classifyVodCategory(title), 'adult', title);
    assert.equal(isAdultCategory(title), false, title);
  }
  assert.equal(detectCatalogLanguage('ENGLISH | MOVIES 2018'), 'en');
  assert.equal(detectCatalogLanguage('HINDI | WEB SERIES'), 'hi');
});

test('filterEnHiCategories drops HINDI | WEB SERIES (18+) from catalog sync', () => {
  const filtered = filterEnHiCategories([
    { id: '33', title: 'HINDI | WEB SERIES' },
    { id: '34', title: 'HINDI | WEB SERIES (18+)' },
    { id: '5', title: 'ENGLISH | LATEST MOVIES 4K UHD' }
  ]);
  assert.deepEqual(filtered.map((c) => c.id).sort(), ['33', '5']);
});

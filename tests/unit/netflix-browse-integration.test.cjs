const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Task F1: Netflix browse integration — detail modal wiring, hero backdrops,
// tile chips, Top 10 row, toasts, Continue Watching remove, My List empty state.

const MAIN_JS = path.resolve(__dirname, '../../src/main.js');
const INDEX_HTML = path.resolve(__dirname, '../../index.html');
const COMPONENTS_CSS = path.resolve(__dirname, '../../src/styles/components.css');

function installBrowserStubs() {
  if (!global.localStorage) {
    const data = new Map();
    global.localStorage = {
      getItem: (key) => (data.has(key) ? data.get(key) : null),
      setItem: (key, value) => data.set(String(key), String(value)),
      removeItem: (key) => data.delete(key),
      clear: () => data.clear()
    };
  }
  if (!global.window) {
    global.window = {
      location: {
        protocol: 'http:',
        origin: 'http://127.0.0.1',
        href: 'http://127.0.0.1/',
        pathname: '/',
        search: ''
      },
      addEventListener() {}
    };
  }
  if (!global.document) {
    global.document = {
      addEventListener() {},
      createElement() {
        return { canPlayType() { return ''; } };
      }
    };
  }
  if (!global.navigator) {
    global.navigator = { userAgent: 'Mozilla/5.0 (Macintosh) Chrome/128' };
  }
}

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

const main = () => fs.readFileSync(MAIN_JS, 'utf8');

// 1. api.js: title / season meta endpoints.
test('F1-1: fetchTitleMeta hits /api/vod/:id/meta with title/year/kind/category, null on non-OK, in-flight dedupe', async () => {
  installBrowserStubs();
  const { apiService } = await import('../../src/services/api.js');
  const calls = [];
  let resolveFirst = null;
  apiService.request = (url) => {
    calls.push(url);
    if (url.includes('/api/vod/404/')) {
      return Promise.resolve({ ok: false, status: 404, statusText: 'Not Found', json: async () => ({}) });
    }
    return new Promise((resolve) => {
      resolveFirst = () => resolve({ ok: true, status: 200, json: async () => ({ found: true, tmdbId: 1 }) });
    });
  };

  const a = apiService.fetchTitleMeta('100611', { title: 'Wentworth (English)', year: '2021', kind: 'series', category: 'ENGLISH | SERIES' });
  const b = apiService.fetchTitleMeta('100611', { title: 'Wentworth (English)', year: '2021', kind: 'series', category: 'ENGLISH | SERIES' });
  assert.equal(calls.length, 1, 'identical in-flight requests share one fetch');
  assert.match(calls[0], /^\/api\/vod\/100611\/meta\?/);
  const params = new URLSearchParams(calls[0].split('?')[1]);
  assert.equal(params.get('title'), 'Wentworth (English)');
  assert.equal(params.get('year'), '2021');
  assert.equal(params.get('kind'), 'series');
  assert.equal(params.get('category'), 'ENGLISH | SERIES');
  resolveFirst();
  const [ra, rb] = await Promise.all([a, b]);
  assert.deepEqual(ra, { found: true, tmdbId: 1 });
  assert.equal(ra, rb);

  // Settled → a new call fetches again (dedupe is in-flight only).
  const c = apiService.fetchTitleMeta('100611', { title: 'Wentworth (English)', year: '2021', kind: 'series' });
  assert.equal(calls.length, 2);
  resolveFirst();
  await c;

  // kind defaults to auto; empty params are dropped.
  apiService.fetchTitleMeta('7', { title: 'Dune' });
  const autoParams = new URLSearchParams(calls[2].split('?')[1]);
  assert.equal(autoParams.get('kind'), 'auto');
  assert.equal(autoParams.has('year'), false);
  assert.equal(autoParams.has('category'), false);
  resolveFirst();

  assert.equal(await apiService.fetchTitleMeta('404', { title: 'Nope' }), null, 'non-OK → null');

  const season = apiService.fetchSeasonMeta('100611', 2, { title: 'Wentworth (English)', year: '2021' });
  const seasonUrl = calls[calls.length - 1];
  assert.match(seasonUrl, /^\/api\/vod\/100611\/meta\/season\/2\?/);
  const seasonParams = new URLSearchParams(seasonUrl.split('?')[1]);
  assert.equal(seasonParams.get('title'), 'Wentworth (English)');
  assert.equal(seasonParams.get('year'), '2021');
  resolveFirst();
  await season;
});

// 8. storage.js: Continue Watching remove clears both movie and episode progress.
test('F1-8: clearPlaybackPosition removes the movie position and the series episode progress', async () => {
  installBrowserStubs();
  const { storageService } = await import('../../src/services/storage.js');
  localStorage.removeItem('iptv_playback_positions');
  localStorage.removeItem('iptv_episode_progress');

  storageService.setPlaybackPosition('m1', 'vod', 600, 3000);
  storageService.setPlaybackPosition('m2', 'vod', 100, 3000);
  storageService.setEpisodeProgress('s1', 'e1', 200, 900, { season_number: 1, episode_number: 1 });
  storageService.setEpisodeProgress('s2', 'e9', 200, 900, { season_number: 1, episode_number: 9 });

  assert.equal(typeof storageService.clearPlaybackPosition, 'function');
  assert.equal(storageService.clearPlaybackPosition('m1', 'vod'), true);
  assert.equal(storageService.getPlaybackPosition('m1', 'vod'), null);
  assert.ok(storageService.getPlaybackPosition('m2', 'vod'), 'other movies untouched');

  assert.equal(storageService.clearPlaybackPosition('s1', 'vod'), true);
  assert.deepEqual(storageService.getEpisodeProgressMap('s1'), {});
  assert.ok(storageService.getEpisodeProgressMap('s2').e9, 'other series untouched');

  // Undo support: the snapshot taken before clearing restores both stores.
  const snapshot = storageService.getPlaybackSnapshot('m2', 'vod');
  assert.equal(snapshot.position.position, 100);
  storageService.clearPlaybackPosition('m2', 'vod');
  assert.equal(storageService.getPlaybackPosition('m2', 'vod'), null);
  assert.equal(storageService.restorePlaybackSnapshot(snapshot), true);
  assert.equal(storageService.getPlaybackPosition('m2', 'vod').position, 100);

  const seriesSnapshot = storageService.getPlaybackSnapshot('s2', 'vod');
  storageService.clearPlaybackPosition('s2', 'vod');
  storageService.restorePlaybackSnapshot(seriesSnapshot);
  assert.equal(storageService.getEpisodeProgressMap('s2').e9.position, 200);

  assert.equal(storageService.clearPlaybackPosition(null, 'vod'), false);
  localStorage.removeItem('iptv_playback_positions');
  localStorage.removeItem('iptv_episode_progress');
});

// 2/4. vod.js: silent seasons/episodes loads and the series context helper.
test('F1-2/4: vodState silent loads never touch viewMode; setSeriesContext feeds playEpisode/Next episode', async () => {
  installBrowserStubs();
  const { vodState } = await import('../../src/state/vod.js');
  const { apiService } = await import('../../src/services/api.js');
  const { store } = await import('../../src/state/store.js');

  apiService.fetchSeasons = async () => ({ seasons: [{ id: 'se2', season_number: 2 }, { id: 'se1', season_number: 1 }] });
  apiService.fetchEpisodes = async (seriesId, seasonId) => ({ episodes: [{ id: `${seriesId}-${seasonId}-e2`, number: 2 }, { id: `${seriesId}-${seasonId}-e1`, number: 1 }] });

  vodState.goBackToCategories();
  const series = { id: 's1', name: 'Show' };
  const seasons = await vodState.loadSeasons(series, { silent: true });
  assert.deepEqual(seasons.map((s) => s.id), ['se1', 'se2'], 'still sorted ascending');
  assert.equal(vodState.getViewMode(), 'categories', 'silent: viewMode untouched');
  assert.equal(vodState.getCurrentSeries(), null, 'silent: no series drill-down state');
  assert.deepEqual(store.getState().vodSeasons || [], [], 'silent: store rows untouched');
  assert.equal(vodState.isKnownSeries('s1'), true, 'probe knowledge is still remembered');

  const episodes = await vodState.loadEpisodes(seasons[0], { silent: true, series });
  assert.deepEqual(episodes.map((e) => e.number), [1, 2]);
  assert.equal(vodState.getViewMode(), 'categories');
  assert.equal(vodState.getCurrentSeason(), null);

  await assert.rejects(() => vodState.loadEpisodes(seasons[0], { silent: true }), /No current series/);

  vodState.setSeriesContext(series, seasons[0], { seasons, episodes });
  assert.equal(vodState.getViewMode(), 'categories', 'context helper never flips the view');
  assert.equal(vodState.getCurrentSeries(), series);
  assert.equal(vodState.getCurrentSeason(), seasons[0]);
  assert.deepEqual(store.getState().vodSeasons.map((s) => s.id), ['se1', 'se2']);
  assert.deepEqual(store.getState().vodEpisodes.map((e) => e.number), [1, 2]);
  assert.equal(store.getState().currentSeries, series);

  // Legacy (non-silent) path keeps the drill-down behaviour.
  await vodState.loadSeasons(series);
  assert.equal(vodState.getViewMode(), 'seasons');
  await vodState.loadEpisodes(seasons[0]);
  assert.equal(vodState.getViewMode(), 'episodes');
  vodState.goBackToCategories();
});

// 2. Detail modal replaces the static overlay.
test('F1-2: index.html ships an empty #detail-overlay root and no legacy detail markup', () => {
  const html = fs.readFileSync(INDEX_HTML, 'utf8');
  assert.match(html, /<div class="detail-overlay" id="detail-overlay" hidden><\/div>/);
  assert.doesNotMatch(html, /detail-overlay-panel|detail-play-btn|detail-list-btn|id="detail-title"/);
  assert.match(html, /id="hero-genres"/, 'hero genre pills container');
});

test('F1-2: main.js constructs createDetailModal once with the full callback set and thin open/close wrappers', () => {
  const source = main();
  assert.match(source, /import \{ createDetailModal \} from '\.\/ui\/detail-modal\.js'/);
  assert.equal((source.match(/createDetailModal\(/g) || []).length, 1, 'constructed exactly once');
  const setup = extractMethod(source, 'setupDetailModal');
  assert.ok(setup, 'setupDetailModal must exist');
  for (const cb of ['fetchMeta', 'fetchSeasonMeta', 'fetchSeasons', 'fetchEpisodes', 'isSeriesHint', 'getMovieProgress',
    'getEpisodeProgress', 'isInMyList', 'toggleMyList', 'isWatched', 'toggleWatched', 'onPlay', 'onPlayEpisode',
    'onOpenTitle', 'onClose', 'showToast']) {
    assert.match(setup, new RegExp(`\\b${cb}\\b\\s*[:(]`), `callback ${cb} wired`);
  }
  assert.match(setup, /apiService\.fetchTitleMeta\(/);
  assert.match(setup, /apiService\.fetchSeasonMeta\(/);
  assert.match(setup, /vodState\.loadSeasons\([^)]*silent: true/);
  assert.match(setup, /vodState\.loadEpisodes\([^)]*silent: true/);
  assert.match(setup, /storageService\.getPlaybackPosition\(/);
  assert.match(setup, /storageService\.getEpisodeProgressMap\(/);
  assert.match(setup, /imageProxyService\.getProxyUrl\(/, 'portal poster URLs go through the image proxy');
  assert.match(setup, /const root = this\.elements\.detailOverlay;[\s\S]*createDetailModal\(\{\s*root,/, 'modal mounts on the empty #detail-overlay root');

  const open = extractMethod(source, 'openDetailOverlay');
  assert.ok(open, 'openDetailOverlay keeps its name for hero / tile / search callers');
  assert.match(open, /this\.detailModal\.open\(/);
  assert.match(open, /type === 'live'[\s\S]*playChannel\(/, 'live items play directly');
  const close = extractMethod(source, 'closeDetailOverlay');
  assert.match(close, /this\.detailModal\.close\(\)/);

  for (const legacy of ['renderDetailCast', 'formatDetailMeta', 'handleDetailPlay', 'handleDetailListToggle']) {
    assert.equal(extractMethod(source, legacy), null, `${legacy} body deleted`);
  }
  assert.doesNotMatch(source, /detailPlayBtn|detailListBtn|detailOverlayBackdrop|detailOverlayClose/);
});

// 4. Playing from the modal feeds the Next-episode machinery.
test('F1-4: modal episode play sets vodState series context and the season episode cache', () => {
  const source = main();
  const play = extractMethod(source, 'playEpisodeFromDetail');
  assert.ok(play, 'playEpisodeFromDetail must exist');
  assert.match(play, /vodState\.setSeriesContext\(/);
  assert.match(play, /cacheSeasonEpisodes\(/);
  assert.match(play, /this\.playEpisode\(series, season, episode, \{ startFromBeginning: !resume/);
  assert.match(play, /this\.detailModal\?\.close\(\);[\s\S]*this\.playEpisode\(/, 'modal closes before the player opens (its capture-phase Esc would otherwise eat the player Esc)');
  const next = extractMethod(source, 'playNextEpisode');
  assert.match(next, /silent/, 'Next episode from a modal-launched play never flips the view to episodes');
});

// 3. Tile click routing.
test('F1-3: VOD tile click opens the modal, hover Play keeps direct play, drill-down tiles keep legacy routing', () => {
  const source = main();
  const click = extractMethod(source, 'handleContentCardClick');
  assert.match(click, /btn\.classList\.contains\('play'\)[\s\S]*handleVodItemClick\(item\)/);
  assert.match(click, /isSeasonItem\(item\) \|\| isEpisodeItem\(item\)/, 'season/episode tiles stay on the legacy path');
  const tail = click.slice(click.lastIndexOf('const item = resolveItem();'));
  assert.match(tail, /openDetailOverlay\(item, 'vod'\)/, 'plain VOD tile click → modal');
  assert.match(click, /contains\('remove'\)[\s\S]*removeFromContinueWatching\(/);

  const search = extractMethod(source, 'handleSearchOverlay');
  assert.match(search, /openDetailOverlay\(movie, 'vod'\)/, 'search result click → modal');
  // Modal first; the legacy goBackToMovies + direct-open path is only the no-modal fallback.
  assert.match(search, /if \(this\.detailModal\) \{\s*\n[^\n]*\n?\s*this\.openDetailOverlay\(movie, 'vod'\);/);
  assert.ok(search.indexOf("openDetailOverlay(movie, 'vod')") < search.indexOf('vodState.goBackToMovies()'), 'modal path precedes the fallback');

  const heroPlay = extractMethod(source, 'handleHeroPlay');
  assert.match(heroPlay, /handleVodItemClick\(this\.currentHeroContent\)/, 'hero Play stays direct');
  const heroInfo = extractMethod(source, 'handleHeroInfo');
  assert.match(heroInfo, /openDetailOverlay\(this\.currentHeroContent, this\.currentHeroType\)/);
});

// 5. Hero backdrop + meta + blank-hero regression.
test('F1-5: hero fetches TMDB meta under the render token, crossfades a landscape backdrop and renders meta/genres', () => {
  const source = main();
  const hero = extractMethod(source, 'updateHeroBanner');
  assert.match(hero, /loadHeroTitleMeta\(content, renderToken\)/);
  assert.match(hero, /classList\.remove\('has-backdrop'\)/, 'a new hero starts from the portal art');
  const load = extractMethod(source, 'loadHeroTitleMeta');
  assert.ok(load);
  assert.match(load, /apiService\.fetchTitleMeta\(/);
  assert.match(load, /heroRenderGuard\.isCurrent\(renderToken\)/);
  assert.match(load, /meta\.backdrop/);
  assert.match(load, /swapHeroBackdrop\(/);
  const swap = extractMethod(source, 'swapHeroBackdrop');
  assert.match(swap, /is-swapping/);
  assert.match(swap, /has-backdrop/);
  assert.match(swap, /HERO_BACKDROP_SWAP_MS/);
  assert.match(source, /HERO_BACKDROP_SWAP_MS = 300/);
  const meta = extractMethod(source, 'renderHeroMetaLine');
  assert.match(meta, /buildMetaLine\(/);
  assert.match(meta, /hero-meta-item/);
  assert.match(meta, /dm-chip/);
  const genres = extractMethod(source, 'renderHeroGenres');
  assert.match(genres, /slice\(0, HERO_GENRE_LIMIT\)/);
  assert.match(source, /HERO_GENRE_LIMIT = 3/);
  assert.match(genres, /hero-genre\b/);
  assert.match(source, /import \{[^}]*buildMetaLine[^}]*\} from '\.\/utils\/detail-meta\.js'/);
});

test('F1-5: closeVideoOverlay never touches the hero title (no blank hero after the player closes)', () => {
  const source = main();
  const close = extractMethod(source, 'closeVideoOverlay');
  assert.doesNotMatch(close, /heroTitle|hero-title|heroMeta|heroDescription|currentHeroContent\s*=/);
  const hero = extractMethod(source, 'updateHeroBanner');
  assert.match(hero, /if \(sameContent\) return;/, 'unchanged hero is not re-rendered');
  assert.match(hero, /\|\| 'Unknown'/, 'title always has text');
  const refresh = extractMethod(source, 'refreshVodHomeAfterPlayback');
  assert.doesNotMatch(refresh, /heroTitle|textContent = ''/);
});

// 6. Tiles.
test('F1-6: tiles use clean display titles, quality chips, lazy images beyond the first two rows and an initials fallback', () => {
  const source = main();
  assert.match(source, /import \{[^}]*displayTitle[^}]*titleChipsHtml[^}]*\} from '\.\/utils\/display-title\.js'|import \{[^}]*titleChipsHtml[^}]*displayTitle[^}]*\} from '\.\/utils\/display-title\.js'/);
  assert.match(source, /import \{ channelInitials \} from '\.\/utils\/live-tiles\.js'/);
  const tile = extractMethod(source, 'contentCardHtml');
  assert.match(tile, /displayTitle\(item\)/);
  assert.match(tile, /titleChipsHtml\([^)]*showLanguage: false/);
  assert.match(tile, /decoding="async"/);
  assert.match(tile, /eagerImages \? 'eager' : 'lazy'/);
  assert.match(tile, /content-card-fallback/);
  assert.match(tile, /channelInitials\(/);
  const slides = extractMethod(source, 'rowSlidesHtml');
  assert.match(slides, /eagerImages/);
  assert.match(slides, /rankBadgeHtml\(/, 'Top 10 badge is the first child of the slide');
  const row = extractMethod(source, 'contentRowHtml');
  assert.match(row, /rowIndex/);
  assert.match(row, /EAGER_IMAGE_ROW_COUNT/);
  assert.match(source, /EAGER_IMAGE_ROW_COUNT = 2/);
  const preview = extractMethod(source, 'contentCardPreviewHtml');
  const ratingText = extractMethod(source, 'previewRatingText');
  assert.match(ratingText, /⭐/, 'hover preview shows the rating when present');
  assert.match(preview, /previewRatingText\(item\)/);
  assert.match(preview, /metaParts/, 'year · genre · rating joined as one meta line');
  assert.match(preview, /content-card-preview-btn remove/);
  assert.match(preview, /Remove from Continue Watching/);
});

// 7. Top 10.
test('F1-7: Most Watched renders as "Top 10 today" with is-top10 and ranked slides', () => {
  const source = main();
  assert.match(source, /import \{ top10RowItems, rankBadgeHtml \} from '\.\/utils\/top10\.js'/);
  const home = extractMethod(source, 'loadVodHomeRows');
  assert.match(home, /toTop10Row\(/);
  const top10 = extractMethod(source, 'toTop10Row');
  assert.match(top10, /top10RowItems\(/);
  assert.match(top10, /'Top 10 today'/);
  assert.match(top10, /rowClass: 'is-top10'/);
  const row = extractMethod(source, 'contentRowHtml');
  assert.match(row, /group\.rowClass/);
  assert.match(row, /has-meta/);
});

// 8. Continue Watching remove.
test('F1-8: Continue Watching tiles remove via storage + row re-sync + toast with Undo', () => {
  const source = main();
  const remove = extractMethod(source, 'removeFromContinueWatching');
  assert.ok(remove);
  assert.match(remove, /storageService\.clearPlaybackPosition\(/);
  assert.match(remove, /showToast\('Removed from Continue Watching'/);
  assert.match(remove, /label: 'Undo'/);
  assert.match(remove, /syncContinueWatchingRow\(/);
  const sync = extractMethod(source, 'syncContinueWatchingRow');
  assert.match(sync, /buildContinueWatchingRow\(this\.continueWatchingRowOptions\(\)\)/);
  assert.match(sync, /this\.syncHomeRows\(\)/);
});

// 9. My List empty state.
test('F1-9: empty My List renders the Netflix empty-state copy', () => {
  const source = main();
  const view = extractMethod(source, 'applyMyListBrowseView');
  assert.match(view, /empty-state/);
  assert.match(view, /Your list is empty\. Add titles with \+ to find them here\./);
});

// 10. Toasts.
test('F1-10: every alert() is gone; showError / My List / watched go through showToast', () => {
  const source = main();
  assert.doesNotMatch(source, /\balert\(/);
  assert.match(source, /import \{ showToast \} from '\.\/ui\/toast\.js'/);
  const err = extractMethod(source, 'showError');
  assert.match(err, /showToast\(message, \{ type: 'error', duration: 6000 \}\)/);
  const list = extractMethod(source, 'toggleMyList');
  assert.match(list, /showToast\([^)]*Added to My List/);
  assert.match(list, /Removed from My List/);
  assert.match(list, /detailModal[\s\S]*refreshListState\(\)/);
  const watched = extractMethod(source, 'toggleWatched');
  assert.match(watched, /Marked as watched/);
  assert.match(watched, /Marked as unwatched/);
});

// 11. Tab switch scrolls to top.
test('F1-11: tab switches scroll to the top before painting', () => {
  const source = main();
  const helper = extractMethod(source, 'scrollToTop');
  assert.ok(helper);
  assert.match(helper, /window\.scrollTo\(\{ top: 0/);
  const cat = extractMethod(source, 'handleCategoryTab');
  assert.match(cat, /this\.scrollToTop\(\)[\s\S]*loadVodHomeRows\(/);
  const tab = extractMethod(source, 'handleTabSwitch');
  assert.match(tab, /this\.scrollToTop\(\)[\s\S]*if \(tab === 'vod'\)/);
});

// CSS support for the new markup.
test('F1: components.css styles the chips, hero backdrop swap, genre pills, fallback tile and CW remove button', () => {
  const css = fs.readFileSync(COMPONENTS_CSS, 'utf8');
  assert.match(css, /\.title-chip\s*\{/);
  assert.match(css, /\.title-chip-quality\s*\{/);
  assert.match(css, /\.hero-backdrop\.has-backdrop\s*\{[^}]*background-position:\s*center 20%/);
  assert.match(css, /\.hero-backdrop\.is-swapping\s*\{[^}]*opacity:\s*0/);
  assert.match(css, /\.hero-backdrop\s*\{[^}]*transition:[^;]*0\.3s/);
  assert.match(css, /\.hero-genres\s*\{/);
  assert.match(css, /\.content-card-fallback\s*\{/);
  assert.match(css, /\.content-card-preview-btn\.remove/);
  assert.doesNotMatch(css, /\.detail-overlay-panel\s*\{/, 'legacy detail overlay panel CSS removed');
  assert.doesNotMatch(css, /:has\(/);
});

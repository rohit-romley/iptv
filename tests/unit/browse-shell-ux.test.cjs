const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Task G: browse & player UX fixes in the app shell (G1..G9).

const MAIN_JS = path.resolve(__dirname, '../../src/main.js');
const INDEX_HTML = path.resolve(__dirname, '../../index.html');
const SUBTITLE_MANAGER = path.resolve(__dirname, '../../src/services/subtitle-manager.js');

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

// G4: transport clock renders hours.
test('G4: formatPlaybackTime renders hours as h:mm:ss', async () => {
  const { formatPlaybackTime } = await import('../../src/utils/player-title.js');
  assert.equal(formatPlaybackTime(5629), '1:33:49');
  assert.equal(formatPlaybackTime(93 * 60 + 49), '1:33:49');
  assert.equal(formatPlaybackTime(3600), '1:00:00');
  assert.equal(formatPlaybackTime(59), '0:59');
  assert.equal(formatPlaybackTime(605.7), '10:05');
  assert.equal(formatPlaybackTime(0), '0:00');
  assert.equal(formatPlaybackTime(-3), '0:00');
  assert.equal(formatPlaybackTime(NaN), '0:00');
  assert.equal(formatPlaybackTime(Infinity), '0:00');
});

test('G4: main.js has exactly one formatPlaybackTime and it delegates to the hours-aware helper', () => {
  const source = fs.readFileSync(MAIN_JS, 'utf8');
  const definitions = source.match(/\n  formatPlaybackTime\(/g) || [];
  assert.equal(definitions.length, 1, 'the mm:ss-only duplicate near the remote panel must be gone');
  const method = extractMethod(source, 'formatPlaybackTime');
  assert.match(method, /formatPlaybackTime\(/);
  assert.match(source, /import \{[^}]*formatPlaybackTime[^}]*\} from '\.\/utils\/player-title\.js'/);
});

// G5: seasons ascending by numeric season_number.
test('G5: seasons sort ascending by numeric season_number, unnumbered last in portal order', async () => {
  const { sortSeasonsAscending } = await import('../../src/utils/vod-click.js');
  const portalOrder = [
    { id: 's3', season_number: '3', name: 'Season 3' },
    { id: 's10', season_number: 10, name: 'Season 10' },
    { id: 'sx', name: 'Specials' },
    { id: 's1', season_number: '1', name: 'Season 1' },
    { id: 's2', season_number: 2, name: 'Season 2' }
  ];
  const sorted = sortSeasonsAscending(portalOrder);
  assert.deepEqual(sorted.map((s) => s.id), ['s1', 's2', 's3', 's10', 'sx']);
  // Input is untouched.
  assert.equal(portalOrder[0].id, 's3');
  assert.deepEqual(sortSeasonsAscending(null), []);
});

test('G5: vodState.loadSeasons and renderSeasonsList apply the ascending sort', () => {
  const vod = fs.readFileSync(path.resolve(__dirname, '../../src/state/vod.js'), 'utf8');
  assert.match(vod, /sortSeasonsAscending\s*\(/);
  const main = fs.readFileSync(MAIN_JS, 'utf8');
  const render = extractMethod(main, 'renderSeasonsList');
  assert.ok(render, 'renderSeasonsList must exist');
  assert.match(render, /sortSeasonsAscending\s*\(/);
});

// G5/G6/G8: card chrome decisions are pure.
test('G5/G8: season, episode and channel tiles get their modifiers and no preview chrome on drill-down tiles', async () => {
  const { resolveContentCardChrome } = await import('../../src/utils/vod-click.js');

  const season = resolveContentCardChrome({ id: 's1', is_season: true, season_number: 1 }, 'vod');
  assert.equal(season.className, 'is-season');
  assert.equal(season.preview, false);
  assert.equal(season.seriesBadge, false);
  assert.equal(season.ratingBadge, false);
  assert.equal(season.watchedBadge, false);

  const episode = resolveContentCardChrome({ id: 'e1', is_episode: true, number: 1 }, 'vod');
  assert.equal(episode.className, 'is-episode');
  assert.equal(episode.preview, false);
  assert.equal(episode.seriesBadge, false);
  assert.equal(episode.ratingBadge, false);
  assert.equal(episode.watchedBadge, true, 'episodes keep the watched badge');

  const channel = resolveContentCardChrome({ id: 'c1', name: 'TV' }, 'live');
  assert.equal(channel.className, 'is-channel');
  assert.equal(channel.preview, true);
  assert.equal(channel.ratingBadge, false);
  assert.equal(channel.watchedBadge, false);

  const movie = resolveContentCardChrome({ id: 'm1', name: 'Movie', category_name: 'ENGLISH | LATEST MOVIES' }, 'vod');
  assert.equal(movie.className, '');
  assert.equal(movie.preview, true);
  assert.equal(movie.ratingBadge, true);
  assert.equal(movie.watchedBadge, true);
});

test('G5: main.js row tiles emit the chrome modifiers via resolveContentCardChrome', () => {
  const source = fs.readFileSync(MAIN_JS, 'utf8');
  const tile = extractMethod(source, 'contentCardHtml');
  assert.ok(tile, 'contentCardHtml must exist as the single tile renderer');
  assert.match(tile, /resolveContentCardChrome\s*\(/);
  assert.match(tile, /chrome\.className/);
  assert.match(tile, /chrome\.preview\s*\?\s*this\.contentCardPreviewHtml/);
  assert.match(tile, /content-card-progress/);
  const row = extractMethod(source, 'contentRowHtml');
  assert.ok(row, 'contentRowHtml must exist as the single row renderer');
  assert.match(row, /rowSlidesHtml\s*\(/);
  const slides = extractMethod(source, 'rowSlidesHtml');
  assert.ok(slides, 'rowSlidesHtml must exist (shared by full rows and in-place patches)');
  assert.match(slides, /contentCardHtml\s*\(/);
  const rows = extractMethod(source, 'renderContentRows');
  assert.match(rows, /contentRowHtml\s*\(/);
  const sync = extractMethod(source, 'syncHomeRows');
  assert.match(sync, /contentRowHtml\s*\(/);
  assert.match(sync, /rowSlidesHtml\s*\(/, 'patched rows swap slides in place');
  assert.match(row, /aria-busy="true"/, 'pending rows are announced as busy');
});

// G6: tile second line and Continue Watching progress.
test('G6: Continue Watching tiles carry progressPct/remainingSec and a "min left" meta line', async () => {
  const {
    buildContinueWatchingRow,
    formatContinueWatchingMeta
  } = await import('../../src/services/continue-watching.js');

  const row = buildContinueWatchingRow({
    history: [
      { id: 'movie1', type: 'vod', name: 'Long Movie (English)', screenshot_uri: '/m.jpg', category_name: 'ENGLISH | LATEST MOVIES' },
      { id: 'show1', type: 'vod', name: 'Some Show', screenshot_uri: '/s.jpg', category_name: 'ENGLISH | SERIES' }
    ],
    getPosition: (id) => (String(id) === 'movie1' ? { position: 600, duration: 3120 } : null),
    getEpisodeProgress: (id) => (String(id) === 'show1'
      ? {
        e2: { position: 760, duration: 800, timestamp: 30, season_number: 1, episode_number: 2 },
        e3: { position: 100, duration: 820, timestamp: 20, season_number: 1, episode_number: 3 }
      }
      : null)
  });

  assert.ok(row);
  const movie = row.items.find((item) => item.id === 'movie1');
  assert.equal(movie.progressPct, 19);
  assert.equal(movie.remainingSec, 2520);
  assert.equal(formatContinueWatchingMeta(movie), '42 min left');

  const show = row.items.find((item) => item.id === 'show1');
  // Most recent in-progress episode wins: e2 is newer but finished (760/800 =
  // 95% >= 90%), so e3 is the resume point.
  assert.equal(show.remainingSec, 720);
  assert.equal(show.progressPct, 12);
  assert.equal(show.seasonNumber, 1);
  assert.equal(show.episodeNumber, 3);
  assert.equal(formatContinueWatchingMeta(show), 'S1 · E3 · 12 min left');

  // Unknown duration: no fake numbers.
  assert.equal(formatContinueWatchingMeta({ remainingSec: null }), '');
  assert.equal(formatContinueWatchingMeta({ remainingSec: 20 }), '1 min left');
});

test('G6: row tile meta never repeats the row title', async () => {
  const { formatTileMeta } = await import('../../src/utils/vod-click.js');
  assert.equal(formatTileMeta({ year: '2023', genres_str: 'Drama, Crime' }, { title: 'Most Watched' }), '2023 · Drama');
  assert.equal(formatTileMeta({ year: '2023', genres_str: 'HINDI | DUBBED SERIES', category_name: 'HINDI | DUBBED SERIES' }, { title: 'Hindi Dubbed Series' }), '2023');
  assert.equal(formatTileMeta({ genres_str: 'Comedy' }, { title: 'Trending now' }), 'Comedy');
  assert.equal(formatTileMeta({}, { title: 'For You · English' }), '');
  assert.equal(formatTileMeta({ year: 0 }, { title: 'X' }), '');
});

// G3: resume card replaces the second HLS player.
test('G3: index.html has the static resume card and no mini video element', () => {
  const html = fs.readFileSync(INDEX_HTML, 'utf8');
  assert.doesNotMatch(html, /mini-player-video/);
  assert.match(html, /class="mini-player is-resume-card" id="mini-player"/);
  assert.match(html, /id="mini-player-close"/);
  assert.match(html, /class="mini-player-body" id="mini-player-resume"/);
  assert.match(html, /class="mini-player-poster"><img alt="">/);
  assert.match(html, /class="mini-player-kicker">Continue watching</);
  assert.match(html, /class="mini-player-title"/);
  assert.match(html, /class="mini-player-meta"/);
  assert.match(html, /class="mini-player-progress"><span><\/span>/);
});

test('G3: main.js never starts a second player for the mini card', () => {
  const source = fs.readFileSync(MAIN_JS, 'utf8');
  assert.doesNotMatch(source, /miniVideoPlayer/);
  assert.doesNotMatch(source, /mini-player-video/);
  const show = extractMethod(source, 'showResumeCard');
  assert.ok(show, 'showResumeCard must exist');
  assert.match(show, /mini-player-title|miniPlayerTitle/);
  assert.match(show, /RESUME_CARD_AUTO_DISMISS_MS|30000|30_000/);
  const maybe = extractMethod(source, 'maybeShowMiniPlayerAfterClose');
  assert.match(maybe, /shouldShowMiniPlayerAfterClose\s*\(/, 'B3 gate is preserved');
  assert.match(maybe, /[tT]ype === 'live'\) return/, 'live playback never shows the resume card');
  assert.match(maybe, /computeContinueWatchingProgress\s*\(/);
  assert.match(maybe, /formatContinueWatchingMeta\s*\(/);
  assert.match(maybe, /resolveResumeCardTarget\s*\(/, 'no card without a resolvable Resume target');
});

test('G3: resolveResumeCardTarget returns null when Resume could not re-open the title', async () => {
  const { resolveResumeCardTarget } = await import('../../src/services/continue-watching.js');
  const series = { id: 's1' };
  const season = { id: 'se1', season_number: 1 };
  const episode = { id: 'e1', number: 3 };
  const movie = { id: 'm1', name: 'Movie' };

  assert.deepEqual(
    resolveResumeCardTarget({ playbackType: 'episode', series, season, episode }),
    { kind: 'episode', series, season, episode }
  );
  assert.equal(resolveResumeCardTarget({ playbackType: 'episode', series, season: null, episode }), null);
  assert.equal(resolveResumeCardTarget({ playbackType: 'episode', series: null, season, episode }), null);
  assert.equal(resolveResumeCardTarget({ playbackType: 'episode', series, season, episode: null }), null);

  assert.deepEqual(resolveResumeCardTarget({ playbackType: 'vod', catalogItem: movie }), { kind: 'vod', movie });
  assert.equal(resolveResumeCardTarget({ playbackType: 'vod', catalogItem: null }), null);
  assert.equal(resolveResumeCardTarget({ playbackType: 'live', catalogItem: movie }), null);
});

// G4: transport skip buttons, no quota badge on the CC button, M toggles mute.
test('G4: transport row has skip buttons either side of play/pause', () => {
  const html = fs.readFileSync(INDEX_HTML, 'utf8');
  const back = html.indexOf('id="video-skip-back"');
  const play = html.indexOf('id="video-play-pause"');
  const fwd = html.indexOf('id="video-skip-forward"');
  assert.ok(back !== -1 && play !== -1 && fwd !== -1, 'skip buttons must exist');
  assert.ok(back < play && play < fwd, 'order must be «10 | play | 10»');
  assert.match(html, /id="video-skip-back" class="video-transport-btn"[^>]*>«10</);
  assert.match(html, /id="video-skip-forward" class="video-transport-btn"[^>]*>10»</);
  const source = fs.readFileSync(MAIN_JS, 'utf8');
  assert.match(source, /videoSkipBack:\s*qs\('#video-skip-back'\)/);
  assert.match(source, /videoSkipForward:\s*qs\('#video-skip-forward'\)/);
  const transport = extractMethod(source, 'setupVideoTransportControls');
  assert.match(transport, /videoSkipBack[\s\S]*seekOverlayBy\(-/);
  assert.match(transport, /videoSkipForward[\s\S]*seekOverlayBy\(/);
});

test('G4: subtitle quota count stays in the modal, not on the overlay CC button', () => {
  const html = fs.readFileSync(INDEX_HTML, 'utf8');
  assert.doesNotMatch(html, /subtitle-quota-badge/);
  const manager = fs.readFileSync(SUBTITLE_MANAGER, 'utf8');
  const update = extractMethod(manager, 'updateQuotaDisplay');
  assert.ok(update, 'updateQuotaDisplay must exist');
  assert.doesNotMatch(update, /subtitleQuotaBadge/);
  assert.match(update, /subtitleQuota\b/);
});

test('G4: M toggles mute on the open player but not while typing', async () => {
  const { resolveKeyboardShortcut } = await import('../../src/utils/keyboard-shortcuts.js');
  const ui = { playerOpen: true, detailOpen: false, searchOpen: false, isLive: false };
  const body = { tagName: 'BODY' };
  const ev = (key, target = body, extra = {}) => ({ key, target, preventDefault() {}, ...extra });

  assert.deepEqual(resolveKeyboardShortcut(ev('m'), ui), { type: 'toggle-mute', preventDefault: true });
  assert.equal(resolveKeyboardShortcut(ev('M'), ui).type, 'toggle-mute');
  assert.equal(resolveKeyboardShortcut(ev('m', { tagName: 'INPUT', type: 'text' }), { ...ui, searchOpen: true }).type, 'none');
  assert.equal(resolveKeyboardShortcut(ev('m'), { ...ui, playerOpen: false }).type, 'none');
  assert.equal(resolveKeyboardShortcut(ev('m', body, { metaKey: true }), ui).type, 'none');

  const source = fs.readFileSync(MAIN_JS, 'utf8');
  const handler = extractMethod(source, 'handleAppKeydown');
  assert.match(handler, /case 'toggle-mute':\s*\n\s*this\.toggleOverlayMute\(\)/);
});

// G9: TV debug telemetry only on TVs or with ?tvdebug=1.
test('G9: TV debug logging is gated by URL flag or TV user agent', async () => {
  installBrowserStubs();
  const { resolveTvDebugLogEnabled, TV_USER_AGENT_RE, CONFIG } = await import('../../src/config.js');

  assert.equal(CONFIG.FEATURES.ENABLE_TV_DEBUG_LOG, false, 'a desktop Chrome UA with no flag is off');
  assert.equal(resolveTvDebugLogEnabled({ search: '', userAgent: 'Mozilla/5.0 (Macintosh) Chrome/128' }), false);
  assert.equal(resolveTvDebugLogEnabled({ search: '?tvdebug=1', userAgent: 'Mozilla/5.0 (Macintosh) Chrome/128' }), true);
  assert.equal(resolveTvDebugLogEnabled({ search: '?foo=1&tvdebug=1', userAgent: '' }), true);
  assert.equal(resolveTvDebugLogEnabled({ search: '?tvdebug=0', userAgent: 'Mozilla/5.0 (Macintosh) Chrome/128' }), false);
  for (const ua of ['Tizen 6.0', 'Web0S', 'WebOS', 'SmartTV', 'SMART-TV', 'BRAVIA 4K', 'HbbTV/1.5', 'NetCast']) {
    assert.equal(resolveTvDebugLogEnabled({ search: '', userAgent: `Mozilla/5.0 (${ua})` }), true, ua);
    assert.match(ua, TV_USER_AGENT_RE);
  }
  assert.doesNotMatch('Mozilla/5.0 (Windows NT 10.0) Chrome/128 Safari/537', TV_USER_AGENT_RE);

  const source = fs.readFileSync(MAIN_JS, 'utf8');
  const init = extractMethod(source, 'init');
  assert.match(init, /ENABLE_TV_DEBUG_LOG[\s\S]*setupTvDebugLogging\(\)/);
  const send = extractMethod(source, 'sendTvDebugLog');
  assert.match(send, /ENABLE_TV_DEBUG_LOG/);
  // Remote-control receiver polling stays unconditional for TV receivers.
  assert.match(init, /this\.startRemoteReceiver\(\)/);
});

// G8: channels paging appends and keeps hasMore.
test('G8: channelState.loadMore appends the next page and keeps pagination', async () => {
  installBrowserStubs();
  const { channelState } = await import('../../src/state/channels.js');
  const { apiService } = await import('../../src/services/api.js');
  const { storageService } = await import('../../src/services/storage.js');
  const { store } = await import('../../src/state/store.js');

  const pages = {
    1: { channels: [{ id: 'a', name: 'A', tv_genre_id: '1' }, { id: 'b', name: 'B', tv_genre_id: '2' }], categories: [{ id: '1', title: 'TV' }, { id: '2', title: 'NEWS' }], pagination: { page: 1, total_items: 5, total_pages: 3, has_more: true } },
    2: { channels: [{ id: 'c', name: 'C', tv_genre_id: '1' }, { id: 'd', name: 'D', tv_genre_id: '3' }], categories: [{ id: '1', title: 'TV' }, { id: '2', title: 'NEWS' }, { id: '3', title: 'SPORTS' }], pagination: { page: 2, total_items: 5, total_pages: 3, has_more: true } },
    3: { channels: [{ id: 'e', name: 'E', tv_genre_id: '2' }], categories: [{ id: '1', title: 'TV' }, { id: '2', title: 'NEWS' }, { id: '3', title: 'SPORTS' }], pagination: { page: 3, total_items: 5, total_pages: 3, has_more: false } }
  };
  const calls = [];
  apiService.fetchChannels = async (page) => {
    calls.push(page);
    return pages[page];
  };
  storageService.getCachedChannels = () => null;
  storageService.setCachedChannels = () => true;

  channelState.reset();
  const first = await channelState.loadPage(1);
  assert.equal(first.channels.length, 2);
  assert.equal(first.pagination.hasMore, true);
  assert.equal(first.pagination.totalItems, 5);

  const second = await channelState.loadMore();
  assert.deepEqual(second.channels.map((c) => c.id), ['a', 'b', 'c', 'd']);
  assert.equal(second.pagination.page, 2);
  assert.equal(second.pagination.hasMore, true);
  assert.deepEqual(store.getState().channels.map((c) => c.id), ['a', 'b', 'c', 'd']);

  const grouped = channelState.groupByCategory();
  assert.deepEqual(grouped['1'].items.map((c) => c.id), ['a', 'c'], 'new channels merge into existing genre rows');
  assert.equal(grouped['3'].title, 'SPORTS');

  const third = await channelState.loadMore();
  assert.deepEqual(third.channels.map((c) => c.id), ['a', 'b', 'c', 'd', 'e']);
  assert.equal(third.pagination.hasMore, false);
  assert.equal(await channelState.loadMore(), null, 'no page after the last one');
  assert.deepEqual(calls, [1, 2, 3]);
});

test('G8: Live TV auto-loads the next page from a sentinel and marks channel cards', () => {
  const source = fs.readFileSync(MAIN_JS, 'utf8');
  const render = extractMethod(source, 'renderLiveChannelRows');
  assert.ok(render, 'renderLiveChannelRows must exist');
  const sentinel = extractMethod(source, 'syncLiveLoadMoreSentinel');
  assert.ok(sentinel, 'syncLiveLoadMoreSentinel must exist');
  assert.match(sentinel, /live-load-more-sentinel/);
  // Fix round 1: pages append, entry reuses loaded pages, sidebar is delegated.
  const sync = extractMethod(source, 'syncLiveChannelRows');
  assert.ok(sync, 'syncLiveChannelRows must exist');
  assert.match(sync, /planLiveRowsAppend\s*\(/);
  assert.match(sync, /swiperManager\.updateSwiper\s*\(/);
  assert.match(sync, /swiperManager\.initializeSwiper\s*\(/);
  assert.doesNotMatch(sync, /(container|wrapper|row|channelList)\.innerHTML\s*=/, 'append-only: never rebuild rows');
  assert.match(sync, /insertAdjacentHTML\('beforeend'/);
  const entry = extractMethod(source, 'enterLiveTab');
  assert.ok(entry, 'enterLiveTab must exist');
  assert.match(entry, /enterLiveTab\(\{\s*channelState/);
  const channels = extractMethod(source, 'renderChannels');
  assert.doesNotMatch(channels, /addEventListener/, 'sidebar clicks are delegated on #channel-list');
  assert.match(extractMethod(source, 'setupEventListeners'), /channelList\?\.addEventListener\('click'/);
  assert.doesNotMatch(source, /reinitSwipersPreservingPosition/);
  const loader = extractMethod(source, 'observeLiveLoadMore');
  assert.ok(loader, 'observeLiveLoadMore must exist');
  assert.match(loader, /IntersectionObserver/);
  assert.match(loader, /rootMargin:\s*'100% 0px'/);
  assert.match(loader, /loadMoreLiveChannels\s*\(/);
  const loadMore = extractMethod(source, 'loadMoreLiveChannels');
  assert.ok(loadMore, 'loadMoreLiveChannels must exist');
  assert.match(loadMore, /channelState\.loadMore\(\)/);
  const tabSwitch = extractMethod(source, 'handleTabSwitch');
  assert.match(tabSwitch, /setHeroVisible\(false\)/, 'Live TV hides the VOD hero');
  assert.match(tabSwitch, /this\.enterLiveTab\(\)/);
  assert.match(entry, /renderLiveChannelRows\s*\(/);
  const status = extractMethod(source, 'updateLiveStatusText');
  assert.match(status, /toLocaleString\(\)/);
  assert.match(status, /channels`/);
  assert.match(sync, /'live'/);
});

// G1: progressive + lazy home rows.
test('G1: loadVodHomeRows paints progressively with eager 6 + lazy IntersectionObserver rows', () => {
  const source = fs.readFileSync(MAIN_JS, 'utf8');
  assert.match(fs.readFileSync(path.resolve(__dirname, '../../src/utils/home-rows.js'), 'utf8'), /HOME_EAGER_ROW_COUNT\s*=\s*6/);
  const home = extractMethod(source, 'loadVodHomeRows');
  assert.ok(home, 'loadVodHomeRows must exist');
  assert.doesNotMatch(home, /for \(const category of selected\) \{\s*\n\s*if \(loadId !== this\.homeLoadId\) return \[\];\s*\n\s*try \{\s*\n\s*const movies = await/, 'rows must not load strictly sequentially');
  assert.match(home, /HOME_EAGER_ROW_COUNT/);
  assert.match(home, /loadId !== this\.homeLoadId/);
  assert.match(home, /Promise\.allSettled\(eagerLoads\)/, 'eager rows load in parallel');
  const loadCategory = extractMethod(source, 'loadHomeCategory');
  assert.ok(loadCategory, 'loadHomeCategory must exist');
  assert.match(loadCategory, /onRefresh:/);
  assert.match(loadCategory, /onRefreshSettled/);
  assert.match(loadCategory, /loadId !== this\.homeLoadId/);
  // Fix round 3: a landed row paints on the next frame via the coalescing
  // flusher — never after the whole eager set; cached rows still paint synchronously.
  assert.match(loadCategory, /requestHomeRowsSync\s*\(/);
  assert.doesNotMatch(loadCategory, /this\.syncHomeRows\(\)/);
  assert.match(extractMethod(source, 'requestHomeRowsSync'), /homeRowFlusher\.request\(/);
  assert.match(home, /this\.syncHomeRows\(\);/, 'cached rows paint synchronously on the first paint');
  assert.match(extractMethod(source, 'disconnectHomeObservers'), /homeRowFlusher\.cancel\(\)/);
  assert.match(extractMethod(source, 'syncHomeRows'), /heroHomeLoadId !== model\.loadId/, 'first landed row sets the hero once per load');
  const finish = extractMethod(source, 'finishVodHomeRefresh');
  assert.match(finish, /homeRowsReadyLoadId !== loadId/, 'one paint after the refresh burst settles');
  const lazy = extractMethod(source, 'observeLazyHomeRows');
  assert.ok(lazy, 'observeLazyHomeRows must exist');
  assert.match(lazy, /IntersectionObserver/);
  assert.match(lazy, /rootMargin:\s*'100% 0px'/);
  const skeleton = extractMethod(source, 'paintHomeSkeleton');
  assert.ok(skeleton, 'paintHomeSkeleton must exist');
  assert.match(skeleton, /ENABLE_SKELETON_LOADERS/);
  const sync = extractMethod(source, 'syncHomeRows');
  assert.ok(sync, 'syncHomeRows reconciler must exist');
  assert.match(sync, /planHomeRowSync\s*\(/, 'consumes the pure plan');
  assert.match(sync, /applyHomeRowPlan\s*\(/);
  assert.match(sync, /isStaleHomeLoad\s*\(/);
  assert.doesNotMatch(sync, /destroyAll\(\)/, 'never tears down every Swiper during a flush');
  assert.match(sync, /swiperManager\.updateSwiper\s*\(/);
  const flush = extractMethod(source, 'flushHomeRows');
  assert.doesNotMatch(flush, /initializeSwipers|destroyAll/);
});

// G2: hero render token + cleaned title + no placeholder description.
test('G2: hero banner is token-guarded, uses cleaned titles and never the "Watch X now" placeholder', () => {
  const source = fs.readFileSync(MAIN_JS, 'utf8');
  const hero = extractMethod(source, 'updateHeroBanner');
  assert.ok(hero, 'updateHeroBanner must exist');
  assert.match(hero, /heroRenderGuard\.next\(\)/);
  assert.match(hero, /cleanTitleForApi\s*\(/);
  assert.doesNotMatch(hero, /Watch \$\{name\} now/);
  assert.match(hero, /heroRenderGuard\.isCurrent\(renderToken\)/);
  // Copy is pure (utils/hero-text.js, tested in hero-text.test.cjs); main.js only adapts it.
  const heroText = fs.readFileSync(path.resolve(__dirname, '../../src/utils/hero-text.js'), 'utf8');
  assert.match(heroText, /ratingData\.year/);
  assert.match(heroText, /ratingData\.plot/);
  assert.doesNotMatch(heroText, /Watch \$\{name\} now/);
  assert.match(extractMethod(source, 'heroMetaText'), /heroMetaText\(content, ratingData/);
  assert.match(extractMethod(source, 'heroDescriptionText'), /heroDescriptionText\(content, type, ratingData/);
  assert.match(source, /import \{[^}]*cleanTitleForApi[^}]*\} from '\.\/utils\/title-clean\.js'/);
});

// G7: header copy.
test('G7: header status is empty on rows, "Showing N of M" on grids', () => {
  const source = fs.readFileSync(MAIN_JS, 'utf8');
  assert.doesNotMatch(source, /titles loaded/);
  assert.match(source, /Showing \$\{[^}]+\} of \$\{[^}]+\}/);
  assert.doesNotMatch(source, /movies loaded`/);
});

// Fix round 2: search tiles use the formatted category, legacy history names are cleaned.
test('search result tiles show the formatted category (Series · English), not the raw portal string', () => {
  const source = fs.readFileSync(MAIN_JS, 'utf8');
  const search = extractMethod(source, 'performSearch') || extractMethod(source, 'handleSearchOverlayInput') || source;
  const meta = source.match(/const metaText = ([^\n]+)/);
  assert.ok(meta, 'search tile metaText must exist');
  assert.match(meta[1], /formatCategoryRowTitle\s*\(/, 'metaText goes through formatCategoryRowTitle');
  assert.doesNotMatch(meta[1], /^item\.category_name \|\|/, 'raw category_name must not be the first choice');
  assert.match(search, /search-result-meta/);
});

test('stripLegacyCategorySuffix removes only a trailing " - ALL CAPS | CATEGORY" tail', async () => {
  const { stripLegacyCategorySuffix } = await import('../../src/services/continue-watching.js');
  assert.equal(stripLegacyCategorySuffix('Bhooth Bangla (English) - ENGLISH | LATEST MOVIES 4K UHD'), 'Bhooth Bangla (English)');
  assert.equal(stripLegacyCategorySuffix('Some Show - HINDI | KIDS COLLECTION'), 'Some Show');
  assert.equal(stripLegacyCategorySuffix('Dune (2021) - ENGLISH | SERIES'), 'Dune (2021)');
  // Legit " - " in titles is untouched.
  assert.equal(stripLegacyCategorySuffix('Cheers - Friends. Reunion. Goa. (Hindi)'), 'Cheers - Friends. Reunion. Goa. (Hindi)');
  assert.equal(stripLegacyCategorySuffix('Mary Lynn Rajskub - My Husband Was A Rebound (English)'), 'Mary Lynn Rajskub - My Husband Was A Rebound (English)');
  assert.equal(stripLegacyCategorySuffix('Rocky - PART II'), 'Rocky - PART II', 'all caps without " | " is not a category');
  assert.equal(stripLegacyCategorySuffix('ENGLISH | SERIES'), 'ENGLISH | SERIES', 'nothing to strip without the separator');
  assert.equal(stripLegacyCategorySuffix(''), '');
  assert.equal(stripLegacyCategorySuffix(null), '');
});

test('legacy history names are cleaned when read and when building the Continue Watching row', async () => {
  installBrowserStubs();
  const { storageService } = await import('../../src/services/storage.js');
  const { buildContinueWatchingRow, toContinueWatchingTile } = await import('../../src/services/continue-watching.js');

  localStorage.setItem('iptv_watch_history', JSON.stringify([
    { id: 'legacy1', type: 'vod', name: 'Bhooth Bangla (English) - ENGLISH | LATEST MOVIES 4K UHD', category_name: 'ENGLISH | LATEST MOVIES 4K UHD', timestamp: 5 },
    { id: 'ok1', type: 'vod', name: 'Cheers - Friends. Reunion. Goa. (Hindi)', category_name: 'HINDI | LATEST MOVIES', timestamp: 4 }
  ]));
  const history = storageService.getWatchHistory();
  assert.equal(history.find((h) => h.id === 'legacy1').name, 'Bhooth Bangla (English)');
  assert.equal(history.find((h) => h.id === 'ok1').name, 'Cheers - Friends. Reunion. Goa. (Hindi)');

  assert.equal(toContinueWatchingTile({ id: 'x', name: 'Some Show - HINDI | KIDS COLLECTION' }).name, 'Some Show');

  const row = buildContinueWatchingRow({
    items: [{ id: 'cat1', type: 'vod', name: 'Old Catalog Record - ENGLISH | SERIES', screenshot_uri: '/p.jpg' }],
    history: [],
    getPosition: () => ({ position: 600, duration: 3000 }),
    getEpisodeProgress: () => null
  });
  assert.equal(row.items[0].name, 'Old Catalog Record');
  localStorage.removeItem('iptv_watch_history');

  const source = fs.readFileSync(MAIN_JS, 'utf8');
  const maybe = extractMethod(source, 'maybeShowMiniPlayerAfterClose');
  assert.match(maybe, /stripLegacyCategorySuffix\s*\(/, 'resume card title is cleaned too');
});

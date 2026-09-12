/**
 * Netflix-style title detail modal.
 *
 * The module owns the markup inside `root` (#detail-overlay) and all of its
 * behaviour; it never talks to the network or storage itself — everything
 * arrives through `callbacks` so main.js can wire the portal, TMDB meta,
 * My List and playback. Markup is built with DOM APIs (textContent only, so
 * portal strings are never interpreted as HTML) which also keeps the module
 * testable with a minimal fake document.
 *
 * Race safety: every async continuation checks the token captured at open();
 * a newer open() or close() bumps the token and late results are dropped.
 */

import { isInProgressPlayback, resolveWatchKind } from '../utils/watch-status.js';
import {
  buildMetaLine,
  episodeDisplayName,
  formatRuntime,
  formatTimeLeft,
  isSeasonComplete,
  mergeEpisodeMeta,
  nextSeasonAfter,
  normalizeProgressMap,
  parseTitleTags,
  pickNextUpEpisode,
  pickNextUpSeason,
  playButtonLabel,
  progressPercent
} from '../utils/detail-meta.js';

const NOT_A_SERIES_RE = /not a series/i;
const FOCUSABLE_SELECTOR = 'a[href], button, input, select, textarea, iframe, [tabindex]';
const PROXY_URL_RE = /^(?:\/api\/image\?|data:|blob:)/;
const TRAILER_EMBED_BASE = 'https://www.youtube-nocookie.com/embed/';
const BLANK_PAGE = 'about:blank';
const MAX_SIMILAR = 12;

function make(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function firstWord(text) {
  const match = String(text || '').toLowerCase().match(/[\p{L}\p{N}]+/u);
  return match ? match[0] : '';
}

function seasonNumber(season) {
  const value = Number(season && season.season_number);
  return Number.isFinite(value) ? value : NaN;
}

/** Key for the per-instance season cache and the episodesBySeason map. */
function seasonKey(season) {
  return String(seasonNumber(season));
}

function sortSeasons(seasons) {
  return (Array.isArray(seasons) ? seasons.filter(Boolean) : []).slice().sort((left, right) => {
    const a = seasonNumber(left);
    const b = seasonNumber(right);
    if (Number.isNaN(a) && Number.isNaN(b)) return 0;
    if (Number.isNaN(a)) return 1;
    if (Number.isNaN(b)) return -1;
    return a - b;
  });
}

function seasonLabel(season) {
  if (season && season.name) return String(season.name);
  const number = seasonNumber(season);
  return Number.isNaN(number) ? 'Season' : `Season ${number}`;
}

/** Tile meta label; shares the kind / category heuristics with watch-status.js. */
function similarKindLabel(similar) {
  return resolveWatchKind(similar) === 'series' ? 'Series' : 'Movie';
}

/** Message from an Error, a `{ error }` JSON payload or a bare string rejection. */
function errorMessage(error) {
  if (error == null) return '';
  if (typeof error === 'string') return error;
  return String(error.message || error.error || '');
}

class DetailModal {
  constructor({ root, documentRef, imageUrl, callbacks }) {
    this.root = root;
    this.doc = documentRef;
    this.imageUrl = typeof imageUrl === 'function' ? imageUrl : null;
    this.cb = callbacks && typeof callbacks === 'object' ? callbacks : {};
    this.openToken = 0;
    this.opened = false;
    this.item = null;
    this.kind = 'movie';
    this.kindOption = 'auto';
    this.portalTitle = '';
    this.portalPoster = '';
    this.trailerKey = '';
    this.seasons = [];
    this.seasonCache = new Map();
    this.currentSeason = null;
    this.seasonsRequested = false;
    this.seasonsLoaded = false;
    this.progressMap = {};
    this.similarItems = new Map();
    this.previousFocus = null;
    this.onKeydown = (event) => this.handleKeydown(event);
    this.build();
  }

  // ---------------------------------------------------------------- callbacks

  call(name, ...args) {
    const fn = this.cb[name];
    if (typeof fn !== 'function') return undefined;
    try {
      return fn(...args);
    } catch (error) {
      console.warn(`[detail-modal] ${name} threw`, error);
      return undefined;
    }
  }

  callAsync(name, ...args) {
    const fn = this.cb[name];
    if (typeof fn !== 'function') return Promise.resolve(null);
    try {
      return Promise.resolve(fn(...args));
    } catch (error) {
      return Promise.reject(error);
    }
  }

  isStale(token) {
    return token !== this.openToken || !this.opened;
  }

  resolveImage(url, variant) {
    if (!url) return '';
    const text = String(url);
    if (PROXY_URL_RE.test(text) || !this.imageUrl) return text;
    try {
      return this.imageUrl(text, { variant }) || '';
    } catch (error) {
      return '';
    }
  }

  // -------------------------------------------------------------------- build

  build() {
    const doc = this.doc;
    const root = this.root;
    root.textContent = '';
    root.classList.add('dm-root');

    const backdrop = make(doc, 'div', 'dm-backdrop');
    backdrop.addEventListener('click', () => this.close());

    const panel = make(doc, 'div', 'dm-panel');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-labelledby', 'dm-title');
    panel.setAttribute('tabindex', '-1');

    const closeBtn = make(doc, 'button', 'dm-close', '✕');
    closeBtn.setAttribute('type', 'button');
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.addEventListener('click', () => this.close());

    // Hero: backdrop image, shade, title and the action row.
    const hero = make(doc, 'div', 'dm-hero');
    const heroImg = make(doc, 'img', 'dm-hero-img');
    heroImg.setAttribute('alt', '');
    heroImg.setAttribute('loading', 'eager');
    heroImg.setAttribute('decoding', 'async');
    heroImg.addEventListener('error', () => this.onHeroImageError());
    const heroShade = make(doc, 'div', 'dm-hero-shade');
    const heroContent = make(doc, 'div', 'dm-hero-content');
    const title = make(doc, 'h2', 'dm-title');
    title.setAttribute('id', 'dm-title');
    const actions = make(doc, 'div', 'dm-actions');

    const play = make(doc, 'button', 'dm-btn dm-play', '▶ Play');
    play.setAttribute('type', 'button');
    play.addEventListener('click', () => this.handlePlay());
    const list = make(doc, 'button', 'dm-icon-btn dm-list', '+');
    list.setAttribute('type', 'button');
    list.setAttribute('aria-pressed', 'false');
    list.setAttribute('title', 'Add to My List');
    list.addEventListener('click', () => this.toggleList());
    const watched = make(doc, 'button', 'dm-icon-btn dm-watched', '✓');
    watched.setAttribute('type', 'button');
    watched.setAttribute('aria-pressed', 'false');
    watched.setAttribute('title', 'Mark as watched');
    watched.addEventListener('click', () => this.toggleWatched());
    const trailer = make(doc, 'button', 'dm-icon-btn dm-trailer', '▶︎ Trailer');
    trailer.setAttribute('type', 'button');
    trailer.setAttribute('title', 'Trailer');
    trailer.hidden = true;
    trailer.addEventListener('click', () => this.playTrailer());
    actions.append(play, list, watched, trailer);
    heroContent.append(title, actions);
    hero.append(heroImg, heroShade, heroContent);

    // Body: two columns — overview | cast/genres/category.
    const body = make(doc, 'div', 'dm-body');
    const main = make(doc, 'div', 'dm-main');
    const meta = make(doc, 'div', 'dm-meta');
    const genres = make(doc, 'div', 'dm-genres');
    const tagline = make(doc, 'p', 'dm-tagline');
    tagline.hidden = true;
    const overview = make(doc, 'p', 'dm-overview');
    const progress = make(doc, 'div', 'dm-progress');
    progress.hidden = true;
    const progressBar = make(doc, 'div', 'dm-progress-bar');
    const progressFill = make(doc, 'span');
    progressBar.appendChild(progressFill);
    const progressLeft = make(doc, 'span', 'dm-progress-left');
    progress.append(progressBar, progressLeft);
    main.append(meta, genres, tagline, overview, progress);
    const side = make(doc, 'aside', 'dm-side');
    body.append(main, side);

    // Episodes.
    const episodes = make(doc, 'section', 'dm-episodes');
    episodes.hidden = true;
    const episodesHead = make(doc, 'div', 'dm-episodes-head');
    const episodesTitle = make(doc, 'h3', null, 'Episodes');
    const seasonSelect = make(doc, 'select', 'dm-season-select');
    seasonSelect.setAttribute('aria-label', 'Season');
    seasonSelect.addEventListener('change', () => this.onSeasonChange());
    episodesHead.append(episodesTitle, seasonSelect);
    const episodeList = make(doc, 'ol', 'dm-episode-list');
    episodeList.addEventListener('click', (event) => this.onEpisodeListClick(event));
    episodeList.addEventListener('keydown', (event) => this.onEpisodeListKeydown(event));
    const episodesEmpty = make(doc, 'p', 'dm-episodes-empty', 'No episodes found.');
    episodesEmpty.hidden = true;
    episodes.append(episodesHead, episodeList, episodesEmpty);

    // More like this.
    const similar = make(doc, 'section', 'dm-similar');
    similar.hidden = true;
    const similarTitle = make(doc, 'h3', null, 'More like this');
    const similarGrid = make(doc, 'div', 'dm-similar-grid');
    similarGrid.addEventListener('click', (event) => this.onSimilarClick(event));
    similar.append(similarTitle, similarGrid);

    // Trailer embed.
    const trailerFrame = make(doc, 'div', 'dm-trailer-frame');
    trailerFrame.hidden = true;
    const iframe = make(doc, 'iframe');
    iframe.setAttribute('title', 'Trailer');
    iframe.setAttribute('allow', 'autoplay; encrypted-media');
    iframe.setAttribute('allowfullscreen', '');
    trailerFrame.appendChild(iframe);

    panel.append(closeBtn, hero, body, episodes, similar, trailerFrame);
    root.append(backdrop, panel);

    this.el = {
      panel, closeBtn, heroImg, title, play, list, watched, trailer,
      meta, genres, tagline, overview, progress, progressFill, progressLeft, side,
      episodes, seasonSelect, episodeList, episodesEmpty, similar, similarGrid, trailerFrame, iframe
    };
  }

  // --------------------------------------------------------------- lifecycle

  open(item, options) {
    if (!item || typeof item !== 'object') return;
    const opts = options && typeof options === 'object' ? options : {};
    this.openToken += 1;
    const token = this.openToken;
    this.item = item;
    this.kindOption = opts.kind === 'movie' || opts.kind === 'series' ? opts.kind : 'auto';
    this.resetState();

    try {
      this.renderPortal(item);
    } catch (error) {
      console.warn('[detail-modal] portal render failed', error);
    }

    if (!this.opened) {
      this.previousFocus = this.doc.activeElement || null;
      this.opened = true;
      this.root.hidden = false;
      if (this.doc.body && this.doc.body.classList) this.doc.body.classList.add('dm-open');
      this.doc.addEventListener('keydown', this.onKeydown, true);
    }
    this.root.scrollTop = 0;
    this.el.panel.scrollTop = 0;
    if (typeof this.el.panel.focus === 'function') this.el.panel.focus();

    try {
      this.startAsync(item, token);
    } catch (error) {
      console.warn('[detail-modal] async load failed to start', error);
    }
  }

  close() {
    if (!this.opened) return;
    this.openToken += 1;
    this.opened = false;
    this.stopTrailer();
    this.root.hidden = true;
    if (this.doc.body && this.doc.body.classList) this.doc.body.classList.remove('dm-open');
    this.doc.removeEventListener('keydown', this.onKeydown, true);
    const previous = this.previousFocus;
    this.previousFocus = null;
    if (previous && typeof previous.focus === 'function') previous.focus();
    this.call('onClose');
  }

  isOpen() {
    return this.opened;
  }

  refreshListState() {
    if (!this.item) return;
    this.setListState(!!this.call('isInMyList', this.item));
    this.setWatchedState(!!this.call('isWatched', this.item));
  }

  resetState() {
    this.kind = this.kindOption === 'series' ? 'series' : 'movie';
    this.trailerKey = '';
    this.seasons = [];
    this.seasonCache = new Map();
    this.currentSeason = null;
    this.seasonsRequested = false;
    this.seasonsLoaded = false;
    this.progressMap = {};
    this.similarItems = new Map();
    this.stopTrailer();
    this.el.trailer.hidden = true;
    this.el.episodes.hidden = true;
    this.el.episodesEmpty.hidden = true;
    this.el.episodeList.textContent = '';
    this.el.seasonSelect.textContent = '';
    this.el.similar.hidden = true;
    this.el.similarGrid.textContent = '';
    this.el.tagline.hidden = true;
    this.el.tagline.textContent = '';
    this.el.progress.hidden = true;
    this.el.genres.textContent = '';
    this.el.heroImg.classList.remove('is-portrait');
    this.setPlayBusy(false);
  }

  // -------------------------------------------------------------- rendering

  renderPortal(item) {
    const tags = parseTitleTags(item.name);
    this.portalTitle = tags.title || String(item.name || '');
    this.el.title.textContent = this.portalTitle;
    this.el.overview.textContent = String(item.description || item.overview || item.plot || '');

    const quality = tags.quality || (item.hd === 1 || item.hd === '1' || item.hd === true ? 'HD' : '');
    this.chips = [quality, tags.language].filter(Boolean);
    this.renderMeta({ year: item.year, runtime: item.time, rating: item.rating_imdb });
    this.renderGenres(String(item.genres_str || '').split(',').map((g) => g.trim()).filter(Boolean));
    this.renderSide({
      cast: item.actors,
      director: item.director,
      category: item.category_name || item.category_title
    });

    this.portalPoster = this.resolveImage(item.screenshot_uri || item.logo, 'poster');
    this.setHeroImage(this.portalPoster, true);

    if (this.kindOption === 'auto') {
      this.kind = this.call('isSeriesHint', item) ? 'series' : 'movie';
    }
    this.renderMovieProgress();
    this.updatePlayLabel();
    this.refreshListState();
  }

  renderMeta(fields) {
    const meta = this.el.meta;
    meta.textContent = '';
    buildMetaLine(fields).forEach((text) => meta.appendChild(make(this.doc, 'span', 'dm-meta-item', text)));
    (this.chips || []).forEach((text) => meta.appendChild(make(this.doc, 'span', 'dm-chip', text)));
  }

  renderGenres(genres) {
    const container = this.el.genres;
    container.textContent = '';
    (Array.isArray(genres) ? genres : []).forEach((genre) => {
      if (genre) container.appendChild(make(this.doc, 'span', 'dm-genre', String(genre)));
    });
  }

  renderSide({ cast, director, creators, category }) {
    const side = this.el.side;
    side.textContent = '';
    const rows = [];
    if (cast) rows.push(['Cast:', cast]);
    if (director) rows.push(['Director:', director]);
    else if (Array.isArray(creators) && creators.length) rows.push(['Creators:', creators.join(', ')]);
    if (category) rows.push(['Category:', category]);
    rows.forEach(([label, value]) => {
      const row = make(this.doc, 'div', 'dm-side-row');
      row.append(make(this.doc, 'span', 'dm-side-label', label), make(this.doc, 'span', 'dm-side-value', String(value)));
      side.appendChild(row);
    });
    side.hidden = rows.length === 0;
  }

  setHeroImage(src, portrait) {
    const img = this.el.heroImg;
    this.heroSrc = src || '';
    if (!src) {
      img.removeAttribute('src');
      img.classList.add('is-empty');
      img.classList.remove('is-portrait');
      return;
    }
    img.classList.remove('is-empty');
    img.classList.toggle('is-portrait', !!portrait);
    img.src = src;
  }

  onHeroImageError() {
    if (this.portalPoster && this.heroSrc !== this.portalPoster) {
      this.setHeroImage(this.portalPoster, true);
    } else {
      this.setHeroImage('', false);
    }
  }

  renderMovieProgress() {
    const progress = this.kind === 'movie' ? this.call('getMovieProgress', this.item) : null;
    this.movieProgress = progress || null;
    const show = isInProgressPlayback(progress);
    this.el.progress.hidden = !show;
    if (!show) return;
    this.el.progressFill.style.width = `${progressPercent(progress)}%`;
    this.el.progressLeft.textContent = formatTimeLeft(progress);
  }

  episodesBySeason() {
    const out = {};
    this.seasonCache.forEach((episodes, key) => { out[key] = episodes; });
    return out;
  }

  nextUp() {
    if (this.kind !== 'series' || this.seasons.length === 0) return null;
    return pickNextUpEpisode({
      seasons: this.seasons,
      episodesBySeason: this.episodesBySeason(),
      progressBySeasonEpisode: this.progressMap
    });
  }

  updatePlayLabel() {
    const label = playButtonLabel({ kind: this.kind, progress: this.movieProgress, nextUp: this.nextUp() });
    this.el.play.textContent = `▶ ${label}`;
  }

  setPlayBusy(busy) {
    this.el.play.disabled = !!busy;
    if (busy) this.el.play.setAttribute('aria-busy', 'true');
    else this.el.play.removeAttribute('aria-busy');
  }

  setListState(on) {
    const btn = this.el.list;
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.textContent = on ? '✓' : '+';
    btn.setAttribute('title', on ? 'Remove from My List' : 'Add to My List');
    btn.classList.toggle('is-on', !!on);
  }

  setWatchedState(on) {
    const btn = this.el.watched;
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.setAttribute('title', on ? 'Mark as unwatched' : 'Mark as watched');
    btn.classList.toggle('is-on', !!on);
  }

  // --------------------------------------------------------- async patches

  startAsync(item, token) {
    if (this.kind === 'series') this.loadSeasons(item, token);
    this.callAsync('fetchMeta', item, this.kindOption)
      .then((meta) => {
        if (this.isStale(token)) return;
        if (meta && typeof meta === 'object' && meta.found !== false) this.applyMeta(meta);
        if (!this.seasonsRequested && this.kindOption === 'auto' && meta && meta.kind === 'series') {
          this.loadSeasons(item, token);
        }
      })
      .catch((error) => {
        if (this.isStale(token)) return;
        console.warn('[detail-modal] fetchMeta failed', errorMessage(error));
      });
  }

  applyMeta(meta) {
    const item = this.item;
    if (meta.backdrop) this.setHeroImage(this.resolveImage(meta.backdrop, 'backdrop'), false);
    if (meta.title && firstWord(meta.title) === firstWord(this.portalTitle)) {
      this.el.title.textContent = String(meta.title);
    }
    if (meta.tagline) {
      this.el.tagline.textContent = String(meta.tagline);
      this.el.tagline.hidden = false;
    }
    if (meta.overview) this.el.overview.textContent = String(meta.overview);
    if (Array.isArray(meta.genres) && meta.genres.length) this.renderGenres(meta.genres);
    this.renderMeta({
      year: meta.year || item.year,
      runtime: meta.runtime != null ? meta.runtime : item.time,
      numberOfSeasons: meta.numberOfSeasons,
      rating: meta.voteAverage || item.rating_imdb,
      certification: meta.certification
    });
    const castNames = Array.isArray(meta.cast)
      ? meta.cast.map((member) => (member && member.name ? String(member.name) : '')).filter(Boolean)
      : [];
    this.renderSide({
      cast: castNames.length ? castNames.join(', ') : item.actors,
      director: meta.director || item.director,
      creators: meta.creators,
      category: item.category_name || item.category_title
    });
    this.trailerKey = meta.trailerKey ? String(meta.trailerKey) : '';
    this.el.trailer.hidden = !this.trailerKey;
    this.renderSimilar(Array.isArray(meta.similar) ? meta.similar.slice(0, MAX_SIMILAR) : []);
  }

  renderSimilar(items) {
    const grid = this.el.similarGrid;
    grid.textContent = '';
    this.similarItems = new Map();
    items.forEach((similar) => {
      if (!similar || similar.id == null) return;
      const id = String(similar.id);
      this.similarItems.set(id, similar);
      const card = make(this.doc, 'button', 'dm-similar-card');
      card.setAttribute('type', 'button');
      card.setAttribute('data-id', id);
      // 2:3 box around the img: padding-bottom sizing must live on a wrapper,
      // padding on a replaced element does not paint (Chrome 56 fallback).
      const posterBox = make(this.doc, 'div', 'dm-similar-poster');
      const img = make(this.doc, 'img');
      img.setAttribute('alt', '');
      img.setAttribute('loading', 'lazy');
      const poster = this.resolveImage(similar.screenshot_uri || similar.poster, 'poster');
      if (poster) img.src = poster;
      else posterBox.classList.add('is-empty');
      posterBox.appendChild(img);
      const title = parseTitleTags(similar.name).title || String(similar.name || '');
      const year = String(similar.year || '').match(/\d{4}/);
      const metaText = [year ? year[0] : '', similarKindLabel(similar)].filter(Boolean).join(' · ');
      card.append(posterBox, make(this.doc, 'span', 'dm-similar-title', title), make(this.doc, 'span', 'dm-similar-meta', metaText));
      grid.appendChild(card);
    });
    this.el.similar.hidden = this.similarItems.size === 0;
  }

  loadSeasons(item, token) {
    this.seasonsRequested = true;
    this.setPlayBusy(true);
    this.el.play.textContent = '▶ Play';
    this.callAsync('fetchSeasons', item)
      .then((seasons) => {
        if (this.isStale(token)) return null;
        const list = sortSeasons(seasons);
        this.kind = 'series';
        this.seasons = list;
        this.seasonsLoaded = true;
        // Entries are kept whole (timestamp, season_number) — the next-up
        // pickers depend on them.
        this.progressMap = normalizeProgressMap(this.call('getEpisodeProgress', item.id));
        this.el.episodes.hidden = false;
        if (list.length === 0) {
          this.renderEpisodes([]);
          this.settlePlay();
          return null;
        }
        this.renderSeasonSelect(list);
        const first = pickNextUpSeason(list, this.progressMap) || list[0];
        this.el.seasonSelect.value = String(seasonNumber(first));
        return this.loadInitialSeason(first, token);
      })
      .catch((error) => {
        if (this.isStale(token)) return;
        // Movies answer 'This is not a series' — expected, fall back quietly.
        this.kind = 'movie';
        this.seasons = [];
        this.seasonsLoaded = false;
        this.el.episodes.hidden = true;
        this.renderMovieProgress();
        this.settlePlay();
        const message = errorMessage(error);
        if (!NOT_A_SERIES_RE.test(message)) console.warn('[detail-modal] fetchSeasons failed', message);
      });
  }

  /**
   * Load the initially selected season and, while it is fully watched and a
   * later season exists, keep advancing so Play offers e.g. `Play S2:E1`
   * instead of restarting a finished season. Play stays busy until the chain
   * settles; a user-driven season change during the chain stops it.
   */
  loadInitialSeason(season, token) {
    return this.loadSeason(season, token).then(() => {
      if (this.isStale(token)) return undefined;
      const episodes = this.seasonCache.get(seasonKey(season));
      const next = nextSeasonAfter(this.seasons, season);
      if (next && this.currentSeason === season && isSeasonComplete(episodes, this.progressMap, season)) {
        this.el.seasonSelect.value = String(seasonNumber(next));
        return this.loadInitialSeason(next, token);
      }
      this.settlePlay();
      return undefined;
    });
  }

  /** Re-enable Play and refresh its label once the next-up target is known. */
  settlePlay() {
    this.setPlayBusy(false);
    this.updatePlayLabel();
  }

  renderSeasonSelect(seasons) {
    const select = this.el.seasonSelect;
    select.textContent = '';
    seasons.forEach((season) => {
      const option = make(this.doc, 'option', null, seasonLabel(season));
      option.value = String(seasonNumber(season));
      option.setAttribute('value', option.value);
      select.appendChild(option);
    });
  }

  onSeasonChange() {
    const wanted = Number(this.el.seasonSelect.value);
    const season = this.seasons.find((candidate) => seasonNumber(candidate) === wanted);
    if (!season) return;
    const token = this.openToken;
    this.loadSeason(season, token)
      .then(() => { if (!this.isStale(token)) this.settlePlay(); })
      .catch(() => {});
  }

  /**
   * Fetch + render one season (cached per instance). Resolves once the rows
   * are rendered or the failure is shown; never rejects. Callers decide when
   * Play is settled (see loadInitialSeason / onSeasonChange).
   */
  loadSeason(season, token) {
    const key = seasonKey(season);
    this.currentSeason = season;
    const cached = this.seasonCache.get(key);
    if (cached) {
      this.renderEpisodes(cached);
      return Promise.resolve();
    }
    this.el.episodeList.setAttribute('aria-busy', 'true');
    const item = this.item;
    const episodesPromise = this.callAsync('fetchEpisodes', item, season);
    const seasonMetaPromise = this.callAsync('fetchSeasonMeta', item, seasonNumber(season)).catch(() => null);
    return Promise.all([episodesPromise, seasonMetaPromise])
      .then(([episodes, seasonMeta]) => {
        if (this.isStale(token)) return;
        const merged = mergeEpisodeMeta(episodes, seasonMeta && seasonMeta.episodes);
        this.seasonCache.set(key, merged);
        if (this.currentSeason === season) this.renderEpisodes(merged);
      })
      .catch((error) => {
        if (this.isStale(token)) return;
        if (this.currentSeason === season) this.renderEpisodes([]);
        console.warn('[detail-modal] fetchEpisodes failed', errorMessage(error));
      })
      .then(() => {
        if (this.isStale(token)) return;
        this.el.episodeList.removeAttribute('aria-busy');
      });
  }

  renderEpisodes(episodes) {
    const list = this.el.episodeList;
    list.textContent = '';
    const rows = Array.isArray(episodes) ? episodes : [];
    this.el.episodesEmpty.hidden = rows.length > 0;
    rows.forEach((episode) => {
      const tmdb = episode.tmdb || null;
      const progress = this.progressMap[String(episode.id)] || null;
      const pct = progressPercent(progress);

      const row = make(this.doc, 'li', 'dm-episode');
      row.setAttribute('data-episode-id', String(episode.id));
      row.setAttribute('tabindex', '0');

      const number = episode.number != null ? String(episode.number) : '';
      const still = make(this.doc, 'div', 'dm-ep-still');
      const img = make(this.doc, 'img');
      img.setAttribute('alt', '');
      img.setAttribute('loading', 'lazy');
      const stillSrc = this.resolveImage(tmdb && tmdb.still, 'still');
      if (stillSrc) img.src = stillSrc;
      else still.classList.add('is-empty');
      const bar = make(this.doc, 'div', 'dm-ep-progress');
      const fill = make(this.doc, 'span');
      fill.style.width = `${pct}%`;
      bar.appendChild(fill);
      bar.hidden = pct <= 0;
      still.append(img, make(this.doc, 'span', 'dm-ep-play', '▶'), bar);

      const text = make(this.doc, 'div', 'dm-ep-text');
      const line = make(this.doc, 'div', 'dm-ep-row');
      line.append(
        make(this.doc, 'span', 'dm-ep-title', episodeDisplayName(episode)),
        make(this.doc, 'span', 'dm-ep-runtime', formatRuntime(tmdb && tmdb.runtime))
      );
      text.append(line, make(this.doc, 'p', 'dm-ep-overview', tmdb && tmdb.overview ? String(tmdb.overview) : ''));

      row.append(make(this.doc, 'span', 'dm-ep-num', number), still, text);
      list.appendChild(row);
    });
  }

  // --------------------------------------------------------------- actions

  handlePlay() {
    if (!this.item || this.el.play.disabled) return;
    if (this.kind === 'series' && this.seasonsLoaded) {
      const nextUp = this.nextUp();
      if (nextUp && nextUp.episode) {
        this.call('onPlayEpisode', this.item, nextUp.season, nextUp.episode, { resume: !!nextUp.resume });
      } else {
        // Seasons are known but hold no playable episode: never hand the
        // series id to the movie player.
        this.call('showToast', 'No episodes found', { type: 'info' });
      }
      return;
    }
    // Movie — or a series whose seasons could not be loaded, which main.js
    // resolves through its own series probe.
    const progress = this.call('getMovieProgress', this.item);
    this.call('onPlay', this.item, { resume: !!isInProgressPlayback(progress) });
  }

  playEpisodeRow(row) {
    if (!row || !this.currentSeason) return;
    const id = row.getAttribute('data-episode-id');
    const episodes = this.seasonCache.get(seasonKey(this.currentSeason)) || [];
    const episode = episodes.find((candidate) => String(candidate.id) === id);
    if (!episode) return;
    const progress = this.progressMap[String(episode.id)] || null;
    this.call('onPlayEpisode', this.item, this.currentSeason, episode, { resume: !!isInProgressPlayback(progress) });
  }

  onEpisodeListClick(event) {
    const target = event && event.target;
    const row = target && typeof target.closest === 'function' ? target.closest('.dm-episode') : null;
    if (row) this.playEpisodeRow(row);
  }

  onEpisodeListKeydown(event) {
    if (!event || (event.key !== 'Enter' && event.key !== ' ')) return;
    const target = event.target;
    const row = target && typeof target.closest === 'function' ? target.closest('.dm-episode') : null;
    if (!row) return;
    event.preventDefault();
    this.playEpisodeRow(row);
  }

  onSimilarClick(event) {
    const target = event && event.target;
    const card = target && typeof target.closest === 'function' ? target.closest('.dm-similar-card') : null;
    if (!card) return;
    const similar = this.similarItems.get(String(card.getAttribute('data-id')));
    if (similar) this.call('onOpenTitle', similar);
  }

  /** True while `item` is still the title on screen (a slow toggle may outlive it). */
  isShowing(item) {
    return this.opened && !!this.item && !!item && String(this.item.id) === String(item.id);
  }

  toggleList() {
    const item = this.item;
    if (!item) return;
    const result = this.call('toggleMyList', item);
    const apply = (value) => {
      const on = typeof value === 'boolean' ? value : !!this.call('isInMyList', item);
      if (this.isShowing(item)) this.setListState(on);
      this.call('showToast', on ? 'Added to My List' : 'Removed from My List', { type: 'success' });
    };
    if (result && typeof result.then === 'function') result.then(apply, () => {});
    else apply(result);
  }

  toggleWatched() {
    const item = this.item;
    if (!item) return;
    const result = this.call('toggleWatched', item);
    const apply = (value) => {
      const on = typeof value === 'boolean' ? value : !!this.call('isWatched', item);
      if (this.isShowing(item)) this.setWatchedState(on);
      this.call('showToast', on ? 'Marked as watched' : 'Marked as unwatched', { type: 'success' });
    };
    if (result && typeof result.then === 'function') result.then(apply, () => {});
    else apply(result);
  }

  playTrailer() {
    if (!this.trailerKey) return;
    const frame = this.el.trailerFrame;
    this.el.iframe.src = `${TRAILER_EMBED_BASE}${encodeURIComponent(this.trailerKey)}?autoplay=1&rel=0`;
    frame.hidden = false;
    if (typeof frame.scrollIntoView === 'function') frame.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  stopTrailer() {
    // about:blank (not '') — an empty src would load the app itself in the frame.
    this.el.iframe.src = BLANK_PAGE;
    this.el.trailerFrame.hidden = true;
  }

  // ---------------------------------------------------------------- keyboard

  handleKeydown(event) {
    if (!this.opened || !event) return;
    if (event.key === 'Escape' || event.key === 'Esc') {
      event.preventDefault();
      event.stopPropagation();
      if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
      this.close();
      return;
    }
    if (event.key === 'Tab') this.trapFocus(event);
  }

  focusableElements() {
    const panel = this.el.panel;
    const isVisible = (node) => {
      let cur = node;
      while (cur && cur !== panel) {
        if (cur.hidden || (typeof cur.hasAttribute === 'function' && cur.hasAttribute('hidden'))) return false;
        cur = cur.parentNode;
      }
      return true;
    };
    return Array.from(panel.querySelectorAll(FOCUSABLE_SELECTOR)).filter((node) => (
      !node.disabled && node.getAttribute('tabindex') !== '-1' && isVisible(node)
    ));
  }

  trapFocus(event) {
    const focusables = this.focusableElements();
    if (focusables.length === 0) {
      event.preventDefault();
      this.el.panel.focus();
      return;
    }
    const active = this.doc.activeElement;
    const index = focusables.indexOf(active);
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey) {
      if (index <= 0) {
        event.preventDefault();
        last.focus();
      }
      return;
    }
    if (index === -1 || index === focusables.length - 1) {
      event.preventDefault();
      first.focus();
    }
  }
}

/**
 * @param {object} options
 * @param {HTMLElement} options.root            #detail-overlay; the module owns its children
 * @param {Document}    [options.documentRef]   defaults to the global document
 * @param {Function}    [options.imageUrl]      (portalUrl, { variant }) → src for portal images;
 *                                              `/api/image?…` URLs from /meta are used as-is
 * @param {object}      options.callbacks       see the Task C brief for the full list
 *
 * main.js also passes `escapeHtml` (interface parity with the legacy sheet);
 * it is ignored because every string here is written through textContent.
 */
export function createDetailModal({ root, documentRef = document, imageUrl, callbacks } = {}) {
  if (!root) throw new Error('createDetailModal: root element is required');
  const modal = new DetailModal({ root, documentRef, imageUrl, callbacks });
  return {
    open: (item, options) => modal.open(item, options),
    close: () => modal.close(),
    isOpen: () => modal.isOpen(),
    refreshListState: () => modal.refreshListState()
  };
}

export default { createDetailModal };

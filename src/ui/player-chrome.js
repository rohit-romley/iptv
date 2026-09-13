/**
 * Netflix-style player chrome for the #video-overlay player.
 *
 * Owns the presentation-only behaviours that sit on top of the existing
 * transport bar: auto-hiding controls + cursor, click-to-toggle with a
 * centred flash glyph, buffering ring, seek-bar time tooltip, playback speed
 * menu, LIVE pill, the "Next episode" countdown card, skip zones, persisted
 * volume, a pause title card and the keyboard-help overlay.
 *
 * It never touches playback itself — play/pause, fullscreen and next episode
 * are delegated to the callbacks supplied by main.js.
 */

const PLAYBACK_RATE_KEY = 'iptv_playback_rate';
const PLAYBACK_VOLUME_KEY = 'iptv_playback_volume';
const PLAYBACK_MUTED_KEY = 'iptv_playback_muted';
const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];
const SKIP_SECONDS = 10;
const ACTIVITY_EVENTS = ['mousemove', 'keydown', 'touchstart', 'click'];
const DOUBLE_CLICK_MS = 250;
/** How long after a touch that woke idle chrome the follow-up click is swallowed. */
const TOUCH_WAKE_CLICK_MS = 700;
const FLASH_MS = 600;
const SPINNER_DELAY_MS = 300;
const NEXT_UP_TICK_MS = 1000;
const NEXT_UP_DEFAULT_SECONDS = 10;
const SVG_NS = 'http://www.w3.org/2000/svg';
const NEXT_UP_RING_RADIUS = 20;
const NEXT_UP_RING_LENGTH = 2 * Math.PI * NEXT_UP_RING_RADIUS;

const SPEAKER_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05A4.5 4.5 0 0 0 16.5 12zM14 3.23v2.06a7 7 0 0 1 0 13.42v2.06A9 9 0 0 0 14 3.23z"/></svg>';
const SPEAKER_MUTED_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M16.5 12A4.5 4.5 0 0 0 14 7.97v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.8 8.8 0 0 0 21 12a9 9 0 0 0-7-8.77v2.06A7 7 0 0 1 19 12zM4.27 3 3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 0 0 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4 9.91 6.09 12 8.18V4z"/></svg>';

const FLASH_GLYPHS = {
  play: '▶',
  pause: '❚❚',
  forward: '10»',
  back: '«10',
  mute: SPEAKER_MUTED_SVG,
  unmute: SPEAKER_SVG
};

const noop = () => {};

function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function formatRateLabel(rate) {
  return `${rate}×`;
}

function isEscapeKey(event) {
  if (!event) return false;
  // keyCode fallback for legacy remotes (mirrors main.js handleAppKeydown).
  return event.key === 'Escape' || event.key === 'Esc' || event.code === 'Escape' || event.keyCode === 27;
}

export function createPlayerChrome({
  overlay,
  video,
  transport,
  seekInput,
  controlsRow,
  fullscreenButton,
  onTogglePlay,
  onToggleFullscreen,
  onNextEpisode,
  onSeekBy,
  onSeekPercent,
  formatTime,
  storage = window.localStorage,
  idleMs = 3000,
  documentRef = document,
  windowRef = window
}) {
  const callbacks = {
    togglePlay: typeof onTogglePlay === 'function' ? onTogglePlay : noop,
    toggleFullscreen: typeof onToggleFullscreen === 'function' ? onToggleFullscreen : noop,
    nextEpisode: typeof onNextEpisode === 'function' ? onNextEpisode : noop,
    seekBy: typeof onSeekBy === 'function' ? onSeekBy : noop,
    seekPercent: typeof onSeekPercent === 'function' ? onSeekPercent : noop
  };
  const fmt = typeof formatTime === 'function' ? formatTime : (seconds) => String(Math.floor(seconds || 0));

  /** Every listener registered through on() so destroy() can unbind them all. */
  const bindings = [];
  let idleTimer = null;
  let clickTimer = null;
  let flashTimer = null;
  let spinnerTimer = null;
  let touchWakeTimer = null;
  /** True right after a touch woke idle chrome: the resulting click only reveals controls. */
  let suppressClickAfterTouchWake = false;
  /** null → trust video.paused; boolean → explicit setPaused() override. */
  let pausedOverride = null;
  let hoveringControls = false;
  let menuOpen = false;
  let waitingForData = false;
  let destroyed = false;

  let flashEl = null;
  let spinnerEl = null;
  let tooltipEl = null;
  let livePill = null;
  let nextUp = null;
  let pauseCard = null;
  let helpEl = null;
  let helpOpen = false;
  let titleCardData = null;
  /** Left/right third recorded on an awake-chrome touch, consumed by the follow-up click. */
  let pendingSkipZone = null;

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  function on(target, type, handler, options) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(type, handler, options);
    bindings.push({ target, type, handler, options });
  }

  function createEl(tag, className, text) {
    const el = documentRef.createElement(tag);
    if (className) el.classList.add(...className.split(' '));
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function clearTimer(id) {
    if (id !== null) windowRef.clearTimeout(id);
    return null;
  }

  function removeEl(el) {
    if (el && typeof el.remove === 'function') el.remove();
    return null;
  }

  function isLiveMode() {
    return overlay.classList.contains('is-live');
  }

  function clientXFrom(event) {
    if (!event) return Number.NaN;
    if (Number.isFinite(event.clientX)) return event.clientX;
    const touch = (event.touches && event.touches[0])
      || (event.changedTouches && event.changedTouches[0]);
    if (touch && Number.isFinite(touch.clientX)) return touch.clientX;
    return Number.NaN;
  }

  function skipZoneFromEvent(event) {
    const x = clientXFrom(event);
    if (!Number.isFinite(x)) return 'center';
    const rect = typeof video.getBoundingClientRect === 'function' ? video.getBoundingClientRect() : null;
    if (!rect || !(rect.width > 0)) return 'center';
    const pct = (x - rect.left) / rect.width;
    if (pct < 1 / 3) return 'left';
    if (pct > 2 / 3) return 'right';
    return 'center';
  }

  function applySkip(zone) {
    if (zone === 'left') {
      callbacks.seekBy(-SKIP_SECONDS);
      flash('back');
    } else if (zone === 'right') {
      callbacks.seekBy(SKIP_SECONDS);
      flash('forward');
    }
  }

  function volumeSlider() {
    return (overlay.querySelector && overlay.querySelector('#video-volume')) || null;
  }

  function readStoredVolume() {
    try {
      const raw = storage && typeof storage.getItem === 'function'
        ? storage.getItem(PLAYBACK_VOLUME_KEY)
        : null;
      if (raw == null || raw === '') return null;
      const parsed = Number.parseFloat(raw);
      return Number.isFinite(parsed) ? clamp01(parsed) : null;
    } catch (_error) {
      return null;
    }
  }

  function readStoredMuted() {
    try {
      const raw = storage && typeof storage.getItem === 'function'
        ? storage.getItem(PLAYBACK_MUTED_KEY)
        : null;
      if (raw == null) return null;
      return raw === '1';
    } catch (_error) {
      return null;
    }
  }

  function persistVolume() {
    try {
      if (storage && typeof storage.setItem === 'function') {
        storage.setItem(PLAYBACK_VOLUME_KEY, String(clamp01(Number(video.volume))));
        storage.setItem(PLAYBACK_MUTED_KEY, video.muted ? '1' : '0');
      }
    } catch (_error) {
      // Storage may be unavailable (private mode / quota).
    }
    const slider = volumeSlider();
    if (slider) slider.value = String(clamp01(Number(video.volume)));
  }

  function applyVolumeFromStorage() {
    const vol = readStoredVolume();
    if (vol !== null) video.volume = vol;
    const muted = readStoredMuted();
    if (muted !== null) video.muted = muted;
    const slider = volumeSlider();
    if (slider) {
      const shown = vol !== null ? vol : clamp01(Number(video.volume));
      slider.value = String(shown);
    }
  }

  applyVolumeFromStorage();
  on(video, 'volumechange', persistVolume);

  // -------------------------------------------------------------------------
  // 1. Idle auto-hide
  // -------------------------------------------------------------------------

  function isPlaying() {
    const paused = pausedOverride === null ? Boolean(video.paused) : pausedOverride;
    return !paused && !video.ended;
  }

  function canIdle() {
    return !destroyed && isPlaying() && !hoveringControls && !menuOpen && !helpOpen;
  }

  function scheduleIdle() {
    idleTimer = clearTimer(idleTimer);
    if (!canIdle()) return;
    idleTimer = windowRef.setTimeout(() => {
      idleTimer = null;
      if (canIdle()) overlay.classList.add('chrome-idle');
    }, idleMs);
  }

  function wake() {
    if (destroyed) return;
    overlay.classList.remove('chrome-idle');
    scheduleIdle();
  }

  /**
   * Touch has no hover: the first tap on an idle player must only reveal the
   * chrome (Netflix mobile behaviour). While idle the CSS makes every control
   * non-interactive, so the tap lands on the video; remember to swallow the
   * click that follows it instead of toggling playback.
   */
  function handleTouchStart(event) {
    if (overlay.classList.contains('chrome-idle')) {
      suppressClickAfterTouchWake = true;
      pendingSkipZone = null;
      touchWakeTimer = clearTimer(touchWakeTimer);
      touchWakeTimer = windowRef.setTimeout(() => {
        touchWakeTimer = null;
        suppressClickAfterTouchWake = false;
      }, TOUCH_WAKE_CLICK_MS);
    } else if (!isLiveMode()) {
      const zone = skipZoneFromEvent(event);
      pendingSkipZone = zone === 'center' ? null : zone;
    }
    wake();
  }

  function setPaused(isPaused) {
    if (destroyed) return;
    pausedOverride = Boolean(isPaused);
    if (pausedOverride) {
      idleTimer = clearTimer(idleTimer);
      overlay.classList.remove('chrome-idle');
    } else {
      scheduleIdle();
    }
    syncTitleCard();
  }

  for (const type of ACTIVITY_EVENTS) {
    if (type === 'touchstart') on(overlay, type, handleTouchStart, { passive: true });
    else on(overlay, type, wake);
  }

  const hoverTargets = [transport, overlay.querySelector ? overlay.querySelector('.video-overlay-controls') : null];
  for (const target of hoverTargets) {
    on(target, 'mouseenter', () => {
      hoveringControls = true;
      wake();
    });
    on(target, 'mouseleave', () => {
      hoveringControls = false;
      scheduleIdle();
    });
  }

  on(video, 'play', () => {
    pausedOverride = null;
    scheduleIdle();
    syncTitleCard();
  });
  on(video, 'pause', () => {
    pausedOverride = null;
    wake();
    syncTitleCard();
  });
  on(video, 'ended', () => {
    pausedOverride = null;
    wake();
    syncTitleCard();
  });

  // -------------------------------------------------------------------------
  // 2/3. Click toggle + flash glyph
  // -------------------------------------------------------------------------

  function flash(kind) {
    if (destroyed) return;
    const glyph = FLASH_GLYPHS[kind];
    if (!glyph) return;
    if (!flashEl) {
      flashEl = createEl('div', 'player-flash');
      flashEl.setAttribute('aria-hidden', 'true');
      overlay.appendChild(flashEl);
    }
    flashEl.setAttribute('data-kind', kind);
    flashEl.innerHTML = glyph;
    // Remove + reflow + add restarts the CSS animation on rapid repeats.
    flashEl.classList.remove('is-animating');
    void flashEl.offsetWidth;
    flashEl.classList.add('is-animating');
    flashTimer = clearTimer(flashTimer);
    flashTimer = windowRef.setTimeout(() => {
      flashTimer = null;
      flashEl.classList.remove('is-animating');
    }, FLASH_MS);
  }

  on(video, 'click', (event) => {
    if (event.target !== video) return;
    if (suppressClickAfterTouchWake) {
      // The tap already did its job (revealed the chrome); do not toggle.
      suppressClickAfterTouchWake = false;
      pendingSkipZone = null;
      touchWakeTimer = clearTimer(touchWakeTimer);
      return;
    }
    if (!isLiveMode()) {
      const zone = pendingSkipZone || skipZoneFromEvent(event);
      pendingSkipZone = null;
      if (zone === 'left' || zone === 'right') {
        clickTimer = clearTimer(clickTimer);
        applySkip(zone);
        return;
      }
    } else {
      pendingSkipZone = null;
    }
    if (clickTimer !== null) {
      // Second click inside the window: it is a double click → fullscreen.
      clickTimer = clearTimer(clickTimer);
      callbacks.toggleFullscreen();
      return;
    }
    clickTimer = windowRef.setTimeout(() => {
      clickTimer = null;
      callbacks.togglePlay();
      flash(video.paused ? 'play' : 'pause');
    }, DOUBLE_CLICK_MS);
  });

  // -------------------------------------------------------------------------
  // 4. Buffering ring
  // -------------------------------------------------------------------------

  function ensureSpinner() {
    if (!spinnerEl) {
      spinnerEl = createEl('div', 'player-spinner');
      spinnerEl.setAttribute('role', 'status');
      spinnerEl.setAttribute('aria-label', 'Loading');
      overlay.appendChild(spinnerEl);
    }
    return spinnerEl;
  }

  function showSpinner() {
    spinnerTimer = clearTimer(spinnerTimer);
    ensureSpinner().classList.add('is-visible');
  }

  function hideSpinner() {
    spinnerTimer = clearTimer(spinnerTimer);
    if (spinnerEl) spinnerEl.classList.remove('is-visible');
  }

  function scheduleSpinner() {
    waitingForData = true;
    spinnerTimer = clearTimer(spinnerTimer);
    spinnerTimer = windowRef.setTimeout(() => {
      spinnerTimer = null;
      if (waitingForData) showSpinner();
    }, SPINNER_DELAY_MS);
  }

  function setBuffering(isBuffering) {
    if (destroyed) return;
    waitingForData = Boolean(isBuffering);
    if (waitingForData) showSpinner(); else hideSpinner();
  }

  for (const type of ['waiting', 'seeking', 'stalled']) on(video, type, scheduleSpinner);
  for (const type of ['playing', 'canplay', 'seeked', 'pause']) {
    on(video, type, () => {
      waitingForData = false;
      hideSpinner();
    });
  }

  // -------------------------------------------------------------------------
  // 5. Seek tooltip
  // -------------------------------------------------------------------------

  function ensureTooltip() {
    if (!tooltipEl) {
      tooltipEl = createEl('div', 'video-seek-tooltip');
      tooltipEl.setAttribute('aria-hidden', 'true');
      // The seek input's own wrapper (.video-transport-progress) keeps the
      // percentage aligned with the track; fall back to the transport root.
      (seekInput.parentNode || transport).appendChild(tooltipEl);
    }
    return tooltipEl;
  }

  function hideTooltip() {
    if (tooltipEl) tooltipEl.classList.remove('is-visible');
  }

  on(seekInput, 'mousemove', (event) => {
    if (overlay.classList.contains('is-live')) return;
    const rect = seekInput.getBoundingClientRect();
    if (!rect || !(rect.width > 0)) return;
    const pct = clamp01((event.clientX - rect.left) / rect.width);
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const tip = ensureTooltip();
    tip.style.left = `${pct * 100}%`;
    tip.textContent = fmt(pct * duration);
    tip.classList.add('is-visible');
  });
  on(seekInput, 'mouseleave', hideTooltip);

  // -------------------------------------------------------------------------
  // 6. Playback speed menu
  // -------------------------------------------------------------------------

  function readStoredRate() {
    try {
      const raw = storage && typeof storage.getItem === 'function' ? storage.getItem(PLAYBACK_RATE_KEY) : null;
      const rate = Number.parseFloat(raw);
      return PLAYBACK_RATES.includes(rate) ? rate : null;
    } catch (_error) {
      return null;
    }
  }

  function persistRate(rate) {
    try {
      if (storage && typeof storage.setItem === 'function') storage.setItem(PLAYBACK_RATE_KEY, String(rate));
    } catch (_error) {
      // Storage may be unavailable (private mode / quota); the rate still applies.
    }
  }

  const speedButton = createEl('button', 'video-transport-btn video-speed-btn');
  speedButton.type = 'button';
  speedButton.id = 'video-speed';
  speedButton.setAttribute('aria-haspopup', 'true');
  speedButton.setAttribute('aria-expanded', 'false');
  speedButton.setAttribute('aria-label', 'Playback speed');
  speedButton.setAttribute('title', 'Playback speed');

  const speedMenu = createEl('div', 'video-speed-menu');
  speedMenu.setAttribute('role', 'menu');
  speedMenu.setAttribute('aria-label', 'Playback speed');
  speedMenu.hidden = true;

  const rateItems = PLAYBACK_RATES.map((rate) => {
    const item = createEl('button', 'video-speed-item', formatRateLabel(rate));
    item.type = 'button';
    item.setAttribute('role', 'menuitemradio');
    item.setAttribute('aria-checked', 'false');
    item.setAttribute('data-rate', String(rate));
    on(item, 'click', () => {
      selectRate(rate, { persist: true });
      closeMenu();
    });
    speedMenu.appendChild(item);
    return { rate, item };
  });

  function renderRate(rate) {
    speedButton.textContent = formatRateLabel(rate);
    for (const entry of rateItems) {
      entry.item.setAttribute('aria-checked', entry.rate === rate ? 'true' : 'false');
    }
  }

  function selectRate(rate, { persist } = { persist: false }) {
    if (!PLAYBACK_RATES.includes(rate)) return;
    video.playbackRate = rate;
    renderRate(rate);
    if (persist) persistRate(rate);
  }

  function handleMenuKeydown(event) {
    if (!isEscapeKey(event)) return;
    event.stopPropagation();
    if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
    if (typeof event.preventDefault === 'function') event.preventDefault();
    closeMenu();
    if (typeof speedButton.focus === 'function') speedButton.focus();
  }

  function handleDocumentClick(event) {
    const target = event.target;
    if (target === speedButton || speedButton.contains(target) || speedMenu.contains(target)) return;
    closeMenu();
  }

  function openMenu() {
    if (menuOpen || destroyed) return;
    menuOpen = true;
    speedMenu.hidden = false;
    speedMenu.classList.add('is-open');
    speedButton.setAttribute('aria-expanded', 'true');
    // Capture phase so Esc is swallowed before the overlay's own Esc handler.
    documentRef.addEventListener('keydown', handleMenuKeydown, true);
    documentRef.addEventListener('click', handleDocumentClick, true);
    wake();
  }

  function closeMenu() {
    if (!menuOpen) return;
    menuOpen = false;
    speedMenu.hidden = true;
    speedMenu.classList.remove('is-open');
    speedButton.setAttribute('aria-expanded', 'false');
    documentRef.removeEventListener('keydown', handleMenuKeydown, true);
    documentRef.removeEventListener('click', handleDocumentClick, true);
    scheduleIdle();
  }

  on(speedButton, 'click', () => {
    if (menuOpen) closeMenu(); else openMenu();
  });

  controlsRow.insertBefore(speedButton, fullscreenButton);
  controlsRow.insertBefore(speedMenu, fullscreenButton);
  renderRate(readStoredRate() || (PLAYBACK_RATES.includes(video.playbackRate) ? video.playbackRate : 1));

  on(video, 'loadedmetadata', () => {
    if (overlay.classList.contains('is-live')) return;
    const stored = readStoredRate();
    if (stored !== null) selectRate(stored, { persist: false });
  });
  on(video, 'ratechange', () => {
    if (PLAYBACK_RATES.includes(video.playbackRate)) renderRate(video.playbackRate);
  });

  // -------------------------------------------------------------------------
  // 7. Live pill
  // -------------------------------------------------------------------------

  function ensureLivePill() {
    if (livePill) return livePill;
    const group = (transport.querySelector && transport.querySelector('.video-time-group'))
      || (overlay.querySelector && overlay.querySelector('.video-time-group'));
    if (!group) return null;
    livePill = createEl('span', 'player-live-pill');
    const dot = createEl('span', 'player-live-dot');
    dot.setAttribute('aria-hidden', 'true');
    livePill.appendChild(dot);
    livePill.appendChild(createEl('span', 'player-live-label', 'LIVE'));
    group.appendChild(livePill);
    return livePill;
  }

  function setLive(isLive) {
    if (destroyed) return;
    const live = Boolean(isLive);
    overlay.classList.toggle('is-live', live);
    if (live) {
      ensureLivePill();
      hideTooltip();
      closeMenu();
    }
    syncTitleCard();
  }

  // -------------------------------------------------------------------------
  // 8. Next-up countdown card
  // -------------------------------------------------------------------------

  function createRing() {
    const svg = documentRef.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'player-next-up-ring');
    svg.setAttribute('viewBox', '0 0 48 48');
    svg.setAttribute('aria-hidden', 'true');
    const track = documentRef.createElementNS(SVG_NS, 'circle');
    track.setAttribute('class', 'player-next-up-ring-track');
    track.setAttribute('cx', '24');
    track.setAttribute('cy', '24');
    track.setAttribute('r', String(NEXT_UP_RING_RADIUS));
    const progress = documentRef.createElementNS(SVG_NS, 'circle');
    progress.setAttribute('class', 'player-next-up-ring-progress');
    progress.setAttribute('cx', '24');
    progress.setAttribute('cy', '24');
    progress.setAttribute('r', String(NEXT_UP_RING_RADIUS));
    progress.setAttribute('stroke-dasharray', NEXT_UP_RING_LENGTH.toFixed(2));
    progress.setAttribute('stroke-dashoffset', '0');
    svg.appendChild(track);
    svg.appendChild(progress);
    return { svg, progress };
  }

  function hideNextUpCountdown() {
    if (nextUp) nextUp.finish(false);
  }

  function showNextUpCountdown({ title = '', seconds = NEXT_UP_DEFAULT_SECONDS } = {}) {
    if (destroyed) return { cancel: noop };
    hideNextUpCountdown();
    const requested = Number(seconds);
    // Non-finite → default; finite values (including 0) are honoured, min 1 s.
    const total = Math.max(1, Math.round(Number.isFinite(requested) ? requested : NEXT_UP_DEFAULT_SECONDS));
    let remaining = total;

    const card = createEl('div', 'player-next-up');
    card.setAttribute('role', 'region');
    card.setAttribute('aria-label', 'Next episode');
    card.appendChild(createEl('div', 'player-next-up-kicker', 'Next episode'));
    // Announce the upcoming title once; the per-second countdown text stays silent.
    const titleEl = createEl('div', 'player-next-up-title', String(title || ''));
    titleEl.setAttribute('aria-live', 'polite');
    card.appendChild(titleEl);

    const countdown = createEl('div', 'player-next-up-countdown');
    const ring = createRing();
    const text = createEl('span', 'player-next-up-text');
    countdown.appendChild(ring.svg);
    countdown.appendChild(text);
    card.appendChild(countdown);

    const actions = createEl('div', 'player-next-up-actions');
    const playNow = createEl('button', 'player-next-up-play', 'Play now');
    playNow.type = 'button';
    const cancel = createEl('button', 'player-next-up-cancel', 'Watch credits');
    cancel.type = 'button';
    actions.appendChild(playNow);
    actions.appendChild(cancel);
    card.appendChild(actions);

    const state = { card, timer: null, done: false, finish: null };

    function render() {
      text.textContent = `Playing in ${remaining}…`;
      const elapsed = 1 - remaining / total;
      ring.progress.setAttribute('stroke-dashoffset', (NEXT_UP_RING_LENGTH * elapsed).toFixed(2));
    }

    function finish(fireNext) {
      if (state.done) return;
      state.done = true;
      state.timer = clearTimer(state.timer);
      removeEl(card);
      if (nextUp === state) nextUp = null;
      if (fireNext) callbacks.nextEpisode();
    }
    state.finish = finish;

    function tick() {
      state.timer = null;
      remaining -= 1;
      if (remaining <= 0) {
        finish(true);
        return;
      }
      render();
      state.timer = windowRef.setTimeout(tick, NEXT_UP_TICK_MS);
    }

    // Card-scoped listeners die with the card; no need to track them.
    playNow.addEventListener('click', () => finish(true));
    cancel.addEventListener('click', () => finish(false));

    render();
    // Anchor to the (letterboxed) player box, not the viewport-sized overlay,
    // so the card sits over the video in non-fullscreen layouts too.
    (video.parentNode || overlay).appendChild(card);
    nextUp = state;
    state.timer = windowRef.setTimeout(tick, NEXT_UP_TICK_MS);
    wake();

    return { cancel: () => finish(false) };
  }

  // -------------------------------------------------------------------------
  // 10. Pause title card
  // -------------------------------------------------------------------------

  function ensurePauseCard() {
    if (pauseCard) return pauseCard;
    pauseCard = createEl('div', 'player-pause-card');
    pauseCard.setAttribute('aria-hidden', 'true');
    pauseCard.appendChild(createEl('div', 'player-pause-card-title'));
    pauseCard.appendChild(createEl('div', 'player-pause-card-subtitle'));
    pauseCard.appendChild(createEl('div', 'player-pause-card-remaining'));
    overlay.appendChild(pauseCard);
    return pauseCard;
  }

  function syncTitleCard() {
    if (destroyed) return;
    const show = Boolean(titleCardData) && !isPlaying() && !isLiveMode();
    if (!show) {
      if (pauseCard) {
        pauseCard.classList.remove('is-visible');
        pauseCard.setAttribute('aria-hidden', 'true');
      }
      return;
    }
    const card = ensurePauseCard();
    card.querySelector('.player-pause-card-title').textContent = titleCardData.title;
    const sub = card.querySelector('.player-pause-card-subtitle');
    sub.textContent = titleCardData.subtitle;
    sub.hidden = !titleCardData.subtitle;
    const rem = card.querySelector('.player-pause-card-remaining');
    rem.textContent = titleCardData.remaining;
    rem.hidden = !titleCardData.remaining;
    card.classList.add('is-visible');
    card.setAttribute('aria-hidden', 'false');
  }

  function setTitleCard({ title = '', subtitle = '', remaining = '' } = {}) {
    if (destroyed) return;
    titleCardData = {
      title: String(title || ''),
      subtitle: String(subtitle || ''),
      remaining: String(remaining || '')
    };
    syncTitleCard();
  }

  // -------------------------------------------------------------------------
  // 11. Keyboard help overlay
  // -------------------------------------------------------------------------

  const HELP_ROWS = [
    ['Space / K', 'Play / pause'],
    ['J / L or ← / →', 'Skip ±10s'],
    ['↑ / ↓', 'Volume'],
    ['M', 'Mute'],
    ['F', 'Fullscreen'],
    ['0–9', 'Seek'],
    ['N', 'Next episode'],
    ['Esc', 'Close'],
    ['?', 'Help']
  ];

  function ensureHelp() {
    if (helpEl) return helpEl;
    helpEl = createEl('div', 'player-help');
    helpEl.id = 'player-help';
    helpEl.setAttribute('role', 'dialog');
    helpEl.setAttribute('aria-label', 'Keyboard shortcuts');
    helpEl.hidden = true;
    const panel = createEl('div', 'player-help-panel');
    panel.appendChild(createEl('h2', 'player-help-title', 'Keyboard shortcuts'));
    const list = createEl('ul', 'player-help-list');
    for (const [keys, action] of HELP_ROWS) {
      const row = createEl('li', 'player-help-row');
      row.appendChild(createEl('kbd', 'player-help-keys', keys));
      row.appendChild(createEl('span', 'player-help-action', action));
      list.appendChild(row);
    }
    panel.appendChild(list);
    helpEl.appendChild(panel);
    overlay.appendChild(helpEl);
    return helpEl;
  }

  function isHelpOpen() {
    return helpOpen;
  }

  function hideHelp() {
    if (!helpOpen) return;
    helpOpen = false;
    if (helpEl) {
      helpEl.hidden = true;
      helpEl.classList.remove('is-open');
    }
    documentRef.removeEventListener('keydown', handleHelpKeydown, true);
    scheduleIdle();
  }

  function showHelp() {
    if (destroyed) return;
    ensureHelp();
    helpOpen = true;
    helpEl.hidden = false;
    helpEl.classList.add('is-open');
    documentRef.addEventListener('keydown', handleHelpKeydown, true);
    wake();
  }

  function toggleHelp() {
    if (destroyed) return;
    if (helpOpen) hideHelp();
    else showHelp();
  }

  function handleHelpKeydown(event) {
    if (!helpOpen || !isEscapeKey(event)) return;
    event.stopPropagation();
    if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
    if (typeof event.preventDefault === 'function') event.preventDefault();
    hideHelp();
  }

  on(overlay, 'keydown', handleHelpKeydown);

  // -------------------------------------------------------------------------
  // 9. destroy
  // -------------------------------------------------------------------------

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    closeMenu();
    hideHelp();
    hideNextUpCountdown();
    idleTimer = clearTimer(idleTimer);
    clickTimer = clearTimer(clickTimer);
    flashTimer = clearTimer(flashTimer);
    spinnerTimer = clearTimer(spinnerTimer);
    touchWakeTimer = clearTimer(touchWakeTimer);
    suppressClickAfterTouchWake = false;
    pendingSkipZone = null;
    helpOpen = false;
    titleCardData = null;
    for (const { target, type, handler, options } of bindings) {
      target.removeEventListener(type, handler, options);
    }
    bindings.length = 0;
    flashEl = removeEl(flashEl);
    spinnerEl = removeEl(spinnerEl);
    tooltipEl = removeEl(tooltipEl);
    livePill = removeEl(livePill);
    pauseCard = removeEl(pauseCard);
    helpEl = removeEl(helpEl);
    removeEl(speedMenu);
    removeEl(speedButton);
    overlay.classList.remove('chrome-idle');
    overlay.classList.remove('is-live');
  }

  scheduleIdle();

  return {
    setLive,
    setPaused,
    setBuffering,
    flash,
    showNextUpCountdown,
    hideNextUpCountdown,
    setTitleCard,
    toggleHelp,
    hideHelp,
    isHelpOpen,
    wake,
    destroy
  };
}

export { PLAYBACK_RATES, PLAYBACK_RATE_KEY };

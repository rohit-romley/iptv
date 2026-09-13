/**
 * Netflix-style hover-card jaw. After a 400 ms dwell on a `.content-card`,
 * a `#hover-card` popover is positioned over the poster (no extra scale —
 * the tile already zooms via `.content-card:hover`) with
 * Play / My List / More Info (and Remove on Continue Watching).
 *
 * Never starts a stream and never creates a <video> — the portal only allows
 * one token. Touch devices pass `canHover: () => matchMedia('(hover: hover)').matches`.
 *
 * Markup is built with DOM APIs (textContent only) so the module is testable
 * with a jsdom-free element stub.
 */

const DEFAULT_DELAY_MS = 400;
const HIDE_MS = 150;
const IGNORE_CLASSES = ['is-season', 'is-episode', 'is-channel', 'skeleton'];

function make(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function cardId(card) {
  if (card && card.dataset && card.dataset.id != null && card.dataset.id !== '') {
    return card.dataset.id;
  }
  if (card && typeof card.getAttribute === 'function') return card.getAttribute('data-id');
  return undefined;
}

function cardTitle(card) {
  if (!card || typeof card.querySelector !== 'function') return '';
  const name = card.querySelector('.content-card-name');
  const fromName = name && String(name.textContent || '').trim();
  if (fromName) return fromName;
  const img = card.querySelector('img[alt]');
  if (!img) return '';
  const alt = (img.getAttribute && img.getAttribute('alt')) || img.alt || '';
  return String(alt).trim();
}

function isIgnored(card) {
  if (!card || !card.classList) return true;
  return IGNORE_CLASSES.some((cls) => card.classList.contains(cls));
}

function hasRemove(card) {
  if (!card) return false;
  if (typeof card.hasAttribute === 'function' && card.hasAttribute('data-continue-watching')) return true;
  if (card.dataset && card.dataset.continueWatching != null) return true;
  if (typeof card.querySelector === 'function') {
    if (card.querySelector('[data-continue-watching]')) return true;
    if (card.querySelector('.content-card-preview-remove')) return true;
  }
  return false;
}

function closestCard(node) {
  if (!node) return null;
  if (typeof node.closest === 'function') return node.closest('.content-card');
  let cur = node;
  while (cur) {
    if (cur.classList && cur.classList.contains('content-card')) return cur;
    cur = cur.parentNode;
  }
  return null;
}

function inside(container, node) {
  if (!container || !node) return false;
  if (container === node) return true;
  return typeof container.contains === 'function' && container.contains(node);
}

/**
 * @param {{
 *   root?: Element,
 *   delayMs?: number,
 *   canHover?: () => boolean,
 *   onPlay?: (payload: { id: string, card: Element }) => void,
 *   onList?: (payload: { id: string, card: Element }) => void,
 *   onInfo?: (payload: { id: string, card: Element }) => void,
 *   onRemove?: (payload: { id: string, card: Element }) => void,
 *   now?: () => number,
 *   setTimeoutFn?: typeof setTimeout,
 *   clearTimeoutFn?: typeof clearTimeout
 * }} [options]
 * @returns {{ attach(container: Element): void, hide(): void, destroy(): void, isVisible(): boolean, getElement(): Element }}
 */
export function createHoverCard({
  root,
  delayMs = DEFAULT_DELAY_MS,
  canHover = () => true,
  onPlay,
  onList,
  onInfo,
  onRemove,
  now = () => Date.now(),
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout
} = {}) {
  const doc = (root && root.ownerDocument) || (typeof document !== 'undefined' ? document : null);
  const noop = {
    attach() {},
    hide() {},
    destroy() {},
    isVisible: () => false,
    getElement: () => null
  };
  if (!doc || !root || typeof doc.createElement !== 'function') return noop;

  const dwell = Number.isFinite(delayMs) ? delayMs : DEFAULT_DELAY_MS;
  const bindings = [];
  let attached = null;
  let showTimer = null;
  let hideTimer = null;
  let pendingCard = null;
  let currentCard = null;
  let destroyed = false;

  const jaw = make(doc, 'div', 'hover-card is-hidden');
  jaw.id = 'hover-card';
  jaw.setAttribute('id', 'hover-card');
  jaw.setAttribute('role', 'dialog');
  jaw.setAttribute('aria-hidden', 'true');
  jaw.hidden = true;

  const art = make(doc, 'img', 'hover-card-art');
  art.alt = '';
  art.hidden = true;

  const titleEl = make(doc, 'div', 'hover-card-title');
  const actions = make(doc, 'div', 'hover-card-actions');

  const playBtn = make(doc, 'button', 'hover-card-btn hover-card-play', 'Play');
  playBtn.setAttribute('type', 'button');
  playBtn.setAttribute('aria-label', 'Play');

  const listBtn = make(doc, 'button', 'hover-card-btn hover-card-list', '+');
  listBtn.setAttribute('type', 'button');
  listBtn.setAttribute('aria-label', 'My List');

  const infoBtn = make(doc, 'button', 'hover-card-btn hover-card-info', 'ℹ');
  infoBtn.setAttribute('type', 'button');
  infoBtn.setAttribute('aria-label', 'More Info');

  const removeBtn = make(doc, 'button', 'hover-card-btn hover-card-remove', '✕');
  removeBtn.setAttribute('type', 'button');
  removeBtn.setAttribute('aria-label', 'Remove');
  removeBtn.hidden = true;

  actions.appendChild(playBtn);
  actions.appendChild(listBtn);
  actions.appendChild(infoBtn);
  actions.appendChild(removeBtn);
  jaw.appendChild(art);
  jaw.appendChild(titleEl);
  jaw.appendChild(actions);
  root.appendChild(jaw);

  function on(target, type, handler) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(type, handler);
    bindings.push({ target, type, handler });
  }

  function unbindAll() {
    for (const { target, type, handler } of bindings) {
      if (target && typeof target.removeEventListener === 'function') {
        target.removeEventListener(type, handler);
      }
    }
    bindings.length = 0;
    attached = null;
  }

  function clearShow() {
    if (showTimer != null) {
      clearTimeoutFn(showTimer);
      showTimer = null;
    }
  }

  function clearHide() {
    if (hideTimer != null) {
      clearTimeoutFn(hideTimer);
      hideTimer = null;
    }
  }

  function isOpen() {
    return !destroyed && !jaw.hidden && !jaw.classList.contains('is-hidden');
  }

  function conceal() {
    currentCard = null;
    jaw.hidden = true;
    jaw.classList.add('is-hidden');
    jaw.setAttribute('aria-hidden', 'true');
  }

  function hide() {
    clearShow();
    clearHide();
    pendingCard = null;
    conceal();
  }

  function positionOver(card) {
    const rect = typeof card.getBoundingClientRect === 'function'
      ? card.getBoundingClientRect()
      : { left: 0, top: 0, width: 0, height: 0 };
    jaw.style.position = 'fixed';
    const width = Number(rect.width) || 0;
    let left = Number(rect.left) || 0;
    let top = Number(rect.top) || 0;
    if (left < 12) left = 12;
    if (top < 72) top = 72;
    jaw.style.left = `${left}px`;
    jaw.style.top = `${top}px`;
    jaw.style.width = `${width}px`;
    jaw.style.zIndex = '';
    // Identity only. `.content-card:hover` is already scale(1.15); stacking
    // another grow here was the double-zoom that ate clicks and row wheel.
    jaw.style.transform = 'none';
    jaw.style.transformOrigin = '';
    // Chrome only — art/title stay click-through so the poster and row wheel
    // still reach the tile (modal-first + horizontal pan).
    jaw.style.pointerEvents = 'none';
  }

  function show(card) {
    if (destroyed || !card) return;
    currentCard = card;
    pendingCard = card;
    titleEl.textContent = cardTitle(card);
    const img = typeof card.querySelector === 'function' ? card.querySelector('img') : null;
    const src = img && (img.currentSrc || img.src || (img.getAttribute && img.getAttribute('src')));
    if (src) {
      art.src = src;
      art.hidden = false;
    } else {
      art.removeAttribute('src');
      art.hidden = true;
    }
    removeBtn.hidden = !hasRemove(card);
    positionOver(card);
    jaw.hidden = false;
    jaw.classList.remove('is-hidden');
    jaw.setAttribute('aria-hidden', 'false');
  }

  function scheduleShow(card) {
    clearShow();
    pendingCard = card;
    const started = now();
    showTimer = setTimeoutFn(() => {
      showTimer = null;
      if (destroyed || pendingCard !== card) return;
      if (typeof canHover === 'function' && !canHover()) return;
      if (now() - started < dwell) return;
      show(card);
    }, dwell);
  }

  function scheduleHide() {
    clearHide();
    hideTimer = setTimeoutFn(() => {
      hideTimer = null;
      pendingCard = null;
      conceal();
    }, HIDE_MS);
  }

  function inCardOrJaw(node) {
    if (inside(jaw, node)) return true;
    if (inside(currentCard, node)) return true;
    if (inside(pendingCard, node)) return true;
    return false;
  }

  function onContainerOver(event) {
    if (destroyed) return;
    if (typeof canHover === 'function' && !canHover()) return;
    const card = closestCard(event && event.target);
    if (!card || isIgnored(card)) return;
    clearHide();
    if (isOpen() && currentCard === card) return;
    if (pendingCard === card && showTimer != null) return;
    if (isOpen() && currentCard !== card) conceal();
    scheduleShow(card);
  }

  function onContainerOut(event) {
    if (destroyed) return;
    if (inCardOrJaw(event && event.relatedTarget)) {
      clearHide();
      return;
    }
    clearShow();
    pendingCard = isOpen() ? currentCard : null;
    if (isOpen()) scheduleHide();
  }

  function onJawOver() {
    if (destroyed) return;
    clearHide();
  }

  function onJawOut(event) {
    if (destroyed) return;
    if (inCardOrJaw(event && event.relatedTarget)) {
      clearHide();
      return;
    }
    if (isOpen()) scheduleHide();
  }

  function fire(callback, event) {
    if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    if (typeof callback !== 'function' || !currentCard) return;
    callback({ id: cardId(currentCard), card: currentCard });
  }

  function isActionButton(node) {
    if (!node) return false;
    if (node.classList && node.classList.contains('hover-card-btn')) return true;
    return typeof node.closest === 'function' && Boolean(node.closest('.hover-card-btn'));
  }

  function onJawClick(event) {
    if (isActionButton(event && event.target)) return;
    fire(onInfo, event);
  }

  function onContainerWheel() {
    if (isOpen()) hide();
  }

  function onJawWheel(event) {
    if (!isOpen()) return;
    const card = currentCard;
    hide();
    if (!card || !event || typeof card.dispatchEvent !== 'function') return;
    if (typeof WheelEvent !== 'function') return;
    try {
      card.dispatchEvent(new WheelEvent('wheel', {
        bubbles: true,
        cancelable: true,
        deltaX: event.deltaX,
        deltaY: event.deltaY,
        deltaMode: event.deltaMode
      }));
    } catch {
      // Document stubs used in unit tests have no WheelEvent.
    }
  }

  on(playBtn, 'click', (event) => fire(onPlay, event));
  on(listBtn, 'click', (event) => fire(onList, event));
  on(infoBtn, 'click', (event) => fire(onInfo, event));
  on(removeBtn, 'click', (event) => fire(onRemove, event));
  on(jaw, 'click', onJawClick);
  on(jaw, 'wheel', onJawWheel);
  on(jaw, 'mouseover', onJawOver);
  on(jaw, 'mouseout', onJawOut);

  function attach(container) {
    if (destroyed || !container) return;
    if (attached === container) return;
    if (attached && typeof attached.removeEventListener === 'function') {
      attached.removeEventListener('mouseover', onContainerOver);
      attached.removeEventListener('mouseout', onContainerOut);
      attached.removeEventListener('wheel', onContainerWheel);
      for (let i = bindings.length - 1; i >= 0; i -= 1) {
        if (bindings[i].target === attached) bindings.splice(i, 1);
      }
    }
    attached = container;
    on(container, 'mouseover', onContainerOver);
    on(container, 'mouseout', onContainerOut);
    on(container, 'wheel', onContainerWheel);
  }

  function destroy() {
    if (destroyed) return;
    hide();
    destroyed = true;
    unbindAll();
    if (jaw.parentNode) jaw.parentNode.removeChild(jaw);
  }

  return {
    attach,
    hide,
    destroy,
    isVisible: isOpen,
    getElement: () => jaw
  };
}

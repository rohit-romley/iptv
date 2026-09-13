/**
 * Netflix-like browse/player keyboard shortcuts.
 * Pure resolver so unit tests can cover overlay priority and typing exceptions.
 */

export const SEEK_SECONDS = 10;
export const VOLUME_STEP = 0.1;

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'radio',
  'submit',
  'reset',
  'file',
  'image',
  'range',
  'color',
  'hidden'
]);

export function isTypingTarget(target) {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = String(target.tagName || '').toLowerCase();
  if (tag === 'textarea' || tag === 'select') return true;
  if (tag === 'input') {
    const type = String(target.type || 'text').toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(type);
  }
  return false;
}

function none() {
  return { type: 'none' };
}

function shortcutKey(event) {
  const key = event && event.key != null ? String(event.key) : '';
  const code = event && event.code != null ? String(event.code) : '';
  const keyCode = Number((event && (event.keyCode || event.which)) || 0);

  if (key === 'ArrowLeft' || key === 'Left' || code === 'ArrowLeft' || keyCode === 37) {
    return 'ArrowLeft';
  }
  if (key === 'ArrowRight' || key === 'Right' || code === 'ArrowRight' || keyCode === 39) {
    return 'ArrowRight';
  }
  if (key === 'ArrowUp' || key === 'Up' || code === 'ArrowUp' || keyCode === 38) {
    return 'ArrowUp';
  }
  if (key === 'ArrowDown' || key === 'Down' || code === 'ArrowDown' || keyCode === 40) {
    return 'ArrowDown';
  }
  return key;
}

export function resolveSeekTarget(currentTime, delta, duration) {
  const current = Number(currentTime);
  const safeCurrent = Number.isFinite(current) ? current : 0;
  let next = Math.max(0, safeCurrent + Number(delta || 0));
  const max = Number(duration);
  if (Number.isFinite(max) && max > 0) {
    next = Math.min(max, next);
  }
  return next;
}

/**
 * Next volume after an ArrowUp/ArrowDown step: clamped to [0, 1] and rounded
 * to the step grid so 0.1 + 0.2 never drifts to 0.30000000000000004. A muted
 * player counts as 0 so the first ArrowUp restores audio at one step.
 */
export function resolveVolumeTarget(currentVolume, delta, { muted = false } = {}) {
  const current = Number(currentVolume);
  const safeCurrent = muted || !Number.isFinite(current) ? 0 : current;
  const next = safeCurrent + Number(delta || 0);
  const clamped = Math.min(1, Math.max(0, next));
  return Math.round(clamped * 100) / 100;
}

export function resolveKeyboardShortcut(event, ui = {}) {
  const key = shortcutKey(event);
  const typing = isTypingTarget(event && event.target);

  if (key === 'Escape') {
    if (ui.isFullscreen) return { type: 'exit-fullscreen', preventDefault: true };
    if (ui.suppressPlayerClose) return none();
    if (ui.playerOpen) return { type: 'close-player', preventDefault: true };
    if (ui.detailOpen) return { type: 'close-detail', preventDefault: true };
    if (ui.searchOpen) return { type: 'close-search', preventDefault: true };
    if (ui.sidebarOpen) return { type: 'close-sidebar', preventDefault: true };
    return none();
  }

  if (typing) return none();

  const modified = Boolean(event && (event.metaKey || event.ctrlKey || event.altKey));
  if ((key === 'f' || key === 'F') && ui.playerOpen && !modified) {
    return { type: 'toggle-fullscreen', preventDefault: true };
  }

  if ((key === 'm' || key === 'M') && ui.playerOpen && !modified) {
    return { type: 'toggle-mute', preventDefault: true };
  }

  // Netflix/YouTube: K = play/pause, J/L = ±10 s (arrows do the same).
  if (key === ' ' || key === 'Spacebar' || ((key === 'k' || key === 'K') && !modified)) {
    if (ui.playerOpen) return { type: 'toggle-play', preventDefault: true };
    return none();
  }

  const seekBack = key === 'ArrowLeft' || ((key === 'j' || key === 'J') && !modified);
  const seekForward = key === 'ArrowRight' || ((key === 'l' || key === 'L') && !modified);
  if (seekBack || seekForward) {
    if (!ui.playerOpen || ui.isLive) return none();
    return {
      type: 'seek',
      delta: seekBack ? -SEEK_SECONDS : SEEK_SECONDS,
      preventDefault: true
    };
  }

  if (key === 'ArrowUp' || key === 'ArrowDown') {
    if (!ui.playerOpen) return none();
    return {
      type: key === 'ArrowUp' ? 'volume-up' : 'volume-down',
      delta: key === 'ArrowUp' ? VOLUME_STEP : -VOLUME_STEP,
      preventDefault: true
    };
  }

  if (ui.playerOpen && !modified) {
    if (key === '?') {
      return { type: 'toggle-help', preventDefault: true };
    }

    if (!ui.isLive) {
      if (key === 'n' || key === 'N') {
        return { type: 'next-episode', preventDefault: true };
      }

      const digit = key.length === 1 && key >= '0' && key <= '9';
      if (digit) {
        const percent = key === '0' ? 0 : Number(key) * 10;
        return { type: 'seek-percent', percent, preventDefault: true };
      }
    }
  }

  return none();
}

export default {
  SEEK_SECONDS,
  VOLUME_STEP,
  isTypingTarget,
  resolveSeekTarget,
  resolveVolumeTarget,
  resolveKeyboardShortcut
};

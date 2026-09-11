/**
 * Netflix-like browse/player keyboard shortcuts.
 * Pure resolver so unit tests can cover overlay priority and typing exceptions.
 */

export const SEEK_SECONDS = 10;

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

  if (key === ' ' || key === 'Spacebar') {
    if (ui.playerOpen) return { type: 'toggle-play', preventDefault: true };
    return none();
  }

  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    if (!ui.playerOpen || ui.isLive) return none();
    return {
      type: 'seek',
      delta: key === 'ArrowLeft' ? -SEEK_SECONDS : SEEK_SECONDS,
      preventDefault: true
    };
  }

  return none();
}

export default { SEEK_SECONDS, isTypingTarget, resolveSeekTarget, resolveKeyboardShortcut };

/**
 * Toast stack — Netflix-style dark pills, bottom-right (bottom-centre on mobile).
 *
 * <div class="toast-stack" role="region" aria-live="polite" aria-label="Notifications">
 *   <div class="toast toast-{type}" role="status">
 *     <span class="toast-msg"></span>
 *     <button class="toast-action"></button>   (only with an action)
 *     <button class="toast-close" aria-label="Dismiss">✕</button>
 *   </div>
 * </div>
 *
 * At most 3 toasts are visible; a fourth dismisses the oldest. Dismissal adds
 * `is-leaving` and removes the node after the 200 ms exit animation.
 */

const TYPES = ['info', 'success', 'error'];
const MAX_VISIBLE = 3;
const EXIT_MS = 200;

/** Per-document stack state so tests (and multiple windows) never share nodes. */
const stacks = new WeakMap();
/** Every live toast handle, across documents, for dismissAllToasts(). */
const live = new Set();

function stackFor(documentRef) {
  let state = stacks.get(documentRef);
  if (state) return state;
  const container = documentRef.createElement('div');
  container.className = 'toast-stack';
  container.setAttribute('role', 'region');
  container.setAttribute('aria-live', 'polite');
  container.setAttribute('aria-label', 'Notifications');
  documentRef.body.appendChild(container);
  state = { container, visible: [] };
  stacks.set(documentRef, state);
  return state;
}

function button(documentRef, className, label) {
  const el = documentRef.createElement('button');
  el.className = className;
  el.setAttribute('type', 'button');
  el.textContent = label;
  return el;
}

/**
 * @param {string} message plain text (never HTML)
 * @param {{
 *   type?: 'info'|'success'|'error',
 *   duration?: number,             // ms; 0 / Infinity keeps the toast until dismissed
 *   action?: { label: string, onClick: () => void } | null,
 *   documentRef?: Document
 * }} [options]
 * @returns {{ dismiss: () => void }}
 */
export function showToast(message, { type = 'info', duration = 3500, action = null, documentRef = document } = {}) {
  const state = stackFor(documentRef);
  const kind = TYPES.includes(type) ? type : 'info';

  const toast = documentRef.createElement('div');
  toast.className = `toast toast-${kind}`;
  toast.setAttribute('role', 'status');

  const msg = documentRef.createElement('span');
  msg.className = 'toast-msg';
  msg.textContent = String(message == null ? '' : message);
  toast.appendChild(msg);

  let timer = null;
  let dismissed = false;

  function remove() {
    if (toast.parentNode) toast.parentNode.removeChild(toast);
  }

  function dismiss() {
    if (dismissed) return;
    dismissed = true;
    if (timer) clearTimeout(timer);
    timer = null;
    live.delete(handle);
    const idx = state.visible.indexOf(handle);
    if (idx !== -1) state.visible.splice(idx, 1);
    toast.classList.add('is-leaving');
    setTimeout(remove, EXIT_MS);
  }

  const handle = { dismiss };

  if (action && action.label) {
    const actionBtn = button(documentRef, 'toast-action', action.label);
    actionBtn.addEventListener('click', () => {
      // A throwing handler must not leave the toast stuck on screen.
      try {
        if (typeof action.onClick === 'function') action.onClick();
      } finally {
        dismiss();
      }
    });
    toast.appendChild(actionBtn);
  }

  const close = button(documentRef, 'toast-close', '✕');
  close.setAttribute('aria-label', 'Dismiss');
  close.addEventListener('click', dismiss);
  toast.appendChild(close);

  while (state.visible.length >= MAX_VISIBLE) state.visible[0].dismiss();
  state.visible.push(handle);
  live.add(handle);
  state.container.appendChild(toast);

  if (Number.isFinite(duration) && duration > 0) timer = setTimeout(dismiss, duration);
  return handle;
}

export function dismissAllToasts() {
  for (const handle of [...live]) handle.dismiss();
}

export default { showToast, dismissAllToasts };

/**
 * Hash router for the browse shell (no server changes).
 *
 * Grammar:
 *   #/home | #/movies | #/series | #/my-list | #/live      → tab
 *   #/search/<encoded query>                               → search (tab is 'home')
 *   ?title=<id>                                            → detail modal
 *   &play=1                                                → player open
 *   '' / unknown                                           → home
 *
 * History model: the app calls set* / open* / enter* when the user acts; the
 * router writes the URL (pushState / replaceState) and remembers the new route
 * WITHOUT echoing callbacks — the app already performed the action. Callbacks
 * fire only for URL-driven changes: start(), browser Back / Forward, a hash
 * typed by the user. On those, the previous and next routes are diffed and
 * only the callbacks whose part changed run, in the order tab → search →
 * title → player.
 *
 * closeTitle / exitPlayer / setSearch(null) use history.back() only for an
 * entry this router pushed itself; on a cold deep link (#/movies?title=5) they
 * replaceState instead so Back never leaves the app. A `suppress` flag makes
 * every set* a no-op while callbacks are dispatching, so the common
 * "onTitle(null) → modal.close() → router.closeTitle()" echo cannot pop a
 * second history entry.
 */

export const TABS = ['home', 'movies', 'series', 'my-list', 'live'];

const DEFAULT_ROUTE = { tab: 'home', search: null, titleId: null, player: false };

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch (_error) {
    return value;
  }
}

/**
 * @param {string|null|undefined} hash e.g. window.location.hash
 * @returns {{ tab: string, search: string|null, titleId: string|null, player: boolean }}
 */
export function parseRoute(hash) {
  const route = { ...DEFAULT_ROUTE };
  let text = String(hash == null ? '' : hash).trim();
  if (text.startsWith('#')) text = text.slice(1);
  if (text.startsWith('/')) text = text.slice(1);

  const queryIndex = text.indexOf('?');
  const pathPart = queryIndex === -1 ? text : text.slice(0, queryIndex);
  const queryPart = queryIndex === -1 ? '' : text.slice(queryIndex + 1);

  const segments = pathPart.split('/');
  const head = segments[0] || '';
  if (head === 'search') {
    const term = safeDecode(segments.slice(1).join('/')).trim();
    route.search = term || null;
  } else if (TABS.includes(head)) {
    route.tab = head;
  }

  if (queryPart) {
    const params = new URLSearchParams(queryPart);
    const titleId = params.get('title');
    route.titleId = titleId ? String(titleId) : null;
    route.player = params.get('play') === '1';
  }
  return route;
}

/**
 * @param {{ tab?: string, search?: string|null, titleId?: string|number|null, player?: boolean }} route
 * @returns {string} hash including the leading '#'
 */
export function buildHash({ tab, search, titleId, player } = {}) {
  const term = search == null ? '' : String(search).trim();
  let hash = term
    ? `#/search/${encodeURIComponent(term)}`
    : `#/${TABS.includes(tab) ? tab : 'home'}`;
  const query = [];
  if (titleId != null && String(titleId) !== '') query.push(`title=${encodeURIComponent(String(titleId))}`);
  if (player) query.push('play=1');
  if (query.length) hash += `?${query.join('&')}`;
  return hash;
}

function sameRoute(a, b) {
  return a.tab === b.tab && a.search === b.search && a.titleId === b.titleId && a.player === b.player;
}

/**
 * @param {{
 *   windowRef?: Window,
 *   onTab?: (tab: string) => void,
 *   onTitle?: (titleId: string|null) => void,
 *   onPlayer?: (open: boolean) => void,
 *   onSearch?: (query: string|null) => void
 * }} options
 */
export function createRouter({ windowRef = window, onTab, onTitle, onPlayer, onSearch } = {}) {
  let route = parseRoute(windowRef.location.hash);
  let started = false;
  let suppress = false;
  /** Which parts of the current URL were pushed by this router (so Back is safe). */
  const owned = { title: false, player: false, search: false };
  /** Tab to return to when the user closes a search the router pushed. */
  let tabBeforeSearch = 'home';

  function dispatch(previous, next) {
    suppress = true;
    try {
      if (previous.tab !== next.tab && onTab) onTab(next.tab);
      if (previous.search !== next.search && onSearch) onSearch(next.search);
      if (previous.titleId !== next.titleId && onTitle) onTitle(next.titleId);
      if (previous.player !== next.player && onPlayer) onPlayer(next.player);
    } finally {
      suppress = false;
    }
  }

  function handleUrlChange() {
    const next = parseRoute(windowRef.location.hash);
    if (sameRoute(route, next)) return;
    const previous = route;
    route = next;
    // Anything that appeared from the outside was not pushed by us.
    if (!next.titleId) owned.title = false;
    if (!next.player) owned.player = false;
    if (!next.search) owned.search = false;
    dispatch(previous, next);
  }

  function commit(next, { replace = false } = {}) {
    const hash = buildHash(next);
    if (hash === windowRef.location.hash) {
      route = next;
      return;
    }
    if (replace) windowRef.history.replaceState(null, '', hash);
    else windowRef.history.pushState(null, '', hash);
    route = next;
  }

  /** Pop `steps` router-owned entries; `route` is updated optimistically so the popstate echo is a no-op. */
  function popTo(next, steps) {
    route = next;
    if (steps === 1) windowRef.history.back();
    else windowRef.history.go(-steps);
  }

  function start() {
    if (started) return;
    started = true;
    windowRef.addEventListener('hashchange', handleUrlChange);
    windowRef.addEventListener('popstate', handleUrlChange);
    route = parseRoute(windowRef.location.hash);
    suppress = true;
    try {
      if (onTab) onTab(route.tab);
      if (route.search && onSearch) onSearch(route.search);
      if (route.titleId && onTitle) onTitle(route.titleId);
      if (route.player && onPlayer) onPlayer(route.player);
    } finally {
      suppress = false;
    }
  }

  function stop() {
    if (!started) return;
    started = false;
    windowRef.removeEventListener('hashchange', handleUrlChange);
    windowRef.removeEventListener('popstate', handleUrlChange);
  }

  function setTab(tab) {
    if (suppress) return;
    const next = { tab: TABS.includes(tab) ? tab : 'home', search: null, titleId: null, player: false };
    if (sameRoute(route, next)) return;
    owned.title = false;
    owned.player = false;
    owned.search = false;
    commit(next);
  }

  function openTitle(id) {
    if (suppress || id == null || String(id) === '') return;
    const titleId = String(id);
    if (route.titleId === titleId) return;
    commit({ ...route, titleId, player: false });
    owned.title = true;
    owned.player = false;
  }

  function closeTitle() {
    if (suppress || !route.titleId) return;
    const next = { ...route, titleId: null, player: false };
    if (owned.title) {
      const steps = 1 + (route.player && owned.player ? 1 : 0);
      owned.title = false;
      owned.player = false;
      popTo(next, steps);
      return;
    }
    owned.player = false;
    commit(next, { replace: true });
  }

  function enterPlayer() {
    if (suppress || route.player) return;
    commit({ ...route, player: true });
    owned.player = true;
  }

  function exitPlayer() {
    if (suppress || !route.player) return;
    const next = { ...route, player: false };
    if (owned.player) {
      owned.player = false;
      popTo(next, 1);
      return;
    }
    commit(next, { replace: true });
  }

  function setSearch(query) {
    if (suppress) return;
    const term = query == null ? '' : String(query).trim();
    if (term) {
      if (route.search == null) {
        tabBeforeSearch = route.tab;
        owned.search = true;
        owned.title = false;
        owned.player = false;
        commit({ tab: 'home', search: term, titleId: null, player: false });
      } else {
        commit({ ...route, search: term }, { replace: true });
      }
      return;
    }
    if (route.search == null) return;
    if (owned.search) {
      owned.search = false;
      popTo({ tab: tabBeforeSearch, search: null, titleId: null, player: false }, 1);
      return;
    }
    commit({ tab: tabBeforeSearch, search: null, titleId: null, player: false }, { replace: true });
  }

  function current() {
    return { ...route };
  }

  return { start, stop, setTab, openTitle, closeTitle, enterPlayer, exitPlayer, setSearch, current };
}

export default { TABS, parseRoute, buildHash, createRouter };

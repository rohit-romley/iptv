/**
 * Hash router for the browse shell (no server changes).
 *
 * Grammar:
 *   #/home | #/movies | #/series | #/my-list | #/live      → tab
 *   #/category/<id>                                        → category grid (tab is null)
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
 * only the callbacks whose part changed run, in the order tab → category →
 * search → title → player. `onTab` never fires with a null tab (category
 * routes have none); `onCategory(null)` fires when a category route is left
 * for a tab route, after that tab's `onTab`.
 *
 * The router keeps a stack of the history entries it knows about (`stack[0]`
 * is the entry that was current at start() or the last URL the user typed;
 * everything above it was pushed by the router). closeTitle / exitPlayer /
 * exitCategory / setSearch(null) unwind with history.go(-n) to the nearest
 * entry below that matches the target route, skipping intermediate title /
 * player entries (title opened over a title, player under a title, …) so
 * those never re-fire onTitle / onPlayer. When no such entry exists (cold
 * deep link #/movies?title=5, or a title opened over one) they replaceState
 * instead so Back never leaves the app. A `suppress` flag makes every set* a
 * no-op while callbacks are dispatching, so the common "onTitle(null) →
 * modal.close() → router.closeTitle()" echo cannot pop a second history entry.
 */

export const TABS = ['home', 'movies', 'series', 'my-list', 'live'];

const DEFAULT_ROUTE = { tab: 'home', search: null, titleId: null, player: false, categoryId: null };

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch (_error) {
    return value;
  }
}

/**
 * @param {string|null|undefined} hash e.g. window.location.hash
 * @returns {{ tab: string|null, search: string|null, titleId: string|null, player: boolean, categoryId: string|null }}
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
  } else if (head === 'category') {
    const id = safeDecode(segments.slice(1).join('/')).trim();
    if (id) {
      route.categoryId = id;
      route.tab = null;
    }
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
 * Search beats category beats tab: a route can only be one of the three.
 * @param {{ tab?: string|null, search?: string|null, titleId?: string|number|null, player?: boolean, categoryId?: string|number|null }} route
 * @returns {string} hash including the leading '#'
 */
export function buildHash({ tab, search, titleId, player, categoryId } = {}) {
  const term = search == null ? '' : String(search).trim();
  const category = categoryId == null ? '' : String(categoryId).trim();
  let hash;
  if (term) {
    hash = `#/search/${encodeURIComponent(term)}`;
  } else if (category) {
    hash = `#/category/${encodeURIComponent(category)}`;
  } else {
    hash = `#/${TABS.includes(tab) ? tab : 'home'}`;
  }
  const query = [];
  if (titleId != null && String(titleId) !== '') query.push(`title=${encodeURIComponent(String(titleId))}`);
  if (player) query.push('play=1');
  if (query.length) hash += `?${query.join('&')}`;
  return hash;
}

function sameRoute(a, b) {
  return a.tab === b.tab
    && a.search === b.search
    && a.titleId === b.titleId
    && a.player === b.player
    && a.categoryId === b.categoryId;
}

/** Route for a plain tab view (no search / category / title / player). */
function tabRoute(tab) {
  return { tab: TABS.includes(tab) ? tab : 'home', search: null, titleId: null, player: false, categoryId: null };
}

/**
 * @param {{
 *   windowRef?: Window,
 *   onTab?: (tab: string) => void,
 *   onCategory?: (categoryId: string|null) => void,
 *   onTitle?: (titleId: string|null) => void,
 *   onPlayer?: (open: boolean) => void,
 *   onSearch?: (query: string|null) => void
 * }} options
 */
export function createRouter({ windowRef = window, onTab, onCategory, onTitle, onPlayer, onSearch } = {}) {
  let route = parseRoute(windowRef.location.hash);
  let started = false;
  let suppress = false;
  /**
   * History entries the router knows about, bottom → top; the top is `route`.
   * `stack[0]` is the base entry (present at start() or typed by the user);
   * entries above it were pushed by this router.
   */
  let stack = [route];
  /** Entries popped by Back (ours or the user's), top = next Forward target. */
  let forward = [];
  /** Tab (or category grid) to return to when the user closes a search the router pushed. */
  let baseBeforeSearch = { tab: 'home', categoryId: null };

  /** Run one callback; a throwing callback must not skip the others or wedge `suppress`. */
  function invoke(callback, value) {
    if (!callback) return;
    try {
      callback(value);
    } catch (error) {
      console.error('[router] callback failed', error);
    }
  }

  function dispatch(previous, next) {
    suppress = true;
    try {
      if (previous.tab !== next.tab && next.tab != null) invoke(onTab, next.tab);
      if (previous.categoryId !== next.categoryId) invoke(onCategory, next.categoryId);
      if (previous.search !== next.search) invoke(onSearch, next.search);
      if (previous.titleId !== next.titleId) invoke(onTitle, next.titleId);
      if (previous.player !== next.player) invoke(onPlayer, next.player);
    } finally {
      suppress = false;
    }
  }

  /** Reconcile the stack with a traversal the router did not initiate (Back / Forward / typed hash). */
  function trackExternalChange(next) {
    if (stack.length > 1 && sameRoute(stack[stack.length - 2], next)) {
      forward.push(stack.pop());
      return;
    }
    if (forward.length && sameRoute(forward[forward.length - 1], next)) {
      stack.push(forward.pop());
      return;
    }
    // Unknown position (typed hash, multi-step jump): this entry becomes the new base.
    stack = [next];
    forward = [];
  }

  function handleUrlChange() {
    const next = parseRoute(windowRef.location.hash);
    if (sameRoute(route, next)) return;
    const previous = route;
    route = next;
    trackExternalChange(next);
    dispatch(previous, next);
  }

  function commit(next, { replace = false } = {}) {
    const hash = buildHash(next);
    if (hash === windowRef.location.hash) {
      route = next;
      stack[stack.length - 1] = next;
      return;
    }
    if (replace) {
      windowRef.history.replaceState(null, '', hash);
      stack[stack.length - 1] = next;
    } else {
      windowRef.history.pushState(null, '', hash);
      stack.push(next);
      forward = [];
    }
    route = next;
  }

  /**
   * Leave the current title / player / search / category: unwind to the
   * nearest entry below whose route equals `target` (history.go(-n), skipping
   * nested title and player entries the router pushed), or replaceState when
   * no such entry exists (cold deep link). `route` is updated optimistically
   * so the popstate echo is a no-op and no callback fires for the app's own
   * action.
   */
  function unwindTo(target) {
    for (let index = stack.length - 2; index >= 0; index -= 1) {
      if (!sameRoute(stack[index], target)) continue;
      const steps = stack.length - 1 - index;
      forward = forward.concat(stack.splice(index + 1).reverse());
      route = target;
      if (steps === 1) windowRef.history.back();
      else windowRef.history.go(-steps);
      return;
    }
    commit(target, { replace: true });
  }

  function start() {
    if (started) return;
    started = true;
    windowRef.addEventListener('hashchange', handleUrlChange);
    windowRef.addEventListener('popstate', handleUrlChange);
    route = parseRoute(windowRef.location.hash);
    stack = [route];
    forward = [];
    suppress = true;
    try {
      if (route.categoryId) invoke(onCategory, route.categoryId);
      else invoke(onTab, route.tab);
      if (route.search) invoke(onSearch, route.search);
      if (route.titleId) invoke(onTitle, route.titleId);
      if (route.player) invoke(onPlayer, route.player);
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
    const next = tabRoute(tab);
    if (sameRoute(route, next)) return;
    commit(next);
  }

  /**
   * The app opened a category grid (Categories dropdown / See all / sidebar):
   * push `#/category/<id>`. Title / player / search are dropped — the grid is
   * a fresh top-level view.
   * @param {string|number|null|undefined} id
   */
  function setCategory(id) {
    if (suppress || id == null || String(id).trim() === '') return;
    const categoryId = String(id).trim();
    const next = { tab: null, search: null, titleId: null, player: false, categoryId };
    if (sameRoute(route, next)) return;
    commit(next);
  }

  /**
   * The grid's ← Back: unwind to the tab entry below the grid when the router
   * pushed the grid over it (browser history.back semantics), else replace
   * the URL with that tab so a cold `#/category/<id>` deep link never leaves
   * the app. No-op when the current route is not a category.
   * @param {string} tab the tab view the app rendered
   */
  function exitCategory(tab) {
    if (suppress || !route.categoryId) return;
    unwindTo(tabRoute(tab));
  }

  function openTitle(id) {
    if (suppress || id == null || String(id) === '') return;
    const titleId = String(id);
    if (route.titleId === titleId) return;
    commit({ ...route, titleId, player: false });
  }

  function closeTitle() {
    if (suppress || !route.titleId) return;
    unwindTo({ ...route, titleId: null, player: false });
  }

  function enterPlayer() {
    if (suppress || route.player) return;
    commit({ ...route, player: true });
  }

  function exitPlayer() {
    if (suppress || !route.player) return;
    unwindTo({ ...route, player: false });
  }

  function setSearch(query) {
    if (suppress) return;
    const term = query == null ? '' : String(query).trim();
    if (term) {
      if (route.search == null) {
        baseBeforeSearch = { tab: route.tab, categoryId: route.categoryId };
        commit({ tab: 'home', search: term, titleId: null, player: false, categoryId: null });
      } else {
        commit({ ...route, search: term }, { replace: true });
      }
      return;
    }
    if (route.search == null) return;
    const base = baseBeforeSearch.categoryId
      ? { tab: null, search: null, titleId: null, player: false, categoryId: baseBeforeSearch.categoryId }
      : tabRoute(baseBeforeSearch.tab);
    unwindTo(base);
  }

  function current() {
    return { ...route };
  }

  return {
    start,
    stop,
    setTab,
    setCategory,
    exitCategory,
    openTitle,
    closeTitle,
    enterPlayer,
    exitPlayer,
    setSearch,
    current
  };
}

export default { TABS, parseRoute, buildHash, createRouter };

/**
 * Top-nav behaviours: transparent-over-hero → solid-on-scroll, and the
 * Categories dropdown (grouped English / Hindi / Other, keyboard operable).
 * Styles live in `src/styles/nav.css`; this module only toggles classes and
 * renders the dropdown markup.
 */

const GROUP_ORDER = ['English', 'Hindi', 'Other'];

/**
 * Toggle `is-solid` on the nav once the page is scrolled past `threshold` px.
 * @param {HTMLElement} navEl
 * @param {{ windowRef?: Window, threshold?: number }} [options]
 * @returns {{ destroy: () => void }}
 */
export function initScrollSolidNav(navEl, { windowRef = window, threshold = 10 } = {}) {
  function update() {
    const y = typeof windowRef.scrollY === 'number' ? windowRef.scrollY : (windowRef.pageYOffset || 0);
    navEl.classList.toggle('is-solid', y > threshold);
  }
  windowRef.addEventListener('scroll', update, { passive: true });
  update();
  return {
    destroy() {
      windowRef.removeEventListener('scroll', update, { passive: true });
    }
  };
}

function groupFor(title) {
  const text = String(title || '').trim();
  if (/^english\b/i.test(text)) return 'English';
  if (/^hindi\b/i.test(text)) return 'Hindi';
  return 'Other';
}

/** Drop a trailing " · English" when the item already sits under the English group. */
function labelFor(category, group, formatTitle) {
  const raw = category.title == null ? '' : String(category.title);
  const formatted = typeof formatTitle === 'function' ? (formatTitle(raw) || raw) : raw;
  if (group === 'Other') return formatted;
  const suffix = ` · ${group}`;
  if (formatted.toLowerCase().endsWith(suffix.toLowerCase())) {
    return formatted.slice(0, -suffix.length).trim() || formatted;
  }
  return formatted;
}

/**
 * @param {{
 *   anchor: HTMLElement,
 *   categories?: Array<{ id: string|number, title: string }>,
 *   formatTitle?: (title: string) => string,
 *   isHidden?: (category: object) => boolean,
 *   onSelect?: (category: object) => void,
 *   documentRef?: Document
 * }} options
 * @returns {{ open(): void, close(): void, toggle(): void, destroy(): void, setCategories(list): void }}
 */
export function createCategoriesDropdown({
  anchor,
  categories = [],
  formatTitle,
  isHidden,
  onSelect,
  documentRef = document
} = {}) {
  const menu = documentRef.createElement('div');
  menu.className = 'nav-dropdown';
  menu.setAttribute('role', 'menu');
  menu.hidden = true;

  let items = [];
  let isOpen = false;

  function clear() {
    while (menu.children.length) menu.removeChild(menu.children[menu.children.length - 1]);
    items = [];
  }

  function render(list) {
    clear();
    const groups = { English: [], Hindi: [], Other: [] };
    for (const category of list || []) {
      if (!category || String(category.id) === '*') continue;
      if (typeof isHidden === 'function' && isHidden(category)) continue;
      groups[groupFor(category.title)].push(category);
    }

    for (const group of GROUP_ORDER) {
      if (!groups[group].length) continue;
      const groupEl = documentRef.createElement('div');
      groupEl.className = 'nav-dropdown-group';
      const title = documentRef.createElement('div');
      title.className = 'nav-dropdown-group-title';
      title.textContent = group;
      groupEl.appendChild(title);
      for (const category of groups[group]) {
        const item = documentRef.createElement('button');
        item.className = 'nav-dropdown-item';
        item.setAttribute('type', 'button');
        item.setAttribute('role', 'menuitem');
        item.setAttribute('data-category-id', String(category.id));
        item.textContent = labelFor(category, group, formatTitle);
        item.addEventListener('click', () => {
          if (typeof onSelect === 'function') onSelect(category);
          close();
        });
        groupEl.appendChild(item);
        items.push(item);
      }
      menu.appendChild(groupEl);
    }

    if (!items.length) {
      const empty = documentRef.createElement('div');
      empty.className = 'nav-dropdown-empty';
      empty.textContent = 'No categories yet';
      menu.appendChild(empty);
    }
  }

  function focusItem(index) {
    if (!items.length) return;
    const wrapped = ((index % items.length) + items.length) % items.length;
    items[wrapped].focus();
  }

  function onDocumentClick(event) {
    const target = event.target;
    if (menu.contains(target) || anchor.contains(target)) return;
    close();
  }

  function onDocumentKeydown(event) {
    if (event.key === 'Escape' || event.key === 'Esc') {
      close();
      anchor.focus();
    }
  }

  function onMenuKeydown(event) {
    // -1 when the target is not an item (e.g. a group title clicked with the
    // mouse): ArrowDown then starts at the first item, ArrowUp at the last.
    const index = items.indexOf(event.target);
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        focusItem(index + 1);
        break;
      case 'ArrowUp':
        event.preventDefault();
        focusItem(index === -1 ? items.length - 1 : index - 1);
        break;
      case 'Tab':
        // Let focus move on naturally, but never leave an open menu behind.
        close();
        break;
      case 'Home':
        event.preventDefault();
        focusItem(0);
        break;
      case 'End':
        event.preventDefault();
        focusItem(items.length - 1);
        break;
      default:
        break;
    }
  }

  function onAnchorClick() {
    toggle();
  }

  function onAnchorKeydown(event) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      open();
      focusItem(0);
    }
  }

  function open() {
    if (isOpen) return;
    isOpen = true;
    if (typeof anchor.offsetLeft === 'number') {
      menu.style.setProperty('--nav-dropdown-left', `${Math.max(0, anchor.offsetLeft)}px`);
    }
    menu.hidden = false;
    anchor.setAttribute('aria-expanded', 'true');
    documentRef.addEventListener('click', onDocumentClick);
    documentRef.addEventListener('keydown', onDocumentKeydown);
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    menu.hidden = true;
    anchor.setAttribute('aria-expanded', 'false');
    documentRef.removeEventListener('click', onDocumentClick);
    documentRef.removeEventListener('keydown', onDocumentKeydown);
  }

  function toggle() {
    if (isOpen) close();
    else open();
  }

  function setCategories(list) {
    render(list);
  }

  function destroy() {
    close();
    anchor.removeEventListener('click', onAnchorClick);
    anchor.removeEventListener('keydown', onAnchorKeydown);
    menu.removeEventListener('keydown', onMenuKeydown);
    anchor.removeAttribute('aria-expanded');
    anchor.removeAttribute('aria-haspopup');
    if (menu.parentNode) menu.parentNode.removeChild(menu);
    items = [];
  }

  anchor.setAttribute('aria-haspopup', 'menu');
  anchor.setAttribute('aria-expanded', 'false');
  anchor.addEventListener('click', onAnchorClick);
  anchor.addEventListener('keydown', onAnchorKeydown);
  menu.addEventListener('keydown', onMenuKeydown);
  render(categories);
  if (anchor.parentNode) anchor.parentNode.insertBefore(menu, anchor.nextSibling);

  return { open, close, toggle, destroy, setCategories };
}

export default { initScrollSolidNav, createCategoriesDropdown };

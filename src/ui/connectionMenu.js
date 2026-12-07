/**
 * The Jira Account card's connection menu. The card on the timesheet is its button: the menu lists
 * the saved Jira connections (src/settings/connections.js), the one in use checked, and ends with
 * Manage connections, which opens Settings' Jira Connection section. Choosing another connection
 * switches to it the way Settings' list does (the page's switchConnection()); adding, editing, and
 * removing connections stay in Settings.
 *
 * It's a WAI-ARIA menu button, like a pending worklog's ⋯ menu (src/ui/pendingActionsMenu.js), and
 * is placed the same way: fixed, under the card with their right edges lined up (above it when
 * there's no room below), always inside the window, so neither the page nor a drawer clips it.
 * A click, Enter, Space, or ↓ on the card opens it with focus on the connection in use (↑: on Manage
 * connections); the arrow keys, Home, and End move between the items; Enter or a click chooses one;
 * Escape closes it, focus back on the card; Tab, or a click or focus outside, closes it.
 */

import { h, svg } from './dom.js';
import { placeMenu, isWithin } from './pendingActionsMenu.js';
import { connectionHost, editionLabel } from '../settings/connections.js';

const ICON_STROKE = {
  viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round',
  'stroke-linejoin': 'round', 'aria-hidden': 'true'
};
// As wide as the card, within these: never cramped under a narrow card, nor wide under a full-width
// one (a narrow window stacks the KPI cards).
const MIN_WIDTH = 240;
const MAX_WIDTH = 340;

/**
 * The menu's items: one per connection (its account, host, and edition; the one in use checked),
 * then Manage connections.
 *
 * @param {object} options
 * @param {{ activeId: string | null, connections: object[] }} options.registry
 * @param {(connection: object) => string} options.accountName - The name shown for a connection's account
 * @returns {Node[]}
 */
export function renderConnectionMenuItems({ registry, accountName }) {
  const items = registry.connections.map((connection) => {
    const active = connection.id === registry.activeId;
    const host = connectionHost(connection);
    return h('button', {
      type: 'button', role: 'menuitemradio', 'aria-checked': active ? 'true' : 'false', tabindex: '-1',
      class: `connection-menu-item${active ? ' is-active' : ''}`, 'data-connection-id': connection.id
    },
    svg('svg', { class: 'connection-menu-check', ...ICON_STROKE }, svg('polyline', { points: '20 6 9 17 4 12' })),
    h('span', { class: 'connection-menu-text' },
      h('span', { class: 'connection-menu-name' }, accountName(connection)),
      h('span', { class: 'connection-menu-host', title: connection.baseUrl }, host)),
    h('span', { class: `stat-badge ${connection.deploymentType === 'cloud' ? 'badge-cloud' : 'badge-server'}` },
      editionLabel(connection.deploymentType)));
  });
  return [
    ...items,
    items.length > 0 && h('div', { role: 'separator', class: 'connection-menu-separator' }),
    h('button', { type: 'button', role: 'menuitem', tabindex: '-1', class: 'connection-menu-item connection-menu-manage', 'data-action': 'manage' },
      svg('svg', { class: 'connection-menu-icon', ...ICON_STROKE },
        svg('circle', { cx: '12', cy: '12', r: '3' }),
        svg('path', { d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z' })),
      h('span', {}, 'Manage connections'))
  ].filter(Boolean);
}

/**
 * Makes the card the menu's button and adds the menu to the page, closed. The card carries
 * role="button", aria-haspopup, aria-expanded, and aria-controls in the page's markup.
 *
 * @param {object} options
 * @param {HTMLElement} options.container - Where the menu is added (the page's body)
 * @param {HTMLElement} options.anchor - The Jira Account card
 * @param {() => { activeId: string | null, connections: object[] }} options.getRegistry - The saved connections now
 * @param {(connection: object) => string} options.accountName
 * @param {(id: string) => void} options.onSwitch - A connection was chosen (called after the menu closes)
 * @param {() => void} options.onManage - Manage connections was chosen (called after the menu closes)
 * @returns {{ open: Function, close: Function, isOpen: () => boolean, sync: () => void }}
 */
export function createConnectionMenu({ container, anchor, getRegistry, accountName, onSwitch, onManage }) {
  const menu = h('div', { id: 'connectionMenu', class: 'connection-menu hidden', role: 'menu', 'aria-label': 'Jira connections' });
  container.append(menu);
  let open = false;

  const items = () => [...menu.querySelectorAll('[role="menuitemradio"], [role="menuitem"]')];
  const render = () => menu.replaceChildren(...renderConnectionMenuItems({ registry: getRegistry(), accountName }));

  function position() {
    if (!anchor.getBoundingClientRect || !menu.getBoundingClientRect || typeof window === 'undefined') return;
    const rect = anchor.getBoundingClientRect();
    menu.style.minWidth = `${Math.min(Math.max(rect.width, MIN_WIDTH), MAX_WIDTH)}px`;
    const { left, top } = placeMenu(rect, menu.getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight });
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }

  /** Focus on the connection in use ('active', or the first item without one) or the last item. */
  function focusItem(which) {
    const list = items();
    (which === 'last' ? list.at(-1) : (menu.querySelector('.is-active') ?? list[0]))?.focus();
  }

  // A click or focus outside the menu and the card closes it.
  function onOutside(event) {
    if (!isWithin(event.target, menu) && !isWithin(event.target, anchor)) close();
  }

  /**
   * Opens the menu (or, open, moves focus).
   * @param {{ focus?: 'active' | 'last' }} [options]
   */
  function show({ focus = 'active' } = {}) {
    if (!open) {
      open = true;
      render();
      menu.classList.remove('hidden');
      anchor.setAttribute('aria-expanded', 'true');
      position();
      document.addEventListener('pointerdown', onOutside);
      document.addEventListener('focusin', onOutside);
      if (typeof window !== 'undefined') {
        window.addEventListener('resize', position);
        window.addEventListener('scroll', position, true);
      }
    }
    focusItem(focus);
  }

  /**
   * Closes the menu, if it's open.
   * @param {{ restoreFocus?: boolean }} [options] - Put focus back on the card
   */
  function close({ restoreFocus = false } = {}) {
    if (!open) return;
    open = false;
    anchor.setAttribute('aria-expanded', 'false');
    menu.classList.add('hidden');
    menu.replaceChildren();
    document.removeEventListener('pointerdown', onOutside);
    document.removeEventListener('focusin', onOutside);
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    }
    if (restoreFocus) anchor.focus();
  }

  anchor.addEventListener('click', () => (open ? close({ restoreFocus: true }) : show()));
  anchor.addEventListener('keydown', (event) => {
    if (event.target !== anchor) return;
    const focus = { Enter: 'active', ' ': 'active', ArrowDown: 'active', ArrowUp: 'last' }[event.key];
    if (!focus) return;
    event.preventDefault();
    show({ focus });
  });

  menu.addEventListener('click', (event) => {
    const item = event.target.closest?.('.connection-menu-item');
    if (!item || !open) return;
    close({ restoreFocus: true });
    if (item.dataset.action === 'manage') onManage();
    else onSwitch(item.dataset.connectionId);
  });

  menu.addEventListener('keydown', (event) => {
    const list = items();
    const index = list.indexOf(event.target);
    const move = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: list.length - 1 }[event.key];
    if (move !== undefined) {
      event.preventDefault();
      list[(move + list.length) % list.length]?.focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      // Only the menu closes, nothing behind it.
      event.stopPropagation();
      close({ restoreFocus: true });
    } else if (event.key === 'Tab') {
      // Focus moves on from the card, as if the menu hadn't been opened.
      close();
      anchor.focus();
    }
  });

  return {
    open: show,
    close,
    isOpen: () => open,
    /**
     * After the saved connections change (here or in another tab): an open menu lists them again,
     * focus kept on the same item where it's still there.
     */
    sync() {
      if (!open) return;
      const focused = items().find((item) => item === document.activeElement);
      const key = focused && (focused.dataset.connectionId ?? focused.dataset.action);
      render();
      position();
      if (!focused) return;
      const again = items().find((item) => (item.dataset.connectionId ?? item.dataset.action) === key);
      if (again) again.focus();
      else focusItem('active');
    }
  };
}

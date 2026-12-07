/**
 * The saved Jira connections (src/settings/connections.js): the list in Settings' Jira Connection
 * section. The Jira Account card's menu, to switch between them, is src/ui/connectionMenu.js.
 *
 * The list shows each connection's edition, site, and account, which one is in use, and how many
 * worklogs wait in its Worklog Queue, so a workspace's worklogs are never out of sight. Its buttons
 * carry `data-action` ('activate', 'edit', 'remove', or 'add') and `data-connection-id`; the page
 * handles their clicks.
 */

import { h } from './dom.js';
import { connectionHost, connectionSite, editionLabel, isConnectionConfigured } from '../settings/connections.js';

/** "acme.atlassian.net · Cloud": how Settings names the connection its form edits. */
export function connectionName(connection) {
  return `${connectionHost(connection)} · ${editionLabel(connection.deploymentType)}`;
}

const queued = (count) => (count === 1 ? '1 queued worklog' : `${count} queued worklogs`);

/**
 * The list's contents: one item per connection, then Add connection.
 *
 * @param {object} options
 * @param {{ activeId: string | null, connections: object[] }} options.registry
 * @param {string | null} options.editingId - The connection the form below edits; null for a new one
 * @param {string | null} [options.confirmingRemovalId] - The connection whose Remove asks to confirm
 * @param {Map<string, number>} [options.pendingCounts] - Queued worklogs per site
 * @returns {Node[]}
 */
export function renderConnectionList({ registry, editingId, confirmingRemovalId = null, pendingCounts = new Map() }) {
  const items = registry.connections.map((connection) => {
    const active = connection.id === registry.activeId;
    const host = connectionHost(connection);
    const count = pendingCounts.get(connectionSite(connection)) ?? 0;
    const account = connection.deploymentType === 'cloud' ? connection.email : '';
    const meta = [
      isConnectionConfigured(connection) ? account : 'Needs its credentials',
      count > 0 && queued(count)
    ].filter(Boolean).join(' · ');
    const button = (action, label, text) => h('button', {
      type: 'button', class: `btn btn-secondary btn-sm connection-item-${action}`, 'data-action': action,
      'data-connection-id': connection.id, 'aria-label': `${label} ${host}`
    }, text);
    return h('li', {
      class: `connection-item${active ? ' is-active' : ''}${connection.id === editingId ? ' is-editing' : ''}`,
      'data-connection-id': connection.id
    },
    // The connection on the left, its edition on the right, at the same place on every card.
    h('span', { class: 'connection-item-main' },
      h('span', { class: 'connection-item-text' },
        h('span', { class: 'connection-item-host', title: connection.baseUrl }, host),
        meta && h('span', { class: 'connection-item-meta' }, meta)),
      h('span', { class: `stat-badge ${connection.deploymentType === 'cloud' ? 'badge-cloud' : 'badge-server'}` }, editionLabel(connection.deploymentType))),
    h('span', { class: 'connection-item-actions' },
      active
        ? h('span', { class: 'connection-item-in-use' }, 'In use')
        : button('activate', 'Switch to', 'Switch'),
      button('edit', 'Edit', 'Edit'),
      !active && (connection.id === confirmingRemovalId
        ? h('button', {
          type: 'button', class: 'btn btn-danger btn-sm connection-item-remove', 'data-action': 'remove',
          'data-connection-id': connection.id, 'aria-label': `Confirm removing ${host}`
        }, 'Confirm removal')
        : button('remove', 'Remove', 'Remove'))));
  });
  return [
    h('ul', { class: 'connection-list-items', 'aria-label': 'Jira connections' }, items),
    h('button', { type: 'button', class: 'btn btn-secondary btn-sm connection-add-btn', 'data-action': 'add' }, '+ Add connection')
  ];
}

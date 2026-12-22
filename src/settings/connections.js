/**
 * Saved Jira connections, one workspace each, and which one is active.
 *
 * A workspace's data is what's stored for its Jira site (siteId(), `${deploymentType}|${baseUrl}`),
 * as before: the per-site settings maps (src/settings/settingsStore.js), and the timer's and
 * Worklog Queue's records (src/timer/timeTrackingStore.js), which each carry their site. So two
 * connections never share a site, and a worklog only ever goes to its own site (OTHER_SITE).
 * Global preferences stay global.
 *
 * Stored key `connections`: { version: 1, activeId, connections: [{ id, deploymentType, baseUrl,
 * email, token }] }, `id` a stable ID of its own, `baseUrl` as the Jira client uses it (sanitized),
 * and `email` for Jira Cloud only ('' for Data Center / Server).
 *
 * The active connection is also written, in the same set(), to the keys every version reads
 * (jiraBaseUrl, deploymentType, token, email, and its edition's cloud… or server… keys): the
 * background, the Jira client, and the settings store use them unchanged, and an earlier version
 * still works with the active connection.
 *
 * reconcileConnections() derives the list from what's stored, so the first page load after an
 * update from 1.2.x, and any later one, settles it the same way (idempotent):
 * - Without the key (an update from 1.2.x), the saved Cloud and Data Center connections become
 *   connections. A fresh install has none, and nothing is written until its first save.
 * - The active connection's keys win over the list: a change an earlier version made to them (its
 *   credentials, or another edition selected) is adopted, never lost.
 * - A site that has a running timer or queued worklogs but no connection gets one (without a token
 *   until the user adds it), so no worklog is ever left out of every workspace.
 * Changes are made under the timer's lock (createTimeTrackingLock()), so two tabs never interleave
 * their read and write, nor change a connection while a timer change for its site is being made.
 */

import { JiraUrlValidator } from '../validation/JiraUrlValidator.js';
import { siteId, TIME_TRACKING_KEY } from '../timer/timeTrackingStore.js';
import { normalizeSettings } from './settingsStore.js';
import { movedTimeOff } from '../worklog/timeOff.js';

export const CONNECTIONS_KEY = 'connections';
export const CONNECTIONS_VERSION = 1;

/** The per-site settings maps: a connection whose site changes takes its entries along. */
export const SITE_MAP_KEYS = Object.freeze([
  'assignmentFieldsBySite', 'customViewsBySite', 'customViewOrderBySite', 'workingIssuesGroupOrderBySite', 'worklogGroupsBySite',
  'publicHolidaysBySite', 'workingHoursBySite'
]);

const LEGACY_KEYS = ['jiraBaseUrl', 'deploymentType', 'email', 'token', 'cloudBaseUrl', 'serverBaseUrl', 'cloudToken', 'serverToken'];
// Time Off is one list for every connection, each period scoped to every connection or one site.
const TIME_OFF_KEY = 'timeOff';
const READ_KEYS = [CONNECTIONS_KEY, TIME_TRACKING_KEY, ...LEGACY_KEYS, ...SITE_MAP_KEYS, TIME_OFF_KEY];

/**
 * A change to the connections that can't be made; `message` is for the user.
 */
export class ConnectionsError extends Error {
  /**
   * @param {string} message
   * @param {'DUPLICATE' | 'IN_USE' | 'ACTIVE' | 'NOT_FOUND' | 'UNSUPPORTED_VERSION'} code
   */
  constructor(message, code) {
    super(message);
    this.name = 'ConnectionsError';
    this.code = code;
  }
}

/** @param {{ deploymentType: string, baseUrl: string }} connection */
export function connectionSite(connection) {
  return siteId(connection.deploymentType, connection.baseUrl);
}

/** The connection's host ("acme.atlassian.net"), or its URL when it has none. */
export function connectionHost(connection) {
  try {
    return new URL(connection.baseUrl).host || connection.baseUrl;
  } catch {
    return connection.baseUrl;
  }
}

/** "Cloud" or "Data Center", as the account card's badge says. */
export function editionLabel(deploymentType) {
  return deploymentType === 'server' ? 'Data Center' : 'Cloud';
}

/** True when the connection has everything needed to call Jira (as isConfigured()). */
export function isConnectionConfigured(connection) {
  return Boolean(connection?.baseUrl && connection.token && (connection.deploymentType === 'server' || connection.email));
}

/** @returns {object | null} The active connection, or null when there's none. */
export function activeConnection(registry) {
  return registry?.connections.find((connection) => connection.id === registry.activeId) ?? null;
}

/** An empty list: a fresh install's, until its first save. */
export function emptyConnections() {
  return { version: CONNECTIONS_VERSION, activeId: null, connections: [] };
}

/**
 * The stored list, checked, or null when there's none (or it's damaged): each connection once, by
 * ID and by site, and `activeId` only when it names one of them.
 * @param {unknown} raw
 */
export function normalizeConnections(raw) {
  if (!raw || typeof raw !== 'object' || raw.version !== CONNECTIONS_VERSION || !Array.isArray(raw.connections)) return null;
  const connections = [];
  for (const item of raw.connections) {
    if (!item || typeof item.id !== 'string' || !item.id || typeof item.baseUrl !== 'string' || !item.baseUrl) continue;
    const connection = toConnection(item.id, item.deploymentType, item.baseUrl, item.email, item.token);
    if (connections.some((other) => other.id === connection.id || connectionSite(other) === connectionSite(connection))) continue;
    connections.push(connection);
  }
  const activeId = connections.some((connection) => connection.id === raw.activeId) ? raw.activeId : null;
  return { version: CONNECTIONS_VERSION, activeId, connections };
}

/** A list saved by a later version of the extension, which this one doesn't change. */
function isLaterVersion(raw) {
  return Boolean(raw) && typeof raw === 'object' && typeof raw.version === 'number' && raw.version > CONNECTIONS_VERSION;
}

function toConnection(id, deploymentType, baseUrl, email, token) {
  const type = deploymentType === 'server' ? 'server' : 'cloud';
  return {
    id,
    deploymentType: type,
    baseUrl,
    email: type === 'cloud' && typeof email === 'string' ? email : '',
    token: typeof token === 'string' ? token : ''
  };
}

/** The URL as the Jira client uses it (and as sites are made), or '' when it isn't valid. */
function sanitizedUrl(baseUrl, deploymentType) {
  if (typeof baseUrl !== 'string' || !baseUrl) return '';
  const check = JiraUrlValidator.validate(baseUrl, { deploymentType });
  return check.isValid ? check.sanitizedUrl : '';
}

/** The sites of the running timer and the queued worklogs, as stored (any version). */
export function sitesInUse(timeTracking) {
  const sites = new Set();
  if (!timeTracking || typeof timeTracking !== 'object') return sites;
  const records = [timeTracking.running, ...(Array.isArray(timeTracking.pending) ? timeTracking.pending : [])];
  for (const record of records) {
    if (record && typeof record.site === 'string' && record.site.includes('|')) sites.add(record.site);
  }
  return sites;
}

/**
 * A workspace's Worklog Queue: the pending worklogs of its site, in their stored order. Another
 * site's are never in it.
 * @param {{ pending?: object[] } | null | undefined} tracking - The timer's state (`timeTracking`)
 * @param {string | null | undefined} site - The workspace's site (connectionSite()); none: empty
 * @returns {object[]}
 */
export function workspacePending(tracking, site) {
  if (!site || !Array.isArray(tracking?.pending)) return [];
  return tracking.pending.filter((entry) => entry?.site === site);
}

/**
 * The queued worklogs of each site, as stored (the running timer not counted).
 * @returns {Map<string, number>}
 */
export function pendingCountsBySite(timeTracking) {
  const counts = new Map();
  for (const entry of Array.isArray(timeTracking?.pending) ? timeTracking.pending : []) {
    if (typeof entry?.site === 'string') counts.set(entry.site, (counts.get(entry.site) ?? 0) + 1);
  }
  return counts;
}

/**
 * The connections as storage holds them now, settled (see the module's description). The same
 * storage always gives the same result.
 *
 * @param {object} raw - The stored keys (READ_KEYS)
 * @param {{ newId: () => string }} options - For an ID only when the site's own is taken
 * @returns {{ registry: object, changed: boolean, writeMirror: boolean, unsupported: boolean }}
 *   `changed`: the list must be written; `writeMirror`: with the active connection's keys
 */
export function reconcileConnections(raw, { newId }) {
  const unsupported = isLaterVersion(raw[CONNECTIONS_KEY]);
  const stored = unsupported ? null : normalizeConnections(raw[CONNECTIONS_KEY]);
  const fromLegacy = !stored;
  const registry = stored ? structuredClone(stored) : emptyConnections();
  const { connections } = registry;
  const findSite = (site) => connections.find((connection) => connectionSite(connection) === site);
  // A connection found here is named after its site, so reading the same storage again (before it's
  // written, or when writing failed) finds the same IDs: a later switch or save still names them.
  const add = (deploymentType, baseUrl, email, token) => {
    const site = siteId(deploymentType === 'server' ? 'server' : 'cloud', baseUrl);
    const id = connections.some((connection) => connection.id === site) ? newId() : site;
    const connection = toConnection(id, deploymentType, baseUrl, email, token);
    connections.push(connection);
    return connection;
  };

  const legacy = normalizeSettings(raw);
  if (fromLegacy) {
    // 1.2.x's connections: the selected edition's, then the other edition's if it was filled in.
    const other = legacy.deploymentType === 'cloud' ? 'server' : 'cloud';
    for (const type of [legacy.deploymentType, other]) {
      const baseUrl = sanitizedUrl(legacy.baseUrlsByType[type], type);
      const token = legacy.tokensByType[type];
      if (!baseUrl || (type === other && !token) || findSite(siteId(type, baseUrl))) continue;
      add(type, baseUrl, legacy.email, token);
    }
  }

  // The active connection's keys, which every version writes: they win.
  const activeUrl = sanitizedUrl(raw.jiraBaseUrl, legacy.deploymentType);
  if (activeUrl) {
    const site = siteId(legacy.deploymentType, activeUrl);
    const connection = findSite(site) ?? add(legacy.deploymentType, activeUrl, legacy.email, legacy.token);
    if (legacy.token) connection.token = legacy.token;
    if (connection.deploymentType === 'cloud' && legacy.email) connection.email = legacy.email;
    registry.activeId = connection.id;
  }

  // Worklogs and a timer whose site has no connection get one, so they're never out of every workspace.
  for (const site of sitesInUse(raw[TIME_TRACKING_KEY])) {
    if (findSite(site)) continue;
    const separator = site.indexOf('|');
    const baseUrl = site.slice(separator + 1);
    if (baseUrl) add(site.slice(0, separator), baseUrl, '', '');
  }

  let writeMirror = false;
  if (!activeConnection(registry) && connections.length) {
    registry.activeId = connections[0].id;
    writeMirror = true;
  }

  const changed = !unsupported && (fromLegacy ? connections.length > 0 : JSON.stringify(registry) !== JSON.stringify(stored));
  return { registry, changed, writeMirror: changed && writeMirror, unsupported };
}

/**
 * The keys every version reads for the active connection. Email is the Cloud account's, so a Data
 * Center connection keeps the one saved (as 1.2.x did).
 */
function activeKeys(connection, now) {
  const edition = connection.deploymentType === 'server' ? 'server' : 'cloud';
  return {
    jiraBaseUrl: connection.baseUrl,
    deploymentType: connection.deploymentType,
    token: connection.token,
    ...(edition === 'cloud' && { email: connection.email }),
    [`${edition}BaseUrl`]: connection.baseUrl,
    [`${edition}Token`]: connection.token,
    savedAt: new Date(now()).toISOString()
  };
}

/**
 * Each per-site map's entry for `from`, moved to `to` (only the maps that have one), and the Time
 * Off periods scoped to `from`.
 */
function movedSiteSettings(raw, from, to) {
  const items = {};
  for (const key of SITE_MAP_KEYS) {
    const map = raw[key];
    if (!map || typeof map !== 'object' || Array.isArray(map) || !(from in map)) continue;
    const moved = { ...map, [to]: map[from] };
    delete moved[from];
    items[key] = moved;
  }
  const timeOff = movedTimeOff(raw[TIME_OFF_KEY], from, to);
  if (timeOff) items[TIME_OFF_KEY] = timeOff;
  return items;
}

/**
 * @param {{ get: Function, set: Function }} storageArea - `storage.local`, or an in-memory area
 * @param {object} [options]
 * @param {{ run: <T>(fn: () => Promise<T>) => Promise<T> }} [options.lock] - The timer's lock
 *   (createTimeTrackingLock()); without one, changes aren't coordinated across tabs
 * @param {() => string} [options.newId]
 * @param {() => number} [options.now]
 */
export function createConnectionsStore(storageArea, {
  lock = { run: (fn) => fn() },
  newId = () => crypto.randomUUID(),
  now = Date.now
} = {}) {
  async function current() {
    const raw = await storageArea.get(READ_KEYS);
    return { raw, ...reconcileConnections(raw, { newId }) };
  }

  /** current(), refusing a list saved by a later version, which is left as it is. */
  async function changeable() {
    const state = await current();
    if (state.unsupported) {
      throw new ConnectionsError(
        'Your Jira connections were saved by a later version of Timesheet for Jira, so they weren\'t changed. Update the extension to change them.',
        'UNSUPPORTED_VERSION');
    }
    return state;
  }

  function find(registry, id) {
    const connection = registry.connections.find((item) => item.id === id);
    if (!connection) throw new ConnectionsError('This connection was removed, perhaps in another tab. Reopen Settings and try again.', 'NOT_FOUND');
    return connection;
  }

  return {
    /** The connections, settled, without writing anything. */
    async load() {
      return (await current()).registry;
    },

    /**
     * Settles the stored connections (see the module's description) and writes them when they
     * changed: on the first load after an update from 1.2.x, and after an earlier version changed
     * the active connection. A fresh install writes nothing. Running it again changes nothing.
     * @returns {Promise<object>} The connections
     */
    reconcile() {
      return lock.run(async () => {
        const state = await current();
        if (state.changed) {
          const active = activeConnection(state.registry);
          await storageArea.set({
            [CONNECTIONS_KEY]: state.registry,
            ...(state.writeMirror && active && { ...activeKeys(active, now), lastTestResult: null })
          });
        }
        return state.registry;
      });
    },

    /**
     * Adds a connection (without `id`), or changes one. A new connection, or one saved while none is
     * active, becomes the active one; changing another connection leaves the active one as it is.
     * Moving a connection to another site (its URL or edition) takes its per-site settings along,
     * and is refused while it has queued worklogs or a running timer, which stay with their site.
     *
     * @param {{ deploymentType: 'cloud' | 'server', baseUrl: string, email?: string, token: string }} fields -
     *   `baseUrl` already validated (sanitized)
     * @param {{ id?: string | null }} [options]
     * @returns {Promise<{ registry: object, connection: object, activated: boolean }>}
     * @throws {ConnectionsError} DUPLICATE, IN_USE, NOT_FOUND, or UNSUPPORTED_VERSION
     */
    save({ deploymentType, baseUrl, email = '', token }, { id = null } = {}) {
      return lock.run(async () => {
        const { raw, registry } = await changeable();
        const existing = id ? find(registry, id) : null;
        const connection = toConnection(existing?.id ?? newId(), deploymentType, baseUrl, email, token);
        const site = connectionSite(connection);
        if (registry.connections.some((other) => other.id !== connection.id && connectionSite(other) === site)) {
          throw new ConnectionsError(
            `You already have a ${editionLabel(connection.deploymentType)} connection to ${connectionHost(connection)}. Edit that one instead.`,
            'DUPLICATE');
        }
        const items = {};
        if (existing && connectionSite(existing) !== site) {
          if (sitesInUse(raw[TIME_TRACKING_KEY]).has(connectionSite(existing))) {
            throw new ConnectionsError(
              `${connectionHost(existing)} has worklogs in its Worklog Queue or a running timer, which belong to that site. Submit or discard them before changing this connection's URL or edition, or add the new site as another connection.`,
              'IN_USE');
          }
          Object.assign(items, movedSiteSettings(raw, connectionSite(existing), site));
        }
        const activated = !existing || !registry.activeId || registry.activeId === connection.id;
        const next = {
          version: CONNECTIONS_VERSION,
          activeId: activated ? connection.id : registry.activeId,
          connections: existing
            ? registry.connections.map((item) => (item.id === connection.id ? connection : item))
            : [...registry.connections, connection]
        };
        const switched = activated && registry.activeId !== connection.id;
        await storageArea.set({
          ...items,
          [CONNECTIONS_KEY]: next,
          ...(activated && activeKeys(connection, now)),
          ...(switched && { lastTestResult: null })
        });
        return { registry: next, connection, activated };
      });
    },

    /**
     * Makes a connection the active one: its Jira site, settings, and Worklog Queue are the ones
     * shown. Nothing else changes: the running timer and every queued worklog keep their site.
     * @param {string} id
     * @returns {Promise<object>} The connections
     * @throws {ConnectionsError} NOT_FOUND, or UNSUPPORTED_VERSION
     */
    activate(id) {
      return lock.run(async () => {
        const { registry } = await changeable();
        const connection = find(registry, id);
        if (registry.activeId === id) return registry;
        const next = { ...registry, activeId: id };
        await storageArea.set({ [CONNECTIONS_KEY]: next, ...activeKeys(connection, now), lastTestResult: null });
        return next;
      });
    },

    /**
     * Removes a connection that isn't active and has no queued worklogs or running timer. Its
     * per-site settings are kept: adding the site again finds them.
     * @param {string} id
     * @returns {Promise<object>} The connections
     * @throws {ConnectionsError} ACTIVE, IN_USE, NOT_FOUND, or UNSUPPORTED_VERSION
     */
    remove(id) {
      return lock.run(async () => {
        const { raw, registry } = await changeable();
        const connection = find(registry, id);
        if (registry.activeId === id) {
          throw new ConnectionsError('This is the connection in use. Switch to another connection before removing it.', 'ACTIVE');
        }
        if (sitesInUse(raw[TIME_TRACKING_KEY]).has(connectionSite(connection))) {
          throw new ConnectionsError(
            `${connectionHost(connection)} has worklogs in its Worklog Queue or a running timer. Submit or discard them before removing this connection.`,
            'IN_USE');
        }
        const next = { ...registry, connections: registry.connections.filter((item) => item.id !== id) };
        await storageArea.set({ [CONNECTIONS_KEY]: next });
        return next;
      });
    }
  };
}

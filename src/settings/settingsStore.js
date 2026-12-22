/**
 * Timesheet for Jira settings persistence.
 *
 * Owns the storage keys and their shape. The storage area is injected
 * (`storage.local` in the extension, an in-memory area in tests), so this
 * module has no browser dependencies.
 *
 * Stored keys:
 * - deploymentType ('cloud' | 'server')
 * - email: the Atlassian account email for Jira Cloud, kept when saving either edition
 * - jiraBaseUrl, token: the active edition's instance URL and token (read by the
 *   worklog view and background)
 * - cloudBaseUrl, serverBaseUrl, cloudToken, serverToken: per-edition values kept
 *   by the settings form, so switching edition never overwrites the other one
 * - lastTestResult: last successful connection test
 * Settings of one Jira connection are kept per Jira site (`${deploymentType}|${baseUrl}`, siteId() in
 * src/timer/timeTrackingStore.js; each connection has its own site, src/settings/connections.js),
 * in the `…BySite` maps: Additional Assignment Fields, Public Holidays, Working Hours & Targets, and
 * My Work's views and groups. Only Calendar Preferences, Time Off (whose entries each say which
 * connection they're for), and how the page was left (the banner expanded, Show Recently Logged
 * Issues), are for every connection. load() reads the settings of the
 * connection in use (jiraBaseUrl and deploymentType).
 *
 * - publicHolidaysBySite: Public Holidays per Jira site: { [site]: { publicHolidaysEnabled,
 *   publicHolidaysCountries, publicHolidaysCountry, publicHolidaysShowNext, primaryCountryIndicator } },
 *   each key as below. A key a site's entry doesn't have (none, for a connection Public Holidays was
 *   never changed for) reads from the keys below, which are the settings saved before connections
 *   had their own (1.2.3), or before any connection was saved; they're written only until one is.
 * - workingHoursBySite: Working Hours & Targets per Jira site: { [site]: workingHours }, as below. A
 *   site without one reads `workingHours`, the schedule saved before connections had their own (or
 *   before any connection was saved).
 * - publicHolidaysEnabled, publicHolidaysCountries: the Public Holidays switch, and the countries
 *   the user selected (ISO 3166-1 alpha-2 codes, in the order they were added; none by default).
 *   The countries are only ever what the user chose; they're kept when the feature is turned off.
 * - publicHolidaysCountry: the single country saved before several could be selected. Read only
 *   while publicHolidaysCountries is missing (it then becomes the one selected country), and still
 *   written, as the first selected country or '', so an earlier version keeps working.
 * - publicHolidaysShowNext: the Show Upcoming Public Holidays switch (the dashboard banner; it was
 *   Show Next Public Holiday, with the same key). Missing
 *   (saved before the switch existed) reads as on; it's kept when the feature is turned off.
 * - upcomingHolidaysExpanded: whether the Upcoming Public Holidays banner is expanded (true) or
 *   collapsed. Collapsed unless expanded: missing reads as collapsed. Saved on its own, and kept
 *   whatever the Public Holidays settings, so turning them off and on never resets it.
 * - showRecentlyLoggedIssues: the Show Recently Logged Issues switch (My Work). Off unless
 *   turned on: missing reads as off. Saved on its own.
 * - assignmentFieldsBySite: Additional Assignment Fields, per Jira site, so one site's fields never
 *   apply to another: { [site]: [{ id, name }] }, `site` being `${deploymentType}|${baseUrl}`
 *   (siteId() in src/timer/timeTrackingStore.js), `id` the custom field ID, and `name` its name when
 *   it was chosen (for display). Saved on its own, by saveAssignmentFields(). Missing or empty: none.
 * - customViewsBySite: the custom views of My Work, per Jira site (`site` as above):
 *   { [site]: { version, views } } (src/jira/customViews.js). Saved on its own, by saveCustomViews(),
 *   which never touches another site's entry, nor one saved by another version of the extension.
 * - customViewOrderBySite: the order of each Jira site's custom view tabs (after Active, always
 *   first): { [site]: [viewId, …] } (src/jira/customViews.js orderViews()). Saved on its own, by
 *   saveCustomViewOrder(), apart from the views, so reordering never rewrites a view. Views it
 *   doesn't name follow, as saved; IDs of views that are gone are skipped. Missing: as saved.
 * - workingIssuesGroupOrderBySite: the order of each Jira site's My Work groups (Issues, Pending
 *   Worklogs, and Timesheet History): { [site]: [groupId, …] } (WORKING_ISSUES_GROUP_IDS). Saved on
 *   its own, by saveWorkingIssuesGroupOrder(). Groups it doesn't name follow in their default order.
 *   Missing: the default order (Issues, Pending Worklogs, then Timesheet History).
 * - worklogGroupsBySite: the Worklog Queue's custom groups, per Jira site (`site` as above):
 *   { [site]: { version, groups: [{ id, name }] } } (src/worklog/worklogGroups.js). Saved on its own,
 *   by saveWorklogGroups(), which never touches another site's entry, nor one saved by another
 *   version of the extension. Which worklogs are in a group is stored with the worklogs
 *   (src/timer/timeTrackingStore.js), not here.
 * - firstDayOfWeek: Calendar Preferences' Week starts on, 'monday' (weeks run Monday to Sunday) or
 *   'sunday' (Sunday to Saturday), for every week the timesheet shows, navigates, and totals; ISO
 *   8601 week numbers don't change with it. Saved on its own, by saveFirstDayOfWeek(). Missing
 *   (saved before it existed) or anything else: Monday.
 * - primaryCountryIndicator: Public Holidays' Primary country indicator, the mark before the
 *   primary holiday country's flag in Upcoming Public Holidays: 'check' (a green checkmark),
 *   'circle' (a green circle), or 'star' (a favorite star); PRIMARY_COUNTRY_INDICATORS in
 *   src/holidays/holidayIcons.js. Only how that country is marked, never which it is. Saved on its
 *   own, by savePrimaryCountryIndicator(). Missing (saved before it existed) or anything else: the
 *   green circle, the default.
 * - timeFormat: Calendar Preferences' Time format, '24h' or '12h', for every clock time the
 *   timesheet shows; only how they're shown (src/worklog/worklogUtils.js formatClockTime()). Saved
 *   on its own, by saveTimeFormat(). Missing (saved before it existed) or anything else: 24-hour.
 * - workingHours: Working Hours & Targets (src/worklog/workingHours.js):
 *   { enabled, days: [{ enabled, minutes }] (seven, Monday first), overtimePercent (to two decimals;
 *   Settings also shows it as a time, derived from it, never stored), holidayDaysOff,
 *   colors: { below, met, overtime } }, `enabled` being the Enable Working Hours & Targets switch,
 *   which keeps the rest when off, and `colors` the Status Colors (STATUS_COLORS IDs; each missing
 *   or unknown one reads as its default: amber, blue, green).
 *   Saved on its own, by saveWorkingHours(). Missing (saved before it existed): on, Monday to
 *   Friday, 8 hours a day, overtime past 30%; `enabled` missing reads as on.
 * - timeOff: Time Off, the timesheet's time off entries, every connection's in one list
 *   (src/worklog/timeOff.js): [{ id, startDate, endDate, reason, description, scope, created, updated }],
 *   `scope` being 'all' (every connection) or one connection's site, `created` and `updated` when it
 *   was recorded and last saved (ISO timestamps, set on saving; Timesheet History lists by `created`).
 *   Entries from before 1.4.0, which have neither, are given the moment the page first opens in
 *   1.4.0 (stampTimeOffRecordedTimes()). Records, not settings: they're kept
 *   once their days are over. Each entry is saved or removed on its own, by saveTimeOffEntry() and
 *   removeTimeOffEntry(), so the others are kept exactly as stored, even one this version can't
 *   read. 1.3.0's Time Off periods (Settings) are the same records, under the same key. Missing: none.
 */

import { normalizeCountryCode } from '../holidays/nagerDateClient.js';
import { normalizePrimaryCountryIndicator } from '../holidays/holidayIcons.js';
import { normalizeAssignmentFields, normalizeAssignmentFieldsBySite } from '../jira/assignmentFields.js';
import {
  normalizeCustomViewsBySite, normalizeSiteViews, normalizeView, normalizeCustomViewOrderBySite, normalizeViewOrder, CUSTOM_VIEWS_VERSION, MAX_CUSTOM_VIEWS
} from '../jira/customViews.js';
import {
  normalizeWorklogGroupsBySite, normalizeSiteGroups, normalizeGroup, WORKLOG_GROUPS_VERSION, MAX_WORKLOG_GROUPS
} from '../worklog/worklogGroups.js';
import { normalizeWorkingHours } from '../worklog/workingHours.js';
import { normalizeTimeOff, normalizePeriod } from '../worklog/timeOff.js';
import { normalizeFirstDayOfWeek, normalizeTimeFormat } from '../worklog/worklogUtils.js';
import { siteId } from '../timer/timeTrackingStore.js';

const STORAGE_KEYS = [
  'jiraBaseUrl',
  'deploymentType',
  'email',
  'token',
  'cloudBaseUrl',
  'serverBaseUrl',
  'cloudToken',
  'serverToken',
  'lastTestResult',
  'publicHolidaysEnabled',
  'publicHolidaysCountries',
  'publicHolidaysCountry',
  'publicHolidaysShowNext',
  'upcomingHolidaysExpanded',
  'showRecentlyLoggedIssues',
  'assignmentFieldsBySite',
  'customViewsBySite',
  'customViewOrderBySite',
  'workingIssuesGroupOrderBySite',
  'worklogGroupsBySite',
  'firstDayOfWeek',
  'timeFormat',
  'primaryCountryIndicator',
  'workingHours',
  'publicHolidaysBySite',
  'workingHoursBySite',
  'timeOff'
];
const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** A site's entry in a `…BySite` map, or null. */
function siteEntry(map, site) {
  return site && isPlainObject(map) && isPlainObject(map[site]) ? map[site] : null;
}

// My Work's groups, in their default order: Issues ('active'), Pending Worklogs, then Timesheet History.
// An order saved before Timesheet History existed has it last.
export const WORKING_ISSUES_GROUP_IDS = Object.freeze(['active', 'pending', 'history']);

/**
 * A stored My Work group order, checked: every group once, those the order names first, as it has
 * them, then the others in their default order. Anything else is ignored.
 * @param {unknown} raw
 * @returns {string[]}
 */
export function normalizeWorkingIssuesGroupOrder(raw) {
  const named = Array.isArray(raw) ? raw.filter((id, index) => WORKING_ISSUES_GROUP_IDS.includes(id) && raw.indexOf(id) === index) : [];
  return [...named, ...WORKING_ISSUES_GROUP_IDS.filter((id) => !named.includes(id))];
}

/**
 * Checks every site's stored My Work group order: `{ [site]: normalizeWorkingIssuesGroupOrder() }`.
 * @param {unknown} raw
 * @returns {Record<string, string[]>}
 */
function normalizeWorkingIssuesGroupOrderBySite(raw) {
  const bySite = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return bySite;
  for (const [site, order] of Object.entries(raw)) {
    if (site && Array.isArray(order)) bySite[site] = normalizeWorkingIssuesGroupOrder(order);
  }
  return bySite;
}

/**
 * Normalizes raw stored values into the settings shape used by the app.
 *
 * Settings saved before per-edition values existed only have `jiraBaseUrl` and
 * `token`, which belong to the saved deployment type.
 *
 * @param {object} [raw]
 * @param {object} [options]
 * @param {string} [options.site] - Another connection's site, for its own Public Holidays and Working
 *   Hours & Targets; the connection in use's by default
 * @returns {{
 *   jiraBaseUrl: string,
 *   deploymentType: 'cloud' | 'server',
 *   email: string,
 *   token: string,
 *   baseUrlsByType: { cloud: string, server: string },
 *   tokensByType: { cloud: string, server: string },
 *   lastTestResult: object | null,
 *   publicHolidays: { enabled: boolean, countryCodes: string[], showNext: boolean },
 *   upcomingHolidaysExpanded: boolean,
 *   showRecentlyLoggedIssues: boolean,
 *   assignmentFieldsBySite: Record<string, Array<{ id: string, name: string }>>,
 *   customViewsBySite: Record<string, { version: number, views: Array<object>, unsupported?: true }>,
 *   customViewOrderBySite: Record<string, string[]>,
 *   workingIssuesGroupOrderBySite: Record<string, string[]>,
 *   worklogGroupsBySite: Record<string, { version: number, groups: Array<{ id: string, name: string }>, unsupported?: true }>,
 *   firstDayOfWeek: 'monday' | 'sunday',
 *   timeFormat: '24h' | '12h',
 *   primaryCountryIndicator: 'check' | 'circle' | 'star',
 *   workingHours: ReturnType<typeof normalizeWorkingHours>,
 *   timeOff: ReturnType<typeof normalizeTimeOff>
 * }}
 */
export function normalizeSettings(raw = {}, { site: forSite } = {}) {
  const deploymentType = raw.deploymentType === 'server' ? 'server' : 'cloud';
  const activeBaseUrl = raw.jiraBaseUrl || '';
  // The connection in use's own Public Holidays and Working Hours & Targets (or another
  // connection's, when asked for), key by key over the ones saved for every connection before.
  const site = forSite ?? (activeBaseUrl ? siteId(deploymentType, activeBaseUrl) : null);
  const holidays = { ...raw, ...siteEntry(raw.publicHolidaysBySite, site) };
  const workingHours = siteEntry(raw.workingHoursBySite, site) ?? raw.workingHours;
  const activeToken = raw.token || '';
  const forEdition = (cloudValue, serverValue, activeValue) => ({
    cloud: cloudValue ?? (deploymentType === 'cloud' ? activeValue : ''),
    server: serverValue ?? (deploymentType === 'server' ? activeValue : '')
  });

  return {
    jiraBaseUrl: activeBaseUrl,
    deploymentType,
    email: raw.email || '',
    token: activeToken,
    baseUrlsByType: forEdition(raw.cloudBaseUrl, raw.serverBaseUrl, activeBaseUrl),
    tokensByType: forEdition(raw.cloudToken, raw.serverToken, activeToken),
    lastTestResult: raw.lastTestResult || null,
    publicHolidays: normalizePublicHolidays(holidays),
    upcomingHolidaysExpanded: raw.upcomingHolidaysExpanded === true,
    showRecentlyLoggedIssues: raw.showRecentlyLoggedIssues === true,
    assignmentFieldsBySite: normalizeAssignmentFieldsBySite(raw.assignmentFieldsBySite),
    customViewsBySite: normalizeCustomViewsBySite(raw.customViewsBySite),
    customViewOrderBySite: normalizeCustomViewOrderBySite(raw.customViewOrderBySite),
    workingIssuesGroupOrderBySite: normalizeWorkingIssuesGroupOrderBySite(raw.workingIssuesGroupOrderBySite),
    worklogGroupsBySite: normalizeWorklogGroupsBySite(raw.worklogGroupsBySite),
    firstDayOfWeek: normalizeFirstDayOfWeek(raw.firstDayOfWeek),
    timeFormat: normalizeTimeFormat(raw.timeFormat),
    primaryCountryIndicator: normalizePrimaryCountryIndicator(holidays.primaryCountryIndicator),
    workingHours: normalizeWorkingHours(workingHours),
    timeOff: normalizeTimeOff(raw.timeOff)
  };
}

/**
 * A Jira site's custom Worklog Queue groups.
 * @param {{ worklogGroupsBySite?: object } | null} settings - From normalizeSettings()
 * @param {string} site - `${deploymentType}|${baseUrl}`
 * @returns {{ version: number, groups: Array<{ id: string, name: string }>, unsupported?: true }} No
 *   groups when none are set; `unsupported` when they were saved by another version of the extension
 */
export function worklogGroupsForSite(settings, site) {
  return settings?.worklogGroupsBySite?.[site] ?? { version: WORKLOG_GROUPS_VERSION, groups: [] };
}

/**
 * A Jira site's custom views.
 * @param {{ customViewsBySite?: object } | null} settings - From normalizeSettings()
 * @param {string} site - `${deploymentType}|${baseUrl}`
 * @returns {{ version: number, views: Array<object>, unsupported?: true }} No views when none are set;
 *   `unsupported` when they were saved by another version of the extension (and can't be changed)
 */
export function customViewsForSite(settings, site) {
  return settings?.customViewsBySite?.[site] ?? { version: CUSTOM_VIEWS_VERSION, views: [] };
}

/**
 * A Jira site's custom view tab order: view IDs, Active not among them.
 * @param {{ customViewOrderBySite?: object } | null} settings - From normalizeSettings()
 * @param {string} site - `${deploymentType}|${baseUrl}`
 * @returns {string[]} Empty when none is saved (the views show as saved)
 */
export function customViewOrderForSite(settings, site) {
  return settings?.customViewOrderBySite?.[site] ?? [];
}

/**
 * A Jira site's My Work group order.
 * @param {{ workingIssuesGroupOrderBySite?: object } | null} settings - From normalizeSettings()
 * @param {string} site - `${deploymentType}|${baseUrl}`
 * @returns {string[]} Every group ID once; the default order when none is saved
 */
export function workingIssuesGroupOrderForSite(settings, site) {
  return normalizeWorkingIssuesGroupOrder(settings?.workingIssuesGroupOrderBySite?.[site]);
}

/**
 * A Jira site's Additional Assignment Fields.
 * @param {{ assignmentFieldsBySite?: object } | null} settings - From normalizeSettings()
 * @param {string} site - `${deploymentType}|${baseUrl}`
 * @returns {Array<{ id: string, name: string }>} Empty when none are set for the site
 */
export function assignmentFieldsForSite(settings, site) {
  return settings?.assignmentFieldsBySite?.[site] ?? [];
}

/**
 * The selected countries, checked: valid codes only, each once, in their order.
 * @param {unknown} codes
 * @returns {string[]}
 */
export function normalizeCountryCodes(codes) {
  if (!Array.isArray(codes)) return [];
  return [...new Set(codes.map(normalizeCountryCode).filter(Boolean))];
}

/**
 * The feature is only on with a country: a stored "on" without one reads as off. Settings saved
 * before several countries could be selected have only `publicHolidaysCountry`, which becomes the
 * one selected country. The banner switch is on unless it was turned off.
 */
function normalizePublicHolidays(raw) {
  const countryCodes = Array.isArray(raw.publicHolidaysCountries)
    ? normalizeCountryCodes(raw.publicHolidaysCountries)
    : normalizeCountryCodes([raw.publicHolidaysCountry]);
  return {
    enabled: raw.publicHolidaysEnabled === true && countryCodes.length > 0,
    countryCodes,
    showNext: raw.publicHolidaysShowNext !== false
  };
}

/**
 * The stored keys of the selected countries: the list, and the first of them for earlier versions.
 * @param {string[]} countryCodes
 */
function storedCountries(countryCodes) {
  const codes = normalizeCountryCodes(countryCodes);
  return { publicHolidaysCountries: codes, publicHolidaysCountry: codes[0] ?? '' };
}

/**
 * Returns true when settings contain everything needed to call Jira.
 * @param {{ jiraBaseUrl: string, deploymentType: string, email: string, token: string }} settings
 * @returns {boolean}
 */
export function isConfigured(settings) {
  return Boolean(
    settings.jiraBaseUrl &&
    settings.token &&
    (settings.deploymentType === 'server' || settings.email)
  );
}

/**
 * @param {{ get: Function, set: Function, remove: Function }} storageArea
 */
export function createSettingsStore(storageArea) {
  /**
   * Writes Public Holidays keys: into a site's entry (other sites' kept), or, without a site (no
   * connection saved yet), as the settings for every connection.
   */
  async function setPublicHolidays(site, items) {
    if (!site) return storageArea.set(items);
    const { publicHolidaysBySite } = await storageArea.get(['publicHolidaysBySite']);
    const bySite = isPlainObject(publicHolidaysBySite) ? { ...publicHolidaysBySite } : {};
    bySite[site] = { ...siteEntry(bySite, site), ...items };
    return storageArea.set({ publicHolidaysBySite: bySite });
  }

  return {
    async load() {
      return normalizeSettings(await storageArea.get(STORAGE_KEYS));
    },

    /**
     * @param {{
     *   deploymentType: 'cloud' | 'server',
     *   email: string,
     *   baseUrlsByType: { cloud: string, server: string },
     *   tokensByType: { cloud: string, server: string },
     *   publicHolidays?: { enabled: boolean, countryCodes: string[], showNext?: boolean }
     * }} settings - Without `publicHolidays`, the saved Public Holidays settings are kept (and
     *   without `showNext`, the saved banner switch)
     */
    async save({ deploymentType, email, baseUrlsByType, tokensByType, publicHolidays }) {
      await storageArea.set({
        ...(publicHolidays && {
          publicHolidaysEnabled: publicHolidays.enabled,
          ...storedCountries(publicHolidays.countryCodes),
          ...(typeof publicHolidays.showNext === 'boolean' && { publicHolidaysShowNext: publicHolidays.showNext })
        }),
        jiraBaseUrl: baseUrlsByType[deploymentType],
        deploymentType,
        email,
        token: tokensByType[deploymentType],
        cloudBaseUrl: baseUrlsByType.cloud,
        serverBaseUrl: baseUrlsByType.server,
        cloudToken: tokensByType.cloud,
        serverToken: tokensByType.server,
        savedAt: new Date().toISOString()
      });
    },

    /** @param {{ user: object, serverInfo?: object, testedAt: string }} result */
    async saveTestResult({ user, serverInfo, testedAt }) {
      await storageArea.set({
        lastTestResult: { success: true, user, serverInfo, testedAt }
      });
    },

    async clearTestResult() {
      await storageArea.remove('lastTestResult');
    },

    /**
     * Saves the Public Holidays settings on their own, as they change, for a Jira connection's site;
     * the other settings, and other sites', are kept.
     * @param {{ enabled: boolean, countryCodes: string[], showNext: boolean }} publicHolidays
     * @param {string | null} [site] - The connection's site; none before a connection is saved
     */
    async savePublicHolidays({ enabled, countryCodes, showNext }, site) {
      await setPublicHolidays(site, {
        publicHolidaysEnabled: Boolean(enabled),
        ...storedCountries(countryCodes),
        publicHolidaysShowNext: Boolean(showNext)
      });
    },

    /**
     * Saves Calendar Preferences' Week starts on, on its own, as it changes; the other settings are
     * kept.
     * @param {'monday' | 'sunday'} firstDayOfWeek - Anything else is saved as Monday
     */
    async saveFirstDayOfWeek(firstDayOfWeek) {
      await storageArea.set({ firstDayOfWeek: normalizeFirstDayOfWeek(firstDayOfWeek) });
    },

    /**
     * Saves Calendar Preferences' Time format, on its own, as it changes; the other settings are
     * kept.
     * @param {'24h' | '12h'} timeFormat - Anything else is saved as 24-hour
     */
    async saveTimeFormat(timeFormat) {
      await storageArea.set({ timeFormat: normalizeTimeFormat(timeFormat) });
    },

    /**
     * Saves Public Holidays' Primary country indicator, on its own, as it changes; the other
     * settings are kept.
     * @param {'check' | 'circle' | 'star'} indicator - Anything else is saved as the green circle
     * @param {string | null} [site] - The connection's site; none before a connection is saved
     */
    async savePrimaryCountryIndicator(indicator, site) {
      await setPublicHolidays(site, { primaryCountryIndicator: normalizePrimaryCountryIndicator(indicator) });
    },

    /**
     * Saves Working Hours & Targets on their own, as they change, for a Jira connection's site; the
     * other settings, and other sites' schedules, are kept.
     * @param {{ enabled: boolean, days: Array<{ enabled: boolean, minutes: number }>, overtimePercent: number, holidayDaysOff: string, colors: object }} workingHours
     * @param {string | null} [site] - The connection's site; none before a connection is saved
     */
    async saveWorkingHours(workingHours, site) {
      const valid = normalizeWorkingHours(workingHours);
      const stored = { enabled: valid.enabled, days: valid.days.map(({ enabled, minutes }) => ({ enabled, minutes })), overtimePercent: valid.overtimePercent, holidayDaysOff: valid.holidayDaysOff, colors: { ...valid.colors } };
      if (!site) {
        await storageArea.set({ workingHours: stored });
        return;
      }
      const { workingHoursBySite } = await storageArea.get(['workingHoursBySite']);
      await storageArea.set({ workingHoursBySite: { ...(isPlainObject(workingHoursBySite) ? workingHoursBySite : {}), [site]: stored } });
    },

    /**
     * Saves one time off entry: added, or replacing the one with its ID. The other entries are kept
     * exactly as stored (one this version can't read included, so it's never lost). Rejects an
     * entry whose dates aren't valid, storing nothing.
     * @param {{ id: string, startDate: string, endDate: string, reason: string, description?: string, scope: string }} entry
     * @param {Date} [now] - When it's saved: `updated`, and `created` for a new entry
     */
    async saveTimeOffEntry(entry, now = new Date()) {
      const valid = normalizePeriod(entry);
      if (!valid) throw new Error('Invalid time off entry');
      const { timeOff } = await storageArea.get(['timeOff']);
      const stored = Array.isArray(timeOff) ? normalizePeriod(timeOff.find((item) => item?.id === valid.id)) : null;
      const others = Array.isArray(timeOff) ? timeOff.filter((item) => item?.id !== valid.id) : [];
      // When it was recorded stays as it was; a 1.3.0 entry, which has none, takes this save's.
      const saved = { ...valid, created: stored?.created ?? now.toISOString(), updated: now.toISOString() };
      await storageArea.set({ timeOff: [...others, saved] });
    },

    /**
     * Gives each time off entry with no record of when it was recorded (1.3.0's, and those recorded
     * before 1.4.0 kept one) this moment as its `created` and `updated`, once, so Timesheet History,
     * which lists time off by when it was recorded, can list it. Nothing else changes: every other
     * field, every entry already dated, and every entry this version can't read stay as stored.
     * Writes nothing when no entry needs it.
     * @param {Date} [now]
     * @returns {Promise<number>} How many entries were dated
     */
    async stampTimeOffRecordedTimes(now = new Date()) {
      const { timeOff } = await storageArea.get(['timeOff']);
      if (!Array.isArray(timeOff)) return 0;
      let dated = 0;
      const next = timeOff.map((item) => {
        const valid = normalizePeriod(item);
        if (!valid || valid.created) return item;
        dated += 1;
        return { ...item, created: now.toISOString(), updated: now.toISOString() };
      });
      if (dated) await storageArea.set({ timeOff: next });
      return dated;
    },

    /**
     * Removes one time off entry; the others are kept exactly as stored.
     * @param {string} id
     */
    async removeTimeOffEntry(id) {
      const { timeOff } = await storageArea.get(['timeOff']);
      if (!Array.isArray(timeOff)) return;
      await storageArea.set({ timeOff: timeOff.filter((item) => item?.id !== id) });
    },

    /**
     * Saves the Show Recently Logged Issues switch on its own, as it changes; the other settings
     * are kept.
     * @param {boolean} show
     */
    async saveShowRecentlyLoggedIssues(show) {
      await storageArea.set({ showRecentlyLoggedIssues: Boolean(show) });
    },

    /**
     * Saves whether the Upcoming Public Holidays banner is expanded, on its own; the other settings
     * are kept.
     * @param {boolean} expanded
     */
    async saveUpcomingHolidaysExpanded(expanded) {
      await storageArea.set({ upcomingHolidaysExpanded: Boolean(expanded) });
    },

    /**
     * Saves the Show Upcoming Public Holidays switch on its own, as it changes; the other settings
     * are kept.
     * @param {boolean} showNext
     * @param {string | null} [site] - The connection's site; none before a connection is saved
     */
    async saveShowNextHoliday(showNext, site) {
      await setPublicHolidays(site, { publicHolidaysShowNext: Boolean(showNext) });
    },

    /**
     * Replaces one Jira site's Additional Assignment Fields; other sites' are kept. An empty list
     * removes the site's entry.
     *
     * @param {string} site - `${deploymentType}|${baseUrl}`
     * @param {Array<{ id: string, name: string }>} fields
     */
    async saveAssignmentFields(site, fields) {
      if (!site) throw new Error('A Jira site is required.');
      const { assignmentFieldsBySite } = await storageArea.get(['assignmentFieldsBySite']);
      const bySite = normalizeAssignmentFieldsBySite(assignmentFieldsBySite);
      const valid = normalizeAssignmentFields(fields);
      if (valid.length) bySite[site] = valid;
      else delete bySite[site];
      await storageArea.set({ assignmentFieldsBySite: bySite });
    },

    /**
     * Replaces one Jira site's custom views; every other site's entry is kept exactly as stored. An
     * empty list removes the site's entry.
     *
     * @param {string} site - `${deploymentType}|${baseUrl}`
     * @param {Array<object>} views - Valid views (src/jira/customViews.js), at most MAX_CUSTOM_VIEWS
     * @throws {Error} Without a site, for an invalid list, or when the site's views were saved by
     *   another version of the extension, which are left as they are
     */
    async saveCustomViews(site, views) {
      if (!site) throw new Error('A Jira site is required.');
      const valid = views.map(normalizeView);
      if (valid.some((view) => !view) || valid.length > MAX_CUSTOM_VIEWS) throw new Error('These custom views aren\'t valid.');
      const { customViewsBySite } = await storageArea.get(['customViewsBySite']);
      const bySite = customViewsBySite && typeof customViewsBySite === 'object' && !Array.isArray(customViewsBySite)
        ? { ...customViewsBySite }
        : {};
      if (normalizeSiteViews(bySite[site]).unsupported) {
        throw new Error('This Jira site\'s custom views were saved by another version of Timesheet for Jira, so they weren\'t changed. Update the extension to edit them.');
      }
      if (valid.length) bySite[site] = { version: CUSTOM_VIEWS_VERSION, views: valid };
      else delete bySite[site];
      await storageArea.set({ customViewsBySite: bySite });
    },

    /**
     * Replaces one Jira site's custom view tab order; every other site's entry is kept exactly as
     * stored, and the views themselves aren't touched.
     *
     * @param {string} site - `${deploymentType}|${baseUrl}`
     * @param {string[]} ids - The custom views' IDs, in their tabs' order
     * @throws {Error} Without a site, for a list that isn't valid IDs, each once, or when the site's
     *   views or order were saved by another version of the extension, which are left as they are
     */
    async saveCustomViewOrder(site, ids) {
      if (!site) throw new Error('A Jira site is required.');
      if (!Array.isArray(ids) || normalizeViewOrder(ids).length !== ids.length || ids.length > MAX_CUSTOM_VIEWS) {
        throw new Error('This order of custom views isn\'t valid.');
      }
      const { customViewsBySite, customViewOrderBySite } = await storageArea.get(['customViewsBySite', 'customViewOrderBySite']);
      const bySite = customViewOrderBySite && typeof customViewOrderBySite === 'object' && !Array.isArray(customViewOrderBySite)
        ? { ...customViewOrderBySite }
        : {};
      const viewsEntry = customViewsBySite && typeof customViewsBySite === 'object' ? customViewsBySite[site] : undefined;
      if (normalizeSiteViews(viewsEntry).unsupported || (site in bySite && !Array.isArray(bySite[site]))) {
        throw new Error('This Jira site\'s custom views were saved by another version of Timesheet for Jira, so their order wasn\'t changed. Update the extension to reorder them.');
      }
      bySite[site] = [...ids];
      await storageArea.set({ customViewOrderBySite: bySite });
    },

    /**
     * Replaces one Jira site's custom Worklog Queue groups; every other site's entry is kept exactly
     * as stored. An empty list removes the site's entry. The worklogs filed under them aren't touched.
     *
     * @param {string} site - `${deploymentType}|${baseUrl}`
     * @param {Array<{ id: string, name: string }>} groups - Valid groups, at most MAX_WORKLOG_GROUPS, in their tabs' order
     * @throws {Error} Without a site, for an invalid list, or when the site's groups were saved by
     *   another version of the extension, which are left as they are
     */
    async saveWorklogGroups(site, groups) {
      if (!site) throw new Error('A Jira site is required.');
      const valid = Array.isArray(groups) ? groups.map(normalizeGroup) : [null];
      if (valid.some((group) => !group) || valid.length > MAX_WORKLOG_GROUPS ||
          normalizeSiteGroups({ version: WORKLOG_GROUPS_VERSION, groups: valid }).groups.length !== valid.length) {
        throw new Error('These Worklog Queue groups aren\'t valid.');
      }
      const { worklogGroupsBySite } = await storageArea.get(['worklogGroupsBySite']);
      const bySite = worklogGroupsBySite && typeof worklogGroupsBySite === 'object' && !Array.isArray(worklogGroupsBySite)
        ? { ...worklogGroupsBySite }
        : {};
      if (normalizeSiteGroups(bySite[site]).unsupported) {
        throw new Error('This Jira site\'s Worklog Queue groups were saved by another version of Timesheet for Jira, so they weren\'t changed. Update the extension to edit them.');
      }
      if (valid.length) bySite[site] = { version: WORKLOG_GROUPS_VERSION, groups: valid };
      else delete bySite[site];
      await storageArea.set({ worklogGroupsBySite: bySite });
    },

    /**
     * Replaces one Jira site's My Work group order; every other site's entry is kept exactly as
     * stored.
     *
     * @param {string} site - `${deploymentType}|${baseUrl}`
     * @param {string[]} ids - Every group ID (WORKING_ISSUES_GROUP_IDS) once, in their new order
     * @throws {Error} Without a site, or for a list that isn't every group once
     */
    async saveWorkingIssuesGroupOrder(site, ids) {
      if (!site) throw new Error('A Jira site is required.');
      if (!Array.isArray(ids) || ids.length !== WORKING_ISSUES_GROUP_IDS.length ||
          normalizeWorkingIssuesGroupOrder(ids).join() !== ids.join()) {
        throw new Error('This order of the My Work groups isn\'t valid.');
      }
      const { workingIssuesGroupOrderBySite } = await storageArea.get(['workingIssuesGroupOrderBySite']);
      const bySite = workingIssuesGroupOrderBySite && typeof workingIssuesGroupOrderBySite === 'object' && !Array.isArray(workingIssuesGroupOrderBySite)
        ? { ...workingIssuesGroupOrderBySite }
        : {};
      bySite[site] = [...ids];
      await storageArea.set({ workingIssuesGroupOrderBySite: bySite });
    }
  };
}

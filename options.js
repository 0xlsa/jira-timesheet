/**
 * Timesheet for Jira Options & Weekly Worklog Controller
 *
 * Page controller: owns DOM wiring and view state, and delegates to
 * - settings persistence (src/settings/settingsStore.js),
 * - Jira access (src/jira/createJiraClient.js) and week loading (src/worklog/),
 * - presentation of the weekly view (src/ui/weekView.js),
 * - browser platform services (src/compat/browser-api.js).
 *
 * Compatible with Chrome (MV3) and Firefox (MV3, 140+).
 */

import { JiraUrlValidator } from './src/validation/JiraUrlValidator.js';
import { EMAIL_REGEX } from './src/auth/JiraCloudTokenProvider.js';
import { createJiraClient } from './src/jira/createJiraClient.js';
import {
  getWeekStart,
  getIsoWeekOfWeek,
  normalizeFirstDayOfWeek,
  normalizeTimeFormat,
  getLocalDateKey,
  getWeekRange,
  formatWeekRange,
  formatWorklogDate,
  buildEmptyWeek
} from './src/worklog/worklogUtils.js';
import {
  loadWeek,
  logWork,
  saveWorklogChanges,
  deleteWorklog,
  replaceWorklogInWeek,
  removeWorklogFromWeek
} from './src/worklog/weeklyWorklogService.js';
import {
  createSettingsStore, normalizeSettings, isConfigured, assignmentFieldsForSite, customViewsForSite, customViewOrderForSite,
  workingIssuesGroupOrderForSite, worklogGroupsForSite, normalizeWorkingIssuesGroupOrder, WORKING_ISSUES_GROUP_IDS
} from './src/settings/settingsStore.js';
import { createSettingsDraft, switchDraftEdition } from './src/settings/settingsDraft.js';
import {
  createConnectionsStore, activeConnection, connectionSite, connectionHost, editionLabel, emptyConnections, pendingCountsBySite,
  workspacePending, CONNECTIONS_KEY, normalizeConnections
} from './src/settings/connections.js';
import { renderConnectionList, connectionName } from './src/ui/connectionList.js';
import { createConnectionMenu } from './src/ui/connectionMenu.js';
import { createPlatform, ext, isExtensionContext } from './src/compat/browser-api.js';
import { SHOW_TIMESHEET, SETTINGS_HASH } from './src/background/launch.js';
import { h, svg } from './src/ui/dom.js';
import { renderConnectionStatus, STATUS_CLASSES } from './src/ui/connectionStatus.js';
import { renderWeek, renderWorkingIssues, renderActiveTimer, updateWorkingIssuesTimer, updateWeekSummaryTimer, updateHolidays, updateTargets, setTargetStatusClass, orderWorkingIssuesGroups, VIEW_TAB_SHORTCUTS, GROUP_SHORTCUTS } from './src/ui/weekView.js';
import { openWorklogEditor, WORKLOG_FORM_SHORTCUTS } from './src/ui/worklogEditor.js';
import { ISSUE_PICKER_SHORTCUTS } from './src/ui/issuePicker.js';
import { createShortcutRegistry } from './src/ui/shortcuts.js';
import { openShortcutsDrawer } from './src/ui/shortcutsDrawer.js';
import { showPanel, hidePanel } from './src/ui/panel.js';
import { openDeleteWorklogDialog, describeWorklogForDeletion } from './src/ui/deleteWorklogDialog.js';
import { DISCARD_PENDING_WORDING, formatPendingDuration, siteBaseUrl } from './src/ui/pendingWorklogs.js';
import { createTokenVisibilityToggle } from './src/ui/tokenVisibility.js';
import { toNewWorklogForm } from './src/worklog/worklogEdit.js';
import { createWorkingIssuesLoader } from './src/worklog/workingIssuesLoader.js';
import { createWorklogHistoryLoader } from './src/worklog/worklogHistoryLoader.js';
import { historySince } from './src/jira/worklogHistory.js';
import { createWorklogHistoryPanel } from './src/ui/worklogHistory.js';
import { timeOffHistoryItems } from './src/worklog/worklogHistory.js';
import { createTimeTrackingStore, createTimeTrackingLock, siteId, isSameIssue, submissionStatus, RELEASED_CLASSIFICATION, DEFAULT_CLASSIFICATION } from './src/timer/timeTrackingStore.js';
import {
  createPendingSelection, classifyPendingWorklogs, entriesIn, isClassification, resolveClassification, rowActions, settleBulkSelection
} from './src/worklog/pendingClassification.js';
import { MAX_WORKLOG_GROUPS, newGroupId, validateGroupDraft } from './src/worklog/worklogGroups.js';
import { openWorklogGroupEditor } from './src/ui/worklogGroupEditor.js';
import { createPendingActionsMenu } from './src/ui/pendingActionsMenu.js';
import { createSavedHighlight, clearSavedRows } from './src/ui/savedHighlight.js';
import { submitPendingWorklog } from './src/worklog/pendingSubmission.js';
import { createTimerController } from './src/timer/timerController.js';
import { loadAboutInfo, renderAboutSection, renderSettingsVersion } from './src/ui/aboutSection.js';
import { createNagerDateClient } from './src/holidays/nagerDateClient.js';
import { createHolidayCache } from './src/holidays/holidayCache.js';
import { createPublicHolidays } from './src/holidays/publicHolidays.js';
import { createPublicHolidaysSettings } from './src/ui/publicHolidaysSettings.js';
import { createWorkingHoursSettings, applyStatusColors } from './src/ui/workingHoursSettings.js';
import { openTimeOffEditor } from './src/ui/timeOffEditor.js';
import {
  periodsForSite, timeOffByDate, periodDays, countWorkingDays, reasonLabel, formatPeriodDates, TIME_OFF_ALL_CONNECTIONS, MAX_PERIOD_DAYS
} from './src/worklog/timeOff.js';
import { createCalendarPreferences } from './src/ui/calendarPreferences.js';
import { evaluateWeek, effectiveHolidayDaysOff, normalizeWorkingHours, HOLIDAYS_ALL, HOLIDAYS_NONE } from './src/worklog/workingHours.js';
import { createAssignmentFieldsSettings } from './src/ui/assignmentFieldsSettings.js';
import { createCollapsibleSection, createConnectionSection, shouldCollapseConnection } from './src/ui/connectionSection.js';
import { createWeekPicker } from './src/ui/weekPicker.js';
import { dateFromKey, renderUpcomingHolidaysBanner, setUpcomingHolidaysExpanded } from './src/ui/nextHolidayBanner.js';
import { rememberWeekSelection, restoreWeekSelection } from './src/worklog/weekSelection.js';
import {
  loadChangelog,
  createChangelogStateStore,
  announcementFor,
  hasUnreadRelease,
  releaseHighlights,
  LAST_ANNOUNCED_KEY,
  LAST_READ_KEY
} from './src/changelog/changelogState.js';
import { openChangelogDrawer } from './src/ui/changelogDrawer.js';
import { showUpdateAnnouncement, hideUpdateAnnouncement } from './src/ui/updateAnnouncement.js';
import {
  ALL_VIEW_ID,
  MAX_CUSTOM_VIEWS,
  ME_VALUE,
  SYSTEM_FIELDS,
  EPIC_FIELD,
  buildCustomViewJql,
  describeView,
  orderViews,
  reorderViewIds,
  isViewAvailable,
  usesCustomField,
  usesEpic,
  viewUserFieldIds,
  validateViewDraft,
  conditionKind
} from './src/jira/customViews.js';
import { createCustomViewSearch } from './src/jira/customViewSearch.js';
import { openCustomViewEditor } from './src/ui/customViewEditor.js';

const platform = createPlatform();
const settingsStore = createSettingsStore(platform.storage);
// The saved Jira connections, each a workspace (src/settings/connections.js), changed under the
// timer's lock so tabs never interleave their changes. Without Web Locks the timer is off, and the
// connections are changed without the lock.
const connectionsStore = createConnectionsStore(platform.storage, { lock: (() => {
  try {
    return createTimeTrackingLock();
  } catch {
    return undefined;
  }
})() });

// ============================================================================
// DOM Element References
// ============================================================================

// Connection Settings drawer, opened from the header's cog
const settingsBtn = document.getElementById('settingsBtn');
const settingsDrawerRoot = document.getElementById('settingsDrawer');
const closeSettingsBtn = document.getElementById('closeSettingsBtn');

// Weekly View Navigation Controls
const prevWeekBtn = document.getElementById('prevWeekBtn');
const thisWeekBtn = document.getElementById('thisWeekBtn');
const nextWeekBtn = document.getElementById('nextWeekBtn');
const weekDateRangeText = document.getElementById('weekDateRangeText');
const weekNumberText = document.getElementById('weekNumberText');
const weekPickerBtn = document.getElementById('weekPickerBtn');
const upcomingHolidaysBanner = document.getElementById('upcomingHolidaysBanner');
const recordTimeOffBtn = document.getElementById('recordTimeOffBtn');
const refreshWorklogsBtn = document.getElementById('refreshWorklogsBtn');

// Weekly Stats Elements
const weeklyTotalDuration = document.getElementById('weeklyTotalDuration');
const weeklyTotalCount = document.getElementById('weeklyTotalCount');
const selectedDayLabel = document.getElementById('selectedDayLabel');
const selectedDayIndicator = document.getElementById('selectedDayIndicator');
const selectedDayDuration = document.getElementById('selectedDayDuration');
const selectedDayCount = document.getElementById('selectedDayCount');
const deploymentBadge = document.getElementById('deploymentBadge');
const userAvatar = document.getElementById('userAvatar');
const userName = document.getElementById('userName');
const userInstanceHost = document.getElementById('userInstanceHost');
const userInstanceCard = document.getElementById('userInstanceCard');

// Weekly Alerts & Containers
const unconfiguredAlert = document.getElementById('unconfiguredAlert');
const goToSettingsBtn = document.getElementById('goToSettingsBtn');
const worklogErrorAlert = document.getElementById('worklogErrorAlert');
const worklogErrorTitle = document.getElementById('worklogErrorTitle');
const worklogErrorMessage = document.getElementById('worklogErrorMessage');
const retryWorklogFetchBtn = document.getElementById('retryWorklogFetchBtn');
const siteAccessAlert = document.getElementById('siteAccessAlert');
const siteAccessMessage = document.getElementById('siteAccessMessage');
const grantSiteAccessBtn = document.getElementById('grantSiteAccessBtn');
const emptyWeekBanner = document.getElementById('emptyWeekBanner');
const daysContainer = document.getElementById('daysContainer');
const worklogEditorRoot = document.getElementById('worklogEditor');
const shortcutsDrawerRoot = document.getElementById('shortcutsDrawer');
const shortcutsHelpBtn = document.getElementById('shortcutsHelpBtn');
const changelogBtn = document.getElementById('changelogBtn');
const changelogNewBadge = document.getElementById('changelogNewBadge');
const changelogDrawerRoot = document.getElementById('changelogDrawer');
const customViewEditorRoot = document.getElementById('customViewEditor');
const updateAnnouncementRoot = document.getElementById('updateAnnouncement');
const deleteWorklogDialog = document.getElementById('deleteWorklogDialog');
const appToast = document.getElementById('appToast');

// Settings Form Elements
const form = document.getElementById('settingsForm');
const radioCloud = document.getElementById('typeCloud');
const radioServer = document.getElementById('typeServer');
const cloudEmailGroup = document.getElementById('cloudEmailGroup');
const jiraBaseUrlInput = document.getElementById('jiraBaseUrl');
const jiraEmailInput = document.getElementById('jiraEmail');
const jiraTokenInput = document.getElementById('jiraToken');
const tokenLabel = document.getElementById('tokenLabel');
const cloudTokenHelp = document.getElementById('cloudTokenHelp');
const serverTokenHelp = document.getElementById('serverTokenHelp');
const toggleTokenBtn = document.getElementById('toggleTokenVisibility');
const openInstanceBtn = document.getElementById('openInstanceBtn');
const eyeIcon = document.getElementById('eyeIcon');
const eyeOffIcon = document.getElementById('eyeOffIcon');
const urlError = document.getElementById('urlError');
const emailError = document.getElementById('emailError');
const tokenError = document.getElementById('tokenError');
const statusArea = document.getElementById('statusArea');
const testConnectionBtn = document.getElementById('testConnectionBtn');
const testSpinner = document.getElementById('testSpinner');
const saveSettingsBtn = document.getElementById('saveSettingsBtn');
const themeToggleBtn = document.getElementById('themeToggleBtn');
const connectionSectionEl = document.getElementById('connectionSection');
const connectionToggle = document.getElementById('connectionToggle');
const connectionBody = document.getElementById('connectionBody');
const connectionTitle = document.getElementById('connectionTitle');
const connectionSetupHint = document.getElementById('connectionSetupHint');
const connectionList = document.getElementById('connectionList');
const connectionFormTitle = document.getElementById('connectionFormTitle');
const connectionForm = document.getElementById('connectionForm');
const cancelConnectionBtn = document.getElementById('cancelConnectionBtn');

// Public Holidays section of the Connection Settings form
const publicHolidaysToggle = document.getElementById('publicHolidaysEnabled');
const publicHolidaysCountry = document.getElementById('publicHolidaysCountry');
const publicHolidaysCountries = document.getElementById('publicHolidaysCountries');
const publicHolidaysStatus = document.getElementById('publicHolidaysStatus');
const publicHolidaysError = document.getElementById('publicHolidaysError');
const publicHolidaysShowNext = document.getElementById('publicHolidaysShowNext');
const publicHolidaysSection = document.getElementById('publicHolidaysSection');
const publicHolidaysSectionToggle = document.getElementById('publicHolidaysToggle');
const publicHolidaysBody = document.getElementById('publicHolidaysBody');
const publicHolidaysSummary = document.getElementById('publicHolidaysSummary');
const primaryCountryIndicatorOptions = document.getElementById('primaryCountryIndicator');
const primaryHolidayCountrySelect = document.getElementById('primaryHolidayCountry');

// Calendar Preferences section of the Settings form
const calendarPreferencesSection = document.getElementById('calendarPreferencesSection');
const calendarPreferencesToggle = document.getElementById('calendarPreferencesToggle');
const calendarPreferencesBody = document.getElementById('calendarPreferencesBody');
const calendarPreferencesSummary = document.getElementById('calendarPreferencesSummary');
const weekStartMonday = document.getElementById('weekStartMonday');
const weekStartSunday = document.getElementById('weekStartSunday');
const timeFormat24h = document.getElementById('timeFormat24h');
const timeFormat12h = document.getElementById('timeFormat12h');

// Working Hours & Targets section of the Settings form
const workingHoursSection = document.getElementById('workingHoursSection');
const workingHoursToggle = document.getElementById('workingHoursToggle');
const workingHoursBody = document.getElementById('workingHoursBody');
const workingHoursSummary = document.getElementById('workingHoursSummary');
const workingHoursEnabled = document.getElementById('workingHoursEnabled');
const workingHoursControls = document.getElementById('workingHoursControls');
const workingHoursDays = document.getElementById('workingHoursDays');
const workingHoursWeekly = document.getElementById('workingHoursWeekly');
const workingHoursThreshold = document.getElementById('workingHoursThreshold');
const workingHoursOvertimeHours = document.getElementById('workingHoursOvertimeHours');
const workingHoursOvertimeMinutes = document.getElementById('workingHoursOvertimeMinutes');
const workingHoursTimeReference = document.getElementById('workingHoursTimeReference');
const workingHoursOvertimePreview = document.getElementById('workingHoursOvertimePreview');
const workingHoursColorsReset = document.getElementById('workingHoursColorsReset');
const workingHoursLegend = document.getElementById('workingHoursLegend');
const workingHoursError = document.getElementById('workingHoursError');

// Additional Assignment Fields section of the Settings form
const assignmentFieldsList = document.getElementById('assignmentFieldsList');
const assignmentFieldsAddBtn = document.getElementById('assignmentFieldsAddBtn');
const assignmentFieldsMenu = document.getElementById('assignmentFieldsMenu');
const assignmentFieldsStatus = document.getElementById('assignmentFieldsStatus');
const assignmentFieldsSection = document.getElementById('assignmentFieldsSection');
const assignmentFieldsToggle = document.getElementById('assignmentFieldsToggle');
const assignmentFieldsBody = document.getElementById('assignmentFieldsBody');
const assignmentFieldsSummary = document.getElementById('assignmentFieldsSummary');

// ============================================================================
// State
// ============================================================================

// The week and day shown. A reload (F5) opens on the ones this tab showed, and loads them from Jira
// again; a new tab, or a reload that was following today, opens on today (src/worklog/weekSelection.js).
const tabSessionStorage = () => window.sessionStorage;
const restoredWeek = restoreWeekSelection(tabSessionStorage);
// The first day of the week (Calendar Preferences' Week starts on), which every week shown,
// navigated, and totaled starts on: the one the restored week was saved with, or Monday, until the
// settings load, then the saved one (applyFirstDayOfWeek()). Only ever changed there.
let firstDayOfWeek = restoredWeek?.firstDayOfWeek ?? normalizeFirstDayOfWeek();
/** The first day of the week a date is in, as the timesheet's weeks start. */
const weekStartOf = (date) => getWeekStart(date, firstDayOfWeek);
let currentWeekStart = restoredWeek?.weekStart ?? weekStartOf(new Date());
let selectedDateKey = restoredWeek?.selectedDateKey ?? getLocalDateKey(new Date());
// How clock times are shown (Calendar Preferences' Time format): 24-hour until the settings load,
// then the saved one (applyTimeFormat()). Only how they're shown, never what's stored or sent.
let timeFormat = normalizeTimeFormat();
// Whether the selected day's panel shows its worklogs: one state for every day, changed only by its
// header. Selecting a day or a week, or switching views, leaves it as it is; kept while the page
// is open and expanded when it opens again (not stored).
let isDayPanelExpanded = true;
// Whether the Daily view shows the weekday cards: changed only by their chevron (right of the view
// tabs). Switching views, selecting a day, or going to another week leaves it as it is; kept while
// the page is open and expanded when it opens again (not stored).
let isWeekStripExpanded = true;
// The selected day's tab (Worklogs or Summary): one for every day, kept while the page is open
// and back to Worklogs when it opens again (not stored).
let selectedDayTab = 'worklogs';
// The week's view (Daily, Weekly Summary, or Timesheet History): kept while the page is open, across
// weeks, and back to Daily when it opens again (not stored).
let selectedView = 'daily';

// The date range opens a calendar; the chosen day's week is shown with that day selected, through
// the same state as the buttons around it.
const weekPicker = createWeekPicker({
  trigger: weekPickerBtn,
  container: document.body,
  getSelection: () => ({ weekStart: currentWeekStart, selectedDateKey, firstDayOfWeek }),
  onSelect: (date) => {
    currentWeekStart = weekStartOf(date);
    selectedDateKey = getLocalDateKey(date);
    loadAndRenderWorklogs();
  }
});

// A pending worklog's ⋯ menu (Mark as Pending or Put On Hold): one for every row, which stays
// open while My Work is drawn again, on the row's new ⋯ button.
const pendingActionsMenu = createPendingActionsMenu({
  container: document.body,
  findButton: (id) => daysContainer.querySelector(`.pending-menu-btn[data-pending-id="${CSS.escape(id)}"]`)
});

// The Jira Account card's connection menu (src/ui/connectionMenu.js): the saved connections, to
// switch between, and Manage connections, which opens them in Settings.
const connectionMenu = createConnectionMenu({
  container: document.body,
  anchor: userInstanceCard,
  getRegistry: () => connections,
  accountName,
  onSwitch: (id) => switchConnection(id),
  onManage: openConnectionSettings
});

// The Jira account name each connection's site showed last (its display name in Jira), for the
// connection menu and for the Jira Account card as soon as it's switched to. Display only.
const ACCOUNT_NAMES_KEY = 'jts-account-names';

/** @returns {Record<string, string>} Account names by site */
function readAccountNames() {
  try {
    const names = JSON.parse(localStorage.getItem(ACCOUNT_NAMES_KEY));
    return names && typeof names === 'object' ? names : {};
  } catch {
    return {};
  }
}

/** Remembers the account name a site's week showed. */
function rememberAccountName(site, name) {
  const names = readAccountNames();
  if (!site || !name || names[site] === name) return;
  try {
    localStorage.setItem(ACCOUNT_NAMES_KEY, JSON.stringify({ ...names, [site]: name }));
  } catch {
    // Storage full or unavailable: the menu shows the email instead.
  }
}

/** The name shown for a connection's account: its Jira display name once seen, else its email. */
function accountName(connection) {
  return readAccountNames()[connectionSite(connection)] ||
    (connection.deploymentType === 'cloud' && connection.email) || 'Jira account';
}

let currentAggregatedData = null;
// The connection status shown in Settings (renderStatus()), to show its time again in another time
// format; null while it's hidden.
let shownStatus = null;
let isBusyFetching = false;

// Jira client and instance URL of the displayed week; set when worklogs load.
let currentClient = null;
let currentBaseUrl = '';

// My Work section (see src/ui/weekView.js): what it shows (null hides it, when there is no
// Jira to ask) and whether it's expanded: collapsed until the user expands it, then as they last
// left it. The loader (src/worklog/workingIssuesLoader.js) is created with the section's renderer below.
let workingIssuesState = null;
let isWorkingIssuesExpanded = localStorage.getItem('jts-working-issues-expanded') === 'true';
// Its Issues and Pending Worklogs groups, each expanded until the user collapses it, then as
// they last left it, independently of each other.
const workingIssuesGroupsExpanded = {
  active: localStorage.getItem('jts-working-issues-active-expanded') !== 'false',
  pending: localStorage.getItem('jts-working-issues-pending-expanded') !== 'false'
};
// The Worklog Queue's selected tab (Pending, On Hold, or a custom group; remembered in this browser),
// selection mode, and the selected worklogs, which always belong to the selected tab (see
// src/worklog/pendingClassification.js). The selection itself is never saved.
const pendingSelection = createPendingSelection(localStorage.getItem('jts-pending-classification'));
// True while a classification change is being saved: another one waits until it's done.
let isClassifyingPending = false;
// After a bulk change that didn't move every selected worklog: the ones left, each with why (their
// rows are flagged), and what happened (in the selection bar). Null otherwise; cleared by the next
// change of selection mode, tab, or selection.
let pendingNotMoved = null;

// Open Edit Worklog panel (see src/ui/worklogEditor.js), or null.
let worklogEditor = null;
// The worklog just saved from the panel, highlighted in its list for a few seconds by its ID
// (src/ui/savedHighlight.js). Rows drawn since lose the highlight once it's over or replaced.
const savedHighlight = createSavedHighlight({ onClear: () => clearSavedRows(daysContainer) });
// True while the delete worklog confirmation is open.
let isDeleteDialogOpen = false;
// Open keyboard shortcuts drawer (see src/ui/shortcutsDrawer.js), or null.
let shortcutsDrawer = null;
// Open What's New drawer (see src/ui/changelogDrawer.js), or null.
let changelogDrawer = null;
// Open editor drawer, or null: the custom view editor (src/ui/customViewEditor.js) or the Worklog
// Queue group editor (src/ui/worklogGroupEditor.js), which share the drawer, one at a time.
let customViewEditor = null;
// While the Connection Settings drawer is open: where focus returns, and whether it covers the
// worklog panel. Null when it's closed.
let settingsDrawerState = null;
// Every keyboard shortcut, for running them and for the shortcuts drawer (registered below).
const shortcuts = createShortcutRegistry();
let toastTimer = null;

// Show / hide for the API token field; starts masked and is never persisted.
const tokenVisibility = createTokenVisibilityToggle({
  input: jiraTokenInput,
  button: toggleTokenBtn,
  showIcon: eyeIcon,
  hideIcon: eyeOffIcon
});

// The Jira Connection section of the form (URL, email, token): collapsible, collapsed when it
// opens with everything saved, and headed by a setup prompt until then.
const connectionSection = createConnectionSection({
  section: connectionSectionEl,
  toggle: connectionToggle,
  body: connectionBody,
  title: connectionTitle,
  setupHint: connectionSetupHint
});

// The last saved settings (the active configuration), as loaded from the settings store; null
// until they have loaded. The Connection Settings form is refilled from them each time it opens.
let savedSettings = null;
// The form's unsaved values (src/settings/settingsDraft.js), including the instance URL and token
// of each Jira edition, so Cloud and Data Center / Server values never overwrite each other when
// switching editions. Only a successful save writes them to the store.
let settingsDraft = createSettingsDraft(normalizeSettings({}));
// The saved Jira connections and which is active (src/settings/connections.js), as last read.
let connections = emptyConnections();
// The connection the form edits, or null for a new one (and before any is saved).
let editingConnectionId = null;
// Whether Jira Connection shows the form (Edit or Add connection) rather than the list of saved
// connections. Before any is saved, it shows the form whatever this says.
let isConnectionFormOpen = false;
// The connection whose Remove button asks for confirmation (a second click removes it).
let confirmingRemovalId = null;
// The active connection's site the page shows (applyActiveConnection()); undefined until loaded.
let shownConnectionSite;
// The Worklog Queue tab each connection's site showed last in this tab, so switching back restores it.
const pendingTabsBySite = new Map();

// Connection test bookkeeping. Bumping the id invalidates any in-flight test, so a
// late result cannot mark changed settings as connected. `hasUntestedChanges`
// records edits made since the last successful test.
let connectionTestId = 0;
let hasUntestedChanges = false;

// Public holidays (src/holidays/): Nager.Date data cached in storage, the indicators shown on the
// weekday cards, and the settings section. Display only: nothing here touches worklogs.
const holidayCache = createHolidayCache(platform.storage, { api: createNagerDateClient() });
// Time Off (src/worklog/timeOff.js): time off entries, recorded from the calendar (Time Off, beside
// Sync in the calendar navigation) in the worklog panel's place (src/ui/timeOffEditor.js), and
// listed in the day's panel after its worklogs. One list for every connection, kept in this browser
// and saved entry by entry; never sent to Jira. The week shown follows at once.

/**
 * How many of a time off entry's days are working days (countWorkingDays()): by the connection in
 * use's Working Hours & Targets, less the public holidays of its primary holiday country, as its
 * targets count them. Null for an entry for another connection (whose schedule isn't the one shown),
 * before the settings are read, and for an entry longer than the panel allows.
 * @param {{ startDate: string, endDate: string, scope: string }} entry
 * @returns {number | null}
 */
function timeOffWorkingDays(entry) {
  const shown = connectionSiteShown();
  if (!savedSettings || (entry.scope !== TIME_OFF_ALL_CONNECTIONS && entry.scope !== shown)) return null;
  const days = periodDays(entry);
  if (days.length > MAX_PERIOD_DAYS) return null;
  const hours = savedSettings.workingHours;
  return countWorkingDays(days, hours, {
    holidays: publicHolidays.indicatorsFor(days.map((day) => day.dateKey)),
    holidayDaysOff: effectiveHolidayDaysOff(hours.holidayDaysOff, savedSettings.publicHolidays.countryCodes)
  });
}

/** The saved connections, for the time off panel's Applies to. */
function timeOffConnections() {
  return connections.connections.map((connection) => ({ site: connectionSite(connection), name: connectionName(connection) }));
}

/** A time off entry, by its ID, among every connection's; undefined when it's gone. */
function findTimeOffEntry(id) {
  return savedSettings?.timeOff.find((entry) => entry.id === id);
}

/**
 * Opens the time off panel, in the worklog panel's place: to record an entry starting on `dateKey`
 * (`entry` null), or to edit one. An open worklog panel is closed first, asking about unsaved
 * changes as usual.
 * @param {{ dateKey?: string, entry?: object | null }} options
 */
function openTimeOffPanel({ dateKey = '', entry = null }) {
  closeDrawers();
  if (worklogEditor) {
    if (entry && worklogEditor.timeOffId === entry.id) {
      worklogEditor.focus();
      return;
    }
    if (!worklogEditor.requestClose()) return;
  }
  const id = entry?.id;
  worklogEditor = openTimeOffEditor(worklogEditorRoot, {
    entry,
    dateKey,
    connections: timeOffConnections(),
    newId: () => crypto.randomUUID(),
    workingDays: timeOffWorkingDays,
    onSave: async (saved) => {
      await settingsStore.saveTimeOffEntry(saved);
      await showSavedTimeOff();
      showToast(entry ? 'Time off updated.' : 'Time off recorded.', { success: true, subtitle: `${reasonLabel(saved.reason)} \u00b7 ${formatPeriodDates(saved)}` });
    },
    onDelete: entry ? () => deleteTimeOffEntry(entry) : undefined,
    onClose: () => {
      worklogEditor = null;
      if (currentAggregatedData) renderDays(currentAggregatedData, currentBaseUrl);
      // Back to Time Off for a new entry, or the entry's edit button where it was (the selected day,
      // or Timesheet History's search, once it's gone).
      (id ? timeOffViewScope().querySelector(`.time-off-edit-btn[data-time-off-id="${CSS.escape(id)}"]`) || timeOffFallbackFocus()
        : recordTimeOffBtn)?.focus();
    }
  });
  if (currentAggregatedData) renderDays(currentAggregatedData, currentBaseUrl);
}

/** Time Off, in the calendar navigation: an entry for the selected day, to start with (its dates can be changed in the panel). */
function startRecordTimeOff() {
  openTimeOffPanel({ dateKey: selectedDateKey });
}

/** Where the time off buttons shown are: Timesheet History's, while it shows, or the day's. */
function timeOffViewScope() {
  return currentClient && selectedView === 'history' ? worklogHistoryPanel.element : daysContainer;
}

/** Where focus goes when a time off button is gone: Timesheet History's search, or the selected day. */
function timeOffFallbackFocus() {
  return timeOffViewScope() === daysContainer ? selectedDayFocusTarget() : worklogHistoryPanel.element.querySelector('.worklog-history-search');
}

/** A time off entry's edit button (in the day's list, or in Timesheet History). */
function editTimeOffEntry(id) {
  const entry = findTimeOffEntry(id);
  if (entry) openTimeOffPanel({ entry });
}

/** Deletes a time off entry (nothing else: the worklogs on its days stay as they are). */
async function deleteTimeOffEntry(entry) {
  await settingsStore.removeTimeOffEntry(entry.id);
  await showSavedTimeOff();
  showToast('Time off deleted.', { subtitle: `${reasonLabel(entry.reason)} \u00b7 ${formatPeriodDates(entry)}` });
}

/**
 * Asks to confirm deleting a time off entry (its trash button), naming its reason and days. An open
 * panel is closed first, asking about unsaved changes as usual.
 * @param {string} id
 */
function confirmDeleteTimeOff(id) {
  closeDrawers();
  if (isDeleteDialogOpen) return;
  if (worklogEditor && !worklogEditor.requestClose()) return;
  const entry = findTimeOffEntry(id);
  if (!entry) return;

  isDeleteDialogOpen = true;
  openDeleteWorklogDialog(deleteWorklogDialog, {
    details: {
      rows: [
        ['Reason', entry.description ? `${reasonLabel(entry.reason)} \u00b7 ${entry.description}` : reasonLabel(entry.reason)],
        ['Dates', formatPeriodDates(entry)]
      ]
    },
    wording: DELETE_TIME_OFF_WORDING,
    onDelete: () => deleteTimeOffEntry(entry),
    onClose: (reason) => {
      isDeleteDialogOpen = false;
      ((reason === 'cancelled' && timeOffViewScope().querySelector(`.time-off-delete-btn[data-time-off-id="${CSS.escape(id)}"]`)) ||
        timeOffFallbackFocus())?.focus();
    }
  });
}

const DELETE_TIME_OFF_WORDING = {
  title: 'Delete time off?',
  text: 'Its working days get their targets back. Worklogs logged on them stay as they are.',
  confirm: 'Delete time off',
  busy: 'Deleting…'
};

/** Reads the saved time off again, and shows it on the week shown. */
async function showSavedTimeOff() {
  savedSettings = await settingsStore.load();
  if (currentAggregatedData) renderDays(currentAggregatedData, currentBaseUrl);
}

// Time Off changed in another tab or window: follow it here.
platform.watchStorage((changes) => {
  if (!('timeOff' in changes)) return;
  showSavedTimeOff().catch((err) => console.warn('Could not read the time off:', err));
});

// Counts the public holidays' arrivals, for Timesheet History's working days (historyTimeOff()).
let holidaysRevision = 0;
const publicHolidays = createPublicHolidays({
  cache: holidayCache,
  // Data that arrives after the week was rendered is added to its weekday cards in place, and the
  // Upcoming Public Holidays banner follows it (and any change of settings).
  onChange: () => {
    // Timesheet History's time off counts its working days less the public holidays loaded.
    holidaysRevision += 1;
    if (currentClient && selectedView === 'history') worklogHistoryOptions();
    if (currentAggregatedData) {
      const holidays = holidaysForWeek(currentAggregatedData);
      updateHolidays(daysContainer, currentAggregatedData, holidays, { countryName: holidayCountryName });
      // A public holiday on a working day takes it off, so the targets follow the holidays.
      showTargets(holidays);
    }
    showUpcomingHolidays();
  }
});
const holidayCountryName = (code) => publicHolidays.countryName(code);
// Collapsible like Working Hours & Targets, independently of the other sections: collapsed when the
// page opens, then as the user leaves it. Collapsing only hides the settings.
createCollapsibleSection({ section: publicHolidaysSection, toggle: publicHolidaysSectionToggle, body: publicHolidaysBody }, { expanded: false });
const publicHolidaysSettings = createPublicHolidaysSettings({
  toggle: publicHolidaysToggle,
  select: publicHolidaysCountry,
  list: publicHolidaysCountries,
  status: publicHolidaysStatus,
  error: publicHolidaysError,
  showNext: publicHolidaysShowNext,
  summary: publicHolidaysSummary,
  indicator: primaryCountryIndicatorOptions,
  primarySelect: primaryHolidayCountrySelect
}, holidayCache, {
  // The section applies at once, without Save Settings: saved on its own, then the weekday cards'
  // holidays and the banner follow (configure() loads what's needed and calls their onChange).
  async onChange(values) {
    try {
      await settingsStore.savePublicHolidays(values, connectionSiteShown());
      savedSettings = await settingsStore.load();
    } catch (err) {
      console.warn('Could not save the Public Holidays settings:', err);
      return;
    }
    showPrimaryCountry();
    publicHolidays.configure(savedSettings.publicHolidays);
  },
  // A country chosen in Primary holiday country (or the one added when there was none, or the next
  // one when the chosen one is removed) becomes the primary holiday country: Working Hours &
  // Targets' public holidays choice, saved with its schedule, so its targets, weekly progress, and
  // the banner's mark follow at once. None left: every selected country's again (there are none),
  // the choice's default.
  async onPrimaryChange(countryCode) {
    const hours = { ...workingHoursSettings.value, holidayDaysOff: countryCode ?? HOLIDAYS_ALL };
    try {
      await settingsStore.saveWorkingHours(hours, connectionSiteShown());
      savedSettings = await settingsStore.load();
    } catch (err) {
      console.warn('Could not save the primary holiday country:', err);
      showPrimaryCountry();
      return;
    }
    workingHoursSettings.fill(savedSettings.workingHours);
    showTargets();
    showUpcomingHolidays();
  },
  // Primary country indicator: only the mark changes, on the countries that had it, in the list
  // (already) and the banner; the holidays, and which country is primary, are as they were.
  async onIndicatorChange(indicator) {
    try {
      await settingsStore.savePrimaryCountryIndicator(indicator, connectionSiteShown());
      savedSettings = await settingsStore.load();
    } catch (err) {
      console.warn('Could not save the primary country indicator:', err);
      showPrimaryCountry();
      return;
    }
    showUpcomingHolidays();
  },
  async onShowNextChange(showNext) {
    try {
      await settingsStore.saveShowNextHoliday(showNext, connectionSiteShown());
      savedSettings = await settingsStore.load();
    } catch (err) {
      console.warn('Could not save the Show Upcoming Public Holidays setting:', err);
      return;
    }
    showUpcomingHolidays();
  }
});

/**
 * Shows each selected country's next public holiday in the banner above the week navigation,
 * when the feature is on with its banner switch; otherwise hides it. Doesn't depend on
 * the week displayed, and keeps the banner expanded or collapsed as the user left it.
 */
function showUpcomingHolidays() {
  const todayKey = getLocalDateKey(new Date());
  const holidays = savedSettings?.publicHolidays.showNext ? publicHolidays.upcomingHolidays(todayKey) : null;
  renderUpcomingHolidaysBanner(upcomingHolidaysBanner, holidays, todayKey, {
    countryName: holidayCountryName,
    expanded: Boolean(savedSettings?.upcomingHolidaysExpanded),
    targetCountryCodes: holidayTargetCountries(),
    indicator: savedSettings?.primaryCountryIndicator
  });
  // The same primary country, and its mark, in Public Holidays' settings.
  showPrimaryCountry();
}

/**
 * The selected countries whose public holidays Working Hours & Targets counts as days off (its
 * public holidays choice): one of them, every one, or none; none while it's off.
 * @returns {Array<string>}
 */
function holidayTargetCountries() {
  return savedSettings?.workingHours?.enabled ? primaryHolidayCountries(savedSettings) : [];
}

/**
 * The primary holiday countries, chosen in Public Holidays' Countries list: Working Hours &
 * Targets' public holidays choice, whether or not the feature is on. One of the selected
 * countries, every one (a choice saved before the list chose it), or none.
 * @param {object | null} settings - From settingsStore.load()
 * @returns {Array<string>}
 */
function primaryHolidayCountries(settings) {
  const hours = settings?.workingHours;
  const countryCodes = settings?.publicHolidays.countryCodes ?? [];
  if (!hours) return [];
  const choice = effectiveHolidayDaysOff(hours.holidayDaysOff, countryCodes);
  if (choice === HOLIDAYS_NONE) return [];
  return choice === HOLIDAYS_ALL ? countryCodes : [choice];
}

/**
 * Expands or collapses the Upcoming Public Holidays banner, here and (through storage) in the
 * extension's other tabs, keeping the choice for later visits.
 * @param {boolean} expanded
 */
async function setUpcomingHolidaysBannerExpanded(expanded) {
  if (savedSettings) savedSettings = { ...savedSettings, upcomingHolidaysExpanded: expanded };
  setUpcomingHolidaysExpanded(upcomingHolidaysBanner, expanded);
  try {
    await settingsStore.saveUpcomingHolidaysExpanded(expanded);
  } catch (err) {
    console.warn('Could not save whether the upcoming public holidays are expanded:', err);
  }
}

// The banner was expanded or collapsed in another tab or window: follow it here.
platform.watchStorage((changes) => {
  if (!('upcomingHolidaysExpanded' in changes)) return;
  const expanded = changes.upcomingHolidaysExpanded.newValue === true;
  if (savedSettings) savedSettings = { ...savedSettings, upcomingHolidaysExpanded: expanded };
  setUpcomingHolidaysExpanded(upcomingHolidaysBanner, expanded);
});

// Calendar Preferences (src/ui/calendarPreferences.js): Week starts on, Monday or Sunday, for every
// week the timesheet shows, navigates, and totals; and Time format, 24-hour or 12-hour, for every
// clock time shown. One choice each for every Jira site. Saved as they change; the page follows at
// once. Collapsible like the other sections, independently of them: collapsed when the page opens,
// then as the user leaves it.
createCollapsibleSection({ section: calendarPreferencesSection, toggle: calendarPreferencesToggle, body: calendarPreferencesBody }, { expanded: false });
const calendarPreferences = createCalendarPreferences({
  weekStartRadios: [weekStartMonday, weekStartSunday],
  timeFormatRadios: [timeFormat24h, timeFormat12h],
  summary: calendarPreferencesSummary
}, {
  async onFirstDayOfWeekChange(day) {
    try {
      await settingsStore.saveFirstDayOfWeek(day);
      savedSettings = await settingsStore.load();
    } catch (err) {
      console.warn('Could not save the Calendar Preferences settings:', err);
      calendarPreferences.fill({ firstDayOfWeek });
      return;
    }
    if (applyFirstDayOfWeek(day)) loadAndRenderWorklogs({ afterBusy: true });
  },
  async onTimeFormatChange(format) {
    try {
      await settingsStore.saveTimeFormat(format);
      savedSettings = await settingsStore.load();
    } catch (err) {
      console.warn('Could not save the Calendar Preferences settings:', err);
      calendarPreferences.fill({ timeFormat });
      return;
    }
    applyTimeFormat(format);
  }
});

/**
 * Shows every clock time in the saved time format, at once and in place: the selected day's
 * worklogs and the Worklog Queue (drawn again from the data already loaded; nothing is asked of
 * Jira), an open worklog panel's start time, and a connection test's time. Only how they're shown
 * changes: the times themselves, the totals, and what's saved or sent are the same.
 *
 * @param {unknown} next - The saved time format (normalizeTimeFormat())
 * @returns {boolean} Whether it changed
 */
function applyTimeFormat(next) {
  const format = normalizeTimeFormat(next);
  if (format === timeFormat) return false;
  timeFormat = format;
  if (currentAggregatedData) renderDays(currentAggregatedData, currentBaseUrl);
  worklogEditor?.setTimeFormat(timeFormat);
  if (shownStatus) renderStatus(shownStatus.type, shownStatus.payload);
  return true;
}

/**
 * Follows the first day of the week everywhere it's used: the week shown becomes the one with the
 * selected day in it, from its new first day (so the selected day stays selected, and today's week
 * stays today's), the week picker shows the new weeks, and Working Hours & Targets lists the
 * weekdays from that day. Doesn't load the week itself.
 *
 * @param {unknown} next - The saved first day of the week (normalizeFirstDayOfWeek())
 * @returns {boolean} Whether the weeks changed, so the week shown needs loading
 */
function applyFirstDayOfWeek(next) {
  const day = normalizeFirstDayOfWeek(next);
  workingHoursSettings.setFirstDayOfWeek(day);
  if (day === firstDayOfWeek) return false;
  // The selected day, while it's in the week shown; otherwise (a week still loading) the middle of
  // that week, which keeps six of its days.
  const shown = getWeekRange(currentWeekStart);
  const selected = dateFromKey(selectedDateKey);
  const anchor = selected >= shown.monday && selected <= shown.sunday
    ? selected
    : new Date(currentWeekStart.getFullYear(), currentWeekStart.getMonth(), currentWeekStart.getDate() + 3);
  firstDayOfWeek = day;
  currentWeekStart = weekStartOf(anchor);
  weekPicker.close();
  return true;
}

// Calendar Preferences changed in another tab or window: follow them here. This tab's own saves
// come back too; the week already follows them, so nothing happens again.
platform.watchStorage((changes) => {
  if (!('firstDayOfWeek' in changes)) return;
  const day = normalizeFirstDayOfWeek(changes.firstDayOfWeek.newValue);
  if (savedSettings) savedSettings = { ...savedSettings, firstDayOfWeek: day };
  calendarPreferences.fill({ firstDayOfWeek: day });
  if (applyFirstDayOfWeek(day)) loadAndRenderWorklogs({ afterBusy: true });
});

// The time format changed in another tab or window: follow it here (this tab's own saves come back
// too, and change nothing again).
platform.watchStorage((changes) => {
  if (!('timeFormat' in changes)) return;
  const format = normalizeTimeFormat(changes.timeFormat.newValue);
  if (savedSettings) savedSettings = { ...savedSettings, timeFormat: format };
  calendarPreferences.fill({ timeFormat: format });
  applyTimeFormat(format);
});

// The primary country indicator changed in another tab or window: mark the primary holiday
// country with it here too.
platform.watchStorage((changes) => {
  if (!('primaryCountryIndicator' in changes) && !('publicHolidaysBySite' in changes)) return;
  settingsStore.load().then((settings) => {
    if (!savedSettings || settings.primaryCountryIndicator === savedSettings.primaryCountryIndicator) return;
    savedSettings = { ...savedSettings, primaryCountryIndicator: settings.primaryCountryIndicator };
    // The banner, and the Countries list and its Primary country indicator in Settings.
    showUpcomingHolidays();
  }, (err) => console.warn('Could not read the primary country indicator:', err));
});

// Working Hours & Targets (src/worklog/workingHours.js): the expected hours for each weekday, which
// color the weekday cards and give the Weekly Summary's balance. Each Jira connection has its own.
// Saved as it changes; the week shown follows at once, in place. Collapsible like Jira Connection,
// independently of it: collapsed when the page opens, then as the user leaves it (opening Settings
// again doesn't reset it).
createCollapsibleSection({ section: workingHoursSection, toggle: workingHoursToggle, body: workingHoursBody }, { expanded: false });
const workingHoursSettings = createWorkingHoursSettings({
  enabled: workingHoursEnabled,
  controls: workingHoursControls,
  summary: workingHoursSummary,
  days: workingHoursDays,
  weekly: workingHoursWeekly,
  threshold: workingHoursThreshold,
  overtimeHours: workingHoursOvertimeHours,
  overtimeMinutes: workingHoursOvertimeMinutes,
  timeReference: workingHoursTimeReference,
  overtimePreview: workingHoursOvertimePreview,
  legend: workingHoursLegend,
  colorsReset: workingHoursColorsReset,
  error: workingHoursError
}, {
  async onChange(hours) {
    // Chosen colors show at once, everywhere, before they're saved.
    applyStatusColors(document.documentElement, hours.colors);
    try {
      await settingsStore.saveWorkingHours(hours, connectionSiteShown());
      savedSettings = await settingsStore.load();
    } catch (err) {
      console.warn('Could not save the Working Hours & Targets settings:', err);
      return;
    }
    showTargets();
    showUpcomingHolidays();
  }
});

/**
 * Shows the primary holiday country in Public Holidays' settings (Primary holiday country), and its
 * mark (Primary country indicator): Working Hours & Targets' public holidays choice.
 */
function showPrimaryCountry(settings = savedSettings) {
  publicHolidaysSettings.setPrimary({ countryCodes: primaryHolidayCountries(settings), indicator: settings?.primaryCountryIndicator });
}

/**
 * A loaded week's targets and balance (src/worklog/workingHours.js), from the saved schedule and
 * the public holidays shown. Null for a week that isn't loaded (not connected yet, or loading), so
 * it's never shown short of a target it can't have logged against, and while Working Hours &
 * Targets is off: the cards are then as they've always been, with no balance. Nothing here asks
 * Jira for anything.
 *
 * @param {object} week
 * @param {Map<string, object>} [holidays] - The week's public holidays (holidaysForWeek())
 */
function targetsForWeek(week, holidays = holidaysForWeek(week)) {
  const hours = savedSettings?.workingHours ?? normalizeWorkingHours();
  if (!week?.sourceWorklogs || !hours.enabled) return null;
  return evaluateWeek(week.weekDays || [], hours, {
    todayKey: getLocalDateKey(new Date()),
    holidays,
    holidayDaysOff: effectiveHolidayDaysOff(hours.holidayDaysOff, savedSettings?.publicHolidays.countryCodes),
    timeOff: timeOffForWeek(week)
  });
}

/**
 * The connection's time off on a week's days (src/worklog/timeOff.js): every connection's periods
 * and its own, by date key. Shown on the cards whether or not Working Hours & Targets is on; the
 * targets it takes off are evaluateWeek()'s.
 * @param {{ weekDays?: Array<{ dateKey: string }> }} week
 */
function timeOffForWeek(week) {
  const periods = periodsForSite(savedSettings?.timeOff, connectionSiteShown());
  return timeOffByDate(periods, (week?.weekDays || []).map((day) => day.dateKey));
}

/**
 * Shows the saved schedule's targets on the week shown, in place: the weekday cards, the selected
 * day's totals, and the Weekly Summary's balance.
 * @param {Map<string, object>} [holidays] - The week's public holidays, when already known
 */
function showTargets(holidays) {
  // An open time off panel's working days follow the same schedule and holidays.
  worklogEditor?.refresh?.();
  if (!currentAggregatedData) return;
  const targets = targetsForWeek(currentAggregatedData, holidays);
  updateTargets(daysContainer, currentAggregatedData, targets);
  showSelectedDayStatus(targets);
}

/**
 * The selected day's total in the summary card, in its status color, as on its weekday card.
 * @param {object | null} [targets] - The week's targets (targetsForWeek())
 */
function showSelectedDayStatus(targets = currentAggregatedData ? targetsForWeek(currentAggregatedData) : null) {
  setTargetStatusClass(selectedDayDuration, targets?.days.get(selectedDateKey)?.status);
}

// Working Hours & Targets changed in another tab or window: follow them here. This tab's own saves
// come back too; they're what the section shows already, so it's left as it is (keeping anything
// being typed in it).
platform.watchStorage((changes) => {
  if (!('workingHours' in changes) && !('workingHoursBySite' in changes)) return;
  settingsStore.load().then((settings) => {
    savedSettings = settings;
    applyStatusColors(document.documentElement, settings.workingHours.colors);
    if (JSON.stringify(settings.workingHours) !== JSON.stringify(workingHoursSettings.value)) {
      workingHoursSettings.fill(settings.workingHours);
    }
    showTargets();
    showUpcomingHolidays();
  }, (err) => console.warn('Could not read the Working Hours & Targets settings:', err));
});

// Additional Assignment Fields (src/jira/assignmentFields.js): Jira user fields that also count as
// assigning an issue to the user in My Work, per Jira site. Saved as they change.
// Collapsible like the other sections, independently of them: collapsed when the page opens, then
// as the user leaves it. Collapsing only hides the fields.
createCollapsibleSection({ section: assignmentFieldsSection, toggle: assignmentFieldsToggle, body: assignmentFieldsBody }, { expanded: false });
const assignmentFieldsSettings = createAssignmentFieldsSettings({
  list: assignmentFieldsList,
  addButton: assignmentFieldsAddBtn,
  menu: assignmentFieldsMenu,
  status: assignmentFieldsStatus,
  summary: assignmentFieldsSummary
}, {
  async onChange(site, fields) {
    await settingsStore.saveAssignmentFields(site, fields);
    savedSettings = await settingsStore.load();
    refreshActiveIssues();
  }
});

// Flips of Show Recently Logged Issues so far: an older flip's save doesn't load the issues again.
let recentlyLoggedFlips = 0;

/**
 * Show Recently Logged Issues (the switch below Active's tab, in Issues): saved as it changes, then
 * Active loads again with or without the issues only logged recently, keeping the issues shown
 * until the new ones are in. Flipped again before that, only the last flip loads (and the loader
 * cancels a load a newer one replaces).
 * @param {boolean} show
 */
async function setShowRecentlyLoggedIssues(show) {
  const flip = ++recentlyLoggedFlips;
  try {
    await settingsStore.saveShowRecentlyLoggedIssues(show);
    savedSettings = await settingsStore.load();
  } catch (err) {
    console.warn('Could not save the Show Recently Logged Issues setting:', err);
    return;
  }
  if (flip !== recentlyLoggedFlips) return;
  refreshActiveIssues({ keepShown: true });
}

/** The Additional Assignment Fields of a client's Jira site, from the saved settings. */
function assignmentFieldsFor(client, settings = savedSettings) {
  return client ? assignmentFieldsForSite(settings, siteId(client.deploymentType, client.baseUrl)) : [];
}

/**
 * Shows the saved connection's Additional Assignment Fields in Settings, with its Jira site's
 * fields to choose from (loaded when the menu first opens). Without a saved connection, none.
 */
function showAssignmentFieldsSettings() {
  const { client } = isConfigured(savedSettings ?? {}) ? createJiraClient({
    baseUrl: savedSettings.jiraBaseUrl,
    deploymentType: savedSettings.deploymentType,
    email: savedSettings.email,
    token: savedSettings.token
  }) : { client: null };
  assignmentFieldsSettings.show(client && {
    site: siteId(client.deploymentType, client.baseUrl),
    fields: assignmentFieldsFor(client),
    loadFields: () => client.getUserPickerFields()
  });
}

/**
 * The public holidays to show on a week's cards; loads the week's years when needed.
 * @param {{ weekDays?: Array<{ dateKey: string }> }} week
 */
function holidaysForWeek(week) {
  return publicHolidays.indicatorsFor((week.weekDays || []).map((day) => day.dateKey));
}

// ============================================================================
// Theme Toggle
// ============================================================================

/**
 * Applies the given theme to <html> and persists it to localStorage.
 * @param {'dark' | 'light'} theme
 */
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('jts-theme', theme);
  themeToggleBtn.setAttribute(
    'aria-label',
    theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'
  );
}

/** Initialise theme from localStorage (default: dark). */
function initTheme() {
  const saved = localStorage.getItem('jts-theme');
  applyTheme(saved === 'light' ? 'light' : 'dark');
}

themeToggleBtn.addEventListener('click', () => {
  const current = document.documentElement.getAttribute('data-theme');
  applyTheme(current === 'light' ? 'dark' : 'light');
});

initTheme();

// ============================================================================
// Side Drawers (Connection Settings and keyboard shortcuts)
// ============================================================================

/**
 * Slides an open worklog panel out of the way, without closing it, so nothing typed in it is
 * lost while a drawer is open in its place.
 * @returns {boolean} True when there was a panel to cover; pass it to uncoverWorklogEditor()
 */
function coverWorklogEditor() {
  if (!worklogEditor) return false;
  worklogEditorRoot.classList.add('is-closed');
  worklogEditorRoot.setAttribute('inert', '');
  return true;
}

/**
 * Brings back a worklog panel that coverWorklogEditor() covered, if it's still open.
 * @param {boolean} covered
 */
function uncoverWorklogEditor(covered) {
  if (!covered || !worklogEditor) return;
  worklogEditorRoot.classList.remove('is-closed');
  worklogEditorRoot.removeAttribute('inert');
}

/**
 * Closes the panel on the right through its usual close action, the one on top first: the keyboard
 * shortcuts, What's New, or Connection Settings drawer, else the worklog panel (which asks first when
 * there are unsaved changes).
 * @returns {boolean} False when nothing is open, so Escape keeps its default
 */
function closeOpenPanel() {
  if (shortcutsDrawer) shortcutsDrawer.close();
  else if (changelogDrawer) changelogDrawer.close();
  else if (customViewEditor) customViewEditor.close();
  else if (settingsDrawerState) closeSettings();
  else if (worklogEditor) worklogEditor.requestClose();
  else return false;
  return true;
}

/**
 * Closes the drawers (keyboard shortcuts, What's New, and Connection Settings) before a worklog
 * panel or dialog opens.
 */
function closeDrawers() {
  shortcutsDrawer?.close();
  changelogDrawer?.close();
  customViewEditor?.close();
  closeSettings();
}

/**
 * Opens the Connection Settings drawer, with the form showing the saved settings (anything
 * changed but not saved on an earlier visit is discarded). The keyboard shortcuts and What's New
 * drawers close, since only one drawer is open at a time.
 */
function openSettings() {
  if (settingsDrawerState) return;
  // Unsaved changes from an earlier visit are discarded: the form shows the saved settings.
  if (savedSettings) fillSettingsForm(savedSettings);
  showAssignmentFieldsSettings();
  // Connection details already saved: collapsed, out of the way. Missing: expanded, to fill in,
  // under the setup prompt.
  const isConnectionCollapsed = shouldCollapseConnection(savedSettings);
  connectionSection.setConfigured(isConnectionCollapsed);
  connectionSection.setExpanded(!isConnectionCollapsed);
  shortcutsDrawer?.close();
  changelogDrawer?.close();
  customViewEditor?.close();
  settingsDrawerState = { returnFocus: document.activeElement, coversEditor: coverWorklogEditor() };
  showPanel(settingsDrawerRoot);
  settingsBtn.setAttribute('aria-expanded', 'true');
  // The URL field when the form shows (nothing saved yet); else the header, above the list.
  (isConnectionCollapsed || connectionForm.classList.contains('hidden') ? connectionToggle : jiraBaseUrlInput).focus();
}

/**
 * Manage connections, in the Jira Account card's menu: the Connection Settings drawer, its Jira
 * Connection section expanded with the saved connections.
 */
function openConnectionSettings() {
  const wasOpen = Boolean(settingsDrawerState);
  openSettings();
  connectionSection.setExpanded(true);
  if (wasOpen) connectionToggle.focus();
}

/** Closes the Connection Settings drawer. Unsaved changes are discarded when it next opens. */
function closeSettings() {
  if (!settingsDrawerState) return;
  const { returnFocus, coversEditor } = settingsDrawerState;
  settingsDrawerState = null;
  // A revealed token never outlives a visit to Settings, and neither does a test result.
  tokenVisibility.mask();
  hideConnectionStatus();
  assignmentFieldsSettings.close();
  hidePanel(settingsDrawerRoot, { keepContents: true });
  settingsBtn.setAttribute('aria-expanded', 'false');
  uncoverWorklogEditor(coversEditor);
  // Back to where the user was, if it's still there.
  if (returnFocus?.isConnected && returnFocus !== document.body) returnFocus.focus();
}

// ============================================================================
// Worklog UI Rendering
// ============================================================================

/**
 * Updates the "Selected Day" metric card in the top summary bar.
 * @param {string} targetDateKey
 */
function updateSelectedDayMetric(targetDateKey) {
  if (!currentAggregatedData || !currentAggregatedData.weekDays) {
    return;
  }

  // Find day descriptor in current week
  let day = currentAggregatedData.weekDays.find((d) => d.dateKey === targetDateKey);

  // If selected day is not in current week, default to the week's first day
  if (!day) {
    day = currentAggregatedData.weekDays[0];
    if (day) {
      selectedDateKey = day.dateKey;
    }
  }

  if (!day) return;

  const isToday = day.isToday;
  selectedDayLabel.textContent = isToday ? "Today's Total" : `${day.dayName}'s Total`;
  selectedDayIndicator.textContent = isToday ? 'Today' : day.formattedDate;
  selectedDayDuration.textContent = day.formattedTotal;
  selectedDayCount.textContent = `${day.worklogCount} worklog${day.worklogCount === 1 ? '' : 's'}`;
  showSelectedDayStatus();
}

/**
 * Renders the weekday cards and selected-day panel for a week. Clicking a card
 * selects that day and re-renders with the same data.
 *
 * @param {object} aggregatedData
 * @param {string} baseUrl
 */
function renderDays(aggregatedData, baseUrl = '') {
  const holidays = holidaysForWeek(aggregatedData);
  // Timesheet History's panel is put back as it is: what had focus in it (its search, say) keeps it.
  // (Only with a Jira site, which is set once the page's script has run, as is the panel.)
  const historyFocus = currentClient && worklogHistoryPanel.element.contains(document.activeElement) ? document.activeElement : null;
  renderWeek(daysContainer, aggregatedData, {
    selectedDateKey,
    baseUrl,
    onSelectDay: (dateKey) => {
      selectedDateKey = dateKey;
      updateSelectedDayMetric(dateKey);
      renderDays(aggregatedData, baseUrl);
      daysContainer.querySelector(`.day-card[data-date-key="${dateKey}"]`)?.focus();
      // While logging new work, the selected day is the day being logged.
      if (worklogEditor?.mode === 'create') worklogEditor.setDefaultDate(dateKey);
    },
    onAddWorklog: aggregatedData.sourceWorklogs ? startLogWorkOnDay : undefined,
    onEditWorklog: aggregatedData.sourceWorklogs ? openEditor : undefined,
    onLogWork: aggregatedData.sourceWorklogs ? startLogWork : undefined,
    onDeleteWorklog: aggregatedData.sourceWorklogs ? confirmDeleteWorklog : undefined,
    editingWorklogId: worklogEditor?.worklogId,
    justSaved: savedHighlight.get('worklog'),
    workingIssues: workingIssuesOptions(),
    holidays,
    holidayCountryName,
    timeOff: timeOffForWeek(aggregatedData),
    onEditTimeOff: editTimeOffEntry,
    onDeleteTimeOff: confirmDeleteTimeOff,
    editingTimeOffId: worklogEditor?.timeOffId,
    timeOffWorkingDays,
    targets: targetsForWeek(aggregatedData, holidays),
    dayExpanded: isDayPanelExpanded,
    onToggleDay: (expanded) => { isDayPanelExpanded = expanded; },
    weekExpanded: isWeekStripExpanded,
    onToggleWeek: (expanded) => { isWeekStripExpanded = expanded; },
    dayTab: selectedDayTab,
    onSelectDayTab: (tab) => { selectedDayTab = tab; },
    view: selectedView,
    onSelectView: (view) => {
      selectedView = view;
      // Timesheet History asks Jira once it shows.
      if (view === 'history') loadWorklogHistory();
    },
    history: worklogHistoryOptions(),
    timeFormat,
    // Each Weekly Summary issue's + and timer buttons, as in My Work
    onLogWorkOnIssue: aggregatedData.sourceWorklogs ? (issue) => startLogWorkOnIssue(issue, 'day-summary-log-btn') : undefined,
    timer: timerOptions()
  });
  if (historyFocus?.isConnected && document.activeElement !== historyFocus) historyFocus.focus();
  pendingActionsMenu.sync();
}

// ============================================================================
// My Work
// ============================================================================

/**
 * Options for the My Work section, or undefined to leave it out.
 * @returns {object | undefined}
 */
function workingIssuesOptions() {
  if (!workingIssuesState) return undefined;
  return {
    state: workingIssuesState,
    expanded: isWorkingIssuesExpanded,
    onToggle: (expanded) => {
      isWorkingIssuesExpanded = expanded;
      localStorage.setItem('jts-working-issues-expanded', String(expanded));
      // The selected custom view is searched once it shows.
      if (expanded && workingIssuesGroupsExpanded.active) setWorkingIssuesState(workingIssuesState);
    },
    onRetry: () => refreshActiveIssues(),
    // Like the worklog cards' + buttons: once the week has loaded.
    onLogWork: currentAggregatedData?.sourceWorklogs ? startLogWorkOnIssue : undefined,
    timer: timerOptions(),
    pending: pendingOptions(),
    groupsExpanded: workingIssuesGroupsExpanded,
    onGroupToggle: (group, expanded) => {
      workingIssuesGroupsExpanded[group] = expanded;
      localStorage.setItem(`jts-working-issues-${group}-expanded`, String(expanded));
      if (group === 'active' && expanded) setWorkingIssuesState(workingIssuesState);
    },
    // Their order, per Jira site (apart from whether each is expanded); movable once a site is connected.
    groupOrder: workingIssuesGroupOrder(),
    onGroupMove: currentClient ? (order) => moveWorkingIssuesGroups(currentClient, order) : undefined,
    recentlyLogged: { checked: savedSettings?.showRecentlyLoggedIssues === true, onChange: setShowRecentlyLoggedIssues },
    views: customViewsOptions()
  };
}

/**
 * The connected Jira site's My Work group order (Issues, then Pending Worklogs, unless moved).
 * @returns {string[]}
 */
function workingIssuesGroupOrder() {
  if (!currentClient) return [...WORKING_ISSUES_GROUP_IDS];
  return workingIssuesGroupOrderForSite(savedSettings, siteId(currentClient.deploymentType, currentClient.baseUrl));
}

/**
 * Saves the My Work groups' new order for a client's Jira site, which other tabs follow. The section
 * has already moved them in place, so nothing is drawn again, and nothing is loaded. If it can't be
 * saved, the order goes back to what's stored, and a toast says why.
 * @param {object} client
 * @param {string[]} order - Every group ID, in their new order
 */
function moveWorkingIssuesGroups(client, order) {
  // A group that isn't shown (the Worklog Queue, until the timer's state is known) keeps its place
  // among the others, after those that moved.
  order = normalizeWorkingIssuesGroupOrder([...order, ...workingIssuesGroupOrder()]);
  const site = siteId(client.deploymentType, client.baseUrl);
  savedSettings = { ...savedSettings, workingIssuesGroupOrderBySite: { ...savedSettings?.workingIssuesGroupOrderBySite, [site]: order } };
  settingsStore.saveWorkingIssuesGroupOrder(site, order).catch(async (err) => {
    console.warn('Could not save the order of the My Work groups:', err);
    showToast(err.message || "Couldn't save the order of the groups.", { durationMs: 8000 });
    try {
      savedSettings = await settingsStore.load();
    } catch {
      // Keep what's shown.
    }
    showWorkingIssuesGroupOrder();
  });
}

/** Puts the My Work groups on the page in the saved order, in place (nothing is drawn again). */
function showWorkingIssuesGroupOrder() {
  const section = daysContainer.querySelector('#workingIssues');
  if (section) orderWorkingIssuesGroups(section, workingIssuesGroupOrder());
}

// The My Work groups moved in another tab or window: put them in the same order here.
platform.watchStorage((changes) => {
  if (!('workingIssuesGroupOrderBySite' in changes)) return;
  settingsStore.load().then((settings) => {
    savedSettings = settings;
    showWorkingIssuesGroupOrder();
  }, (err) => console.warn('Could not read the order of the My Work groups:', err));
});

/**
 * Shows a new My Work state, updating the section in place when it's on the page.
 * @param {object | null} state
 */
function setWorkingIssuesState(state) {
  workingIssuesState = state;
  const section = daysContainer.querySelector('#workingIssues');
  if (state && section) {
    renderWorkingIssues(section, { ...workingIssuesOptions(), baseUrl: currentBaseUrl });
  } else if (!state) {
    section?.remove();
  }
  // The ⋯ menu follows its row's new button, or closes once the row is gone.
  pendingActionsMenu.sync();
}

// ============================================================================
// Timer
// ============================================================================

// The timer's state comes from storage (src/timer/timeTrackingStore.js), shared by every open
// Timesheet for Jira tab; this page only shows it and asks the store for changes.
const timer = createTimerController({
  createStore: () => createTimeTrackingStore(platform.storage, { lock: createTimeTrackingLock() }),
  watchStorage: (listener) => platform.watchStorage(listener),
  // Start, Stop, the header indicator, and the Log work panel's timer button follow the new state;
  // another tab's change arrives here too.
  onChange: () => {
    setWorkingIssuesState(workingIssuesState);
    const activeTimer = daysContainer.querySelector('#activeTimer');
    if (activeTimer) renderActiveTimer(activeTimer, timerOptions(), currentBaseUrl);
    updateWeekSummaryTimer(daysContainer, timerOptions());
    worklogEditor?.refreshTimer();
    // Settings' connection list counts each connection's queued worklogs.
    if (settingsDrawerState) showConnectionList();
  },
  // Only the elapsed times change each second, in place: My Work's, the Weekly Summary's, and the
  // Active timer's (in whichever view shows it), all in the days container.
  onTick: () => updateWorkingIssuesTimer(daysContainer, Date.now()),
  onError: (message) => showToast(message, { durationMs: 8000 }),
  // A stopped timer's worklog, now in the Worklog Queue, gets the same highlight as one saved there
  // (src/ui/savedHighlight.js); only once it's stored, so never for a stop that failed. One from
  // another connection went to that connection's Worklog Queue, which a toast names.
  onStopped: (entry) => {
    savedHighlight.show('pending', entry.id);
    if (currentClient && entry.site !== siteId(currentClient.deploymentType, currentClient.baseUrl)) {
      showToast(`Timer on ${entry.issueKey} stopped`, { success: true, subtitle: `Its time is in ${siteBaseUrl(entry.site).replace(/^https?:\/\//, '')}'s Worklog Queue`, durationMs: 6000 });
    }
  }
});

/**
 * Timer options for My Work, or undefined (no timer controls) before the timer has loaded
 * or while no Jira site is connected.
 * @returns {object | undefined}
 */
function timerOptions() {
  const state = timer.getState();
  if (state.status === 'loading' || !currentClient) return undefined;

  const site = siteId(currentClient.deploymentType, currentClient.baseUrl);
  return {
    site,
    running: state.tracking?.running ?? null,
    now: Date.now(),
    busy: state.busy,
    unavailable: state.status === 'unavailable' ? state.message : '',
    onStart: (issue) => timer.start(timedIssue(issue)),
    onStop: () => timer.stop(),
    onPause: () => timer.pause(),
    onResume: () => timer.resume()
  };
}

/**
 * The timer's issue for a Jira issue on the connected site: the same site ID and identifiers
 * wherever a timer starts (an Issues row or the Log work panel).
 * @param {{ issueId?: string, issueKey: string, issueSummary?: string }} issue
 * @param {object} [client=currentClient] - The connection the issue comes from (a Log work panel's own)
 */
function timedIssue(issue, client = currentClient) {
  return {
    site: siteId(client.deploymentType, client.baseUrl),
    issueId: issue.issueId,
    issueKey: issue.issueKey,
    issueSummary: issue.issueSummary
  };
}

/**
 * Pending worklog options for My Work (which then shows its Issues and Pending Worklogs groups),
 * or undefined while the timer's state isn't known.
 * @returns {object | undefined}
 */
function pendingOptions() {
  const state = timer.getState();
  if (!state.tracking || !currentClient) return undefined;
  const entries = pendingEntries();
  const { groups, unsupported } = worklogGroupsFor(currentClient);
  // Worklogs that left the selected tab (moved, submitted, or discarded, here or in another tab)
  // leave the selection too, and a custom group deleted meanwhile gives way to On Hold.
  pendingSelection.reconcile(entries, groups);
  return {
    entries,
    site: siteId(currentClient.deploymentType, currentClient.baseUrl),
    now: Date.now(),
    timeFormat,
    onEdit: startEditPending,
    onDiscard: confirmDiscardPending,
    onSubmit: submitPending,
    timer: {
      running: state.tracking.running,
      busy: state.busy,
      unavailable: state.status === 'unavailable' ? state.message : '',
      onStart: startPendingTimer
    },
    justSaved: savedHighlight.get('pending'),
    tab: pendingSelection.tab,
    onSelectTab: selectPendingTab,
    onMenu: togglePendingActions,
    groups,
    groupActions: {
      // Groups saved by another version of the extension are left alone: none can be added.
      canCreate: !unsupported && groups.length < MAX_WORKLOG_GROUPS,
      onCreate: () => openWorklogGroupEditorFor(null),
      onEdit: (id) => openWorklogGroupEditorFor(id)
    },
    selection: {
      active: pendingSelection.selecting,
      ids: pendingSelection.selectedIds(),
      busy: isClassifyingPending,
      notMoved: pendingNotMoved?.items,
      notice: pendingNotMoved?.notice,
      onToggleMode: () => {
        pendingNotMoved = null;
        pendingSelection.setSelecting(!pendingSelection.selecting);
        showPendingWorklogs();
      },
      onToggle: (id) => {
        if (!pendingSelection.toggle(id, pendingEntries(), pendingGroups())) return;
        pendingNotMoved = null;
        showPendingWorklogs();
      },
      onSelectAll: () => {
        pendingNotMoved = null;
        // Every worklog in the tab, as stored: not only the rows on screen.
        pendingSelection.selectAll(pendingEntries(), pendingGroups());
        showPendingWorklogs();
      },
      onDeselectAll: () => {
        pendingNotMoved = null;
        pendingSelection.deselectAll();
        showPendingWorklogs();
      },
      onClassify: (classification) => classifyPending(pendingSelection.selectedIds(), classification, { bulk: true })
    }
  };
}

/**
 * The connected site's pending worklogs, as last read from storage: each workspace's Worklog Queue
 * holds only its own. Another connection's are shown on that connection (src/settings/connections.js
 * gives every site with worklogs one), and Settings counts them.
 */
function pendingEntries() {
  return workspacePending(timer.getState().tracking, currentClient && siteId(currentClient.deploymentType, currentClient.baseUrl));
}

/**
 * The Worklog Queue's custom groups for a client's Jira site (src/worklog/worklogGroups.js), in tab
 * order; none without a site.
 * @param {object | null} client
 * @returns {{ version: number, groups: Array<{ id: string, name: string }>, unsupported?: true }}
 */
function worklogGroupsFor(client) {
  return client ? worklogGroupsForSite(savedSettings, siteId(client.deploymentType, client.baseUrl)) : { version: 1, groups: [] };
}

/** The connected Jira site's custom Worklog Queue groups, in tab order. */
function pendingGroups() {
  return worklogGroupsFor(currentClient).groups;
}

/** Draws My Work again, for a change of tab or selection (nothing is read or written). */
function showPendingWorklogs() {
  setWorkingIssuesState(workingIssuesState);
}

/**
 * Shows another tab in the Worklog Queue, remembered in this browser. The selection doesn't carry
 * over; selection mode stays as it was.
 * @param {string} tab - 'ready', 'on-hold', or a custom group's ID
 * @returns {boolean} True when the tab changed (and the queue was drawn again)
 */
function selectPendingTab(tab) {
  if (!pendingSelection.selectTab(tab, pendingGroups())) return false;
  pendingNotMoved = null;
  localStorage.setItem('jts-pending-classification', tab);
  pendingActionsMenu.close();
  showPendingWorklogs();
  return true;
}

/**
 * Opens a pending worklog's ⋯ menu, offering the groups it isn't in, or closes it when
 * it's open already. Not while it's being submitted.
 * @param {string} id
 */
function togglePendingActions(id) {
  if (pendingActionsMenu.openFor() === id) {
    pendingActionsMenu.close({ restoreFocus: true });
    return;
  }
  const entry = findPendingWorklog(id);
  if (!entry) return;
  if (submissionStatus(entry) === 'submitting') {
    showToast(`${entry.issueKey}'s worklog is being submitted, so it can't be moved now.`, { durationMs: 8000 });
    return;
  }
  const groups = pendingGroups();
  pendingActionsMenu.open({
    id,
    label: `Move the pending worklog for ${entry.issueKey}`,
    actions: rowActions(resolveClassification(entry, groups), groups),
    onChoose: (classification) => classifyPending([id], classification)
  });
}

/**
 * Files pending worklogs under Pending, On Hold, or a custom group: from a row's menu, or the selected ones
 * from the bulk bar. Only this browser's metadata changes, in one write; nothing is sent to Jira.
 * A worklog is in one group only: moving it to another takes it out of the one it was in.
 * Each tab's count and total follow from the stored state, here and in other tabs.
 *
 * The tab shown stays the same: moved worklogs leave it, and it may show its empty state.
 *
 * After a bulk change that moved every worklog, selection mode closes, clearing the selection: no
 * Done needed. Otherwise selection mode stays, the ones that didn't move (being submitted, or
 * nothing saved at all) stay selected, each flagged on its row, and the selection bar and a toast
 * name them: never success for a change that wasn't made.
 * @param {string[]} ids
 * @param {string} classification - 'ready', 'on-hold', or a custom group's ID
 * @param {{ bulk?: boolean }} [options]
 */
async function classifyPending(ids, classification, { bulk = false } = {}) {
  if (isClassifyingPending || ids.length === 0) return;
  const groups = pendingGroups();
  // A custom group deleted in another tab since the menu or bar was drawn: nothing moves there.
  if (!isClassification(classification, groups)) {
    showToast('That group was deleted, maybe in another tab. Nothing was moved.', { durationMs: 8000 });
    showPendingWorklogs();
    return;
  }
  isClassifyingPending = true;
  if (bulk) pendingNotMoved = null;
  // The bulk actions wait while it's saved.
  if (bulk) showPendingWorklogs();
  let outcome;
  try {
    outcome = await classifyPendingWorklogs({ classify: timer.classifyPending, entries: pendingEntries(), ids, to: classification, groups });
  } finally {
    isClassifyingPending = false;
  }
  if (bulk) pendingNotMoved = settleBulkSelection(pendingSelection, outcome);
  showPendingWorklogs();
  if (outcome.status === 'done') {
    showToast(outcome.message, { success: true, subtitle: 'Only in this browser: nothing was sent to Jira' });
  } else {
    showToast(`${outcome.message}. ${outcome.detail}`, { durationMs: 10000 });
  }
}

/**
 * Submits a pending worklog to Jira (its row's Submit button), through the connected site's client.
 * It leaves Pending only once Jira has the worklog, which then joins the displayed week like work
 * logged by hand. A refusal keeps it as not submitted; no answer keeps it as possibly in Jira, and
 * submitting it again checks Jira before sending anything (src/worklog/pendingSubmission.js).
 * @param {string} id
 */
async function submitPending(id) {
  const outcome = await sendPendingWorklog(id);
  if (outcome.status === 'refused' && outcome.message) showToast(outcome.message, { durationMs: 8000 });
  else if (outcome.status === 'failed') showToast(outcome.message, { durationMs: 10000 });
}

/**
 * Sends a pending worklog to Jira (see submitPending()), for its row's Submit button or the Edit
 * pending worklog panel's Submit to Jira. Once Jira has it, it's shown in the displayed week, with a
 * toast; otherwise the caller shows why.
 *
 * @param {string} id
 * @param {object} [options]
 * @param {{ startedAt?: number, timeSpentSeconds?: number, comment?: string }} [options.changes] - The
 *   panel's unsaved edits: stored with the submission, and sent instead of the stored values
 * @param {{ startedAt: number, timeSpentSeconds: number, comment: string }} [options.expected] - With
 *   `changes`, the values the edit started from; otherwise the stored ones, as the user saw them
 * @returns {Promise<{ status: 'submitted' } | { status: 'refused', message?: string } |
 *   { status: 'failed', message: string, stored: { startedAt: number, timeSpentSeconds: number, comment: string } }>}
 *   'refused': nothing was sent or stored (no message when there's nothing to submit or no site);
 *   'failed': Jira refused it or didn't answer, and it's kept in Pending with `stored`, the values sent
 */
async function sendPendingWorklog(id, { changes, expected } = {}) {
  const entry = findPendingWorklog(id);
  const client = currentClient;
  if (!entry || !client) return { status: 'refused' };

  let result;
  try {
    result = await submitPendingWorklog({
      timer,
      client,
      id,
      site: siteId(client.deploymentType, client.baseUrl),
      // What the user saw when choosing to submit: a change made meanwhile in another tab is refused.
      expected: expected ?? { startedAt: entry.startedAt, timeSpentSeconds: entry.timeSpentSeconds, comment: entry.comment },
      changes,
      author: currentAggregatedData?.user
    });
  } catch (err) {
    // Refused before anything was sent: says why (too short, another site, already being submitted).
    return { status: 'refused', message: err.message };
  }

  if (result.status === 'failed' || result.status === 'uncertain') {
    const { startedAt, timeSpentSeconds, comment } = result.entry;
    return { status: 'failed', message: result.message, stored: { startedAt, timeSpentSeconds, comment } };
  }

  // In Jira: show it in the displayed week (no reload), as after logging work by hand, highlighted
  // there like a saved worklog. Its pending row is gone: the toast says it was submitted.
  const startedOn = new Date(result.worklog.started);
  if (currentAggregatedData?.sourceWorklogs && currentAggregatedData.weekDays.some((d) => d.dateKey === getLocalDateKey(startedOn))) {
    savedHighlight.show('worklog', result.worklog.id);
    showWeek(replaceWorklogInWeek(currentAggregatedData, result.worklog), currentBaseUrl);
  }
  refreshActiveIssues();
  loadWorklogHistory({ force: true });
  showToast(result.status === 'already-in-jira' ? `${entry.issueKey} was already in Jira` : `Submitted ${entry.issueKey}`, {
    success: true,
    subtitle: result.message || formatWorklogDate(startedOn),
    durationMs: result.message ? 10000 : 5000
  });
  return { status: 'submitted' };
}

/**
 * Continues a Pending worklog as the running timer (its row's Start timer): the timer keeps its
 * issue, start, comment, and duration, counting on from now, and the worklog leaves the Worklog
 * Queue until the timer stops, when it's back under Pending with the time added, to edit or submit
 * as before. A timer on another issue stops first and waits in the Worklog Queue, as when a timer
 * starts on an Issues row. Nothing goes to Jira.
 *
 * The Edit pending worklog panel open on the same worklog closes first (asking about unsaved
 * changes), since the worklog it edits is about to become the timer.
 * @param {string} id
 */
async function startPendingTimer(id) {
  const entry = findPendingWorklog(id);
  if (!entry || !currentClient) return;
  if (worklogEditor?.mode === 'pending' && worklogEditor.worklogId === id && !worklogEditor.requestClose()) return;
  const replaced = timer.getState().tracking?.running ?? null;
  if (!await timer.startFromPending(id, siteId(currentClient.deploymentType, currentClient.baseUrl))) return;
  showToast(`Timer started on ${entry.issueKey}`, {
    success: true,
    subtitle: replaced
      ? `${replaced.issueKey}'s timer stopped: its time is in Worklog Queue`
      : 'Stopping it returns the worklog to Pending'
  });
}

/**
 * The Edit pending worklog panel's changed fields as a pending worklog's changes (see
 * timeTrackingStore's updatePending()); a field left undefined stays as it is.
 * @param {{ started?: Date, timeSpentSeconds?: number, comment?: string }} changes
 * @returns {{ startedAt?: number, timeSpentSeconds?: number, comment?: string }}
 */
function toPendingChanges(changes) {
  return { startedAt: changes.started?.getTime(), timeSpentSeconds: changes.timeSpentSeconds, comment: changes.comment };
}

/**
 * The Log work panel's timer button (beside the issue's key): its state for an issue, and Start and
 * Stop through the timer, as an Issues row's buttons. Neither logs work in Jira. Start carries what's
 * entered in the panel over to the timer (`from`): its start, the duration already worked, and the
 * comment, which the pending worklog keeps when the timer stops.
 * @returns {object}
 */
function logWorkTimerOptions(client = currentClient) {
  return {
    stateOf(issue) {
      const state = timer.getState();
      if (!state.tracking || state.status === 'unavailable' || !client) return null;
      return { running: Boolean(state.tracking.running) && isSameIssue(state.tracking.running, timedIssue(issue, client)) };
    },
    async onStart(issue, from) {
      if (!client) return false;
      const started = await timer.start(timedIssue(issue, client), from);
      if (started) showToast(`Timer started on ${issue.issueKey}`, { success: true, subtitle: 'Stop it in My Work' });
      return started;
    },
    async onStop() {
      const stopped = await timer.stop();
      if (stopped) showToast('Timer stopped', { success: true, subtitle: 'Its time is waiting in Worklog Queue' });
      return stopped;
    }
  };
}

/**
 * The pending worklog with this ID, as last read from storage.
 * @param {string} id
 * @returns {object | undefined}
 */
function findPendingWorklog(id) {
  return timer.getState().tracking?.pending.find((entry) => entry.id === id);
}

/** Focuses a pending worklog's button, or the Pending Worklogs header once the worklog is gone. */
function focusPendingWorklog(id, buttonClass) {
  (daysContainer.querySelector(`.${buttonClass}[data-pending-id="${CSS.escape(id)}"]`) ||
    daysContainer.querySelector('#workingIssuesGroupToggle-pending') || selectedDayFocusTarget())?.focus();
}

/**
 * Opens a pending worklog in the worklog panel, to change its date, start time, duration, or
 * comment in this browser. Save sends nothing to Jira: it changes only the pending worklog, and
 * only if no other tab changed it meanwhile. Submit to Jira (the paper plane) submits the form's
 * values, saved or not, as the row's Submit does, and closes the panel once Jira has the worklog;
 * otherwise the panel stays open with the form, showing why.
 * @param {string} id
 */
function startEditPending(id) {
  closeDrawers();
  if (worklogEditor && !worklogEditor.requestClose()) return;

  const entry = findPendingWorklog(id);
  if (!entry) return;
  // Not while it's being submitted, nor once Jira may have it: an edit could then add it twice.
  const status = submissionStatus(entry);
  if (status === 'submitting' || status === 'uncertain') {
    showToast(status === 'submitting'
      ? `${entry.issueKey}'s worklog is being submitted, so it can't be edited now.`
      : `Jira may already have ${entry.issueKey}'s worklog, so it can't be edited. Submit it again to check Jira, or discard it.`,
    { durationMs: 8000 });
    return;
  }
  // What the edit starts from: saving is refused if another tab changed these meanwhile. A failed
  // submission from the panel stores what it sent, which the panel's form then starts from.
  let expected = { startedAt: entry.startedAt, timeSpentSeconds: entry.timeSpentSeconds, comment: entry.comment };

  worklogEditor = openWorklogEditor(worklogEditorRoot, {
    timeFormat,
    mode: 'pending',
    worklog: {
      id: entry.id,
      issueId: entry.issueId,
      issueKey: entry.issueKey,
      issueSummary: entry.issueSummary,
      started: new Date(entry.startedAt).toISOString(),
      timeSpentSeconds: entry.timeSpentSeconds,
      comment: entry.comment
    },
    baseUrl: siteBaseUrl(entry.site),
    onSave: async (changes) => {
      await timer.updatePending(id, toPendingChanges(changes), expected);
      savedHighlight.show('pending', id);
      showToast(`Saved pending worklog for ${entry.issueKey}`, { success: true, subtitle: 'Kept in this browser until you submit it' });
    },
    onSubmit: async (changes) => {
      const outcome = await sendPendingWorklog(id, { changes: toPendingChanges(changes), expected });
      if (outcome.status === 'submitted') return;
      if (outcome.stored) expected = outcome.stored;
      const error = new Error(outcome.message || 'This pending worklog is no longer here, or no Jira site is connected, so nothing was sent.');
      error.stored = Boolean(outcome.stored);
      throw error;
    },
    onClose: () => {
      worklogEditor = null;
      if (currentAggregatedData) renderDays(currentAggregatedData, currentBaseUrl);
      focusPendingWorklog(id, 'pending-edit-btn');
    }
  });

  if (currentAggregatedData) renderDays(currentAggregatedData, currentBaseUrl);
}

/**
 * Asks to confirm discarding a pending worklog (its trash button), naming its issue and duration.
 * Discarding removes only that pending worklog, from this browser; nothing is deleted in Jira.
 * @param {string} id
 */
function confirmDiscardPending(id) {
  closeDrawers();
  if (isDeleteDialogOpen) return;
  if (worklogEditor && !worklogEditor.requestClose()) return;

  const entry = findPendingWorklog(id);
  if (!entry) return;

  isDeleteDialogOpen = true;
  openDeleteWorklogDialog(deleteWorklogDialog, {
    details: {
      ...describeWorklogForDeletion({ ...entry, started: new Date(entry.startedAt) }, timeFormat),
      duration: formatPendingDuration(entry.timeSpentSeconds)
    },
    wording: DISCARD_PENDING_WORDING,
    onDelete: async () => {
      await timer.discardPending(id);
      showToast('Pending worklog discarded.');
    },
    onClose: () => {
      isDeleteDialogOpen = false;
      focusPendingWorklog(id, 'pending-discard-btn');
    }
  });
}

// Loads the My Work section's contents on its own: the worklogs load and show whatever
// happens there. Asked with every week load, but it doesn't depend on the week, so it only loads
// again on Sync, a change of settings, or a worklog change; a newer load cancels an older one.
// A load that kept the issues shown and failed leaves them, and says why in a toast.
const workingIssues = createWorkingIssuesLoader((state) => {
  if (state?.refreshError) {
    showToast(`Couldn't update your issues, so the ones shown are from before. ${state.refreshError}`, { durationMs: 8000 });
    const { refreshError, ...shown } = state;
    state = shown;
  }
  setWorkingIssuesState(state);
});

/**
 * Reloads the Active view's issues: Retry, a change of Issue Selection settings, and after a worklog
 * is logged, edited, or deleted, which can add a recently logged issue or remove one. With
 * `keepShown` (Show Recently Logged Issues), the issues shown stay until Jira's new ones replace them.
 * @param {{ keepShown?: boolean }} [options]
 */
function refreshActiveIssues({ keepShown = false } = {}) {
  if (!currentClient) return;
  workingIssues.refresh(currentClient, {
    force: true,
    assignmentFields: assignmentFieldsFor(currentClient),
    includeRecentlyLogged: savedSettings?.showRecentlyLoggedIssues === true,
    keepShown
  });
}

// ============================================================================
// Timesheet History of My Work
// ============================================================================

// The worklogs the user submitted to Jira recently (src/ui/worklogHistory.js), and the time off
// recorded here: the week's third view, beside Daily and Weekly Summary. The worklogs come from Jira
// alone: loaded once its tab is selected, for the period chosen in Submitted (the last 7 days when
// the page opens; never remembered), and again on Sync, Retry, or after a worklog is logged, edited,
// deleted, or submitted here. Each answer updates the panel in place. The time off is this
// browser's (historyTimeOff()), and follows every change at once.
const worklogHistory = createWorklogHistoryLoader(() => worklogHistoryOptions());

// The view's contents: one panel for the page, which keeps its search and filters as the week is
// drawn again. A new period loads what isn't loaded yet.
// Its order (Newest first unless the user chose Oldest first) is remembered in this browser; the
// period isn't, so it opens on the last 7 days.
const worklogHistoryPanel = createWorklogHistoryPanel({
  sort: localStorage.getItem('jts-worklog-history-sort') ?? undefined,
  onSortChange: (sort) => localStorage.setItem('jts-worklog-history-sort', sort),
  onPeriodChange: () => loadWorklogHistory(),
  onRetry: () => loadWorklogHistory({ force: true }),
  // Its time off rows' buttons, as in the day's list.
  onEditTimeOff: editTimeOffEntry,
  onDeleteTimeOff: confirmDeleteTimeOff
});

// The time off Timesheet History lists: the connection's (every connection's, and its own), each
// with its calendar days and working days. Built again only when the settings (time off included),
// the connection, or the public holidays loaded change, so the panel isn't drawn again for nothing.
let historyTimeOffFrom = null;
let historyTimeOffItems = [];
function historyTimeOff() {
  const from = [savedSettings, connectionSiteShown(), holidaysRevision];
  if (!historyTimeOffFrom || from.some((value, index) => value !== historyTimeOffFrom[index])) {
    historyTimeOffFrom = from;
    historyTimeOffItems = timeOffHistoryItems(periodsForSite(savedSettings?.timeOff, connectionSiteShown()), { workingDays: timeOffWorkingDays });
  }
  return historyTimeOffItems;
}

/**
 * Loads the worklog history for the period shown, while it shows (its tab selected): nothing when
 * it's loaded, or loading, already, unless forced. Forced while it's hidden, it loads from Jira
 * again the next time it shows.
 * @param {{ force?: boolean }} [options] - `force`: Sync, Retry, or a worklog changed here
 */
function loadWorklogHistory({ force = false } = {}) {
  if (!currentClient) return;
  if (force) worklogHistory.invalidate();
  if (selectedView !== 'history') return;
  worklogHistory.load(currentClient, historySince(new Date(), worklogHistoryPanel.days));
}

/**
 * Timesheet History's options for the week's views (the panel, brought up to date), or undefined
 * without a Jira site.
 * @returns {object | undefined}
 */
function worklogHistoryOptions() {
  if (!currentClient) return undefined;
  worklogHistoryPanel.update({ state: worklogHistory.getState(currentClient), timeOff: historyTimeOff(), baseUrl: currentBaseUrl, timeFormat, now: new Date() });
  return worklogHistoryPanel;
}

// ============================================================================
// Custom Views of My Work
// ============================================================================

// Custom views (src/jira/customViews.js) are tabs beside Active in Issues, and Jira searches of
// their own: each runs its JQL (buildCustomViewJql()) through JiraClient.searchCustomViewIssues(),
// apart from Active's search (workingIssues, above), which they never change. Their results are kept
// for this page only (src/jira/customViewSearch.js) and searched when a view shows: My Work and My
// Issues expanded, with the view selected. Sync searches again, as does Retry after a failure.

// The view shown in Issues: Active, or a custom view's ID, remembered across sessions. One that
// no longer exists shows Active.
let selectedViewId = localStorage.getItem('jts-working-issues-view') || ALL_VIEW_ID;
// The site's custom fields views can use (GET /field): its single-select fields and its single-user
// fields, and how it relates issues to epics (Epic), loaded once per page and Jira site when a view
// filters on a custom field or Epic, or the editor opens: { site, optionIds, userIds, epic, request },
// the IDs null and `epic` undefined until loaded (then { field, issueTypeIds }, or null without epics).
let customFieldCatalog = null;

// The views' results; each answer draws My Work again.
const viewSearch = createCustomViewSearch(() => {
  if (workingIssuesState) setWorkingIssuesState(workingIssuesState);
});
// Each custom view's results key when last drawn, by view ID: after an edit changes its JQL (its
// conditions or order), its new search starts from the results it showed, which stay until Jira answers.
const viewSearchKeys = new Map();

// What was last said about the view tabs to assistive technology ("Moved Reported to position 2 of 4.").
let viewTabsAnnouncement = '';

/**
 * A Jira site's custom views, from the saved settings.
 * @returns {{ views: Array<object>, unsupported?: true }}
 */
function customViewsFor(client, settings = savedSettings) {
  return client ? customViewsForSite(settings, siteId(client.deploymentType, client.baseUrl)) : { views: [] };
}

/**
 * The site's custom fields for the editor, asked for once per page and site: Epic, where the site has
 * epics (with the standard fields); its single-user fields (compared with Me; the Additional Assignment
 * Fields are offered already) and its single-select fields. A failure is asked again the next time
 * they're needed.
 * @returns {Promise<Array<{ id: string, name: string, kind: 'user' | 'option', group: string }>>}
 */
function loadCustomFields(client) {
  const site = siteId(client.deploymentType, client.baseUrl);
  if (customFieldCatalog?.site !== site) {
    const catalog = { site, optionIds: null, userIds: null, epic: undefined, request: null };
    catalog.request = client.getCustomViewFields().then(({ singleSelect, userPickers, epic }) => {
      catalog.optionIds = new Set(singleSelect.map((field) => field.id));
      catalog.userIds = new Set(userPickers.map((field) => field.id));
      catalog.epic = epic;
      // A view whose field is gone says so now.
      if (customFieldCatalog === catalog && workingIssuesState) setWorkingIssuesState(workingIssuesState);
      // Jira allows two fields with one name (two "QA Lead" fields): their ID tells them apart.
      const named = (fields) => fields.map((field) => (fields.filter((other) => other.name === field.name).length > 1
        ? { ...field, name: `${field.name} (${field.id})` } : field));
      return [
        // One Epic on every edition: Cloud's parent or Data Center's Epic Link, as the site has it.
        ...(epic ? [{ ...EPIC_FIELD, group: 'Fields' }] : []),
        ...named(userPickers).map((field) => ({ id: field.id, name: field.name, kind: 'user', group: 'User fields' })),
        ...named(singleSelect).map((field) => ({ ...field, group: 'Custom fields' }))
      ];
    }, (err) => {
      if (customFieldCatalog === catalog) customFieldCatalog = null;
      throw err;
    });
    customFieldCatalog = catalog;
  }
  return customFieldCatalog.request;
}

/**
 * The site's epic field, for an Epic condition's JQL: `parent` (Cloud) or Epic Link's
 * `customfield_<number>` (Data Center); undefined while not known, null when the site has no epics.
 * @returns {string | null | undefined}
 */
function epicFieldFor(client) {
  const site = siteId(client.deploymentType, client.baseUrl);
  if (customFieldCatalog?.site !== site || customFieldCatalog.epic === undefined) return undefined;
  return customFieldCatalog.epic?.field ?? null;
}

/** Learns whether the custom fields the site's views filter on are still in Jira. */
function checkViewFields(client, settings = savedSettings) {
  if (!client) return;
  const assignmentFieldIds = assignmentFieldsFor(client, settings).map((field) => field.id);
  if (!usesCustomField(customViewsFor(client, settings).views, assignmentFieldIds)) return;
  loadCustomFields(client).catch((err) => console.warn('Could not load the Jira custom fields for custom views:', err));
}

/** Draws the views again, after they're saved or deleted, here or in another tab. */
function updateCustomViews() {
  if (!currentClient) return;
  checkViewFields(currentClient);
  if (workingIssuesState) setWorkingIssuesState(workingIssuesState);
}

/**
 * A view's search: its results' key (the Jira site and the view's JQL) and how to run it; null when
 * its field is unavailable, so it can't be searched.
 *
 * A view with an Epic condition needs the site's epic field for its JQL. Until it's known (the
 * site's fields are being read, by checkViewFields()), its search waits for it, as if Jira were
 * slow to answer; once it's known, the views are drawn again with their real searches, which replace
 * the waiting one before it asks Jira anything. If the fields can't be read, the view shows that
 * error, with Retry.
 * @returns {{ key: string, run: (signal: AbortSignal) => Promise<object> } | null}
 */
function viewSearchFor(client, view, context) {
  if (!isViewAvailable(view, context)) return null;
  if (usesEpic(view) && context.epicField === undefined) {
    return {
      key: `${siteId(client.deploymentType, client.baseUrl)}\nwaiting for the epic field\n${view.id}`,
      run: async (signal) => {
        await loadCustomFields(client);
        signal.throwIfAborted();
        const epicField = epicFieldFor(client) ?? null;
        if (!epicField) throw new Error("Epic can't be searched on this Jira site.");
        const jql = buildCustomViewJql(view, { userFieldIds: viewUserFieldIds(view, context), epicField });
        return client.searchCustomViewIssues(jql, { signal });
      }
    };
  }
  let jql;
  try {
    jql = buildCustomViewJql(view, { userFieldIds: viewUserFieldIds(view, context), epicField: context.epicField });
  } catch {
    return null;
  }
  return {
    key: `${siteId(client.deploymentType, client.baseUrl)}\n${jql}`,
    run: (signal) => client.searchCustomViewIssues(jql, { signal })
  };
}

/**
 * The custom views options for My Work (the tabs), or undefined without a Jira site. Searches the
 * selected custom view when it shows, and drops the results no view has any more.
 * @returns {object | undefined}
 */
function customViewsOptions() {
  if (!currentClient) return undefined;
  const client = currentClient;
  const site = siteId(client.deploymentType, client.baseUrl);
  const { views: saved, unsupported } = customViewsFor(client);
  // In their tabs' order (reordering never changes a view, its search, or its results).
  const views = orderViews(saved, customViewOrderForSite(savedSettings, site));
  const context = {
    assignmentFieldIds: assignmentFieldsFor(client).map((field) => field.id),
    singleSelectFieldIds: customFieldCatalog?.site === site ? customFieldCatalog.optionIds : null,
    userPickerFieldIds: customFieldCatalog?.site === site ? customFieldCatalog.userIds : null,
    epicField: epicFieldFor(client)
  };
  const searches = new Map(views.map((view) => [view.id, viewSearchFor(client, view, context)]));

  const selectedId = views.some((view) => view.id === selectedViewId) ? selectedViewId : ALL_VIEW_ID;
  const selectedSearch = searches.get(selectedId);
  if (selectedSearch && isWorkingIssuesExpanded && workingIssuesGroupsExpanded.active) {
    viewSearch.load(selectedSearch.key, selectedSearch.run, { from: viewSearchKeys.get(selectedId) });
  }
  // A deleted view's results, or an edited one's old results, go (their searches are cancelled).
  viewSearch.retain([...searches.values()].filter(Boolean).map((search) => search.key));
  viewSearchKeys.clear();
  for (const [id, search] of searches) if (search) viewSearchKeys.set(id, search.key);

  return {
    items: views.map((view) => {
      const search = searches.get(view.id);
      return { id: view.id, name: view.name, description: describeView(view), unavailable: !search, result: search ? viewSearch.get(search.key) : null };
    }),
    selectedId,
    // Views saved by another version of the extension are left alone: none can be added.
    canCreate: !unsupported && views.length < MAX_CUSTOM_VIEWS,
    // As views can only be added then: views saved by another version keep their order.
    canReorder: !unsupported && views.length > 1,
    onMove: (id, toIndex) => moveView(client, views.map((view) => view.id), id, toIndex),
    announcement: viewTabsAnnouncement,
    onSelect: selectView,
    onCreate: () => openViewEditor(null),
    onEdit: (id) => openViewEditor(id),
    onRefresh: (id) => {
      const search = searches.get(id);
      if (!search) return;
      viewSearch.refresh(search.key, search.run);
      setWorkingIssuesState(workingIssuesState);
    }
  };
}

/**
 * Moves a custom view's tab (`ids`: the site's custom views in their tabs' order): shown at once,
 * then saved (settingsStore.saveCustomViewOrder()), which other tabs follow. The views themselves,
 * their searches, and their results are untouched, and the selected view stays selected. If it
 * can't be saved, the order goes back to what's stored, and a toast says why.
 */
function moveView(client, ids, id, toIndex) {
  const site = siteId(client.deploymentType, client.baseUrl);
  const order = reorderViewIds(ids, id, toIndex);
  if (order.join() === ids.join()) return;
  const name = customViewsFor(client).views.find((view) => view.id === id)?.name ?? 'The view';
  // Active is always first: a custom view's place among the tabs is one more than among the views.
  viewTabsAnnouncement = `Moved ${name} to position ${order.indexOf(id) + 2} of ${order.length + 1}.`;
  savedSettings = { ...savedSettings, customViewOrderBySite: { ...savedSettings?.customViewOrderBySite, [site]: order } };
  if (workingIssuesState) setWorkingIssuesState(workingIssuesState);
  settingsStore.saveCustomViewOrder(site, order).catch(async (err) => {
    console.warn('Could not save the order of the custom views:', err);
    showToast(err.message || "Couldn't save the order of the views.", { durationMs: 8000 });
    try {
      savedSettings = await settingsStore.load();
    } catch {
      // Keep what's shown.
    }
    if (workingIssuesState) setWorkingIssuesState(workingIssuesState);
  });
}

/** Shows a view's tab (Active or a custom view, searched when it hasn't been), and remembers it. */
function selectView(id) {
  selectedViewId = id;
  localStorage.setItem('jts-working-issues-view', id);
  if (workingIssuesState) setWorkingIssuesState(workingIssuesState);
}

// Jira's lists of statuses and priorities (GET /status, GET /priority), asked for once per page and
// Jira site, the first time the editor needs one: { site, status, priority } (promises).
let jiraValueLists = null;

/**
 * Jira's own list of values for Status or Priority; null when it can't be read (asked again the
 * next time).
 * @returns {Promise<Array<{ id: string, label: string }> | null>}
 */
function jiraFieldValues(client, field) {
  const site = siteId(client.deploymentType, client.baseUrl);
  if (jiraValueLists?.site !== site) jiraValueLists = { site };
  jiraValueLists[field.id] ??= (field.id === 'status' ? client.getStatuses() : client.getPriorities()).catch((err) => {
    console.warn(`Could not load Jira's list of ${field.id} values:`, err);
    if (jiraValueLists?.site === site) delete jiraValueLists[field.id];
    return null;
  });
  return jiraValueLists[field.id];
}

/**
 * The values to choose for a field in the editor: Me for a user field; every status or priority
 * Jira lists; for Epic, the epics matching `query` (by key or summary); for a custom field, Jira's
 * suggestions for its options that start with `query`.
 * @param {{ id: string, kind: 'user' | 'option' }} field
 * @param {string} [query]
 * @returns {Promise<Array<object>>} Rejects when Jira can't be asked
 */
async function fieldValues(field, query = '') {
  if (field.kind === 'user') return [{ ...ME_VALUE }];
  if (!currentClient) throw new Error('No Jira site is connected.');
  if (field.id === EPIC_FIELD.id) {
    const client = currentClient;
    await loadCustomFields(client);
    const epic = customFieldCatalog?.epic;
    if (!epic) throw new Error("Epic can't be searched on this Jira site.");
    return client.searchEpics(query, { issueTypeIds: epic.issueTypeIds });
  }
  if (field.id === 'status' || field.id === 'priority') {
    const values = await jiraFieldValues(currentClient, field);
    if (!values) throw new Error(`Couldn't load Jira's ${field.id} values.`);
    return values;
  }
  return currentClient.getFieldValueSuggestions(field.id, query);
}

/**
 * Opens the custom view editor: a new view (`viewId` null), or the saved view with that ID. Saving
 * or deleting writes the site's views (settingsStore.saveCustomViews()), checked again against
 * what's stored then, so a change made meanwhile in another tab isn't lost.
 * @param {string | null} viewId
 */
function openViewEditor(viewId) {
  const client = currentClient;
  if (!client) return;
  const view = viewId ? customViewsFor(client).views.find((item) => item.id === viewId) ?? null : null;
  if (viewId && !view) return;
  closeDrawers();
  const site = siteId(client.deploymentType, client.baseUrl);
  const returnFocus = document.activeElement;
  const coversEditor = coverWorklogEditor();

  /** The site's views as stored now (another tab may have changed them). */
  const storedViews = async () => {
    savedSettings = await settingsStore.load();
    const stored = customViewsFor(client);
    if (stored.unsupported) throw new Error('This Jira site\'s custom views were saved by another version of Timesheet for Jira. Update the extension to change them.');
    return stored.views;
  };

  /** Saves the site's views, then shows `showId` (or Active). */
  const store = async (views, showId) => {
    await settingsStore.saveCustomViews(site, views);
    savedSettings = await settingsStore.load();
    selectedViewId = showId;
    localStorage.setItem('jts-working-issues-view', showId);
    updateCustomViews();
  };

  customViewEditor = openCustomViewEditor(customViewEditorRoot, {
    view,
    fields: [
      ...SYSTEM_FIELDS.map((field) => ({ ...field, group: 'Fields' })),
      ...assignmentFieldsFor(client).map((field) => ({ id: field.id, name: field.name, kind: 'user', group: 'Additional Assignment Fields' }))
    ],
    loadCustomFields: () => loadCustomFields(client),
    loadValues: fieldValues,
    validate: (draft) => validateViewDraft(draft, { views: customViewsFor(client).views, editingId: view?.id, epicField: epicFieldFor(client) ?? null }),
    async onSave(valid) {
      const views = await storedViews();
      const { errors } = validateViewDraft({
        name: valid.name,
        conditions: valid.conditions.map((condition) => ({
          field: { ...condition.field, kind: conditionKind(condition) },
          operator: condition.operator,
          values: condition.values
        })),
        orderBy: valid.orderBy
      }, { views, editingId: view?.id, epicField: epicFieldFor(client) ?? null });
      const problem = errors.form ?? errors.name ?? errors.conditions ?? errors.orderBy ??
        errors.byCondition?.flatMap((found) => (found ? Object.values(found) : []))[0];
      if (problem) throw new Error(problem);
      const saved = { id: view?.id ?? crypto.randomUUID(), ...valid };
      await store(view ? views.map((item) => (item.id === view.id ? saved : item)) : [...views, saved], saved.id);
      showToast(view ? `Saved the ${saved.name} view` : `Created the ${saved.name} view`, { success: true });
    },
    onDelete: view && (async () => {
      const views = await storedViews();
      await store(views.filter((item) => item.id !== view.id), ALL_VIEW_ID);
      showToast(`Deleted the ${view.name} view`);
    }),
    onClose: () => {
      customViewEditor = null;
      uncoverWorklogEditor(coversEditor);
      // Back to where the user was, or to the view's tab once the section has been drawn again.
      const target = returnFocus?.isConnected && returnFocus !== document.body
        ? returnFocus
        : daysContainer.querySelector(`#workingIssuesViewTab-${CSS.escape(customViewsOptions()?.selectedId ?? ALL_VIEW_ID)}`);
      target?.focus();
    }
  });
}

// Custom views saved, deleted, or reordered in another tab: show them here too.
platform.watchStorage((changes) => {
  if (!('customViewsBySite' in changes) && !('customViewOrderBySite' in changes)) return;
  settingsStore.load().then((settings) => {
    savedSettings = settings;
    updateCustomViews();
  }, (err) => console.warn('Could not read the custom views:', err));
});

/**
 * Opens the Worklog Queue group editor (src/ui/worklogGroupEditor.js) in the custom view editor's
 * drawer: to create a group (+, null) or rename or delete one (its pencil). Saving or deleting
 * writes the site's groups (settingsStore.saveWorklogGroups()), checked again against what's stored
 * then, so a change made meanwhile in another tab isn't lost. A new group's tab is selected.
 *
 * Deleting a group never deletes its worklogs: once the group is gone they read as On Hold, and
 * they're then filed under On Hold in storage too (timer.releaseGroup()). Nothing goes to Jira.
 * @param {string | null} groupId
 */
function openWorklogGroupEditorFor(groupId) {
  const client = currentClient;
  if (!client) return;
  const group = groupId ? worklogGroupsFor(client).groups.find((item) => item.id === groupId) ?? null : null;
  if (groupId && !group) return;
  closeDrawers();
  pendingActionsMenu.close();
  const site = siteId(client.deploymentType, client.baseUrl);
  const returnFocus = document.activeElement;
  const coversEditor = coverWorklogEditor();

  /** The site's groups as stored now (another tab may have changed them). */
  const storedGroups = async () => {
    savedSettings = await settingsStore.load();
    const stored = worklogGroupsFor(client);
    if (stored.unsupported) throw new Error('This Jira site\'s Worklog Queue groups were saved by another version of Timesheet for Jira. Update the extension to change them.');
    return stored.groups;
  };

  /** Saves the site's groups, then shows `showTab`'s worklogs. */
  const store = async (groups, showTab) => {
    await settingsStore.saveWorklogGroups(site, groups);
    savedSettings = await settingsStore.load();
    if (!selectPendingTab(showTab)) showPendingWorklogs();
  };

  customViewEditor = openWorklogGroupEditor(customViewEditorRoot, {
    group,
    countWorklogs: () => entriesIn(pendingEntries(), group.id, pendingGroups()).length,
    validate: (draft) => validateGroupDraft(draft, { groups: worklogGroupsFor(client).groups, editingId: group?.id }),
    async onSave(valid) {
      const groups = await storedGroups();
      const { errors } = validateGroupDraft(valid, { groups, editingId: group?.id });
      const problem = errors.form ?? errors.name;
      if (problem) throw new Error(problem);
      const saved = { id: group?.id ?? newGroupId(), name: valid.name };
      await store(group ? groups.map((item) => (item.id === group.id ? saved : item)) : [...groups, saved], saved.id);
      showToast(group ? `Renamed the group to ${saved.name}` : `Created the ${saved.name} group`, { success: true });
    },
    onDelete: group && (async () => {
      const groups = await storedGroups();
      await store(groups.filter((item) => item.id !== group.id), RELEASED_CLASSIFICATION);
      let moved = null;
      try {
        moved = await timer.releaseGroup(group.id);
      } catch (err) {
        // They read as On Hold all the same, the group being gone.
        console.warn('Could not file the deleted group\'s worklogs under On Hold:', err);
      }
      showToast(`Deleted the ${group.name} group`, {
        subtitle: moved?.length ? `${moved.length === 1 ? 'Its worklog is' : `Its ${moved.length} worklogs are`} in On Hold now` : ''
      });
    }),
    onClose: () => {
      customViewEditor = null;
      uncoverWorklogEditor(coversEditor);
      // Back to where the user was, or to the selected tab once the queue has been drawn again.
      const target = returnFocus?.isConnected && returnFocus !== document.body
        ? returnFocus
        : daysContainer.querySelector('.pending-tabs [aria-selected="true"]');
      target?.focus();
    }
  });
}

// Worklog Queue groups created, renamed, or deleted in another tab: show them here too. A tab that
// showed a deleted group shows On Hold, where its worklogs are.
platform.watchStorage((changes) => {
  if (!('worklogGroupsBySite' in changes)) return;
  settingsStore.load().then((settings) => {
    savedSettings = settings;
    showPendingWorklogs();
  }, (err) => console.warn('Could not read the Worklog Queue groups:', err));
});

/**
 * Shows a loaded week: totals, the selected-day card, the empty-week banner, and the days.
 *
 * @param {object} aggregated - From loadWeek() or a week updated after an edit
 * @param {string} baseUrl
 */
function showWeek(aggregated, baseUrl) {
  currentAggregatedData = aggregated;

  weeklyTotalDuration.textContent = aggregated.formattedWeekTotal;
  weeklyTotalCount.textContent = `${aggregated.totalWorklogsCount} worklog${aggregated.totalWorklogsCount === 1 ? '' : 's'}`;

  updateSelectedDayMetric(selectedDateKey);
  emptyWeekBanner.classList.toggle('hidden', aggregated.hasAnyWorklogs);
  renderDays(aggregated, baseUrl);
}

// ============================================================================
// Worklog Editing
// ============================================================================

/**
 * Shows a short confirmation message at the bottom of the page.
 * @param {string} message
 * @param {object} [options]
 * @param {boolean} [options.success=false] - Success style: a check icon and a close button
 * @param {string} [options.subtitle] - Success style: a second, muted line under the message
 * @param {number} [options.durationMs=4000] - Time before it's dismissed automatically
 */
function showToast(message, { success = false, subtitle = '', durationMs = 4000 } = {}) {
  clearTimeout(toastTimer);
  appToast.classList.toggle('app-toast--success', success);
  appToast.replaceChildren(...(success
    ? [
      svg('svg', { class: 'app-toast-icon', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
        svg('circle', { cx: '12', cy: '12', r: '10' }),
        svg('polyline', { points: '7.5 12.5 10.5 15.5 16.5 9' })),
      h('span', { class: 'app-toast-text' },
        h('span', { class: 'app-toast-message' }, message),
        // Keeps the two lines apart when read aloud ("Saved ABC-1, 28 Oct…", not "ABC-128 Oct…").
        subtitle && h('span', { class: 'sr-only' }, ', '),
        subtitle && h('span', { class: 'app-toast-subtitle' }, subtitle)),
      h('button', { type: 'button', class: 'app-toast-close', 'aria-label': 'Dismiss notification', title: 'Dismiss' },
        svg('svg', { class: 'icon', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'aria-hidden': 'true' },
          svg('line', { x1: '18', y1: '6', x2: '6', y2: '18' }),
          svg('line', { x1: '6', y1: '6', x2: '18', y2: '18' })))
    ]
    : [message]));
  toastTimer = setTimeout(hideToast, durationMs);
}

/** Removes the toast, after its time or from its close button. */
function hideToast() {
  clearTimeout(toastTimer);
  appToast.replaceChildren();
  appToast.classList.remove('app-toast--success');
}

/**
 * Returns the selected day's card, the place to return focus to.
 * @returns {HTMLElement | null}
 */
function selectedDayFocusTarget() {
  return daysContainer.querySelector('.day-card.is-selected');
}

/**
 * Opens the Log work panel for an issue or, with `issue` null, for an issue the user finds in the
 * panel by its key. Whichever button opened it, the date starts on today and the start time on
 * now; today is selected in the calendar when it's in the displayed week, since the selected day
 * is the day being logged.
 *
 * @param {object} options
 * @param {object | null} options.issue - `issueId`, `issueKey`, `issueSummary`, `issueStatus`
 * @param {() => HTMLElement | null} options.returnFocusTo - Element to focus once the panel closes
 */
function openLogWork({ issue, returnFocusTo }) {
  const client = currentClient;
  if (!client) return;

  const now = new Date();
  const today = getLocalDateKey(now);
  if (currentAggregatedData?.weekDays.some((d) => d.dateKey === today)) {
    selectedDateKey = today;
    updateSelectedDayMetric(today);
  }

  worklogEditor = openWorklogEditor(worklogEditorRoot, {
    timeFormat,
    mode: 'create',
    worklog: issue,
    baseUrl: client.baseUrl,
    initialForm: toNewWorklogForm({ dateKey: today, now }),
    // Shown beside the issue's key once there's an issue and the timer's state is known; choosing an
    // issue never starts a timer.
    timer: logWorkTimerOptions(client),
    searchIssues: (query, options) => client.suggestIssuesByKey(query, options),
    onDateChange: (enteredDateKey) => {
      // Select the entered day in the calendar when it's in the displayed week.
      if (enteredDateKey === selectedDateKey || !currentAggregatedData?.weekDays.some((d) => d.dateKey === enteredDateKey)) return;
      selectedDateKey = enteredDateKey;
      updateSelectedDayMetric(enteredDateKey);
      renderDays(currentAggregatedData, currentBaseUrl);
    },
    // Save: the work goes to the Worklog Queue in this browser, as a stopped timer's would; nothing
    // goes to Jira until it's submitted from there.
    onQueue: async (newWorklog, queuedIssue) => {
      const added = await timer.addPending(timedIssue(queuedIssue, client), {
        startedAt: newWorklog.started.getTime(),
        timeSpentSeconds: newWorklog.timeSpentSeconds,
        comment: newWorklog.comment ?? ''
      });
      savedHighlight.show('pending', added.id);
      showToast(`Saved ${queuedIssue.issueKey} to Worklog Queue`, { success: true, subtitle: 'Kept in this browser until you submit it' });
    },
    onSave: async (newWorklog, loggedIssue) => {
      const created = await logWork(client, loggedIssue, newWorklog, currentAggregatedData?.user);
      const startedOn = new Date(created.started);
      const createdDateKey = getLocalDateKey(startedOn);

      // Add it to the displayed week (no reload) and show its day; another week loads it from Jira.
      if (currentAggregatedData?.sourceWorklogs && currentAggregatedData.weekDays.some((d) => d.dateKey === createdDateKey)) {
        selectedDateKey = createdDateKey;
        savedHighlight.show('worklog', created.id);
        showWeek(replaceWorklogInWeek(currentAggregatedData, created), currentBaseUrl);
      }
      refreshActiveIssues();
      loadWorklogHistory({ force: true });
      // The issue key and the worklog's own (logged) date, as Jira stored them.
      showToast(`Saved ${loggedIssue.issueKey}`, { success: true, subtitle: formatWorklogDate(startedOn), durationMs: 5000 });
    },
    onClose: () => {
      worklogEditor = null;
      if (currentAggregatedData) renderDays(currentAggregatedData, currentBaseUrl);
      (returnFocusTo() || selectedDayFocusTarget())?.focus();
    }
  });

  renderDays(currentAggregatedData, currentBaseUrl);
}

/**
 * Opens the Log work panel for the issue of a worklog in the displayed week (the card's
 * + button). The issue comes from the week already loaded, so opening makes no Jira requests.
 * The date defaults to today and the start time to now (openLogWork()).
 * @param {string} worklogId - A worklog on the issue to log work against
 */
function startLogWork(worklogId) {
  closeDrawers();
  if (worklogEditor && !worklogEditor.requestClose()) return;

  const source = currentAggregatedData?.sourceWorklogs?.find((wl) => String(wl.id) === worklogId);
  if (!source) return;

  openLogWork({
    issue: {
      issueId: source.issueId,
      issueKey: source.issueKey,
      issueSummary: source.issueSummary,
      issueStatus: source.issueStatus
    },
    // Back to the + button it was opened from
    returnFocusTo: () => daysContainer.querySelector(`.worklog-log-btn[data-worklog-id="${CSS.escape(worklogId)}"]`)
  });
}

/**
 * Opens the Log work panel for an issue in My Work or the Weekly Summary (the row's + button).
 * Like a worklog card's + button, the date defaults to today and the start time to now.
 * @param {{ issueId: string, issueKey: string, issueSummary: string, issueStatus?: object | null }} issue
 * @param {string} [buttonClass] - The + button's class, which gets focus back once the panel closes
 */
function startLogWorkOnIssue(issue, buttonClass = 'working-issue-log-btn') {
  closeDrawers();
  if (worklogEditor && !worklogEditor.requestClose()) return;

  openLogWork({
    issue: {
      issueId: issue.issueId,
      issueKey: issue.issueKey,
      issueSummary: issue.issueSummary,
      issueStatus: issue.issueStatus
    },
    // Back to the + button it was opened from
    returnFocusTo: () => daysContainer.querySelector(`.${buttonClass}[data-issue-key="${CSS.escape(issue.issueKey)}"]`)
  });
}

/**
 * Opens the Log work panel from the + button in the selected day's panel. Like the other + buttons,
 * the date starts on today and the start time on now; the user finds the issue in the panel by
 * its key.
 * @param {string} dateKey - The selected day the button was on (YYYY-MM-DD)
 */
function startLogWorkOnDay(dateKey) {
  closeDrawers();
  if (worklogEditor && !worklogEditor.requestClose()) return;
  if (!currentAggregatedData?.weekDays.some((d) => d.dateKey === dateKey)) return;

  openLogWork({
    issue: null,
    // Back to the + button, on whichever day is selected once the panel closes
    returnFocusTo: () => daysContainer.querySelector('.day-add-btn')
  });
}

/**
 * Deletes a worklog in Jira, then removes it from the displayed week and recalculates the
 * totals. The week changes only after Jira confirms; a failed request rejects with a
 * user-facing Error and leaves the week as it was.
 * @param {object} client
 * @param {object} worklog - Source worklog
 */
async function deleteWorklogAndRefresh(client, worklog) {
  await deleteWorklog(client, worklog);
  if (currentAggregatedData?.sourceWorklogs) {
    showWeek(removeWorklogFromWeek(currentAggregatedData, String(worklog.id)), currentBaseUrl);
  }
  refreshActiveIssues();
  loadWorklogHistory({ force: true });
  showToast('Worklog deleted.');
}

/**
 * Asks to confirm deleting a worklog in the displayed week (the card's trash button).
 * An open editor is closed first, asking about unsaved changes as usual.
 * @param {string} worklogId
 */
function confirmDeleteWorklog(worklogId) {
  closeDrawers();
  if (isDeleteDialogOpen) return;
  if (worklogEditor && !worklogEditor.requestClose()) return;

  const worklog = currentAggregatedData?.sourceWorklogs?.find((wl) => String(wl.id) === worklogId);
  const client = currentClient;
  if (!worklog || !client) return;

  isDeleteDialogOpen = true;
  openDeleteWorklogDialog(deleteWorklogDialog, {
    worklog,
    details: describeWorklogForDeletion(worklog, timeFormat),
    onDelete: () => deleteWorklogAndRefresh(client, worklog),
    onClose: (reason) => {
      isDeleteDialogOpen = false;
      // Back to the trash button, or the selected day once the worklog is gone.
      ((reason === 'cancelled' && daysContainer.querySelector(`.worklog-delete-btn[data-worklog-id="${CSS.escape(worklogId)}"]`)) ||
        selectedDayFocusTarget())?.focus();
    }
  });
}

/**
 * Opens the Edit Worklog panel for a worklog in the displayed week. If another worklog
 * is open with unsaved changes, the user is asked to discard them first.
 * @param {string} worklogId
 */
function openEditor(worklogId) {
  closeDrawers();
  if (worklogEditor) {
    if (worklogEditor.worklogId === worklogId) {
      worklogEditor.focus();
      return;
    }
    if (!worklogEditor.requestClose()) return;
  }

  const worklog = currentAggregatedData?.sourceWorklogs?.find((wl) => String(wl.id) === worklogId);
  const client = currentClient;
  if (!worklog || !client) return;

  worklogEditor = openWorklogEditor(worklogEditorRoot, {
    timeFormat,
    worklog,
    baseUrl: client.baseUrl,
    onSave: async (changes) => {
      const updated = await saveWorklogChanges(client, worklog, changes);
      // The user may have moved to another week meanwhile; that week reloads from Jira anyway.
      if (currentAggregatedData?.sourceWorklogs?.some((wl) => String(wl.id) === worklogId)) {
        savedHighlight.show('worklog', updated.id ?? worklogId);
        showWeek(replaceWorklogInWeek(currentAggregatedData, updated), currentBaseUrl);
      }
      refreshActiveIssues();
      loadWorklogHistory({ force: true });
      const movedTo = new Date(updated.started);
      const stillInWeek = currentAggregatedData.weekDays.some((d) => d.dateKey === getLocalDateKey(movedTo));
      showToast(stillInWeek ? 'Worklog updated.' : `Worklog updated and moved to ${movedTo.toLocaleDateString()}.`);
    },
    onDelete: () => deleteWorklogAndRefresh(client, worklog),
    onClose: () => {
      worklogEditor = null;
      if (currentAggregatedData) renderDays(currentAggregatedData, currentBaseUrl);
      // Return focus to the edited worklog's button, or the selected day if it moved or was deleted.
      (daysContainer.querySelector(`.worklog-edit-btn[data-worklog-id="${CSS.escape(worklogId)}"]`) ||
        selectedDayFocusTarget())?.focus();
    }
  });

  renderDays(currentAggregatedData, currentBaseUrl);
}

// ============================================================================
// Jira Site Access
// ============================================================================

/**
 * Returns the host of a Jira instance URL, for messages.
 * @param {string} baseUrl
 * @returns {string}
 */
function getSiteHost(baseUrl) {
  try {
    return new URL(baseUrl).host;
  } catch {
    return baseUrl;
  }
}

/**
 * Asks the browser for access to the Jira site of an instance URL (just that site, not
 * every HTTPS site; see `optional_host_permissions` in manifest.json). Call it synchronously
 * from a click or submit handler, before any `await`, or the browser won't show its prompt.
 * Resolves to true when access is granted; when it already was, the browser doesn't ask again.
 *
 * @param {string} baseUrl - Validated Jira instance URL
 * @returns {Promise<boolean>}
 */
function requestSiteAccess(baseUrl) {
  return platform.hostAccess.request(JiraUrlValidator.validate(baseUrl).originPattern);
}

/**
 * Message shown when the user hasn't allowed access to the Jira site.
 * @param {string} baseUrl
 * @returns {string}
 */
function siteAccessDeniedMessage(baseUrl) {
  return `Timesheet for Jira needs your permission to connect to ${getSiteHost(baseUrl)}. ` +
    'Try again and choose Allow when your browser asks.';
}

/**
 * Revokes access to Jira sites that are no longer in the saved settings, keeping every saved
 * connection's site, so switching connections doesn't ask again.
 * @param {string[]} baseUrls
 */
async function removeUnusedSiteAccess(baseUrls) {
  const keep = baseUrls
    .map((url) => JiraUrlValidator.validate(url))
    .filter((check) => check.isValid)
    .map((check) => check.originPattern);
  try {
    await platform.hostAccess.removeExcept(keep);
  } catch (err) {
    console.warn('Could not remove access to unused Jira sites:', err);
  }
}

/**
 * Shows the weekly view's prompt to allow access to the configured Jira site.
 * @param {string} baseUrl
 */
function showSiteAccessNeeded(baseUrl) {
  siteAccessMessage.textContent = `Timesheet for Jira needs your permission to connect to ${getSiteHost(baseUrl)}. ` +
    'It reads and changes only your worklogs on that site, and gets no access to other sites.';
  siteAccessAlert.classList.remove('hidden');
  worklogErrorAlert.classList.add('hidden');
  emptyWeekBanner.classList.add('hidden');

  const emptyAggregated = buildEmptyWeek(currentWeekStart);
  currentAggregatedData = emptyAggregated;
  renderDays(emptyAggregated);
}

/**
 * The week shown, in the navigation bar: its dates, then its ISO 8601 week number, on one line
 * ("Nov 23 – 29, 2026 · Week 48"). A week starting on Sunday takes its Monday's number
 * (getIsoWeekOfWeek()), as the Weekly Summary does, so the number is ISO 8601's whatever day weeks
 * start on, also around New Year ("Dec 28, 2026 – Jan 3, 2027 · Week 53").
 */
function showWeekHeading() {
  const { monday, sunday } = getWeekRange(currentWeekStart);
  weekDateRangeText.textContent = formatWeekRange(monday, sunday);
  weekNumberText.replaceChildren(
    h('span', { class: 'week-number-separator', 'aria-hidden': 'true' }, '\u00b7'),
    ` Week ${getIsoWeekOfWeek(currentWeekStart).week}`);
}

// A week asked for with `afterBusy` while another was loading: loaded as soon as that one is done.
let isReloadAfterBusy = false;

/**
 * Fetches worklogs from Jira for the current week and updates all views.
 *
 * @param {object} [options]
 * @param {boolean} [options.force=false] - Also reload My Work when the week is already shown (Sync, Retry, new settings)
 * @param {boolean} [options.afterBusy=false] - While another week is loading, load this one once it's
 *   done, instead of not at all (the first day of the week changed while it loaded)
 */
async function loadAndRenderWorklogs(options = {}) {
  if (isBusyFetching) {
    if (options.afterBusy) isReloadAfterBusy = true;
    return;
  }

  let { monday, sunday } = getWeekRange(currentWeekStart);

  // Update date range heading immediately
  showWeekHeading();

  let settings;
  try {
    settings = await settingsStore.load();
    // The page's saved settings follow what's stored, as this load reads it, so the later loads of My
    // Work (Retry, custom views) ask for the same issues as the list this one shows.
    savedSettings = settings;
    // The first day of the week may have changed since (in another tab): the week follows it.
    if (applyFirstDayOfWeek(settings.firstDayOfWeek)) {
      ({ monday, sunday } = getWeekRange(currentWeekStart));
      showWeekHeading();
    }
  } catch (err) {
    console.error('Storage access error:', err);
    settings = normalizeSettings({});
  }

  siteAccessAlert.classList.add('hidden');

  if (!isConfigured(settings)) {
    workingIssues.clear();
    worklogHistory.clear();
    unconfiguredAlert.classList.remove('hidden');
    worklogErrorAlert.classList.add('hidden');
    emptyWeekBanner.classList.add('hidden');

    // Render empty week with 0h 00m totals
    const emptyAggregated = buildEmptyWeek(monday);
    currentAggregatedData = emptyAggregated;

    weeklyTotalDuration.textContent = '0h 00m';
    weeklyTotalCount.textContent = '0 worklogs';
    updateSelectedDayMetric(selectedDateKey);
    renderDays(emptyAggregated);

    // Update instance card: a saved connection without its credentials yet is still named.
    const active = activeConnection(connections);
    userName.textContent = 'Not configured';
    userInstanceHost.textContent = active ? `${connectionHost(active)}: add its credentials in Settings` : 'Please configure Jira in Settings';
    userAvatar.textContent = '?';
    deploymentBadge.textContent = active ? editionLabel(active.deploymentType) : 'Unset';
    deploymentBadge.className = active ? `stat-badge ${active.deploymentType === 'cloud' ? 'badge-cloud' : 'badge-server'}` : 'stat-badge';
    return;
  }

  // Hide unconfigured alert
  unconfiguredAlert.classList.add('hidden');

  const { client, error } = createJiraClient({
    baseUrl: settings.jiraBaseUrl,
    deploymentType: settings.deploymentType,
    email: settings.email,
    token: settings.token
  });
  if (!client) {
    workingIssues.clear();
    worklogHistory.clear();
    showWorklogError('Invalid Jira Configuration', error);
    return;
  }

  currentClient = client;
  currentBaseUrl = client.baseUrl;

  // Update instance card header immediately with domain
  userInstanceHost.textContent = getSiteHost(client.baseUrl);

  deploymentBadge.textContent = settings.deploymentType === 'cloud' ? 'Cloud' : 'Data Center';
  deploymentBadge.className = `stat-badge ${settings.deploymentType === 'cloud' ? 'badge-cloud' : 'badge-server'}`;

  setWorklogBusy(true);
  worklogErrorAlert.classList.add('hidden');
  emptyWeekBanner.classList.add('hidden');

  try {
    // Without access to the Jira site every request fails, so ask for it instead. Access is
    // missing if it was never granted for this site, or the user removed it in the browser.
    if (!(await platform.hostAccess.has(JiraUrlValidator.validate(client.baseUrl).originPattern))) {
      workingIssues.clear();
      worklogHistory.clear();
      showSiteAccessNeeded(client.baseUrl);
      return;
    }

    // Sync searches the custom views again too, as they're shown.
    if (options.force) viewSearch.clear();
    // Not awaited: the worklogs don't wait for the issues, nor fail with them.
    workingIssues.refresh(client, {
      force: Boolean(options.force),
      assignmentFields: assignmentFieldsFor(client, settings),
      includeRecentlyLogged: settings.showRecentlyLoggedIssues
    });
    checkViewFields(client, settings);
    // Timesheet History too, when it shows: on Sync, it asks Jira again.
    loadWorklogHistory({ force: Boolean(options.force) });

    const aggregated = await loadWeek(client, { monday, sunday });

    // Populate user metadata from response
    // Not the card's any more when another connection was switched to while this week loaded.
    const loadedSite = connectionSite({ deploymentType: settings.deploymentType, baseUrl: settings.jiraBaseUrl });
    if (aggregated.user) rememberAccountName(loadedSite, aggregated.user.displayName);
    if (aggregated.user && (!shownConnectionSite || loadedSite === shownConnectionSite)) {
      userName.textContent = aggregated.user.displayName || 'Authenticated User';
      const initial = (aggregated.user.displayName || 'U').charAt(0).toUpperCase();
      userAvatar.textContent = initial;
    }

    showWeek(aggregated, client.baseUrl);
  } catch (err) {
    console.error('Failed to load Jira worklogs:', err);
    showWorklogError('Error Fetching Worklogs', err.message || 'Unable to connect to Jira REST API.');
  } finally {
    setWorklogBusy(false);
    if (isReloadAfterBusy) {
      isReloadAfterBusy = false;
      loadAndRenderWorklogs();
    }
  }
}

/**
 * Shows an error banner on the weekly view.
 * @param {string} title
 * @param {string} message
 */
function showWorklogError(title, message) {
  siteAccessAlert.classList.add('hidden');
  worklogErrorTitle.textContent = title;
  worklogErrorMessage.textContent = message;
  worklogErrorAlert.classList.remove('hidden');
  emptyWeekBanner.classList.add('hidden');

  // Render empty 7 days so layout stays consistent
  const emptyAggregated = buildEmptyWeek(currentWeekStart);
  currentAggregatedData = emptyAggregated;
  renderDays(emptyAggregated);
}

/**
 * Sets loading spinners and disabled state on navigation controls.
 * @param {boolean} isBusy
 */
function setWorklogBusy(isBusy) {
  isBusyFetching = isBusy;
  prevWeekBtn.disabled = isBusy;
  thisWeekBtn.disabled = isBusy;
  nextWeekBtn.disabled = isBusy;
  weekPickerBtn.disabled = isBusy;
  // The banner still expands and collapses; its holidays wait to go to their week.
  upcomingHolidaysBanner.classList.toggle('is-busy', isBusy);
  if (isBusy) weekPicker.close();
  refreshWorklogsBtn.disabled = isBusy;

  if (isBusy) {
    refreshWorklogsBtn.classList.add('spinning');
  } else {
    refreshWorklogsBtn.classList.remove('spinning');
  }
}

// ============================================================================
// Settings Page Controller (Preserved and Enhanced)
// ============================================================================

/**
 * Clears all inline validation errors.
 */
function clearErrors() {
  [urlError, emailError, tokenError].forEach((el) => {
    el.textContent = '';
    el.classList.remove('visible');
  });
  [jiraBaseUrlInput, jiraEmailInput, jiraTokenInput].forEach((el) => {
    el.classList.remove('is-invalid');
  });
}

/**
 * Shows an inline field error.
 * @param {HTMLInputElement} inputEl
 * @param {HTMLElement} errorEl
 * @param {string} message
 */
function showFieldError(inputEl, errorEl, message) {
  inputEl.classList.add('is-invalid');
  errorEl.textContent = message;
  errorEl.classList.add('visible');
}

/**
 * Updates UI layout when deployment type changes (Cloud vs Data Center / Server).
 * @param {'cloud' | 'server'} type
 */
function setDeploymentType(type) {
  clearErrors();
  jiraBaseUrlInput.placeholder = JiraUrlValidator.EXAMPLE_URLS[type];
  if (type === 'cloud') {
    radioCloud.checked = true;
    cloudEmailGroup.classList.remove('hidden');
    tokenLabel.replaceChildren('Atlassian API Token ', h('span', { class: 'required' }, '*'));
    jiraTokenInput.placeholder = 'Enter your Atlassian API token';
    cloudTokenHelp.classList.remove('hidden');
    serverTokenHelp.classList.add('hidden');
  } else {
    radioServer.checked = true;
    cloudEmailGroup.classList.add('hidden');
    tokenLabel.replaceChildren('Personal Access Token (PAT) ', h('span', { class: 'required' }, '*'));
    jiraTokenInput.placeholder = 'Enter your Personal Access Token (PAT)';
    cloudTokenHelp.classList.add('hidden');
    serverTokenHelp.classList.remove('hidden');
  }
}

/**
 * Switches deployment type from the radio controls, swapping the instance URL
 * and token fields to the values remembered for the newly selected edition.
 * @param {'cloud' | 'server'} type
 */
function switchDeploymentType(type) {
  const { baseUrl, token } = switchDraftEdition(settingsDraft, type, {
    baseUrl: jiraBaseUrlInput.value.trim(),
    token: jiraTokenInput.value.trim()
  });
  setDeploymentType(type);
  jiraBaseUrlInput.value = baseUrl;
  jiraTokenInput.value = token;
  updateOpenInstanceBtn();
  invalidateConnectionStatus();
  // An edition without its URL or token yet shows the fields to fill in.
  if (!baseUrl || !token) connectionSection.setExpanded(true);
}

/**
 * Returns the entered Jira instance URL if it is valid and uses HTTPS, otherwise null.
 * @returns {string | null}
 */
function getOpenableInstanceUrl() {
  const check = JiraUrlValidator.validate(jiraBaseUrlInput.value);
  if (!check.isValid) return null;

  try {
    const parsed = new URL(check.sanitizedUrl);
    return parsed.protocol === 'https:' ? parsed.href : null;
  } catch {
    return null;
  }
}

/**
 * Enables the "open instance" action only while the URL field holds a valid HTTPS URL.
 */
function updateOpenInstanceBtn() {
  openInstanceBtn.disabled = getOpenableInstanceUrl() === null;
}

/**
 * Discards the previous connection test result after a connection-relevant setting
 * changes, returning the status area to its neutral (hidden) state.
 */
function invalidateConnectionStatus() {
  connectionTestId++;
  hasUntestedChanges = true;
  hideConnectionStatus();
}

/** Hides and empties the connection status card. The saved test result is kept. */
function hideConnectionStatus() {
  shownStatus = null;
  statusArea.className = 'status-container hidden';
  statusArea.replaceChildren();
}

/**
 * Validates current form fields.
 * @returns {{
 *   isValid: boolean,
 *   values: {
 *     baseUrl: string,
 *     deploymentType: 'cloud' | 'server',
 *     email: string,
 *     token: string
 *   } | null
 * }}
 */
function validateForm() {
  clearErrors();
  let isValid = true;

  const deploymentType = radioCloud.checked ? 'cloud' : 'server';
  const rawUrl = jiraBaseUrlInput.value.trim();
  const email = jiraEmailInput.value.trim();
  const token = jiraTokenInput.value.trim();

  // 1. URL Validation
  const urlCheck = JiraUrlValidator.validate(rawUrl, { deploymentType });
  if (!urlCheck.isValid) {
    showFieldError(jiraBaseUrlInput, urlError, urlCheck.error || 'Invalid URL.');
    isValid = false;
  }

  // 2. Cloud Email Validation
  if (deploymentType === 'cloud') {
    if (!email) {
      showFieldError(jiraEmailInput, emailError, 'Account email is required for Jira Cloud.');
      isValid = false;
    } else if (!EMAIL_REGEX.test(email)) {
      showFieldError(jiraEmailInput, emailError, 'Please enter a valid email address.');
      isValid = false;
    }
  }

  // 3. Token Validation
  if (!token) {
    const errorMsg = deploymentType === 'cloud'
      ? 'Atlassian API Token is required.'
      : 'Personal Access Token (PAT) is required.';
    showFieldError(jiraTokenInput, tokenError, errorMsg);
    isValid = false;
  }

  if (!isValid) {
    // The errors are in the Jira Connection section: show them.
    connectionSection.setExpanded(true);
    return { isValid: false, values: null };
  }

  return {
    isValid: true,
    values: {
      baseUrl: urlCheck.sanitizedUrl,
      deploymentType,
      // Kept for both editions so saving Data Center / Server doesn't erase the Cloud email.
      email,
      token
    }
  };
}

/**
 * Displays status feedback in the settings status area.
 * @param {'loading' | 'success' | 'error' | 'info'} type
 * @param {object} payload
 */
function renderStatus(type, payload = {}) {
  shownStatus = { type, payload };
  statusArea.className = `status-container ${STATUS_CLASSES[type] || 'status-info'}`;
  statusArea.replaceChildren(...renderConnectionStatus(type, { ...payload, timeFormat }));
}

/**
 * Handles "Test Connection" button click.
 */
async function onTestConnection() {
  const formValidation = validateForm();
  if (!formValidation.isValid || !formValidation.values) {
    return;
  }

  // Before any await, so the browser still treats it as part of the click.
  const siteAccess = requestSiteAccess(formValidation.values.baseUrl);
  const testId = ++connectionTestId;

  renderStatus('loading');
  setBusy(true);

  try {
    if (!(await siteAccess)) {
      if (testId !== connectionTestId) return;
      renderStatus('error', { error: siteAccessDeniedMessage(formValidation.values.baseUrl) });
      return;
    }

    const { client } = createJiraClient(formValidation.values);
    const result = await client.testConnection();
    // Settings changed while the test was running: the result no longer applies.
    if (testId !== connectionTestId) return;

    if (result.success) {
      hasUntestedChanges = false;
      renderStatus('success', result);

      if (!connections.connections.length || editingConnectionId === connections.activeId) settingsStore.saveTestResult(result);
    } else {
      renderStatus('error', result);
    }
  } catch (err) {
    if (testId !== connectionTestId) return;
    renderStatus('error', {
      error: `Unexpected error: ${err.message || 'Unknown failure'}`
    });
  } finally {
    setBusy(false);
  }
}

/**
 * Handles "Save Settings" form submission.
 * @param {Event} event
 */
async function onSaveSettings(event) {
  event.preventDefault();
  // Not while a save or connection test is running (Enter in a field submits too), nor while the
  // list shows: Enter in another section's field saves no connection (those sections save themselves).
  if (saveSettingsBtn.disabled || connectionForm.classList.contains('hidden')) return;

  const formValidation = validateForm();
  // Public Holidays can't be turned on without a country; then nothing is saved.
  const holidaysValidation = publicHolidaysSettings.validate();
  if (!formValidation.isValid || !formValidation.values || !holidaysValidation.isValid) {
    return;
  }

  const { baseUrl, deploymentType, email, token } = formValidation.values;
  const publicHolidaysValues = holidaysValidation.value;
  // Public Holidays show the connection in use's: saved for it, even when this save makes another
  // connection the one in use.
  const publicHolidaysSite = connectionSiteShown();

  // Before any await, so the browser still treats it as part of the submit. Settings are
  // saved even if access is refused; the weekly view then offers to allow it.
  const siteAccess = requestSiteAccess(baseUrl).catch((err) => {
    console.warn('Jira site access request failed:', err);
    return false;
  });

  jiraBaseUrlInput.value = baseUrl;
  setBusy(true);

  try {
    const hasSiteAccess = await siteAccess;

    // The connection the form edits, or a new one, which becomes the one in use (a fresh install's
    // first save creates its first connection, in place). Public Holidays are global.
    const saved = await connectionsStore.save({ deploymentType, baseUrl, email, token }, { id: editingConnectionId });
    connections = saved.registry;
    editingConnectionId = saved.connection.id;
    // A connection now in use loads its workspace (and this tab's own storage change then finds it shown).
    const switched = applyActiveConnection();
    await settingsStore.savePublicHolidays(publicHolidaysValues, publicHolidaysSite);

    // Don't show the previous "Connection Successful" on next load for settings
    // that were changed and saved without being tested.
    if (hasUntestedChanges && saved.activated) {
      await settingsStore.clearTestResult();
    }

    // The saved settings are now the active configuration, and what the form shows when it
    // next opens.
    savedSettings = await settingsStore.load();
    // Turning the feature on loads the current year's holidays now; turning it off hides them.
    showPrimaryCountry();
    publicHolidays.configure(savedSettings.publicHolidays);

    // Access stays for every saved connection's site, so switching never asks again.
    await removeUnusedSiteAccess(connections.connections.map((connection) => connection.baseUrl));

    // Saved: the drawer stays open, Jira Connection back on the list of saved connections, focus on
    // the saved one's Edit button, and a toast confirms it. Without site access, the timesheet
    // offers Allow Access.
    connectionSection.setConfigured(shouldCollapseConnection(savedSettings));
    closeConnectionForm();
    showToast('Settings saved', {
      success: true,
      subtitle: hasSiteAccess ? '' : `Allow access to ${getSiteHost(baseUrl)} to load your worklogs`,
      durationMs: 5000
    });

    // Refresh worklog view with updated settings (applyActiveConnection() did, for a connection
    // that's now the one in use)
    if (!switched) loadAndRenderWorklogs({ force: true });
  } catch (err) {
    // The drawer stays open with the form as entered, and Jira Connection expanded to show the
    // error, so saving can be retried.
    connectionSection.setExpanded(true);
    renderStatus('error', {
      title: 'Settings Not Saved',
      error: `Your settings could not be saved: ${err.message || 'Storage error'}. Your entries are kept; try again.`
    });
  } finally {
    setBusy(false);
  }
}

/**
 * Toggles disabled states and spinners during settings async actions.
 * @param {boolean} isBusy
 */
function setBusy(isBusy) {
  testConnectionBtn.disabled = isBusy;
  saveSettingsBtn.disabled = isBusy;
  cancelConnectionBtn.disabled = isBusy;
  if (isBusy) {
    testSpinner.classList.remove('hidden');
  } else {
    testSpinner.classList.add('hidden');
  }
}

/**
 * Fills the Connection Settings form from saved settings, discarding any unsaved changes: the
 * active connection (fillConnectionForm()), and the global preferences.
 * @param {ReturnType<typeof normalizeSettings>} settings
 */
function fillSettingsForm(settings) {
  fillConnectionForm(connections.activeId, settings);
  publicHolidaysSettings.fill(settings.publicHolidays);
  calendarPreferences.fill({ firstDayOfWeek: settings.firstDayOfWeek, timeFormat: settings.timeFormat });
  workingHoursSettings.fill(settings.workingHours);
  applyStatusColors(document.documentElement, settings.workingHours.colors);
  showPrimaryCountry(settings);
}

/**
 * Fills the Jira Connection fields with a saved connection, or empty ones for a new connection
 * (`id` null), discarding any unsaved changes: the edition, its instance URL and token, and the
 * email. Before any connection is saved, they show the saved settings, as they always have. The
 * connection status starts hidden (the saved test result isn't shown), and a connection test still
 * running is ignored when it finishes. Jira Connection then shows the list of saved connections,
 * or, with `open`, the form.
 * @param {string | null} id
 * @param {ReturnType<typeof normalizeSettings> | null} [settings=savedSettings]
 * @param {{ open?: boolean }} [options]
 */
function fillConnectionForm(id, settings = savedSettings, { open = false } = {}) {
  const connection = connections.connections.find((item) => item.id === id) ?? null;
  editingConnectionId = connection?.id ?? null;
  confirmingRemovalId = null;
  const only = (type, value) => ({ cloud: type === 'cloud' ? value : '', server: type === 'server' ? value : '' });
  settingsDraft = createSettingsDraft(connection
    ? { deploymentType: connection.deploymentType, email: connection.email || settings?.email || '',
      baseUrlsByType: only(connection.deploymentType, connection.baseUrl), tokensByType: only(connection.deploymentType, connection.token) }
    : connections.connections.length
      ? { deploymentType: 'cloud', email: settings?.email || '', baseUrlsByType: only('cloud', ''), tokensByType: only('cloud', '') }
      : (settings ?? normalizeSettings({})));
  const { deploymentType } = settingsDraft;

  setDeploymentType(deploymentType);
  jiraBaseUrlInput.value = settingsDraft.baseUrlsByType[deploymentType];
  updateOpenInstanceBtn();
  jiraEmailInput.value = settingsDraft.email;
  jiraTokenInput.value = settingsDraft.tokensByType[deploymentType];
  isConnectionFormOpen = open;
  showConnectionList();

  // The connection status starts hidden: a test result shows only during the visit that ran it.
  invalidateConnectionStatus();
  hasUntestedChanges = false;
}

/**
 * Shows Jira Connection's list of saved connections (src/ui/connectionList.js), with how many
 * worklogs each one's Worklog Queue holds, or, while one is being edited or added, the form in its
 * place, its title naming the connection. Before any connection is saved, the form shows alone,
 * with nothing to cancel back to.
 */
function showConnectionList() {
  const hasConnections = connections.connections.length > 0;
  const showsForm = !hasConnections || isConnectionFormOpen;
  connectionList.classList.toggle('hidden', showsForm);
  connectionForm.classList.toggle('hidden', !showsForm);
  connectionFormTitle.classList.toggle('hidden', !hasConnections);
  cancelConnectionBtn.classList.toggle('hidden', !hasConnections);
  const editing = connections.connections.find((item) => item.id === editingConnectionId);
  connectionFormTitle.textContent = editing ? `Editing ${connectionName(editing)}` : 'New connection';
  if (showsForm) {
    connectionList.replaceChildren();
    return;
  }
  const focusedAction = document.activeElement?.closest?.('#connectionList [data-action]');
  const focus = focusedAction && { action: focusedAction.dataset.action, id: focusedAction.dataset.connectionId };
  connectionList.replaceChildren(...renderConnectionList({
    registry: connections,
    editingId: null,
    confirmingRemovalId,
    pendingCounts: pendingCountsBySite(timer.getState().tracking)
  }));
  if (focus) {
    const selector = `[data-action="${focus.action}"]${focus.id ? `[data-connection-id="${CSS.escape(focus.id)}"]` : ''}`;
    (connectionList.querySelector(selector) ?? connectionList.querySelector('.connection-add-btn'))?.focus();
  }
}

/**
 * Closes the form, discarding what wasn't saved, back to the list of saved connections, focus on
 * the Edit button of the connection it edited (Add connection, for a new one).
 */
function closeConnectionForm() {
  const editedId = editingConnectionId;
  fillConnectionForm(connections.activeId);
  const edit = editedId && connectionList.querySelector(`[data-action="edit"][data-connection-id="${CSS.escape(editedId)}"]`);
  (edit ?? connectionList.querySelector('.connection-add-btn'))?.focus();
}

/**
 * Makes another saved connection the active one, from the Jira Account card's menu or the
 * Settings list. An open worklog panel belongs to the connection in use, so it closes first (asking
 * about unsaved changes; kept, nothing switches). The running timer and every queued worklog keep
 * their own connection.
 * @param {string} id
 */
async function switchConnection(id) {
  if (!id || id === connections.activeId) return;
  if (worklogEditor && !worklogEditor.requestClose()) return;
  try {
    connections = await connectionsStore.activate(id);
  } catch (err) {
    showToast(err.message || "Couldn't switch the Jira connection.", { durationMs: 8000 });
    return;
  }
  // This tab's own storage change may have shown it already: the toast says so either way.
  applyActiveConnection();
  const active = activeConnection(connections);
  if (active) showToast(`Switched to ${connectionHost(active)}`, { success: true, subtitle: `Jira ${editionLabel(active.deploymentType)}` });
}

/**
 * Removes a saved connection, after a second click on its Remove button. Refused (with a toast)
 * for the connection in use, and while its Worklog Queue has worklogs or its timer runs.
 * @param {string} id
 */
async function removeConnection(id) {
  if (confirmingRemovalId !== id) {
    confirmingRemovalId = id;
    showConnectionList();
    return;
  }
  confirmingRemovalId = null;
  const connection = connections.connections.find((item) => item.id === id);
  try {
    connections = await connectionsStore.remove(id);
  } catch (err) {
    showConnectionList();
    showToast(err.message || "Couldn't remove the connection.", { durationMs: 8000 });
    return;
  }
  if (editingConnectionId === id) fillConnectionForm(connections.activeId);
  else showConnectionList();
  connectionMenu.sync();
  if (connection) showToast(`Removed the connection to ${connectionHost(connection)}`, { success: true });
}

/**
 * The Jira site of the connection the page shows, whose settings Settings shows and saves; null
 * before a connection is saved (the settings then are for every connection).
 * @returns {string | null}
 */
function connectionSiteShown() {
  return shownConnectionSite || null;
}

/**
 * Shows a connection's own settings, as loaded, once it's the one in use: Settings' Public
 * Holidays, Working Hours & Targets, and Additional Assignment Fields (and their summaries), and
 * what they decide on the page (the holidays, targets, overtime, and status colors). Calendar
 * Preferences are every connection's, so they stay as they are.
 * @param {ReturnType<typeof normalizeSettings>} settings
 */
function showConnectionSettings(settings) {
  publicHolidaysSettings.fill(settings.publicHolidays);
  workingHoursSettings.fill(settings.workingHours);
  applyStatusColors(document.documentElement, settings.workingHours.colors);
  showPrimaryCountry(settings);
  showAssignmentFieldsSettings();
  publicHolidays.configure(settings.publicHolidays);
  showTargets();
  showUpcomingHolidays();
}

/**
 * Shows a newly active connection on the Jira Account card at once: its host and edition, and its
 * account as last seen (the card's usual account details follow when its week loads).
 * @param {object | null} connection
 */
function showConnectionOnCard(connection) {
  if (!connection) return;
  const name = readAccountNames()[connectionSite(connection)];
  userName.textContent = accountName(connection);
  userAvatar.textContent = name ? name.charAt(0).toUpperCase() : '?';
  userInstanceHost.textContent = connectionHost(connection);
  deploymentBadge.textContent = editionLabel(connection.deploymentType);
  deploymentBadge.className = `stat-badge ${connection.deploymentType === 'cloud' ? 'badge-cloud' : 'badge-server'}`;
}

/**
 * Shows the active connection's workspace: its Jira site, settings, and Worklog Queue, once it's
 * another than the one shown (switched here, in another tab, or by saving). What belonged to the
 * previous one closes: its queue's selection and menu, the custom view editor, and a worklog panel
 * (asking about unsaved changes).
 * @returns {boolean} True when it loads the newly active connection's week
 */
function applyActiveConnection() {
  connectionMenu.sync();
  if (settingsDrawerState) showConnectionList();
  const active = activeConnection(connections);
  const site = active ? connectionSite(active) : null;
  if (site === shownConnectionSite) return false;
  const isFirst = shownConnectionSite === undefined;
  if (shownConnectionSite) pendingTabsBySite.set(shownConnectionSite, pendingSelection.tab);
  shownConnectionSite = site;
  if (isFirst) return false;

  showConnectionOnCard(active);
  // Its own settings, in Settings and on the page, as soon as they're read (not if another
  // connection is in use by then).
  settingsStore.load().then((settings) => {
    if (shownConnectionSite !== site) return;
    savedSettings = settings;
    showConnectionSettings(settings);
  }, (err) => console.warn("Could not read the connection's settings:", err));
  pendingActionsMenu.close();
  pendingNotMoved = null;
  pendingSelection.setSelecting(false);
  pendingSelection.selectTab(pendingTabsBySite.get(site) ?? DEFAULT_CLASSIFICATION, site ? worklogGroupsForSite(savedSettings, site).groups : []);
  customViewEditor?.close();
  worklogEditor?.requestClose();
  loadAndRenderWorklogs({ force: true, afterBusy: true });
  return true;
}

/**
 * Loads saved settings from the browser extension storage when the page opens.
 * Works with both chrome.storage.local (Chrome MV3) and browser.storage.local (Firefox MV3).
 */
async function loadSavedSettings() {
  try {
    // The saved connections, settled first (src/settings/connections.js): the first load after an
    // update from 1.2.x makes its Cloud and Data Center connections into workspaces, in one write; a
    // fresh install writes nothing until its first save. Should that fail, the page works as before
    // with the saved connection, and the next load tries again.
    connections = await connectionsStore.reconcile().catch((err) => {
      console.warn('Could not save the Jira connections:', err);
      return connectionsStore.load();
    }).catch(() => emptyConnections());
    applyActiveConnection();
    // Time off recorded before 1.4.0 has no record of when it was recorded: it takes this moment,
    // once, so Timesheet History lists it (src/settings/settingsStore.js). Should that fail, it's
    // tried again on the next load; the calendar shows the time off either way.
    await settingsStore.stampTimeOffRecordedTimes().catch((err) => console.warn('Could not date the time off:', err));
    const settings = await settingsStore.load();
    savedSettings = settings;
    fillSettingsForm(settings);
    // The saved first day of the week and time format, before the first week is shown.
    applyFirstDayOfWeek(settings.firstDayOfWeek);
    applyTimeFormat(settings.timeFormat);
    publicHolidays.configure(settings.publicHolidays);

    // Open Connection Settings when the page was opened for them (the toolbar icon's Settings menu
    // item) or nothing is configured yet. The hash is dropped at once, so a reload or a later
    // visit shows just the timesheet.
    const hasConfig = Boolean(settings.jiraBaseUrl && settings.token);
    const openedForSettings = window.location.hash === SETTINGS_HASH;
    if (openedForSettings) history.replaceState(null, '', window.location.pathname + window.location.search);
    if (openedForSettings || (!hasConfig && window.location.hash !== '#weekly')) {
      openSettings();
    }

    // Load worklogs for initial view
    loadAndRenderWorklogs({ initial: true });
  } catch (err) {
    console.error('Failed to load Timesheet for Jira settings:', err);
    loadAndRenderWorklogs({ initial: true });
  }
}

// ============================================================================
// Event Listeners
// ============================================================================

// View Switching
// The cog opens or closes the Connection Settings drawer; Escape and its close button close it.
settingsBtn.addEventListener('click', () => (settingsDrawerState ? closeSettings() : openSettings()));
closeSettingsBtn.addEventListener('click', closeSettings);
settingsDrawerRoot.addEventListener('keydown', (event) => {
  if (!settingsDrawerState || event.key !== 'Escape') return;
  event.preventDefault();
  event.stopPropagation();
  closeSettings();
});
goToSettingsBtn.addEventListener('click', openSettings);

// Week Navigation
prevWeekBtn.addEventListener('click', () => {
  currentWeekStart.setDate(currentWeekStart.getDate() - 7);
  loadAndRenderWorklogs();
});

nextWeekBtn.addEventListener('click', () => {
  currentWeekStart.setDate(currentWeekStart.getDate() + 7);
  loadAndRenderWorklogs();
});

// The Upcoming Public Holidays banner: its header expands or collapses it, and each holiday shows
// its week, with the holiday selected, like a day chosen in the week picker.
upcomingHolidaysBanner.addEventListener('click', (event) => {
  if (event.target?.closest?.('[data-action="toggle-upcoming-holidays"]')) {
    setUpcomingHolidaysBannerExpanded(!upcomingHolidaysBanner.classList.contains('is-expanded'));
    return;
  }
  const date = event.target?.closest?.('[data-action="show-holiday-week"]')?.dataset.date;
  if (!date || isBusyFetching) return;
  weekPicker.close();
  currentWeekStart = weekStartOf(dateFromKey(date));
  selectedDateKey = date;
  loadAndRenderWorklogs();
});

thisWeekBtn.addEventListener('click', () => {
  currentWeekStart = weekStartOf(new Date());
  selectedDateKey = getLocalDateKey(new Date());
  loadAndRenderWorklogs();
});

recordTimeOffBtn.addEventListener('click', () => {
  startRecordTimeOff();
});

refreshWorklogsBtn.addEventListener('click', () => {
  loadAndRenderWorklogs({ force: true });
});

retryWorklogFetchBtn.addEventListener('click', () => {
  loadAndRenderWorklogs({ force: true });
});

grantSiteAccessBtn.addEventListener('click', async () => {
  if (!currentBaseUrl) return;

  let granted;
  try {
    // First statement of the click handler, so the browser shows its prompt.
    granted = await requestSiteAccess(currentBaseUrl);
  } catch (err) {
    showWorklogError('Unable to Request Access', err.message || 'The browser refused the access request.');
    return;
  }

  if (granted) {
    loadAndRenderWorklogs({ force: true });
  } else {
    siteAccessMessage.textContent = siteAccessDeniedMessage(currentBaseUrl);
  }
});

// Settings Form Actions
// The saved connections in Settings' list (the Jira Account card's menu handles its own)
connectionList.addEventListener('click', (event) => {
  const button = event.target?.closest?.('button[data-action]');
  if (!button) return;
  const id = button.dataset.connectionId;
  if (button.dataset.action === 'activate') switchConnection(id);
  else if (button.dataset.action === 'remove') removeConnection(id);
  else if (button.dataset.action === 'edit' || button.dataset.action === 'add') {
    // The form, in place of the list, edits that connection, or a new one, from what's saved.
    fillConnectionForm(button.dataset.action === 'edit' ? id : null, savedSettings, { open: true });
    jiraBaseUrlInput.focus();
  }
});

// The connections changed, here or in another tab: the list and the card's menu follow, and so does the
// page when another connection is now in use, so every tab shows the same workspace.
platform.watchStorage((changes) => {
  if (!(CONNECTIONS_KEY in changes)) return;
  const next = normalizeConnections(changes[CONNECTIONS_KEY].newValue);
  if (!next) return;
  connections = next;
  applyActiveConnection();
});

radioCloud.addEventListener('change', () => switchDeploymentType('cloud'));
radioServer.addEventListener('change', () => switchDeploymentType('server'));

// Mask the token when the browser tab is hidden or the page is left (including bfcache).
// Window blur is not used: it also fires for devtools and browser menus, so it would hide
// the token while the user is still working with it.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') tokenVisibility.mask();
  // The timer keeps running from its stored start; only the on-screen clock pauses while hidden.
  timer.setActive(document.visibilityState === 'visible');
});
window.addEventListener('pagehide', () => {
  tokenVisibility.mask();
  // For a reload of this tab: it opens on the same week and day.
  rememberWeekSelection(tabSessionStorage, { weekStart: currentWeekStart, selectedDateKey, firstDayOfWeek });
});

jiraBaseUrlInput.addEventListener('blur', () => {
  const val = jiraBaseUrlInput.value.trim();
  if (val) {
    const check = JiraUrlValidator.validate(val, { deploymentType: radioCloud.checked ? 'cloud' : 'server' });
    if (!check.isValid) {
      showFieldError(jiraBaseUrlInput, urlError, check.error || 'Invalid URL');
    } else {
      jiraBaseUrlInput.value = check.sanitizedUrl;
      jiraBaseUrlInput.classList.remove('is-invalid');
      urlError.classList.remove('visible');
    }
  }
});

jiraBaseUrlInput.addEventListener('input', () => {
  jiraBaseUrlInput.classList.remove('is-invalid');
  urlError.classList.remove('visible');
  invalidateConnectionStatus();
  updateOpenInstanceBtn();
});

openInstanceBtn.addEventListener('click', () => {
  const url = getOpenableInstanceUrl();
  if (!url) return;

  platform.openTab(url);
});

jiraEmailInput.addEventListener('input', () => {
  jiraEmailInput.classList.remove('is-invalid');
  emailError.classList.remove('visible');
  invalidateConnectionStatus();
});

jiraTokenInput.addEventListener('input', () => {
  jiraTokenInput.classList.remove('is-invalid');
  tokenError.classList.remove('visible');
  invalidateConnectionStatus();
});

testConnectionBtn.addEventListener('click', onTestConnection);
// Cancel: back to the list, discarding what wasn't saved.
cancelConnectionBtn.addEventListener('click', closeConnectionForm);
form.addEventListener('submit', onSaveSettings);

// The toast's close button (rebuilt with each toast, so the listener is on the toast itself)
appToast.addEventListener('click', (event) => {
  if (event.target.closest('.app-toast-close')) hideToast();
});

// ============================================================================
// Keyboard Shortcuts
// ============================================================================

/**
 * Opens the keyboard shortcuts drawer, listing the shortcuts available where the user is.
 * An open worklog panel slides out of the way without closing, so nothing typed in it is
 * lost, and comes back when the drawer closes.
 */
function openShortcuts() {
  closeSettings();
  changelogDrawer?.close();
  customViewEditor?.close();
  const returnFocus = document.activeElement;
  const available = shortcuts.list();
  const coversEditor = coverWorklogEditor();

  shortcutsHelpBtn.setAttribute('aria-expanded', 'true');
  shortcutsDrawer = openShortcutsDrawer(shortcutsDrawerRoot, {
    shortcuts: available,
    onClose: () => {
      shortcutsDrawer = null;
      shortcutsHelpBtn.setAttribute('aria-expanded', 'false');
      uncoverWorklogEditor(coversEditor);
      // Back to where the user was, if it's still there.
      if (returnFocus?.isConnected && returnFocus !== document.body) returnFocus.focus();
    }
  });
}

/** Opens the shortcuts drawer, or closes it when it's open: the ? key and the header's help button. */
function toggleShortcuts() {
  if (shortcutsDrawer) shortcutsDrawer.close();
  else openShortcuts();
}

shortcuts.register({
  id: 'shortcuts.toggle',
  key: '?',
  keys: [['?']],
  description: 'Show keyboard shortcuts',
  category: 'General',
  when: () => !isDeleteDialogOpen,
  handler: toggleShortcuts
});

shortcutsHelpBtn.addEventListener('click', toggleShortcuts);

// ============================================================================
// What's New (the release notes from CHANGELOG.md)
// ============================================================================

// What the user has seen of the release notes (src/changelog/changelogState.js), in storage.local,
// shared by every open tab.
const changelogStore = createChangelogStateStore(platform.storage);
// The released versions in the packaged release notes, once read (newest first); null until then,
// or while they can't be. Only these count for the NEW badge and the announcement, never the preview
// of unreleased changes that the development output also has.
let changelogReleases = null;
let changelogRequest = null;
// What the user has seen (changelogStore.resolve()); null until known, and outside the extension,
// where there's no installed version to go by.
let changelogState = null;

/**
 * The release notes, read once per page: the releases, and the unreleased changes (development
 * output only). A failed read is tried again the next time they're needed.
 * @returns {Promise<{ releases: Array<object>, unreleased: object | null } | null>}
 */
function getChangelog() {
  changelogRequest ??= loadChangelog().then((changelog) => {
    if (changelog) changelogReleases = changelog.releases;
    else changelogRequest = null;
    return changelog;
  });
  return changelogRequest;
}

/** Shows the NEW badge on the What's New button while the latest release notes haven't been seen. */
function updateChangelogBadge() {
  const unread = hasUnreadRelease(changelogReleases ?? [], changelogState);
  changelogNewBadge.classList.toggle('hidden', !unread);
  changelogBtn.setAttribute('aria-label', unread ? "What's New, new release notes" : "What's New");
  changelogBtn.setAttribute('data-tooltip', unread ? "What's New · New release notes" : "What's New");
}

/** Reads what the user has seen again (after a change here or in another tab), and updates the badge. */
async function refreshChangelogState() {
  try {
    changelogState = await changelogStore.resolve(platform.getManifest()?.version);
  } catch (err) {
    console.warn('Could not read what was seen of the Changelog:', err);
    return;
  }
  updateChangelogBadge();
}

/**
 * Opens the What's New drawer. Its latest release counts as read once the drawer has shown it (not
 * before, and not when the notes can't be loaded), which removes the NEW badge. An update
 * announcement still showing goes away. An open worklog panel slides out of the way without closing,
 * as for the other drawers.
 */
function openChangelog() {
  if (changelogDrawer) return;
  shortcutsDrawer?.close();
  customViewEditor?.close();
  closeSettings();
  hideUpdateAnnouncement(updateAnnouncementRoot);
  const returnFocus = document.activeElement;
  const coversEditor = coverWorklogEditor();

  changelogBtn.setAttribute('aria-expanded', 'true');
  changelogDrawer = openChangelogDrawer(changelogDrawerRoot, {
    loadChangelog: getChangelog,
    version: platform.getManifest()?.version,
    onRead: (version) => {
      changelogStore.markRead(version)
        .then(refreshChangelogState)
        .catch((err) => console.warn('Could not record that the release notes were read:', err));
    },
    onClose: () => {
      changelogDrawer = null;
      changelogBtn.setAttribute('aria-expanded', 'false');
      uncoverWorklogEditor(coversEditor);
      // Back to where the user was, if it's still there.
      if (returnFocus?.isConnected && returnFocus !== document.body) returnFocus.focus();
    }
  });
}

/** The header's What's New button: opens the drawer, or closes it when it's open. */
function toggleChangelog() {
  if (changelogDrawer) changelogDrawer.close();
  else openChangelog();
}

changelogBtn.addEventListener('click', toggleChangelog);

/**
 * Shows the update announcement for a release, on this tab once it's visible (a tab opened in the
 * background waits). It's recorded as shown once it's on screen, at the next frame, which a hidden
 * tab never draws. Not shown if, meanwhile, another tab showed it, its notes were read, or What's
 * New is open.
 * @param {object} release
 */
function announceWhenVisible(release) {
  if (document.visibilityState !== 'visible') {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', onVisible);
      announceWhenVisible(release);
    };
    document.addEventListener('visibilitychange', onVisible);
    return;
  }
  if (changelogDrawer || !announcementFor([release], changelogState, release.version)) return;

  showUpdateAnnouncement(updateAnnouncementRoot, {
    release,
    highlights: releaseHighlights(release),
    onExplore: openChangelog
  });
  requestAnimationFrame(() => {
    changelogStore.markAnnounced(release.version)
      .catch((err) => console.warn('Could not record that the update announcement was shown:', err));
  });
}

/**
 * Loads the release notes and what the user has seen of them when the page opens: the NEW badge,
 * and the update announcement after an update (never after a fresh install).
 */
async function initChangelog() {
  const version = platform.getManifest()?.version;
  let changelog;
  try {
    [changelog, changelogState] = await Promise.all([getChangelog(), changelogStore.resolve(version)]);
  } catch (err) {
    console.warn('Could not read what was seen of the Changelog:', err);
    return;
  }
  updateChangelogBadge();
  const release = changelog && announcementFor(changelog.releases, changelogState, version);
  if (release) announceWhenVisible(release);
}

// Another tab showed the announcement or the release notes: follow it.
platform.watchStorage((changes) => {
  if (LAST_ANNOUNCED_KEY in changes || LAST_READ_KEY in changes) refreshChangelogState();
});

// Esc closes the open panel wherever focus is: after clicking a worklog, focus is on the page, so
// the panels' own Escape listeners (which handle Esc while typing in their fields) never see it.
shortcuts.register({
  id: 'shortcuts.close',
  key: 'Escape',
  keys: [['Esc']],
  description: 'Close panel',
  category: 'General',
  when: () => !isDeleteDialogOpen,
  handler: closeOpenPanel
});

// ⌘ , on macOS, Ctrl , elsewhere: opens the Connection Settings drawer, like the cog. Already open,
// it stays as it is (nothing typed is lost); the cog's second click is what closes it.
shortcuts.register({
  id: 'settings.open',
  key: ',',
  mod: true,
  description: 'Open settings',
  category: 'General',
  when: () => !isDeleteDialogOpen,
  handler: openSettings
});

// Days, weeks, and sync: Ctrl + ← / → (previous or next day), Ctrl + Shift + ← / → (previous or next
// week), Ctrl + Shift + ↑ (today), and Ctrl + Shift + ↓ (sync) on Windows and Linux; ⌘ instead
// of Ctrl on macOS. Each does what its control does, through the control itself (disabled while
// worklogs load, so repeated presses don't stack requests). Not while a drawer or dialog covers the
// page, and not while typing in a field (where these keys move the caret or select text). On Windows
// and Linux no browser binds them (Back and Forward are Alt + ← / →). On macOS, ⌘ + ← / → are Back
// and Forward in Chrome, Edge, and Firefox: on this page the day shortcuts take those over.
const weekNavigationAvailable = () => !isDeleteDialogOpen && !shortcutsDrawer && !changelogDrawer && !customViewEditor && !settingsDrawerState;

// Previous or next day selects that weekday card by clicking it (so the selection, the day's
// worklogs, and the totals update as on a click). Past the week's first or last day (Monday and
// Sunday, or Sunday and Saturday), the previous or next week loads with its last or first day
// selected, through the week arrow buttons. Nothing happens while a
// week is loading.
/**
 * Selects the day before (-1) or after (+1) the selected one, crossing into the adjacent week.
 * @param {-1 | 1} step
 */
function selectAdjacentDay(step) {
  const days = currentAggregatedData?.weekDays;
  if (!days?.length || isBusyFetching) return;
  const index = Math.max(0, days.findIndex((day) => day.dateKey === selectedDateKey));
  const target = days[index + step];
  if (target) {
    daysContainer.querySelector(`.day-card[data-date-key="${target.dateKey}"]`)?.click();
    return;
  }
  const edge = new Date((step < 0 ? days[0] : days[days.length - 1]).date);
  edge.setDate(edge.getDate() + step);
  selectedDateKey = getLocalDateKey(edge);
  (step < 0 ? prevWeekBtn : nextWeekBtn).click();
}
shortcuts.register({
  id: 'day.previous',
  key: 'ArrowLeft',
  mod: true,
  description: 'Previous Day',
  category: 'Day Navigation',
  when: weekNavigationAvailable,
  handler: () => selectAdjacentDay(-1)
});
shortcuts.register({
  id: 'day.next',
  key: 'ArrowRight',
  mod: true,
  description: 'Next Day',
  category: 'Day Navigation',
  when: weekNavigationAvailable,
  handler: () => selectAdjacentDay(1)
});
shortcuts.register({
  id: 'week.previous',
  key: 'ArrowLeft',
  mod: true,
  shift: true,
  description: 'Previous Week',
  category: 'Week Navigation',
  when: weekNavigationAvailable,
  handler: () => prevWeekBtn.click()
});
shortcuts.register({
  id: 'week.next',
  key: 'ArrowRight',
  mod: true,
  shift: true,
  description: 'Next Week',
  category: 'Week Navigation',
  when: weekNavigationAvailable,
  handler: () => nextWeekBtn.click()
});
shortcuts.register({
  id: 'week.this-week',
  key: 'ArrowUp',
  mod: true,
  shift: true,
  description: 'Go to Today',
  category: 'Week Navigation',
  when: weekNavigationAvailable,
  handler: () => thisWeekBtn.click()
});
// `+` does what the + beside the selected day's total does. Only with no panel, drawer, or
// dialog open; the button is missing until the week has loaded.
shortcuts.register({
  id: 'worklogs.log-work',
  key: '+',
  keys: [['+']],
  description: 'Log work',
  category: 'Worklogs',
  when: () => !settingsDrawerState && !worklogEditor && !isDeleteDialogOpen && !shortcutsDrawer && !changelogDrawer && !customViewEditor &&
    Boolean(daysContainer.querySelector('.day-add-btn')),
  handler: () => daysContainer.querySelector('.day-add-btn').click()
});

// Sync Worklogs: not while a worklog is being edited or logged.
shortcuts.register({
  id: 'worklogs.sync',
  key: 'ArrowDown',
  mod: true,
  shift: true,
  description: 'Sync Worklogs',
  category: 'Worklogs',
  when: () => !worklogEditor && !isDeleteDialogOpen && !shortcutsDrawer && !changelogDrawer && !customViewEditor && !settingsDrawerState,
  handler: () => refreshWorklogsBtn.click()
});

for (const shortcut of [...VIEW_TAB_SHORTCUTS, ...GROUP_SHORTCUTS]) shortcuts.register(shortcut);
for (const shortcut of WORKLOG_FORM_SHORTCUTS) {
  shortcuts.register({ ...shortcut, when: () => Boolean(worklogEditor) });
}
for (const shortcut of ISSUE_PICKER_SHORTCUTS) {
  shortcuts.register({ ...shortcut, when: () => Boolean(worklogEditorRoot.querySelector('#worklogIssueSearch')) });
}

shortcuts.listen(document);

// The toolbar icon and its Settings menu item bring this page forward instead of opening another
// one (src/background/launch.js): answer with this tab, opening Connection Settings when asked.
if (isExtensionContext() && ext.runtime?.onMessage) {
  ext.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.action !== SHOW_TIMESHEET) return false;
    if (message.settings && !isDeleteDialogOpen) openSettings();
    Promise.resolve(ext.tabs?.getCurrent?.()).then(
      (tab) => sendResponse(tab ? { tabId: tab.id, windowId: tab.windowId } : {}),
      () => sendResponse({})
    );
    return true;
  });
}

// Warn before leaving the page with unsaved worklog edits
window.addEventListener('beforeunload', (event) => {
  if (worklogEditor?.isDirty) {
    event.preventDefault();
    event.returnValue = '';
  }
});

// Initialize on page load. The timer loads on its own, from storage, whatever happens with Jira.
document.addEventListener('DOMContentLoaded', () => {
  timer.setActive(document.visibilityState === 'visible');
  timer.init();
  loadSavedSettings();
  initChangelog();
  renderSettingsVersion(document.getElementById('settingsVersion'), platform.getManifest());
  loadAboutInfo().then((info) => renderAboutSection(document.getElementById('aboutSection'), { manifest: platform.getManifest(), info }));
});

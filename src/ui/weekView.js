/**
 * Weekly view presentation: weekday cards and the selected day's worklog panel.
 * Pure DOM rendering; state and data loading stay with the page controller.
 */

import { h, svg, fragment } from './dom.js';
import { isEditableWorklog } from '../worklog/worklogEdit.js';
import { summarizeByIssue } from '../worklog/timeDistribution.js';
import { formatDuration, formatClockTime, formatShortDate, getIsoWeekOfWeek } from '../worklog/worklogUtils.js';
import { elapsedSeconds, isSameIssue, isPaused } from '../timer/timeTrackingStore.js';
import { formatPendingTotal, pendingTabTotals, renderPendingWorklogs, siteBaseUrl } from './pendingWorklogs.js';
import { renderSavedIndicator, savedRowAttributes } from './savedHighlight.js';
import { renderTimerIcon } from './timerIcon.js';
import { ALL_VIEW_ID, ALL_VIEW_NAME, dropPosition } from '../jira/customViews.js';
import { tabAddButton, tabEditButton } from './tabBarButtons.js';
import { countryFlag, indicatorCountries } from '../holidays/holidayIcons.js';
import { timeOffLabel, reasonLabel, formatPeriodDates, periodDays, TIME_OFF_ALL_CONNECTIONS } from '../worklog/timeOff.js';

// Daily duration that fills a weekday card's indicator bar on a day without a target (visual only).
// A day with a target fills it at its target.
const DAY_INDICATOR_FULL_SECONDS = 8 * 60 * 60;

// A day's standing against its target (classifyDay() in src/worklog/workingHours.js), as its card
// says it: in the tooltip and to assistive technology. The color (options.css) is never alone.
const TARGET_STATUS_LABELS = {
  below: 'Below target',
  met: 'Target reached',
  overtime: 'Overtime',
  'in-progress': 'In progress',
  upcoming: 'Upcoming'
};
const TARGET_STATUSES = ['off', ...Object.keys(TARGET_STATUS_LABELS)];
// The statuses shown in the status colors chosen in Settings
const TARGET_COLORED_STATUSES = ['below', 'met', 'overtime'];

const LONG_DATE_FORMAT = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric'
});


// What Issues says while Active's issues load, and when Jira's answer has no message of its own.
const WORKING_ISSUES_LOADING = 'Retrieving issues from Jira…';
const WORKING_ISSUES_ERROR = "Couldn't retrieve issues from Jira";

// A custom view's list while it's searched, when no issue matches it, or when its field is gone from Jira.
export const VIEW_SEARCHING = 'Searching Jira…';
export const VIEW_NO_MATCHES = 'No issues match this view.';
export const VIEW_FIELD_UNAVAILABLE = "This view's field is no longer available in Jira.";
// Beside a custom view's issues while it's searched again (after an edit of its order or
// condition, or Retry); they stay shown meanwhile.
export const VIEW_UPDATING = 'Updating this view…';

// Jira status category keys with a dedicated badge color; anything else (custom or `undefined`) is neutral.
const STATUS_CATEGORY_CLASSES = {
  new: 'status-category-new',
  indeterminate: 'status-category-indeterminate',
  done: 'status-category-done'
};

const ICON_STROKE = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2' };

/** Small icon in a worklog's meta row (start time, author). */
const metaIcon = (...shapes) => svg('svg', { class: 'meta-icon', ...ICON_STROKE }, ...shapes);

/** Icon inside a worklog action button. */
const buttonIcon = (...shapes) => svg('svg', {
  class: 'icon', ...ICON_STROKE, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true'
}, ...shapes);

/**
 * Returns the address of an issue in Jira, or '#' without an instance URL.
 * @param {string} baseUrl
 * @param {string} issueKey
 * @returns {string}
 */
export function issueBrowseUrl(baseUrl, issueKey) {
  return baseUrl ? `${baseUrl.replace(/\/+$/, '')}/browse/${encodeURIComponent(issueKey)}` : '#';
}

/**
 * Builds the status label (colored dot + name) shown under the issue key, or null when the status is unknown.
 * @param {{ name: string, categoryKey?: string } | null | undefined} status
 * @returns {HTMLElement | null}
 */
export function renderIssueStatusBadge(status) {
  const name = typeof status?.name === 'string' ? status.name.trim() : '';
  if (!name) return null;

  const categoryClass = STATUS_CATEGORY_CLASSES[status.categoryKey] || 'status-category-unknown';
  return h('span', { class: `issue-status ${categoryClass}`, title: `Status: ${name}` },
    h('span', { class: 'issue-status-dot', 'aria-hidden': 'true' }),
    h('span', { class: 'issue-status-name' }, name));
}

/**
 * A worklog comment's paragraphs: its text split at blank lines (one or more), each paragraph
 * kept as written, with its own line breaks, list lines, and indentation. They're shown with a
 * smaller gap between them than a whole blank line; nothing of the text is left out.
 * @param {string} comment - Plain text
 * @returns {string[]}
 */
export function commentParagraphs(comment) {
  return String(comment ?? '').replace(/\r\n?/g, '\n').split(/\n(?:[ \t]*\n)+/).filter((paragraph) => paragraph.trim() !== '');
}

/**
 * Builds the contents of a single worklog entry in the selected-day panel.
 * @param {object} wl
 * @param {string} baseUrl
 * @param {object} [options]
 * @param {boolean} [options.editable=false] - Show the edit (pencil) button
 * @param {boolean} [options.canLogWork=false] - Show the log work (plus) button for the worklog's issue
 * @param {boolean} [options.deletable=false] - Show the delete (trash) button
 * @param {boolean} [options.saved=false] - Just saved: a check before the summary (src/ui/savedHighlight.js)
 * @param {'24h' | '12h'} [options.timeFormat='24h'] - How its start time (and edit time, in the Edited badge's tooltip) is shown (formatClockTime())
 * @returns {DocumentFragment}
 */
export function renderWorklogItem(wl, baseUrl, { editable = false, canLogWork = false, deletable = false, saved = false, timeFormat } = {}) {
  const issueUrl = issueBrowseUrl(baseUrl, wl.issueKey);
  const issueKey = wl.issueKey || '';
  const worklogId = String(wl.id);
  // The start time, from `started`, in the time format; as given for a worklog without one.
  const startTime = formatClockTime(wl.started, timeFormat) || wl.formattedStartTime;

  return fragment(
    h('div', { class: 'worklog-issue' },
      h('a', { href: issueUrl, target: '_blank', rel: 'noopener noreferrer', class: 'issue-key-badge', title: `Open ${issueKey} in Jira` },
        wl.issueKey || 'ISSUE'),
      renderIssueStatusBadge(wl.issueStatus)),
    h('div', { class: 'worklog-body' },
      h('span', { class: 'issue-summary', title: wl.issueSummary || '' }, saved && renderSavedIndicator(), wl.issueSummary),
      h('div', { class: 'worklog-meta-row' },
        h('span', { class: 'worklog-time' },
          metaIcon(
            svg('circle', { cx: '12', cy: '12', r: '10' }),
            svg('polyline', { points: '12 6 12 12 16 14' })),
          `Started ${startTime}`),
        wl.author?.displayName && h('span', { class: 'worklog-author' },
          metaIcon(
            svg('path', { d: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2' }),
            svg('circle', { cx: '12', cy: '7', r: '4' })),
          wl.author.displayName)),
      // Below the start time and author, in reading order as on screen.
      wl.comment && h('div', { class: 'worklog-comment' },
        commentParagraphs(wl.comment).map((paragraph) => h('p', { class: 'worklog-comment-paragraph' }, paragraph)))),
    h('div', { class: 'worklog-side' },
      // Changed in Jira after it was created: Edited to the left of the duration, on its row and
      // quieter than it. Otherwise the duration alone, as always.
      wl.edited
        ? h('div', { class: 'worklog-duration-row' },
          h('span', {
            class: 'worklog-edited-badge',
            title: wl.editedAt ? `Edited ${formatShortDate(wl.editedAt)}, ${formatClockTime(wl.editedAt, timeFormat)}` : 'Edited'
          }, 'Edited'),
          h('span', { class: 'worklog-duration-badge' }, wl.formattedDuration))
        : h('span', { class: 'worklog-duration-badge' }, wl.formattedDuration),
      (canLogWork || editable || deletable) && h('div', { class: 'worklog-actions' },
        canLogWork && h('button', { type: 'button', class: 'worklog-log-btn', 'data-worklog-id': worklogId, 'aria-label': `Log work on ${issueKey}`, title: 'Log work' },
          buttonIcon(
            svg('line', { x1: '12', y1: '5', x2: '12', y2: '19' }),
            svg('line', { x1: '5', y1: '12', x2: '19', y2: '12' }))),
        editable && h('button', { type: 'button', class: 'worklog-edit-btn', 'data-worklog-id': worklogId, 'aria-label': `Edit worklog for ${issueKey}, started ${startTime}`, title: 'Edit worklog' },
          buttonIcon(
            svg('path', { d: 'M12 20h9' }),
            svg('path', { d: 'M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z' }))),
        deletable && h('button', { type: 'button', class: 'worklog-delete-btn', 'data-worklog-id': worklogId, 'aria-label': `Delete worklog for ${issueKey}, started ${startTime}`, title: 'Delete worklog' },
          buttonIcon(
            svg('polyline', { points: '3 6 5 6 21 6' }),
            svg('path', { d: 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' }),
            svg('path', { d: 'M10 11v6' }),
            svg('path', { d: 'M14 11v6' }),
            svg('path', { d: 'M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2' })))))
  );
}

/**
 * Formats a running timer's elapsed time as HH:MM:SS (hours keep growing past 99).
 * @param {number} seconds - Whole seconds
 * @returns {string} e.g. "01:05:09"
 */
export function formatElapsed(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
}

/**
 * Builds an elapsed time that updateWorkingIssuesTimer() keeps current: it holds the timer's start,
 * so the time shown is always worked out from it.
 * @param {{ startedAt: number }} running
 * @param {number} now - Epoch milliseconds
 * @param {string} className
 * @returns {HTMLElement}
 */
function renderElapsed(running, now, className) {
  const paused = isPaused(running);
  // A running timer's time is kept current from what it has banked and when it last resumed; a
  // paused one stands still.
  return h('span', {
    class: `${className}${paused ? ' is-paused' : ''}`,
    'data-timer-resumed-at': paused ? undefined : String(running.resumedAt ?? running.startedAt),
    'data-timer-accumulated-ms': paused ? undefined : String(running.accumulatedMs ?? 0)
  }, formatElapsed(elapsedSeconds(running, now)));
}

/**
 * Updates the running timer's elapsed times in a My Work section (its row and the header)
 * without rebuilding anything else, so focus and the list stay as they are. A paused timer's time
 * isn't updated: it doesn't change.
 * @param {HTMLElement} section
 * @param {number} now - Epoch milliseconds
 */
export function updateWorkingIssuesTimer(section, now) {
  for (const el of section.querySelectorAll('[data-timer-resumed-at]')) {
    el.textContent = formatElapsed(elapsedSeconds({
      resumedAt: Number(el.dataset.timerResumedAt),
      accumulatedMs: Number(el.dataset.timerAccumulatedMs) || 0
    }, now));
  }
}

/**
 * True when the row's issue is the one the timer is running on (same site and issue).
 * @param {object} issue - A My Work row's issue
 * @param {{ site: string, running: object | null }} timer
 * @returns {boolean}
 */
function isTimedIssue(issue, timer) {
  return Boolean(timer.running) &&
    isSameIssue(timer.running, { site: issue.site ?? timer.site, issueId: String(issue.issueId ?? ''), issueKey: issue.issueKey });
}

/**
 * The rows to list: Jira's issues, with the running timer's issue first when Jira didn't return it
 * (a timer started from the Log work panel on an issue that isn't in progress or recently logged),
 * so it can always be stopped from the list. It's built from the timer's own record (site, issue
 * ID, key, and summary; no status), with no Jira request, and is never listed twice: Jira's row is
 * the same issue when it has the same site and issue ID (key without an ID).
 *
 * @param {Array<object>} issues - Jira's issues, one per key
 * @param {object} [timer] - renderWorkingIssues()'s `timer` options
 * @returns {Array<object>} Rows; the added one has `site` (its own Jira site) and `timerOnly`
 */
function withRunningIssue(issues, timer) {
  const running = timer?.running;
  if (!running || issues.some((issue) => isTimedIssue(issue, timer))) return issues;
  return [{
    issueId: running.issueId,
    issueKey: running.issueKey,
    issueSummary: running.issueSummary,
    issueStatus: null,
    site: running.site,
    timerOnly: true
  }, ...issues];
}

/**
 * Builds a row's timer controls: Start, or the elapsed time and Stop on the issue the timer is
 * running on. While a start or stop is in progress (or the timer is unavailable), the button is
 * marked disabled with aria-disabled rather than `disabled`, so it keeps focus.
 * @param {object} issue
 * @param {{ site: string, running: object | null, busy?: boolean, unavailable?: string, now: number }} timer
 * @returns {HTMLElement}
 */
// The timer buttons: what each does, its label, and its icon.
const TIMER_ACTIONS = {
  start: { label: (key) => `Start a timer on ${key}`, title: 'Start timer', icon: 'play' },
  pause: { label: (key) => `Pause the timer on ${key}`, title: 'Pause timer', icon: 'pause' },
  resume: { label: (key) => `Resume the timer on ${key}`, title: 'Resume timer', icon: 'play' },
  stop: { label: (key) => `Stop the timer on ${key}`, title: 'Stop timer', icon: 'stop' }
};

/**
 * Builds a row's timer controls: Start; or, on the issue the timer is on, its elapsed time with
 * Pause (Resume while paused) and Stop. While a change is in progress (or the timer is
 * unavailable), the buttons are marked disabled with aria-disabled rather than `disabled`, so they
 * keep focus.
 * @param {object} issue
 * @param {{ site: string, running: object | null, busy?: boolean, unavailable?: string, now: number }} timer
 * @param {string} [scope] - Prefixes the buttons' focus keys (renderWorkingIssue())
 * @returns {HTMLElement}
 */
function renderIssueTimer(issue, timer, scope = '') {
  const timed = isTimedIssue(issue, timer);
  const paused = timed && isPaused(timer.running);
  const focusKey = `${issue.site ?? timer.site}|${issue.issueKey}`;
  // The first button keeps its place through start, pause, and resume, so focus stays on it.
  return h('span', { class: 'working-issue-timer' },
    timed && renderElapsed(timer.running, timer.now, 'working-issue-elapsed'),
    renderTimerButton(!timed ? 'start' : paused ? 'resume' : 'pause', issue.issueKey, timer, `${scope}timer:${focusKey}`),
    timed && renderTimerButton('stop', issue.issueKey, timer, `${scope}timer-stop:${focusKey}`));
}

/**
 * Builds one timer button, for a My Work row or the header. While a change is in progress
 * (or the timer is unavailable), it's marked disabled with aria-disabled, so it keeps focus.
 * @param {'start' | 'pause' | 'resume' | 'stop'} action
 * @param {string} issueKey
 * @param {{ busy?: boolean, unavailable?: string }} timer
 * @param {string} focusKey
 * @returns {HTMLElement}
 */
function renderTimerButton(action, issueKey, timer, focusKey) {
  return h('button', {
    type: 'button',
    class: `working-issue-timer-btn${action === 'stop' ? ' is-running' : ''}${action === 'resume' ? ' is-paused' : ''}`,
    'data-issue-key': issueKey,
    'data-timer-action': action,
    'data-focus-key': focusKey,
    'aria-label': TIMER_ACTIONS[action].label(issueKey),
    title: timer.unavailable || TIMER_ACTIONS[action].title,
    'aria-disabled': timer.busy || timer.unavailable ? 'true' : undefined
  }, renderTimerIcon(TIMER_ACTIONS[action].icon));
}

/**
 * Runs a timer button's action with the page's timer handlers, from a row or the header. An
 * unavailable timer still answers the click (the page explains why); a busy one doesn't.
 * @param {object} timer - renderWorkingIssues()'s `timer` options
 * @param {string} action - The button's data-timer-action
 * @param {object} [issue] - The row's issue, for Start
 */
function runTimerAction(timer, action, issue) {
  if (timer.busy) return;
  if (action === 'stop') timer.onStop();
  else if (action === 'pause') timer.onPause?.();
  else if (action === 'resume') timer.onResume?.();
  else timer.onStart(issue);
}

// The timer buttons' icons (src/ui/timerIcon.js), also used by the Log work panel.
export { renderTimerIcon };

/**
 * Builds one row of the My Work list: issue key (a link to Jira), summary, status, the
 * timer controls (when given), and the log work (plus) button.
 *
 * A row for the running timer's issue on another Jira site (see withRunningIssue()) links to that
 * site and has no log work button, since work is logged on the connected site.
 *
 * @param {object} issue - From JiraClient.getActiveIssues(), or the running timer's issue
 * @param {string} baseUrl
 * @param {boolean} canLogWork - Show the log work button
 * @param {object} [timer] - Timer options from renderWorkingIssues(); no timer controls without them
 * @param {number} index - The row's position, which its buttons report (keys can repeat across sites)
 * @param {string} [scope] - Prefixes the timer buttons' focus keys: '' for Active, 'view-row:'
 *   for a view's rows, so the same issue in both lists keeps focus where it was
 * @returns {HTMLElement}
 */
function renderWorkingIssue(issue, baseUrl, canLogWork, timer, index, scope = '') {
  const otherSite = Boolean(issue.site && timer && issue.site !== timer.site);
  const issueBaseUrl = otherSite ? siteBaseUrl(issue.site) : baseUrl;
  return h('li', { class: `working-issue${timer ? ' has-timer' : ''}${issue.timerOnly ? ' is-timer-only' : ''}`, 'data-row-index': String(index) },
    h('a', { href: issueBrowseUrl(issueBaseUrl, issue.issueKey), target: '_blank', rel: 'noopener noreferrer', class: 'issue-key-badge', title: `Open ${issue.issueKey} in Jira` },
      issue.issueKey),
    h('span', { class: 'working-issue-summary', title: issue.issueSummary || '' }, issue.issueSummary),
    h('span', { class: 'working-issue-status' }, renderIssueStatusBadge(issue.issueStatus)),
    timer && renderIssueTimer(issue, timer, scope),
    canLogWork && !otherSite && h('button', { type: 'button', class: 'working-issue-log-btn', 'data-issue-key': issue.issueKey, 'aria-label': `Log work on ${issue.issueKey}`, title: 'Log work' },
      buttonIcon(
        svg('line', { x1: '12', y1: '5', x2: '12', y2: '19' }),
        svg('line', { x1: '5', y1: '12', x2: '19', y2: '12' }))));
}

/**
 * Fills the Active timer's controls: the elapsed time with Pause (Resume while paused) and Stop,
 * the same buttons and handlers as the timed issue's row; or nothing (hidden) when no timer runs.
 * @param {HTMLElement} controls
 * @param {object} [timer]
 */
function renderHeaderTimer(controls, timer) {
  const running = timer?.running;
  controls.classList.toggle('hidden', !running);
  if (!running) {
    controls.replaceChildren();
    return;
  }
  const paused = isPaused(running);
  const focusKey = `${running.site}|${running.issueKey}`;
  const buttons = [
    renderTimerButton(paused ? 'resume' : 'pause', running.issueKey, timer, `header-timer:${focusKey}`),
    renderTimerButton('stop', running.issueKey, timer, `header-timer-stop:${focusKey}`)
  ];
  for (const button of buttons) {
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      runTimerAction(timer, button.dataset.timerAction);
    });
  }
  controls.replaceChildren(
    h('span', { class: 'sr-only' }, `Timer ${paused ? 'paused' : 'running'} on ${running.issueKey}: `),
    renderElapsed(running, timer.now, 'working-issue-elapsed'),
    ...buttons);
}

/**
 * Fills the Active timer (renderWeek() puts it below the weekly progress, or at the top of the
 * Weekly Summary and Timesheet History): its label ("Active timer", or "Timer paused") on the first
 * line; the timed issue (renderHeaderTimerSummary()) and its controls (renderHeaderTimer()) on the
 * second. Hidden, and empty, while no timer is active. The first call builds its contents; later
 * calls on the same container update them in place, and a control that had focus (Pause becoming
 * Resume) gives it to its replacement, or, once the timer stops, to the selected week view's tab.
 * @param {HTMLElement} container
 * @param {object} [timer] - renderWorkingIssues()'s `timer` options
 * @param {string} baseUrl - The connected Jira site's URL, for the issue key's link
 */
export function renderActiveTimer(container, timer, baseUrl = '') {
  if (!container.querySelector('.active-timer-label')) {
    container.replaceChildren(
      h('span', { class: 'active-timer-label' }),
      h('div', { class: 'active-timer-row' },
        h('div', { class: 'active-timer-summary hidden' }),
        h('span', { class: 'active-timer-controls hidden' })));
  }
  const active = container.ownerDocument?.activeElement;
  const focusKey = container.contains(active) ? active?.closest?.('[data-focus-key]')?.dataset.focusKey : null;

  const running = timer?.running;
  container.classList.toggle('hidden', !running);
  container.classList.toggle('is-paused', Boolean(running) && isPaused(running));
  container.querySelector('.active-timer-label').textContent = !running ? '' : isPaused(running) ? 'Timer paused' : 'Active timer';
  renderHeaderTimer(container.querySelector('.active-timer-controls'), timer);
  renderHeaderTimerSummary(container.querySelector('.active-timer-summary'), timer, baseUrl);

  if (focusKey) {
    const target = [...container.querySelectorAll('[data-focus-key]')].find((el) => el.dataset.focusKey === focusKey) ||
      container.closest('.week-views')?.querySelector('.view-tab[aria-selected="true"]');
    target?.focus();
  }
}

/**
 * Fills the timed issue, running or paused, under the Active timer's label, before its controls: its key (a
 * link to Jira, on the timer's own site) and its summary beside it, which truncates; or hides it. The line's title gives the issue in full ("KAN-12: Fix the login page").
 * @param {HTMLElement} line
 * @param {object} [timer]
 * @param {string} baseUrl - The connected Jira site's URL, for the key's link
 */
function renderHeaderTimerSummary(line, timer, baseUrl) {
  const running = timer?.running;
  line.classList.toggle('hidden', !running);
  if (!running) {
    line.replaceChildren();
    line.removeAttribute('title');
    return;
  }
  const otherSite = Boolean(running.site) && running.site !== timer.site;
  const issueBaseUrl = otherSite ? siteBaseUrl(running.site) : baseUrl;
  const otherHost = otherSite ? siteBaseUrl(running.site).replace(/^https?:\/\//, '') : '';
  line.setAttribute('title', `${running.issueSummary ? `${running.issueKey}: ${running.issueSummary}` : running.issueKey}${otherSite ? ` (on ${otherHost})` : ''}`);
  line.replaceChildren(fragment(
    h('a', { href: issueBrowseUrl(issueBaseUrl, running.issueKey), target: '_blank', rel: 'noopener noreferrer', class: 'issue-key-badge', title: `Open ${running.issueKey} in Jira` },
      running.issueKey),
    // A timer started on another Jira connection stays with it: its time goes to that one's Worklog Queue.
    otherSite && h('span', { class: 'pending-flag active-timer-site' }, otherHost),
    Boolean(running.issueSummary) && h('span', { class: 'active-timer-summary-text' }, running.issueSummary)));
}

/**
 * Keeps the first of each issue, by key: a row is its issue key, which its + button looks it up by.
 * @param {Array<{ issueKey: string }>} issues
 * @returns {Array<object>}
 */
function uniqueIssues(issues) {
  const seen = new Set();
  return issues.filter((issue) => !seen.has(issue.issueKey) && seen.add(issue.issueKey));
}

/**
 * Renders the My Work section: a header button that expands and collapses it (its title on one
 * line, with a spinner while Active's issues load), and below it the Issues group (with its
 * views) and the Pending Worklogs group, whose headers count what they list. The first call builds the header; later calls on the same section update it in place, so
 * the header button keeps focus when the issues arrive.
 *
 * @param {HTMLElement} section
 * @param {object} options
 * @param {{ status: 'loading' | 'ready' | 'error', issues?: Array<object>, message?: string, includeRecentlyLogged?: boolean,
 *   refreshing?: boolean }} options.state - Active's: `issues` when ready (JiraClient.getActiveIssues(): each with
 *   `inProgress` and `loggedInRange`), and whether recently logged issues were included (Show Recently
 *   Logged Issues); `refreshing` while they're loaded again (they stay shown meanwhile, with a spinner
 *   beside the switch); `message` for an error
 * @param {boolean} options.expanded
 * @param {string} [options.baseUrl] - Jira instance URL used for issue links
 * @param {(expanded: boolean) => void} [options.onToggle] - Called after the header expands or collapses the section
 * @param {() => void} [options.onRetry] - Called when the error's Retry button is clicked; no Retry button without it
 * @param {(issue: object) => void} [options.onLogWork] - Called with an issue when its log work button is clicked;
 *   no log work buttons without it
 * @param {object} [options.timer] - The timer, from the page's timer controller; no timer controls without it
 * @param {string} options.timer.site - The Jira site the rows' issues belong to, from siteId()
 * @param {object | null} options.timer.running - The running timer, as stored
 * @param {number} options.timer.now - Epoch milliseconds, for the elapsed times
 * @param {boolean} [options.timer.busy] - A start or stop is in progress
 * @param {string} [options.timer.unavailable] - Why the timer can't be used, when it can't
 * @param {(issue: object) => void} options.timer.onStart - Called with a row's issue when its Start button is clicked
 * @param {() => void} options.timer.onStop - Called when the running issue's Stop button is clicked
 * @param {() => void} [options.timer.onPause] - Called when the running issue's Pause button is clicked
 * @param {() => void} [options.timer.onResume] - Called when the paused issue's Resume button is clicked
 * @param {object} [options.pending] - The pending worklogs; with them, the expanded section has a My
 *   Issues group and a Pending Worklogs group, one below the other (the header, collapsed or not, stays the same)
 * @param {Array<object>} options.pending.entries - The connected site's pending worklogs (`timeTracking.pending`, as stored)
 * @param {string} options.pending.site - The connected Jira site's ID
 * @param {(id: string) => void} options.pending.onEdit - Called with a pending worklog's ID from its Edit button
 * @param {(id: string) => void} options.pending.onDiscard - Called with a pending worklog's ID from its Discard button
 * @param {(id: string) => void} [options.pending.onSubmit] - Called with a pending worklog's ID from its Submit button
 * @param {number} [options.pending.now] - For a submission left running too long
 * @param {Array<{ id: string, name: string }>} [options.pending.groups] - The site's custom groups, tabs
 *   after Pending and On Hold
 * @param {object} [options.pending.groupActions] - The groups' pencil and + (renderPendingWorklogs())
 * @param {string} [options.pending.tab='ready'] - The selected classification tab: the group lists it,
 *   and its header counts it and gives its total time
 * @param {(tab: string) => void} [options.pending.onSelectTab] - Called with a classification tab when it's chosen
 * @param {(id: string) => void} [options.pending.onMenu] - Called with a pending worklog's ID from its ⋯ button
 * @param {object} [options.pending.selection] - Selection mode (renderPendingWorklogs()'s `selection`)
 * @param {{ id: string, elapsedMs: number } | null} [options.pending.justSaved] - The pending worklog just
 *   saved (renderPendingWorklogs()'s `justSaved`)
 * @param {'24h' | '12h'} [options.pending.timeFormat='24h'] - How the pending worklogs' start times are shown
 * @param {object} [options.pending.timer] - The timer, for Pending's Start timer buttons
 *   (renderPendingWorklogs()'s `timer`)
 * @param {object} [options.history] - Timesheet History (src/ui/worklogHistory.js); with it, a third
 *   group below the others (unless moved), apart from them: it never changes their contents
 * @param {HTMLElement} options.history.element - The panel, put in the group's body as it is
 * @param {() => { label: string, count: number | null, seconds: number | null }} options.history.header -
 *   What its header names ("Last 7 days"), counts, and totals; no count or total while null
 * @param {{ active?: boolean, pending?: boolean, history?: boolean }} [options.groupsExpanded] - Whether
 *   each group is expanded; each is unless `false`
 * @param {(group: 'active' | 'pending' | 'history', expanded: boolean) => void} [options.onGroupToggle] -
 *   Called after a group's header expands or collapses that group (never another)
 * @param {string[]} [options.groupOrder] - The groups' order, by ID ('active', 'pending', 'history');
 *   groups it doesn't name follow in their default order (Issues, Worklog Queue, Timesheet History)
 * @param {(order: string[]) => void} [options.onGroupMove] - With it, and both groups shown, each
 *   group can be moved: dragged by the handle at the start of its header, or with Alt+Shift+Up /
 *   Down Arrow on its header button. The groups move in place (nothing is drawn again), then this is
 *   called with every group's ID in their new order
 * @param {object} [options.recentlyLogged] - The Show Recently Logged Issues switch, Active's own:
 *   below the view tabs while Active is selected (so only with the groups); no switch without it
 * @param {boolean} options.recentlyLogged.checked - Whether it's on
 * @param {(checked: boolean) => void} options.recentlyLogged.onChange - Called when the user flips it
 * @param {object} [options.views] - Custom views (src/jira/customViews.js): tabs at the top of Issues,
 *   Active (the built-in view) first, then the custom views, with the selected custom view's edit
 *   button and + for a new view; no tabs without it. The one list below shows the selected view:
 *   Active's issues (with the running timer's issue when Jira doesn't list it), or a custom view's
 *   own Jira search, whose rows have the same timer and log work buttons and no timer-only row.
 * @param {Array<{ id: string, name: string, description: string, unavailable: boolean,
 *   result: { status: 'loading' | 'ready' | 'error', issues: Array<object>, total: number | null, hasMore: boolean, message: string } | null }>} options.views.items -
 *   The custom views: `description` says what they search ("Reporter is Me"), `unavailable` when the
 *   field is gone from Jira, and `result` their search's, null until searched
 * @param {string} options.views.selectedId - ALL_VIEW_ID or a custom view's ID (an unknown one shows Active)
 * @param {boolean} options.views.canCreate - Offer + (fewer than MAX_CUSTOM_VIEWS views)
 * @param {(id: string) => void} options.views.onSelect - Called with a tab's view ID when it's chosen
 * @param {() => void} options.views.onCreate - Called from +
 * @param {(id: string) => void} options.views.onEdit - Called with the selected view's ID from its edit button
 * @param {(id: string) => void} options.views.onRefresh - Called with the selected view's ID from its
 *   error's Retry
 * @param {boolean} [options.views.canReorder] - The custom views' tabs can be moved: dragged, or with
 *   Alt+Shift+Left / Right Arrow (Active stays first)
 * @param {(id: string, toIndex: number) => void} [options.views.onMove] - Called with a custom view's
 *   ID and its new position among the custom views (0: just after Active) when its tab is moved
 * @param {string} [options.views.announcement] - Said to assistive technology (a view was moved)
 */
export function renderWorkingIssues(section, { state, expanded, baseUrl = '', onToggle, onRetry, onLogWork, timer, pending, history, groupsExpanded = {}, onGroupToggle, groupOrder, onGroupMove, recentlyLogged, views }) {
  let toggle = section.querySelector('.working-issues-toggle');
  if (!toggle) {
    toggle = h('button', { type: 'button', class: 'working-issues-toggle', 'aria-controls': 'workingIssuesBody' },
      svg('svg', { class: 'working-issues-chevron', ...ICON_STROKE, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
        svg('polyline', { points: '6 9 12 15 18 9' })),
      h('span', { class: 'working-issues-titles' },
        h('span', { class: 'working-issues-title' }, 'My Work')),
      h('span', { class: 'working-issues-indicator' }));
    toggle.addEventListener('click', () => {
      const isExpanded = toggle.getAttribute('aria-expanded') !== 'true';
      setWorkingIssuesExpanded(section, isExpanded);
      onToggle?.(isExpanded);
    });
    // The header is the button alone; a click elsewhere in it still toggles.
    const header = h('div', { class: 'working-issues-header' },
      h('h3', { class: 'working-issues-heading' }, toggle));
    header.addEventListener('click', (event) => {
      if (!event.target.closest('button, a')) toggle.click();
    });
    section.replaceChildren(header, h('div', { id: 'workingIssuesBody', class: 'working-issues-body' }),
      // Kept across renders, so what it says (a view moved) is announced once.
      h('span', { id: 'workingIssuesAnnouncer', class: 'sr-only', role: 'status' }));
  }

  // Rebuilding the body replaces the button that had focus (Start becomes Stop, a group
  // re-renders): give focus to the new one with the same focus key.
  const focusKey = section.ownerDocument?.activeElement?.closest?.('[data-focus-key]')?.dataset.focusKey;

  // What a view move says, when it changes (a group move says its own, in place, between renders).
  const announcer = section.querySelector('#workingIssuesAnnouncer');
  const viewAnnouncement = views?.announcement ?? '';
  if (announcer && announcer.dataset.viewAnnouncement !== viewAnnouncement) {
    announcer.dataset.viewAnnouncement = viewAnnouncement;
    announcer.textContent = viewAnnouncement;
  }

  // One row per issue (the Issues header counts the rows).
  const issues = state.status === 'ready' ? uniqueIssues(state.issues || []) : [];
  section.className = `working-issues is-${state.status}`;

  toggle.querySelector('.working-issues-indicator').replaceChildren(fragment(
    state.status === 'loading' && h('span', { class: 'working-issues-spinner', 'aria-hidden': 'true' })));

  const retryButton = state.status === 'error' && onRetry
    ? h('button', { type: 'button', class: 'btn btn-secondary btn-sm working-issues-retry' }, 'Retry')
    : null;
  retryButton?.addEventListener('click', () => {
    // The button goes away with the error; keep focus in the section.
    toggle.focus();
    onRetry();
  });

  // The running timer's issue is listed even when Jira's list doesn't include it.
  const rows = withRunningIssue(issues, timer);
  const list = renderIssueList(rows, { baseUrl, onLogWork, timer });

  const errorMessage = state.status === 'error' && h('div', { class: 'working-issues-message', role: 'status' },
    h('p', {}, state.message || WORKING_ISSUES_ERROR),
    retryButton);

  // Active's contents: the Show recently logged switch (Active's alone), then its issues, or why
  // there are none.
  const activeContent = fragment(
    recentlyLogged && renderRecentlyLoggedSwitch(recentlyLogged, state.refreshing === true),
    list,
    errorMessage,
    state.status === 'loading' && h('p', { class: 'working-issues-empty' }, WORKING_ISSUES_LOADING),
    state.status === 'ready' && !list && h('p', { class: 'working-issues-empty' },
      state.includeRecentlyLogged === false ? 'No issues in progress.' : 'No issues in progress or logged in the last 14 days.'));

  const body = section.querySelector('.working-issues-body');
  if (pending || views || history) {
    // The selected custom view, or null for Active. The one list below the tabs shows it, and the
    // header counts it: Active's rows from the start (0 until Jira's issues are in), a custom view's
    // once it has been searched.
    const selectedView = views?.items.find((view) => view.id === views.selectedId) ?? null;
    const searching = selectedView ? !selectedView.unavailable && selectedView.result?.status !== 'ready' && selectedView.result?.status !== 'error'
      : state.status === 'loading' || state.refreshing === true;
    body.replaceChildren(renderWorkingIssuesGroups(pending,
      selectedView ? viewCountLabel(selectedView) : String(rows.length),
      views ? fragment(
        renderViewTabs(views, selectedView, state.status === 'ready' ? rows.length : null),
        h('div', {
          id: 'workingIssuesViewPanel', class: 'working-issues-view-panel', role: 'tabpanel',
          'aria-labelledby': `workingIssuesViewTab-${selectedView?.id ?? ALL_VIEW_ID}`, 'aria-busy': searching ? 'true' : undefined
        }, selectedView ? renderViewResults(selectedView, views, { baseUrl, onLogWork, timer }) : activeContent)) : activeContent,
      { groupsExpanded, onGroupToggle, groupOrder, onGroupMove, announcer, viewName: views ? (selectedView?.name ?? ALL_VIEW_NAME) : null, history }));
  } else {
    body.replaceChildren(fragment(list, errorMessage));
  }
  // Nothing to show below the header (loading, or no issues, without the groups).
  body.classList.toggle('is-empty', body.childNodes.length === 0);

  setWorkingIssuesExpanded(section, expanded);

  if (focusKey) {
    const all = [...section.querySelectorAll('[data-focus-key]')];
    const target = all.find((el) => el.dataset.focusKey === focusKey) ||
      // Stop leaves the issue's other timer button (now Start), in the same list; a submitted,
      // discarded, or timed (its Start timer) pending worklog leaves the Pending Worklogs group's header.
      (/^(view-row:)?timer-stop:/.test(focusKey) ? all.find((el) => el.dataset.focusKey === focusKey.replace('timer-stop:', 'timer:')) : null) ||
      (/^(edit|discard|submit|play):/.test(focusKey) ? all.find((el) => el.dataset.focusKey === 'group:pending') : null) ||
      // A worklog moved to another tab, the bulk bar gone with the selection, or a group's pencil
      // gone with its group: the selected classification tab.
      (/^(menu|select|pending-bulk|pending-select|pending-deselect|pending-group)/.test(focusKey)
        ? all.find((el) => (el.classList.contains('pending-tab') || el.classList.contains('pending-group-tab')) &&
          el.getAttribute('aria-selected') === 'true') : null) ||
      // A view's button that's gone (Retry once it worked, Edit view once the field is back, a row of
      // results searched again): the selected view's tab.
      (focusKey.startsWith('view-') ? all.find((el) => el.getAttribute('role') === 'tab' && el.getAttribute('aria-selected') === 'true') : null);
    target?.focus();
  }
}

/**
 * Builds a list of issue rows (Active's, or a custom view's) and handles its timer and log work
 * buttons; null without rows.
 * @param {Array<object>} rows
 * @param {object} options
 * @param {string} options.baseUrl
 * @param {(issue: object) => void} [options.onLogWork]
 * @param {object} [options.timer]
 * @param {string} [options.scope] - The rows' focus key scope (renderWorkingIssue())
 * @returns {HTMLElement | null}
 */
function renderIssueList(rows, { baseUrl, onLogWork, timer, scope = '' }) {
  if (rows.length === 0) return null;
  const list = h('ul', { class: 'working-issues-list' },
    rows.map((issue, index) => renderWorkingIssue(issue, baseUrl, Boolean(onLogWork), timer, index, scope)));
  if (onLogWork || timer) {
    list.addEventListener('click', (event) => {
      const logBtn = onLogWork && event.target.closest('.working-issue-log-btn');
      const timerBtn = timer && event.target.closest('.working-issue-timer-btn');
      const button = logBtn || timerBtn;
      if (!button) return;
      // The click is the button's alone, not the row's or the section's.
      event.stopPropagation();
      const issue = rows[Number(button.closest('.working-issue')?.dataset.rowIndex)];
      if (!issue) return;
      if (logBtn) onLogWork(issue);
      else runTimerAction(timer, timerBtn.dataset.timerAction, issue);
    });
  }
  return list;
}

/**
 * A custom view's count for its tab, once its search has answered (or while it's searched again,
 * its issues shown meanwhile): "6", or "20+" when more issues match than it lists; none while it's
 * first searched, after a failure, or while its field is unavailable.
 * @param {{ unavailable: boolean, result: object | null }} view
 * @returns {string | null}
 */
function viewCountLabel(view) {
  const result = view.result;
  if (view.unavailable || !(result?.status === 'ready' || (result?.status === 'loading' && result.stale))) return null;
  return result.hasMore ? `${result.issues.length}+` : String(result.issues.length);
}

const COUNT_FORMAT = new Intl.NumberFormat('en-US');

// Said to assistive technology about a custom view's tab, when the tabs can be moved.
export const VIEW_MOVE_HINT = 'Alt+Shift+Left or Right Arrow moves this view.';
// Listed in the keyboard shortcuts drawer; the view tabs handle the keys themselves.
export const VIEW_TAB_SHORTCUTS = [
  { id: 'views.move-left', description: 'Move the focused custom view\'s tab left', category: 'Views', keys: [['Alt', 'Shift', '←']] },
  { id: 'views.move-right', description: 'Move the focused custom view\'s tab right', category: 'Views', keys: [['Alt', 'Shift', '→']] }
];
// How far the pointer moves before pressing a tab becomes dragging it.
const DRAG_THRESHOLD_PX = 5;

/**
 * Builds the view tabs, side by side: Active first, then the custom views, each with its count (Active
 * once its issues are in, a custom view once searched), then the selected custom view's edit button
 * and + for a new view. A tablist (WAI-ARIA tabs): the selected tab is the one in the tab order, and
 * the arrow keys, Home, and End choose another. Choosing a tab reports it through `views.onSelect`;
 * the page renders the result.
 *
 * With `views.canReorder`, a custom view's tab can be dragged left or right, across rows when the
 * tabs wrap: the tab fades and a line shows where it would go; Escape cancels. Pressing a tab only
 * becomes a drag once the pointer has moved a few pixels, and a drag never chooses the tab. Alt+Shift
 * with the Left or Right Arrow moves the focused custom view's tab one place. Active never moves,
 * and nothing goes before it. A move is reported through `views.onMove`.
 *
 * @param {object} views - renderWorkingIssues()'s `views`
 * @param {object | null} selectedView - The selected custom view; null for Active
 * @param {number | null} activeCount - Active's rows, null until Jira's issues are in
 * @returns {HTMLElement}
 */
function renderViewTabs(views, selectedView, activeCount) {
  const tabs = [
    { id: ALL_VIEW_ID, name: ALL_VIEW_NAME, unavailable: false, count: activeCount === null ? null : String(activeCount) },
    ...views.items.map((view) => ({ ...view, count: viewCountLabel(view) }))
  ];
  const selectedId = selectedView?.id ?? ALL_VIEW_ID;
  const movable = Boolean(views.canReorder && views.onMove);
  const customIds = views.items.map((view) => view.id);
  const buttons = tabs.map((view) => {
    const selected = view.id === selectedId;
    const custom = view.id !== ALL_VIEW_ID;
    return h('button', {
      type: 'button',
      role: 'tab',
      id: `workingIssuesViewTab-${view.id}`,
      class: `working-issues-view-tab${selected ? ' is-selected' : ''}${view.unavailable ? ' is-unavailable' : ''}${custom && movable ? ' is-movable' : ''}`,
      'data-view': view.id,
      'data-focus-key': `view:${view.id}`,
      'aria-controls': 'workingIssuesViewPanel',
      'aria-selected': String(selected),
      'aria-describedby': custom && movable ? 'workingIssuesViewMoveHint' : undefined,
      'aria-keyshortcuts': custom && movable ? 'Alt+Shift+ArrowLeft Alt+Shift+ArrowRight' : undefined,
      tabindex: selected ? '0' : '-1',
      title: view.unavailable ? VIEW_FIELD_UNAVAILABLE : view.description
    },
      h('span', { class: 'working-issues-view-tab-name' }, view.name),
      view.count !== null && h('span', { class: 'working-issues-view-tab-count' }, ` (${view.count})`),
      view.unavailable && h('span', { class: 'sr-only' }, ', field unavailable'));
  });
  const customButtons = buttons.slice(1);

  const tablist = h('div', { class: 'working-issues-view-tabs', role: 'tablist', 'aria-label': 'Views of Issues' }, buttons);
  const select = (id) => {
    if (id !== selectedId) views.onSelect(id);
  };
  /** Moves a custom view to a position among the custom views, when that changes anything. */
  const move = (id, toIndex) => {
    const from = customIds.indexOf(id);
    const to = Math.max(0, Math.min(customIds.length - 1, toIndex));
    if (from < 0 || to === from) return;
    views.onMove(id, to);
  };

  // A drag in progress: { id, pointerId, x, y, dragging, drop }. A drag that ends swallows the
  // click that follows it, so it never chooses the tab.
  let drag = null;
  let swallowClick = false;
  const clearIndicator = () => {
    for (const button of buttons) button.classList.remove('is-dragging', 'is-drop-before', 'is-drop-after');
    tablist.classList.remove('is-reordering');
  };
  /** The drop position under the pointer, among the custom views' tabs, as their boxes are now. */
  const dropAt = (x, y) => dropPosition(customButtons.map((button) => {
    const box = button.getBoundingClientRect();
    return { id: button.dataset.view, left: box.left, right: box.right, top: box.top, bottom: box.bottom };
  }), { x, y });
  const endDrag = () => {
    clearIndicator();
    drag = null;
  };

  if (movable) {
    tablist.addEventListener('pointerdown', (event) => {
      swallowClick = false;
      const tab = event.target.closest('[role="tab"]');
      if (!tab || tab.dataset.view === ALL_VIEW_ID || (event.button ?? 0) !== 0 || customIds.length < 2) return;
      drag = { id: tab.dataset.view, pointerId: event.pointerId, x: event.clientX, y: event.clientY, dragging: false, drop: null };
    });
    tablist.addEventListener('pointermove', (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      if (!drag.dragging) {
        if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < DRAG_THRESHOLD_PX) return;
        drag.dragging = true;
        const tab = customButtons.find((button) => button.dataset.view === drag.id);
        tab.classList.add('is-dragging');
        tablist.classList.add('is-reordering');
        // The pointer stays the tablist's, even outside it, until it's released.
        tablist.setPointerCapture?.(event.pointerId);
      }
      // No text selection, no scrolling, while dragging.
      event.preventDefault();
      drag.drop = dropAt(event.clientX, event.clientY);
      for (const button of customButtons) {
        const isTarget = drag.drop && button.dataset.view === drag.drop.id && button.dataset.view !== drag.id;
        button.classList.toggle('is-drop-before', Boolean(isTarget && !drag.drop.after));
        button.classList.toggle('is-drop-after', Boolean(isTarget && drag.drop.after));
      }
    });
    tablist.addEventListener('pointerup', (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const { id, dragging, drop } = drag;
      endDrag();
      if (!dragging) return;
      swallowClick = true;
      if (!drop) return;
      // The drop's index counts the dragged tab where it was: one less once it's taken out before it.
      const from = customIds.indexOf(id);
      move(id, drop.index > from ? drop.index - 1 : drop.index);
    });
    tablist.addEventListener('pointercancel', endDrag);
  }

  tablist.addEventListener('click', (event) => {
    const tab = event.target.closest('[role="tab"]');
    if (!tab) return;
    event.stopPropagation();
    if (swallowClick) {
      swallowClick = false;
      return;
    }
    select(tab.dataset.view);
  });
  // Arrow keys, Home, and End move to another tab and choose it (WAI-ARIA tabs pattern). Focus moves
  // first, so it's on the new tab once the section is drawn again. Alt+Shift with an arrow moves the
  // focused custom view's tab instead, and Escape cancels a drag.
  tablist.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && drag?.dragging) {
      event.preventDefault();
      event.stopPropagation();
      endDrag();
      swallowClick = true;
      return;
    }
    if (event.altKey && event.shiftKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      event.stopPropagation();
      const id = event.target.closest?.('[role="tab"]')?.dataset.view;
      if (movable && id && id !== ALL_VIEW_ID) move(id, customIds.indexOf(id) + (event.key === 'ArrowRight' ? 1 : -1));
      return;
    }
    const index = buttons.findIndex((tab) => tab.dataset.view === selectedId);
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: buttons.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    const target = buttons[(next + buttons.length) % buttons.length];
    target.focus();
    select(target.dataset.view);
  });

  const editButton = selectedView ? tabEditButton({
    action: 'edit-view', focusKey: 'view-edit', label: `Edit the ${selectedView.name} view`, title: 'Edit view',
    onClick: () => views.onEdit(selectedView.id)
  }) : null;
  const addButton = views.canCreate ? tabAddButton({
    action: 'add-view', focusKey: 'view-add', label: 'New custom view', title: 'New view',
    onClick: () => views.onCreate()
  }) : null;

  return h('div', { class: 'working-issues-viewbar' }, tablist, editButton, addButton,
    movable && h('span', { id: 'workingIssuesViewMoveHint', class: 'sr-only' }, VIEW_MOVE_HINT));
}

/**
 * The selected custom view's contents in the list: what it searches ("Jira search: Reporter is Me"),
 * then its own search's issues (the first CUSTOM_VIEW_RESULT_LIMIT), saying when more match, or why
 * there are none: still searching, nothing matches, Jira failed (with Retry), or its field is gone
 * (with Edit view). While it's searched again, and after that search fails, the issues it showed
 * stay (`stale`), with a spinner, or the error, above them.
 *
 * @param {object} view - One of renderWorkingIssues()'s `views.items`
 * @param {object} views - renderWorkingIssues()'s `views`
 * @param {object} options
 * @param {string} options.baseUrl
 * @param {(issue: object) => void} [options.onLogWork]
 * @param {object} [options.timer]
 * @returns {DocumentFragment}
 */
function renderViewResults(view, views, { baseUrl, onLogWork, timer }) {
  const result = view.result;
  /** The issues, and whether more match than are listed. */
  const issues = () => {
    const list = renderIssueList(result.issues, { baseUrl, onLogWork, timer, scope: 'view-row:' });
    // More match than the view lists: say so, with Jira's count where it gives one.
    const shown = COUNT_FORMAT.format(result.issues.length);
    return fragment(
      list,
      !list && h('p', { class: 'working-issues-empty' }, VIEW_NO_MATCHES),
      result.hasMore && h('p', { class: 'working-issues-view-more' }, result.total !== null
        ? `Showing the first ${shown} of ${COUNT_FORMAT.format(result.total)} matching issues.`
        : `Showing the first ${shown} matching issues.`));
  };
  let content;
  if (view.unavailable) {
    // A view whose field is gone says so, with Edit to choose another; it never falls back to Active.
    const editViewButton = h('button', { type: 'button', class: 'btn btn-secondary btn-sm', 'data-focus-key': 'view-edit-unavailable' }, 'Edit view');
    editViewButton.addEventListener('click', (event) => {
      event.stopPropagation();
      views.onEdit(view.id);
    });
    content = h('div', { class: 'working-issues-message', role: 'status' }, h('p', {}, VIEW_FIELD_UNAVAILABLE), editViewButton);
  } else if (result?.status === 'error') {
    const retryViewButton = h('button', { type: 'button', class: 'btn btn-secondary btn-sm', 'data-focus-key': 'view-retry' }, 'Retry');
    retryViewButton.addEventListener('click', (event) => {
      event.stopPropagation();
      views.onRefresh(view.id);
    });
    content = fragment(
      h('div', { class: 'working-issues-message', role: 'status' }, h('p', {}, result.message), retryViewButton),
      // What the view showed before stays below, as it was.
      result.stale && issues());
  } else if (result?.status === 'ready') {
    content = issues();
  } else if (result?.stale) {
    content = fragment(
      h('p', { class: 'working-issues-view-updating', role: 'status' },
        h('span', { class: 'working-issues-spinner', 'aria-hidden': 'true' }), VIEW_UPDATING),
      issues());
  } else {
    content = h('p', { class: 'working-issues-empty' }, VIEW_SEARCHING);
  }
  // Where the issues come from: the view's own Jira search, not Active's.
  return fragment(
    h('p', { class: 'working-issues-view-query' },
      h('span', { class: 'working-issues-view-query-label' }, 'Jira search:'), ` ${view.description}`),
    content);
}

// Each group's icon, before its title (decorative): list-checks for Issues, clock for Pending
// Worklogs, a clock turning back for Timesheet History.
const GROUPS = [
  { id: 'active', label: 'Issues', icon: () => [
    svg('path', { d: 'm3 17 2 2 4-4' }), svg('path', { d: 'm3 7 2 2 4-4' }),
    svg('path', { d: 'M13 6h8' }), svg('path', { d: 'M13 12h8' }), svg('path', { d: 'M13 18h8' })] },
  { id: 'pending', label: 'Worklog Queue', icon: () => [
    svg('circle', { cx: '12', cy: '12', r: '10' }), svg('polyline', { points: '12 6 12 12 16 14' })] },
  { id: 'history', label: 'Timesheet History', icon: () => [
    svg('path', { d: 'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8' }), svg('path', { d: 'M3 3v5h5' }),
    svg('path', { d: 'M12 7v5l4 2' })] }
];

// Said to assistive technology about a group's header button, when the groups can be moved.
export const GROUP_MOVE_HINT = 'Alt+Shift+Up or Down Arrow moves this group.';
// The drag handle's tooltip.
export const GROUP_HANDLE_TITLE = 'Drag to move';
// Listed in the keyboard shortcuts drawer; the group headers handle the keys themselves.
export const GROUP_SHORTCUTS = [
  { id: 'groups.move-up', description: 'Move the focused My Work group up', category: 'Views', keys: [['Alt', 'Shift', '↑']] },
  { id: 'groups.move-down', description: 'Move the focused My Work group down', category: 'Views', keys: [['Alt', 'Shift', '↓']] }
];

/**
 * The groups in `order` (by ID), those it doesn't name after them in their default order.
 * @param {string[]} [order]
 * @returns {Array<{ id: string, label: string }>}
 */
function orderedGroups(order = []) {
  const rank = (id) => {
    const index = Array.isArray(order) ? order.indexOf(id) : -1;
    return index < 0 ? GROUPS.length + GROUPS.findIndex((group) => group.id === id) : index;
  };
  return [...GROUPS].sort((a, b) => rank(a.id) - rank(b.id));
}

/** The group elements in a container (the section's body), in their order on the page. */
const groupElements = (container) => [...(container?.children ?? [])].filter((el) => el.classList.contains('working-issues-group'));

/**
 * Puts group elements in this order, in their container, moving the elements themselves: their
 * contents, state, and listeners are kept. Focus inside a moved group stays where it was.
 * @param {HTMLElement[]} groups
 */
function placeGroups(groups) {
  const container = groups[0]?.parentNode;
  if (!container) return;
  const doc = container.ownerDocument;
  const focused = doc?.activeElement;
  container.append(...groups);
  if (focused && doc.activeElement !== focused && groups.some((group) => group.contains?.(focused) ?? group === focused)) focused.focus();
}

/**
 * Puts the My Work groups already on the page in a new order, in place: nothing is drawn again, so
 * each group keeps its contents, its expanded or collapsed state, and focus. For an order changed in
 * another tab; the next render draws them in that order too, from its `groupOrder`.
 * @param {HTMLElement} section - As passed to renderWorkingIssues()
 * @param {string[]} order - Group IDs
 */
export function orderWorkingIssuesGroups(section, order) {
  const groups = groupElements(section.querySelector('.working-issues-body'));
  const ids = orderedGroups(order).map((group) => group.id);
  const sorted = [...groups].sort((a, b) => ids.indexOf(a.dataset.group) - ids.indexOf(b.dataset.group));
  if (sorted.some((group, index) => group !== groups[index])) placeGroups(sorted);
}

/** The six-dot grip of a group's drag handle. */
const gripIcon = () => svg('svg', { class: 'working-issues-group-grip', viewBox: '0 0 10 16', fill: 'currentColor', 'aria-hidden': 'true' },
  ...[3, 8, 13].flatMap((cy) => [svg('circle', { cx: '3', cy: String(cy), r: '1.5' }), svg('circle', { cx: '7', cy: String(cy), r: '1.5' })]));

/**
 * Builds the Issues and Pending Worklogs groups, one below the other (Pending Worklogs with the
 * pending worklogs), in `groupOrder`. Each has a header button that expands and collapses that group
 * only; both can be open, or closed, at once. The headers, with their counts, show either way.
 * Expanding or collapsing never changes the timer or a pending worklog.
 *
 * Each header counts what its group lists: "Issues (5) · Active" the selected view's issues (Active's
 * rows include the running timer's issue when Jira doesn't list it; a custom view's "20+" when more
 * match), followed by that view's name in blue, with the view tabs; "Pending Worklogs (2) · Ready" the selected classification tab's pending worklogs (Ready
 * unless another is chosen), one per stopped session, so two sessions on one issue count twice,
 * followed by that tab's name in its color. Its total time, on the right, is the same tab's.
 * Collapsed or not, the headers are the same.
 *
 * With `onGroupMove` and both groups, each header starts with a drag handle, the only place a drag
 * starts (a click on the rest of the header still expands and collapses the group). Dragged a few
 * pixels, the group fades and a line shows where it would go; Escape cancels. Alt+Shift with the Up
 * or Down Arrow on a header button moves its group one place. A move puts the groups in their new
 * order in place, says so through `announcer`, and reports the order through `onGroupMove`.
 *
 * @param {object | undefined} pending - renderWorkingIssues()'s `pending` options
 * @param {string | null} activeCount - What the Issues list shows; none while a custom view is searched
 * @param {DocumentFragment} activeContent - The Issues group's contents
 * @param {object} options
 * @param {{ active?: boolean, pending?: boolean }} options.groupsExpanded - Each group is expanded unless `false`
 * @param {(group: 'active' | 'pending', expanded: boolean) => void} [options.onGroupToggle]
 * @param {string[]} [options.groupOrder]
 * @param {(order: string[]) => void} [options.onGroupMove]
 * @param {HTMLElement | null} [options.announcer] - The section's status region
 * @param {string | null} [options.viewName] - The selected Issues view's name, for its header; none
 *   without view tabs
 * @param {object} [options.history] - renderWorkingIssues()'s `history`; no Timesheet History group without it
 * @returns {DocumentFragment}
 */
function renderWorkingIssuesGroups(pending, activeCount, activeContent, { groupsExpanded, onGroupToggle, groupOrder, onGroupMove, announcer, viewName = null, history }) {
  const shown = orderedGroups(groupOrder).filter(({ id }) => id === 'active' || (id === 'pending' && pending) || (id === 'history' && history));
  const movable = Boolean(onGroupMove) && shown.length > 1;
  const labels = Object.fromEntries(GROUPS.map(({ id, label }) => [id, label]));

  // A drag in progress: { group, handle, container, pointerId, x, y, dragging, drop }, `drop` the
  // index (among the groups as they are) the group would go before. A drag that ends swallows the
  // click the browser sends right after it.
  let drag = null;
  let swallowClick = false;

  /** Moves a group to a position among the groups (as they are once it's taken out), in place. */
  const move = (group, toIndex) => {
    const groups = groupElements(group.parentNode);
    const from = groups.indexOf(group);
    const to = Math.max(0, Math.min(groups.length - 1, toIndex));
    if (from < 0 || to === from) return;
    const others = groups.filter((other) => other !== group);
    const order = [...others.slice(0, to), group, ...others.slice(to)];
    placeGroups(order);
    if (announcer) announcer.textContent = `Moved ${labels[group.dataset.group]} to position ${to + 1} of ${order.length}.`;
    onGroupMove(order.map((el) => el.dataset.group));
  };

  const onEscape = (event) => {
    if (event.key !== 'Escape' || !drag?.dragging) return;
    event.preventDefault();
    event.stopPropagation();
    endDrag();
  };
  function endDrag() {
    if (!drag) return;
    const { group, handle, container, pointerId } = drag;
    drag = null;
    // The container it started in: a render meanwhile replaces the groups, never the container.
    for (const el of [group, ...groupElements(container)]) el.classList.remove('is-dragging', 'is-drop-before', 'is-drop-after');
    container?.classList.remove('is-reordering-groups');
    group.ownerDocument?.removeEventListener('keydown', onEscape, true);
    if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId);
  }

  /** Lets a group be dragged by its handle, with a mouse, a pen, or touch. */
  const makeDraggable = (group, handle) => {
    handle.addEventListener('pointerdown', (event) => {
      if ((event.button ?? 0) !== 0 || drag) return;
      swallowClick = false;
      // Pressing the handle starts nothing else (the CSS also keeps it from selecting text).
      event.preventDefault();
      drag = { group, handle, container: group.parentNode, pointerId: event.pointerId, x: event.clientX, y: event.clientY, dragging: false, drop: null };
      // The pointer stays the handle's, even outside it, until it's released.
      handle.setPointerCapture?.(event.pointerId);
    });
    handle.addEventListener('pointermove', (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const groups = groupElements(group.parentNode);
      if (!drag.dragging) {
        if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < DRAG_THRESHOLD_PX) return;
        drag.dragging = true;
        group.classList.add('is-dragging');
        drag.container?.classList.add('is-reordering-groups');
        group.ownerDocument?.addEventListener('keydown', onEscape, true);
      }
      // No scrolling while dragging.
      event.preventDefault();
      // Before the first group whose middle is below the pointer; after the last otherwise.
      const index = groups.findIndex((el) => {
        const box = el.getBoundingClientRect();
        return event.clientY < (box.top + box.bottom) / 2;
      });
      const drop = index < 0 ? groups.length : index;
      const from = groups.indexOf(group);
      // Just before or just after itself: nothing would move, so no line.
      drag.drop = drop === from || drop === from + 1 ? null : drop;
      groups.forEach((el, i) => {
        el.classList.toggle('is-drop-before', drag.drop !== null && i === drag.drop);
        el.classList.toggle('is-drop-after', drag.drop === groups.length && i === groups.length - 1);
      });
    });
    handle.addEventListener('pointerup', (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const { dragging, drop } = drag;
      const from = groupElements(group.parentNode).indexOf(group);
      endDrag();
      if (!dragging) return;
      // The click that follows the release, if any, comes before any timer.
      swallowClick = true;
      setTimeout(() => { swallowClick = false; }, 0);
      // The drop's index counts the dragged group where it was: one less once it's taken out before it.
      if (drop !== null) move(group, drop > from ? drop - 1 : drop);
    });
    handle.addEventListener('pointercancel', endDrag);
    handle.addEventListener('lostpointercapture', (event) => {
      if (drag && event.pointerId === drag.pointerId) endDrag();
    });
  };

  /**
   * The selected tab's name and count after a group's title, in the tab's color (blue Pending, amber
   * On Hold, the selected view tab's blue for a view or a custom group): a grey dot, then "Pending (2)". The dot is only seen; the
   * name and count are read. On a narrow window the name gives way (an ellipsis), never the count.
   */
  const renderGroupClassification = ({ tone, name }, count) => {
    const text = count === null ? name : `${name} (${count})`;
    // The spaces aren't drawn (the button's gap spaces the parts) but make the text "Worklog Queue · Pending (2)".
    return h('span', { class: `working-issues-group-classification is-${tone}`, title: text }, ' ',
      h('span', { class: 'working-issues-group-separator', 'aria-hidden': 'true' }, '·'), ' ',
      h('span', { class: 'working-issues-group-classification-name' }, name),
      count !== null && [' ', h('span', { class: 'working-issues-group-count' }, `(${count})`)]);
  };

  // What the Worklog Queue header counts and totals: the selected group's tab.
  const pendingTab = pending ? pendingTabTotals(pending.entries, pending.tab, pending.groups) : null;

  // What the Timesheet History header names, counts, and totals: the period shown (in the view tabs'
  // blue, as it's what's chosen), once its worklogs are in.
  const historyHeader = history?.header();

  return fragment(shown.map(({ id, label, icon }) => {
    const count = id === 'active' ? activeCount
      : id === 'history' ? (historyHeader.count === null ? null : String(historyHeader.count))
        : String(pendingTab.count);
    const named = id === 'pending' ? { tone: pendingTab.tone, name: pendingTab.label }
      : id === 'history' ? { tone: 'view', name: historyHeader.label }
        : viewName ? { tone: 'view', name: viewName } : null;
    const toggle = h('button', {
      type: 'button',
      id: `workingIssuesGroupToggle-${id}`,
      class: 'working-issues-group-toggle',
      'aria-controls': `workingIssuesGroup-${id}`,
      'aria-describedby': movable ? `workingIssuesGroupMoveHint-${id}` : undefined,
      'aria-keyshortcuts': movable ? 'Alt+Shift+ArrowUp Alt+Shift+ArrowDown' : undefined,
      'data-group': id,
      'data-focus-key': `group:${id}`
    },
      svg('svg', { class: 'working-issues-group-chevron', ...ICON_STROKE, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
        svg('polyline', { points: '6 9 12 15 18 9' })),
      svg('svg', { class: `working-issues-group-icon is-${id}`, ...ICON_STROKE, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' },
        ...icon()),
      // A header that names a selected tab (Worklog Queue's classification, Issues' view) gives its count
      // to that name, in the tab's color: "Worklog Queue · Pending (2)"; without one, the title has it.
      h('span', { class: 'working-issues-group-title' }, named || count === null ? label : `${label} (${count})`),
      named && renderGroupClassification(named, count));
    const groupBody = h('div', { id: `workingIssuesGroup-${id}`, class: 'working-issues-group-body' },
      // Timesheet History is one element for the page, put back here each time (src/ui/worklogHistory.js).
      id === 'active' ? activeContent : id === 'history' ? history.element : renderPendingWorklogs({
        entries: pending.entries, site: pending.site, now: pending.now,
        onEdit: pending.onEdit, onDiscard: pending.onDiscard, onSubmit: pending.onSubmit,
        tab: pending.tab, onSelectTab: pending.onSelectTab, onMenu: pending.onMenu, selection: pending.selection,
        groups: pending.groups, groupActions: pending.groupActions, justSaved: pending.justSaved, timer: pending.timer,
        timeFormat: pending.timeFormat
      }));
    // Pointer-only: keyboard users move the group from its header button.
    const handle = movable ? h('span', { class: 'working-issues-group-handle', title: GROUP_HANDLE_TITLE, 'aria-hidden': 'true' }, gripIcon()) : null;
    // Pending Worklogs' total time, at the far right of its header (beside the button, so its name
    // stays the title and count); a click on it toggles the group like the rest of the header.
    const total = id === 'pending' ? renderPendingTotal(pendingTab)
      : id === 'history' && historyHeader.seconds !== null && renderHistoryTotal(historyHeader);
    const header = h('div', { class: 'working-issues-group-header' },
      handle,
      h('h4', { class: 'working-issues-group-heading' }, toggle),
      total,
      movable && h('span', { id: `workingIssuesGroupMoveHint-${id}`, class: 'sr-only' }, GROUP_MOVE_HINT));
    const group = h('div', { class: `working-issues-group is-${id}`, 'data-group': id }, header, groupBody);

    const setExpanded = (isExpanded) => {
      toggle.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
      group.classList.toggle('is-collapsed', !isExpanded);
      groupBody.classList.toggle('hidden', !isExpanded);
    };
    setExpanded(groupsExpanded[id] !== false);

    header.addEventListener('click', (event) => {
      // The click is this group's alone, not the section's.
      event.stopPropagation();
      // The handle drags; it never expands or collapses the group, nor does the click a drag ends with.
      if (swallowClick) {
        swallowClick = false;
        return;
      }
      if (handle && event.target.closest?.('.working-issues-group-handle')) return;
      const isExpanded = toggle.getAttribute('aria-expanded') !== 'true';
      setExpanded(isExpanded);
      onGroupToggle?.(id, isExpanded);
    });

    if (movable) {
      makeDraggable(group, handle);
      header.addEventListener('keydown', (event) => {
        if (!event.altKey || !event.shiftKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
        event.preventDefault();
        event.stopPropagation();
        move(group, groupElements(group.parentNode).indexOf(group) + (event.key === 'ArrowDown' ? 1 : -1));
      });
    }
    return group;
  }));
}

/**
 * The Pending Worklogs header's total: the selected classification tab's time, summed from the same
 * entries the group lists, so it changes with them. "0h 00m", fainter, when the tab is empty.
 * @param {{ label: string, count: number, seconds: number }} totals - pendingTabTotals()
 * @returns {HTMLElement}
 */
function renderPendingTotal({ label, count, seconds }) {
  const text = formatPendingTotal(seconds);
  return h('span', {
    class: `working-issues-group-total${count === 0 ? ' is-empty' : ''}`,
    title: `Total time in ${label}: ${text}`
  }, text);
}

/**
 * The Timesheet History header's total: the time of the worklogs submitted in the period shown,
 * whatever the filters, in the Worklog Queue total's style.
 * @param {{ label: string, count: number, seconds: number }} header - The panel's header()
 * @returns {HTMLElement}
 */
function renderHistoryTotal({ label, count, seconds }) {
  const text = formatPendingTotal(seconds);
  return h('span', {
    class: `working-issues-group-total${count === 0 ? ' is-empty' : ''}`,
    title: `Total time submitted in the ${label.toLowerCase()}: ${text}`
  }, text);
}

// Said beside the switch while Active's issues load again, the ones shown staying meanwhile.
export const REFRESHING_ISSUES = 'Updating the issues…';

const RECENTLY_LOGGED_HINT = "Also show issues where you've logged work in the last 14 days, even if they're not currently assigned to you.";

/**
 * The Show Recently Logged Issues switch, Active's own, below the view tabs: the Settings switch's look, smaller, with
 * its label on the left. Keeps focus across re-renders (its focus key), and reports a flip through
 * `onChange`. Beside it, a small spinner while Active's issues are loaded again (the issues shown
 * stay meanwhile), announced through a status region.
 *
 * @param {{ checked: boolean, onChange: (checked: boolean) => void }} recentlyLogged
 * @param {boolean} refreshing - Active's issues are being loaded again
 */
function renderRecentlyLoggedSwitch({ checked, onChange }, refreshing) {
  const input = h('input', {
    type: 'checkbox',
    id: 'recentlyLoggedSwitch',
    class: 'switch-input',
    role: 'switch',
    'aria-describedby': 'recentlyLoggedHint',
    'data-focus-key': 'recently-logged'
  });
  input.checked = Boolean(checked);
  input.addEventListener('change', (event) => {
    event.stopPropagation();
    onChange(input.checked);
  });
  // The checkbox stays just before the drawn switch: `.switch-input:checked + .switch` styles it.
  const label = h('label', { class: 'switch-row working-issues-recent', for: 'recentlyLoggedSwitch', title: RECENTLY_LOGGED_HINT },
    h('span', {}, 'Show recently logged'),
    input,
    h('span', { class: 'switch', 'aria-hidden': 'true' }),
    h('span', { id: 'recentlyLoggedHint', class: 'sr-only' }, RECENTLY_LOGGED_HINT));
  // Outside the label, so it's never part of the switch's name.
  const status = h('span', { class: 'working-issues-recent-status', role: 'status' },
    refreshing && h('span', { class: 'working-issues-spinner', 'aria-hidden': 'true' }),
    refreshing && h('span', { class: 'sr-only' }, REFRESHING_ISSUES));
  return h('div', { class: 'working-issues-recent-row' }, label, status);
}

/**
 * @param {HTMLElement} section
 * @param {boolean} expanded
 */
function setWorkingIssuesExpanded(section, expanded) {
  section.querySelector('.working-issues-toggle').setAttribute('aria-expanded', expanded ? 'true' : 'false');
  section.classList.toggle('is-collapsed', !expanded);
  section.querySelector('.working-issues-body').classList.toggle('hidden', !expanded);
}

/**
 * A day's public holidays, one line per country and holiday:
 * "🇮🇹 Italy · Christmas Day · Fri, Dec 25".
 *
 * @param {{ label: string, holidays?: Array<{ name: string, countryCodes: string[] }> }} holiday
 * @param {{ shortDayName: string, formattedDate: string }} day
 * @param {(countryCode: string) => string} countryName
 * @returns {string[]}
 */
export function holidayLines(holiday, day, countryName) {
  const date = `${day.shortDayName}, ${day.formattedDate}`;
  const entries = holiday.holidays?.length ? holiday.holidays : [{ name: holiday.label, countryCodes: [] }];
  return entries.flatMap(({ name, countryCodes }) => (countryCodes.length
    ? countryCodes.map((code) => `${countryFlag(code)} ${countryName(code)} · ${name} · ${date}`)
    : [`${name} · ${date}`]));
}

/**
 * Shows a weekday card's public holidays (or none) right after the weekday name, on its line (the
 * day number stays on its own line below): country flags only, never the festive icon. One or two
 * countries: their flags; more: the first two flags and "+N" for the others. A card too narrow
 * for that shows the first flag and "+N" for the rest instead (both counts are rendered; the
 * stylesheet picks one by the card's width). The flags' tooltip (on hover, and while the card has
 * focus, as after it's clicked) gives each holiday with its country's flag and name and the date;
 * it's also their accessible label.
 *
 * @param {HTMLElement} dayCard
 * @param {{ dayName: string, shortDayName: string, formattedDate: string }} day
 * @param {{ icon: string, label: string, holidays?: Array<{ name: string, countryCodes: string[] }> } | undefined} holiday
 * @param {(countryCode: string) => string} [countryName]
 */
function showHoliday(dayCard, day, holiday, countryName = (code) => code) {
  setDayCardTitle(dayCard, day);
  const row = dayCard.querySelector('.day-holidays');
  if (!row) return;
  if (!holiday) {
    row.replaceChildren();
    row.removeAttribute('data-tooltip');
    return;
  }
  const countries = indicatorCountries(holiday);
  const flags = countries.slice(0, 2);
  const more = countries.length - flags.length;
  const lines = holidayLines(holiday, day, countryName);
  // Spoken without the flags and date (the card says the date): "Italy, Christmas Day; …".
  const spoken = (holiday.holidays ?? []).flatMap(({ name, countryCodes }) =>
    (countryCodes.length ? countryCodes.map((code) => `${countryName(code)}, ${name}`) : [name])).join('; ') || holiday.label;
  row.dataset.tooltip = lines.join('\n');
  row.replaceChildren(
    h('span', { class: `day-holiday day-holiday-count-${Math.min(countries.length, 3)}`, role: 'img', 'aria-label': `Public holidays: ${spoken}` },
      ...flags.map((code) => h('span', { class: 'day-holiday-flag', 'data-country-code': code }, countryFlag(code))),
      more > 0 && h('span', { class: 'day-holiday-more' }, `+${more}`),
      // For a narrow card: everything after the first flag.
      countries.length > 1 && h('span', { class: 'day-holiday-more day-holiday-more-narrow' }, `+${countries.length - 1}`)));
}

/**
 * Updates the public holidays on the weekday cards already rendered, in place (focus and the
 * selected day's panel are untouched).
 *
 * @param {HTMLElement} container - As passed to renderWeek()
 * @param {{ weekDays: Array<object> }} week
 * @param {Map<string, { icon: string, label: string, holidays?: Array<{ name: string, countryCodes: string[] }> }>} holidays
 * @param {object} [options]
 * @param {(countryCode: string) => string} [options.countryName]
 */
export function updateHolidays(container, week, holidays, { countryName } = {}) {
  for (const day of week.weekDays || []) {
    const dayCard = container.querySelector(`.day-card[data-date-key="${day.dateKey}"]`);
    if (dayCard) showHoliday(dayCard, day, holidays.get(day.dateKey), countryName);
  }
}

/**
 * Marks a weekday card as time off: a subtle striped background (`is-time-off`), and the reason in
 * its tooltip ("Time off: Annual Leave · Trip"). The icon after the weekday name (and its holidays'
 * flags) is the card's own (timeOffMarker()). Display only: the target it takes off is
 * evaluateWeek()'s (src/worklog/workingHours.js), shown by showDayTarget().
 *
 * @param {HTMLElement} dayCard
 * @param {{ dayName: string, formattedDate: string }} day
 * @param {Array<{ reason: string, description: string }> | undefined} periods - The day's time off
 */
function showTimeOff(dayCard, day, periods) {
  const label = periods?.length ? `Time off: ${timeOffLabel(periods)}` : '';
  dayCard.classList.toggle('is-time-off', Boolean(label));
  if (label) dayCard.dataset.timeOffNote = label;
  else delete dayCard.dataset.timeOffNote;
  setDayCardTitle(dayCard, day);
}

/**
 * A time off day's icon, after the weekday name and its holidays' flags, labeled with the reason.
 * @param {Array<{ reason: string, description: string }>} periods
 */
function timeOffMarker(periods) {
  return h('span', { class: 'day-time-off', role: 'img', 'aria-label': `Time off: ${timeOffLabel(periods)}` },
    timeOffIcon('day-time-off-icon'));
}

/**
 * The time off icon: a calendar with a cross.
 * @param {string} className
 */
export function timeOffIcon(className) {
  return svg('svg', { class: className, ...ICON_STROKE, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
    svg('rect', { x: '3', y: '4', width: '18', height: '18', rx: '2' }),
    svg('line', { x1: '16', y1: '2', x2: '16', y2: '6' }),
    svg('line', { x1: '8', y1: '2', x2: '8', y2: '6' }),
    svg('line', { x1: '3', y1: '10', x2: '21', y2: '10' }),
    svg('line', { x1: '10', y1: '14', x2: '14', y2: '18' }),
    svg('line', { x1: '14', y1: '14', x2: '10', y2: '18' }));
}

/**
 * A time off entry in the selected day's list, after its worklogs: its reason where a worklog has
 * its issue ("Annual Leave"), its days (one, a full day; or its dates, with how many calendar days
 * and working days they are, as the time off panel and Timesheet History count them), "All
 * connections" for an entry for every connection (one for the connection in use says nothing more),
 * its description, and "Time off" where a worklog has its duration (it's
 * never worked time), then its edit and delete buttons.
 *
 * @param {{ id: string, startDate: string, endDate: string, reason: string, description: string, scope: string }} entry
 * @param {{ editable?: boolean, deletable?: boolean, editing?: boolean, workingDays?: (entry: object) => number | null }} [options] -
 *   `workingDays`: how many of its days are working days, or null when they can't be counted (then only its calendar days)
 * @returns {HTMLElement}
 */
export function renderTimeOffEntry(entry, { editable = false, deletable = false, editing = false, workingDays } = {}) {
  const reason = reasonLabel(entry.reason);
  const days = periodDays(entry).length;
  const dates = formatPeriodDates(entry);
  const working = days === 1 ? null : workingDays?.(entry) ?? null;
  const when = days === 1 ? 'Full day'
    : [dates, `${days} calendar days`, working !== null && `${working} ${working === 1 ? 'working day' : 'working days'}`].filter(Boolean).join(' \u00b7 ');
  // Every entry listed applies to the connection in use: only one for every connection says so.
  const scope = entry.scope === TIME_OFF_ALL_CONNECTIONS ? 'All connections' : '';
  return h('div', { class: `time-off-entry${editing ? ' is-editing' : ''}`, 'data-time-off-id': entry.id },
    // The icon beside the text, centered on all of its lines (however many they wrap to).
    h('div', { class: 'time-off-entry-main' },
      h('span', { class: 'time-off-entry-icon', 'aria-hidden': 'true' }, timeOffIcon('time-off-entry-icon-svg')),
      h('div', { class: 'time-off-entry-body' },
        h('span', { class: 'time-off-entry-reason' }, reason),
        h('span', { class: 'time-off-entry-meta' }, [when, scope].filter(Boolean).join(' \u00b7 ')),
        entry.description && h('span', { class: 'time-off-entry-description' }, entry.description))),
    h('div', { class: 'time-off-entry-side' },
      h('span', { class: 'time-off-entry-badge' }, 'Time off'),
      renderTimeOffActions(entry, { editable, deletable })));
}

/**
 * A time off entry's edit and delete buttons (each with its ID in `data-time-off-id`), as in the
 * day's list and in Timesheet History; null without either.
 * @param {{ id: string, startDate: string, endDate: string, reason: string }} entry
 * @param {{ editable?: boolean, deletable?: boolean, className?: string }} [options] - `className`: added to the group's
 * @returns {HTMLElement | null}
 */
export function renderTimeOffActions(entry, { editable = false, deletable = false, className = '' } = {}) {
  if (!editable && !deletable) return null;
  const name = `${reasonLabel(entry.reason)}, ${formatPeriodDates(entry)}`;
  return h('div', { class: `worklog-actions${className ? ` ${className}` : ''}` },
    editable && h('button', { type: 'button', class: 'time-off-edit-btn', 'data-time-off-id': entry.id, 'aria-label': `Edit time off: ${name}`, title: 'Edit time off' },
      buttonIcon(
        svg('path', { d: 'M12 20h9' }),
        svg('path', { d: 'M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z' }))),
    deletable && h('button', { type: 'button', class: 'time-off-delete-btn', 'data-time-off-id': entry.id, 'aria-label': `Delete time off: ${name}`, title: 'Delete time off' },
      buttonIcon(
        svg('polyline', { points: '3 6 5 6 21 6' }),
        svg('path', { d: 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' }),
        svg('path', { d: 'M10 11v6' }),
        svg('path', { d: 'M14 11v6' }),
        svg('path', { d: 'M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2' }))));
}

/**
 * A weekday card's tooltip: its date, then its target, when it has one.
 * @param {HTMLElement} dayCard
 * @param {{ dayName: string, formattedDate: string }} day
 */
function setDayCardTitle(dayCard, day) {
  dayCard.title = [`${day.dayName}, ${day.formattedDate}`, dayCard.dataset.timeOffNote, dayCard.dataset.targetNote].filter(Boolean).join('\n');
}

const formatTotal = (seconds) => formatDuration(seconds, { padZeroMinutes: true, alwaysShowHours: true });
// The weekly progress footer's target and remaining time: "32h", "10h 15m", "45m", "0h".
const formatCompact = (seconds) => formatDuration(seconds, { zeroLabel: '0h' });

/**
 * Today's target, for the weekly progress footer, from the same evaluation as its weekday card:
 * "6h today", or why there's none ("Public holiday", "Non-working day"); null when the week shown
 * doesn't have today.
 * @param {{ days: Map<string, { timing: string, targetSeconds: number, holidayOff: boolean }> }} targets - From evaluateWeek()
 * @returns {{ label: string, title: string } | null}
 */
function todayTarget(targets) {
  const today = [...targets.days.values()].find((day) => day.timing === 'today');
  if (!today) return null;
  if (today.targetSeconds > 0) return { label: `${formatCompact(today.targetSeconds)} daily target`, title: `Today's target: ${formatTotal(today.targetSeconds)}` };
  if (today.holidayOff) return { label: 'Public holiday', title: 'Today is a public holiday: no target' };
  if (today.timeOff) return { label: 'Time off', title: 'Today is time off: no target' };
  return { label: 'Non-working day', title: 'Today is a non-working day: no target' };
}

/**
 * What's left to log of a week's target, in seconds: never less than 0, once it's reached or passed.
 * @param {{ differenceSeconds: number }} targets - evaluateWeek()'s logged time minus the week's target
 */
const remainingSeconds = (targets) => Math.max(0, -targets.differenceSeconds);

/**
 * What a day's card says about its target: "3h 00m of 4h 00m · Below target", "Public holiday · No
 * target", "Non-working day".
 * @param {{ status: string, loggedSeconds: number, targetSeconds: number, holidayOff: boolean }} target
 */
function targetNote(target) {
  if (target.status === 'off') {
    if (target.holidayOff) return 'Public holiday · No target';
    return target.timeOff ? 'Time off · No target' : 'Non-working day · No target';
  }
  return `${formatTotal(target.loggedSeconds)} of ${formatTotal(target.targetSeconds)} · ${TARGET_STATUS_LABELS[target.status]}`;
}

/**
 * Marks an element with a day's status against its target (`target-<status>`), which the
 * stylesheet colors (in the status colors chosen in Settings); none without one.
 * @param {HTMLElement} element
 * @param {string | undefined} status - From classifyDay() (src/worklog/workingHours.js)
 */
export function setTargetStatusClass(element, status) {
  for (const known of TARGET_STATUSES) element.classList.remove(`target-${known}`);
  if (status) element.classList.add(`target-${status}`);
}

/**
 * Shows a day's standing against its target on its card: the duration's and progress bar's color
 * (a class, `target-<status>`), the bar filled at the target, and the tooltip and spoken status. A
 * working day a counted public holiday takes off is greyed out, as a weekend is (`is-holiday-off`).
 * Without a target (`target` undefined: the week isn't loaded, or there are no targets), the card
 * is as it's always been, its bar full at 8 hours.
 *
 * @param {HTMLElement} dayCard
 * @param {{ dayName: string, formattedDate: string, totalDurationSeconds: number }} day
 * @param {{ status: string, loggedSeconds: number, targetSeconds: number, holidayOff: boolean } | undefined} target
 */
function showDayTarget(dayCard, day, target) {
  setTargetStatusClass(dayCard, target?.status);
  // A working day a public holiday of the primary holiday country takes off: greyed out like a weekend.
  dayCard.classList.toggle('is-holiday-off', Boolean(target?.holidayOff));
  const full = target?.targetSeconds > 0 ? target.targetSeconds : DAY_INDICATOR_FULL_SECONDS;
  const fillPercent = Math.min(100, (day.totalDurationSeconds / full) * 100);
  dayCard.querySelector('.day-indicator-fill')?.setAttribute('style', `width: ${fillPercent.toFixed(1)}%`);
  const spoken = dayCard.querySelector('.day-target-status');
  if (target) {
    dayCard.dataset.targetNote = targetNote(target);
    if (spoken) spoken.textContent = `, ${dayCard.dataset.targetNote}`;
  } else {
    delete dayCard.dataset.targetNote;
    if (spoken) spoken.textContent = '';
  }
  setDayCardTitle(dayCard, day);
}

/**
 * Updates the weekday cards' targets, the weekly progress, and the Weekly Summary's overview already
 * rendered, in place
 * (focus, the selected day's panel, and the view shown are untouched): when public holidays arrive
 * after the week was rendered, or the schedule changes.
 *
 * @param {HTMLElement} container - As passed to renderWeek()
 * @param {{ weekDays: Array<object> }} week
 * @param {ReturnType<typeof import('../worklog/workingHours.js').evaluateWeek> | null} targets
 */
export function updateTargets(container, week, targets) {
  for (const day of week.weekDays || []) {
    const dayCard = container.querySelector(`.day-card[data-date-key="${day.dateKey}"]`);
    if (dayCard) showDayTarget(dayCard, day, targets?.days.get(day.dateKey));
  }
  const panelTotal = container.querySelector('.day-panel-total');
  if (panelTotal) setTargetStatusClass(panelTotal, targets?.days.get(panelTotal.dataset.dateKey)?.status);
  const overview = container.querySelector('.week-overview');
  if (overview) fillWeekOverview(overview, targets);
  const progress = container.querySelector('.week-progress');
  if (progress) fillWeekProgress(progress, targets);
  const dailyTotals = container.querySelector('.week-daily-totals');
  if (dailyTotals) showDailyTotalTargets(dailyTotals, targets);
}

/**
 * Colors the Weekly Summary's daily totals' bars by each day's standing against its target, as the
 * weekday cards color theirs (a `target-<status>` class on each row: below target, target reached,
 * and overtime in the status colors chosen in Settings), and says it for assistive technology.
 * Without targets, the bars keep their usual color. The bars' scale (the week's longest day) is
 * unchanged.
 * @param {HTMLElement} list - The `.week-daily-totals` list
 * @param {object | null} [targets] - The week's targets (evaluateWeek())
 */
function showDailyTotalTargets(list, targets) {
  for (const row of list.querySelectorAll('.week-daily-row')) {
    const status = targets?.days.get(row.dataset.dateKey)?.status;
    setTargetStatusClass(row, status);
    const spoken = row.querySelector('.week-daily-status');
    if (spoken) spoken.textContent = TARGET_COLORED_STATUSES.includes(status) ? `, ${TARGET_STATUS_LABELS[status]}` : '';
  }
}

// The week's standing against its schedule (evaluateWeek()'s `schedule`), as the weekly progress
// says it: Behind schedule, On target, and Extra time (never the days' Below target, Target
// reached, and Overtime). Each in its status color: behind in the below target color, on target in
// the target reached color, and extra time in the overtime color (options.css).
const SCHEDULE_STATUS_LABELS = {
  behind: 'Behind schedule',
  on: 'On target',
  ahead: 'Extra time'
};
const SCHEDULE_STATUSES = Object.keys(SCHEDULE_STATUS_LABELS);
const SCHEDULE_STATES = [...SCHEDULE_STATUSES, 'upcoming', 'none'];

/**
 * A week's state for its progress, in the Daily view and the Weekly Summary alike: its schedule's
 * status, or 'upcoming' (a week still to come, with a target), or 'none' (no target).
 * @param {ReturnType<typeof import('../worklog/workingHours.js').evaluateWeek>} targets
 * @returns {{ hasTarget: boolean, state: string }}
 */
function weekProgressState(targets) {
  const hasTarget = targets.expectedSeconds > 0 && targets.percent !== null;
  return { hasTarget, state: targets.schedule ? targets.schedule.status : hasTarget ? 'upcoming' : 'none' };
}

/**
 * Marks an element with a week's state (`schedule-<state>`), which the stylesheet turns into its
 * status color (--schedule-color); none without one.
 * @param {HTMLElement} element
 * @param {string | null} state
 */
function setScheduleState(element, state) {
  for (const known of SCHEDULE_STATES) element.classList.remove(`schedule-${known}`);
  if (state) element.classList.add(`schedule-${state}`);
}

/**
 * Fills a week's progress bar (a progressbar with its fill as first child): what's logged as a
 * share of the week's target, never past full. Its tooltip and spoken value give the real
 * percentage, over 100% too.
 * @param {HTMLElement} track
 * @param {ReturnType<typeof import('../worklog/workingHours.js').evaluateWeek>} targets
 * @param {boolean} hasTarget
 */
function fillTargetBar(track, { loggedSeconds, expectedSeconds, percent }, hasTarget) {
  const fill = hasTarget ? Math.min(100, Math.max(0, (loggedSeconds / expectedSeconds) * 100)) : 0;
  track.children[0].setAttribute('style', `width: ${fill.toFixed(1)}%`);
  track.setAttribute('aria-valuenow', String(hasTarget ? Math.min(100, Math.max(0, percent)) : 0));
  track.setAttribute('aria-valuetext', hasTarget
    ? `${formatTotal(loggedSeconds)} of ${formatTotal(expectedSeconds)}, ${percent}%`
    : `${formatTotal(loggedSeconds)} logged, no target this week`);
  if (hasTarget) track.title = `${formatTotal(loggedSeconds)} of ${formatTotal(expectedSeconds)} \u00b7 ${percent}%`;
  else track.removeAttribute('title');
}

/**
 * What a week's schedule compares with, for a tooltip: "Expected so far: 12h 48m" (the days over,
 * and today as far as it's logged), or "Expected for the week: 32h 00m" once it's over.
 * @param {ReturnType<typeof import('../worklog/workingHours.js').evaluateWeek>} targets - With a schedule
 */
function scheduleExpectedNote({ schedule, timing }) {
  return `${timing === 'past' ? 'Expected for the week' : 'Expected so far'}: ${formatTotal(schedule.expectedSeconds)}`;
}

/**
 * The Daily view's weekly progress, below the weekday cards: the week's logged time against its
 * target as a bar (full at the target, however far past it), and its standing against the schedule
 * so far. Hidden without targets (Working Hours & Targets off, or the week not loaded).
 *
 * @param {ReturnType<typeof import('../worklog/workingHours.js').evaluateWeek> | null | undefined} targets
 * @returns {HTMLElement}
 */
function renderWeekProgress(targets) {
  const progress = h('div', { class: 'week-progress', role: 'group', 'aria-labelledby': 'weekProgressTitle' },
    h('div', { class: 'week-progress-header' },
      h('span', { id: 'weekProgressTitle', class: 'week-progress-title' }, 'Weekly progress'),
      h('span', { class: 'week-progress-status' })),
    h('div', { class: 'week-progress-track', role: 'progressbar', 'aria-labelledby': 'weekProgressTitle', 'aria-valuemin': '0', 'aria-valuemax': '100' },
      h('span', { class: 'week-progress-fill' })),
    // The footer, in two columns: what's logged, the difference from the schedule under it; on the
    // right, what remains of the target, the weekly target and today's under it. On a window too
    // narrow for both, the right column goes under the left, still on the right.
    h('div', { class: 'week-progress-details' },
      h('div', { class: 'week-progress-summary' },
        h('span', { class: 'week-progress-logged' }),
        h('span', { class: 'week-progress-difference' })),
      h('div', { class: 'week-progress-target' },
        h('span', { class: 'week-progress-remaining' }),
        h('span', { class: 'week-progress-targets' }))));
  fillWeekProgress(progress, targets);
  return progress;
}

/**
 * Shows a week's progress (renderWeekProgress()), or hides it without targets.
 * - The bar: what's logged as a share of the week's target, never past full; its tooltip and
 *   spoken value give the real percentage, over 100% too.
 * - What remains of the target, then the target and today's ("10h 15m remaining", "32h weekly
 *   target · 6h 24m daily target"; "0h remaining" once it's reached or passed), in the compact style
 *   ("32h", not "32h 00m").
 * - The status and difference: what's logged against what's expected so far (the days over, and
 *   today as far as it's logged; the whole week once it's over): "+2h 52m extra time", "−2h 52m behind schedule", or just "On
 *   target" (within the tolerance, the difference is negligible). A week still to come says so
 *   instead, and a week without a target (only days off and public holidays) shows what's logged,
 *   with no target or schedule.
 *
 * @param {HTMLElement} progress
 * @param {ReturnType<typeof import('../worklog/workingHours.js').evaluateWeek> | null | undefined} targets
 */
function fillWeekProgress(progress, targets) {
  progress.classList.toggle('hidden', !targets);
  setScheduleState(progress, null);
  if (!targets) return;
  const { loggedSeconds, expectedSeconds, schedule } = targets;
  const { hasTarget, state } = weekProgressState(targets);
  setScheduleState(progress, state);

  const status = progress.querySelector('.week-progress-status');
  status.textContent = schedule ? SCHEDULE_STATUS_LABELS[schedule.status] : hasTarget ? 'Upcoming week' : 'No target this week';

  fillTargetBar(progress.querySelector('.week-progress-track'), targets, hasTarget);

  progress.querySelector('.week-progress-logged').textContent = `${formatTotal(loggedSeconds)} logged`;
  // What's left to log of the week's target, then, secondary, the target and today's (while the
  // week shown has today); no right column at all without a target.
  const today = hasTarget ? todayTarget(targets) : null;
  progress.querySelector('.week-progress-target').classList.toggle('hidden', !hasTarget);
  progress.querySelector('.week-progress-targets').replaceChildren(fragment(hasTarget && [
    `${formatCompact(expectedSeconds)} weekly target`,
    today && h('span', { class: 'week-progress-today', title: today.title }, ` \u00b7 ${today.label}`)
  ]));
  progress.querySelector('.week-progress-remaining').textContent = hasTarget ? `${formatCompact(remainingSeconds(targets))} remaining` : '';

  const difference = progress.querySelector('.week-progress-difference');
  difference.classList.toggle('hidden', !schedule);
  if (!schedule) {
    difference.textContent = '';
    difference.removeAttribute('title');
    return;
  }
  const seconds = Math.abs(schedule.differenceSeconds);
  difference.textContent = {
    behind: `\u2212${formatTotal(seconds)} behind schedule`,
    on: 'On target',
    ahead: `+${formatTotal(seconds)} extra time`
  }[schedule.status];
  difference.title = scheduleExpectedNote(targets);
}

/**
 * Lets the weekly progress bar glide from the week rendered before to the one rendered now, as
 * renderWeek() draws it anew: the new bar starts at the old one's width, then moves to its own.
 * @param {HTMLElement} container
 * @param {string | null} previousStyle - The old bar's `style`, read before the container was emptied
 */
function continueWeekProgress(container, previousStyle) {
  const fill = container.querySelector('.week-progress-fill');
  if (!fill || !previousStyle) return;
  const style = fill.getAttribute('style');
  if (style === previousStyle) return;
  fill.setAttribute('style', previousStyle);
  void fill.offsetWidth; // Apply the old width first, so the change to the new one transitions.
  fill.setAttribute('style', style);
}

// The selected day's tabs, in order: its worklogs one by one, and its time by issue.
const DAY_TABS = [
  { id: 'worklogs', label: 'Worklogs' },
  { id: 'summary', label: 'Summary' }
];

// The Summary's colors, by rank (see options.css): the issue with the most time takes the first.
// Issues past the last color share a neutral grey rather than repeat one.
const SUMMARY_TONES = 8;

// The week's views, in order: the days (the default), the week's time as a whole, and the
// worklogs and time off submitted recently (only with renderWeek()'s `history`).
const VIEWS = [
  { id: 'daily', label: 'Daily' },
  { id: 'weekly', label: 'Weekly Summary' },
  { id: 'history', label: 'Timesheet History' }
];

/**
 * A row of tabs, side by side and of equal width, each with its count when it has one. A tablist
 * (WAI-ARIA tabs): the selected tab is the one in the tab order, and the arrow keys, Home, and End
 * choose another. Choosing a tab shows its panel at once, in place (no new request), then tells
 * `onSelect`. An unknown `selected` selects the first tab.
 *
 * @param {Array<{ id: string, label: string, count?: number }>} tabs
 * @param {Record<string, HTMLElement>} panels - Each tab's panel, by tab ID
 * @param {string} selected
 * @param {(tab: string) => void} [onSelect]
 * @param {{ className: string, idPrefix: string, label: string }} names - The row's class (each
 *   tab's is it without its final s), the tabs' ID prefix, and the row's accessible name
 * @returns {HTMLElement}
 */
function renderTabs(tabs, panels, selected, onSelect, { className, idPrefix, label: rowLabel }) {
  const tabClass = className.replace(/s$/, '');
  let current = tabs.some((tab) => tab.id === selected) ? selected : tabs[0].id;
  const buttons = tabs.map(({ id, label, count }) => h('button', {
    type: 'button',
    role: 'tab',
    id: `${idPrefix}-${id}`,
    class: tabClass,
    'data-tab': id,
    'aria-controls': panels[id].id
  },
    h('span', { class: `${tabClass}-name` }, label),
    count !== undefined && h('span', { class: `${tabClass}-count` }, ` (${count})`)));

  const show = (id) => {
    current = id;
    for (const button of buttons) {
      const isSelected = button.dataset.tab === id;
      button.classList.toggle('is-selected', isSelected);
      button.setAttribute('aria-selected', String(isSelected));
      button.setAttribute('tabindex', isSelected ? '0' : '-1');
      panels[button.dataset.tab].classList.toggle('hidden', !isSelected);
    }
  };
  const select = (id) => {
    if (id === current) return;
    show(id);
    onSelect?.(id);
  };
  show(current);

  const tablist = h('div', { class: className, role: 'tablist', 'aria-label': rowLabel }, buttons);
  tablist.addEventListener('click', (event) => {
    const button = event.target.closest('[role="tab"]');
    if (button) select(button.dataset.tab);
  });
  tablist.addEventListener('keydown', (event) => {
    // With a modifier, the keys are the page's shortcuts (Ctrl/⌘+arrows change the day).
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const index = buttons.findIndex((button) => button.dataset.tab === current);
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: buttons.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    const target = buttons[(next + buttons.length) % buttons.length];
    target.focus();
    select(target.dataset.tab);
  });
  return tablist;
}

/**
 * The Summary tab's contents (and the Weekly Summary's time distribution): a thin bar split by issue, in proportion to each one's time, then
 * each issue (its color, key, summary, time, and share of the total), one per row. The
 * list gives every number; the bar only shows them (its name lists the shares, its parts' tooltips
 * the times).
 *
 * @param {ReturnType<typeof summarizeByIssue>} summary
 * @param {string} baseUrl
 * @param {string} [emptyText] - Said instead when no time is logged
 * @param {{ onLogWork?: (issue: object) => void, timer?: object }} [actions] - With it, each issue
 *   with a key ends with My Work's timer controls and log work (plus) button (the Weekly Summary)
 * @returns {HTMLElement}
 */
function renderDaySummary({ issues, totalSeconds }, baseUrl, emptyText = 'No time logged for this day.', actions) {
  if (!(totalSeconds > 0)) {
    return h('div', { class: 'empty-day-placeholder' }, emptyText);
  }
  const tone = (index) => (index < SUMMARY_TONES ? `is-tone-${index + 1}` : 'is-tone-other');
  const keyOf = (issue) => issue.issueKey || 'No issue key';

  const bar = h('div', {
    class: 'day-summary-bar',
    role: 'img',
    'aria-label': `Time by issue: ${issues.map((issue) => `${keyOf(issue)} ${issue.percent}%`).join(', ')}`
  },
  // A part at zero draws nothing.
  issues.map((issue, index) => issue.seconds > 0 && h('span', {
    class: `day-summary-segment ${tone(index)}`,
    style: `flex-grow: ${issue.seconds}`,
    title: `${keyOf(issue)} · ${issue.formattedDuration} · ${issue.percent}%`
  })));

  const hasActions = Boolean(actions?.onLogWork || actions?.timer);
  const list = h('ul', { class: `day-summary-list${hasActions ? ' has-actions' : ''}` }, issues.map((issue, index) => h('li', { class: 'day-summary-item', 'data-row-index': String(index) },
    h('span', { class: `day-summary-swatch ${tone(index)}`, 'aria-hidden': 'true' }),
    issue.issueKey
      ? h('a', { href: issueBrowseUrl(baseUrl, issue.issueKey), target: '_blank', rel: 'noopener noreferrer', class: 'issue-key-badge', title: `Open ${issue.issueKey} in Jira` }, issue.issueKey)
      : h('span', { class: 'issue-key-badge is-missing' }, keyOf(issue)),
    h('span', { class: 'day-summary-title', title: issue.issueSummary }, issue.issueSummary),
    h('span', { class: 'day-summary-duration' }, issue.formattedDuration),
    h('span', { class: 'day-summary-share' }, `${issue.percent}%`),
    hasActions && renderSummaryActions(issue, actions))));

  if (hasActions) {
    const state = { issues, ...actions };
    summaryActionStates.set(list, state);
    list.addEventListener('click', (event) => {
      const logBtn = state.onLogWork && event.target.closest('.day-summary-log-btn');
      const timerBtn = state.timer && event.target.closest('.working-issue-timer-btn');
      const button = logBtn || timerBtn;
      if (!button) return;
      const issue = state.issues[Number(button.closest('.day-summary-item')?.dataset.rowIndex)];
      if (!issue?.issueKey) return;
      if (logBtn) state.onLogWork(summaryIssue(issue));
      else runTimerAction(state.timer, timerBtn.dataset.timerAction, summaryIssue(issue));
    });
  }

  return h('div', { class: 'day-summary' }, bar, list);
}

// A summary list's issues, timer, and log work handler, for its clicks and its timer's updates
// (updateWeekSummaryTimer()).
const summaryActionStates = new WeakMap();

/**
 * The issue a summary row's buttons act on, as My Work's rows give it.
 * @param {{ issueId: string, issueKey: string, issueSummary: string }} issue - From summarizeByIssue()
 * @returns {{ issueId: string, issueKey: string, issueSummary: string }}
 */
function summaryIssue({ issueId, issueKey, issueSummary }) {
  return { issueId, issueKey, issueSummary };
}

/**
 * A summary row's last column: My Work's timer controls (Start; or the elapsed time with Pause or
 * Resume, and Stop, on the timed issue) and its log work (plus) button. Empty for time logged
 * without an issue key.
 * @param {object} issue - From summarizeByIssue()
 * @param {{ onLogWork?: (issue: object) => void, timer?: object }} actions
 * @returns {HTMLElement}
 */
function renderSummaryActions(issue, { onLogWork, timer }) {
  return h('span', { class: 'day-summary-actions' },
    issue.issueKey && timer && renderIssueTimer(summaryIssue(issue), timer, 'week-summary:'),
    issue.issueKey && onLogWork && h('button', { type: 'button', class: 'day-summary-log-btn', 'data-issue-key': issue.issueKey, 'aria-label': `Log work on ${issue.issueKey}`, title: 'Log work' },
      buttonIcon(
        svg('line', { x1: '12', y1: '5', x2: '12', y2: '19' }),
        svg('line', { x1: '5', y1: '12', x2: '19', y2: '12' }))));
}

/**
 * Brings the Weekly Summary's timer controls up to date with the timer (started, paused, resumed,
 * stopped, busy), in place; focus stays on the button with the same role. Their elapsed times tick
 * with updateWorkingIssuesTimer().
 * @param {HTMLElement} container - renderWeek()'s container
 * @param {object} [timer] - As renderWeek()'s `timer`; none removes the timer controls
 */
export function updateWeekSummaryTimer(container, timer) {
  const list = container.querySelector('#weeklySummaryView')?.querySelector('.day-summary-list.has-actions');
  const state = list && summaryActionStates.get(list);
  if (!state) return;
  state.timer = timer;
  const focusKey = list.ownerDocument?.activeElement?.closest?.('[data-focus-key]')?.dataset.focusKey;
  for (const row of list.querySelectorAll('.day-summary-item')) {
    const issue = state.issues[Number(row.dataset.rowIndex)];
    row.querySelector('.day-summary-actions')?.replaceChildren(...renderSummaryActions(issue, state).childNodes);
  }
  if (focusKey) {
    [...list.querySelectorAll('[data-focus-key]')].find((el) => el.dataset.focusKey === focusKey)?.focus();
  }
}

const MONTH_FORMAT = new Intl.DateTimeFormat('en-GB', { month: 'long' });

/**
 * The Weekly Summary's dates, in the day panel's date style: "9–15 November 2026",
 * "26 October – 1 November 2026", "28 December 2026 – 3 January 2027".
 * @param {Date} start
 * @param {Date} end
 * @returns {string}
 */
export function formatWeekSpan(start, end) {
  const sameYear = start.getFullYear() === end.getFullYear();
  if (sameYear && start.getMonth() === end.getMonth()) {
    return `${start.getDate()}–${end.getDate()} ${MONTH_FORMAT.format(end)} ${end.getFullYear()}`;
  }
  if (sameYear) {
    return `${start.getDate()} ${MONTH_FORMAT.format(start)} – ${end.getDate()} ${MONTH_FORMAT.format(end)} ${end.getFullYear()}`;
  }
  return `${LONG_DATE_FORMAT.format(start)} – ${LONG_DATE_FORMAT.format(end)}`;
}

// Each day of the Weekly Summary's daily totals: "Mon" and "19 Oct".
const WEEKDAY_FORMAT = new Intl.DateTimeFormat('en-GB', { weekday: 'short' });
const SHORT_DATE_FORMAT = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });

/**
 * The Weekly Summary's overview, one block (options.css) below the week's dates: its working hours,
 * then its counts.
 * - Total logged, Weekly target, and Remaining (what's left to log of it, never less than 0h 00m)
 *   side by side, and on the right, the schedule: what's logged
 *   against what's expected so far (evaluateWeek(): the days over, and today as far as it's
 *   logged; the whole week once it's over), "+2h 52m Extra
 *   time", "2h 52m Behind schedule", or "On target". Total logged and the schedule take the week's
 *   status color, as the Daily view's weekly progress does.
 * - A bar of what's logged against the weekly target, never past full, with the share of the
 *   target ("49% of target") and the time still to log ("16h 20m remaining").
 * - The worklogs and Jira issues, in a compact row below.
 * Without targets (Working Hours & Targets off), only the total and the counts, as before.
 * fillWeekOverview() shows the targets, here and in place.
 *
 * @param {{ totalSeconds: number, issues: Array<object> }} summary - The week's time by issue
 * @param {number} worklogCount
 * @param {ReturnType<typeof import('../worklog/workingHours.js').evaluateWeek> | null | undefined} targets
 * @returns {HTMLElement}
 */
function renderWeekOverview(summary, worklogCount, targets) {
  const metric = (className, label, ...value) => h('div', { class: `week-overview-metric ${className}` },
    h('dt', { class: 'stat-label' }, label), ...value);
  // The schedule needs no visible label ("+2h 52m Extra time" says what it is); it keeps one for
  // assistive technology, which reads each value with its label.
  const unlabeled = (className, label, ...value) => h('div', { class: `week-overview-metric ${className}` },
    h('dt', { class: 'sr-only' }, label), ...value);
  const count = (value, one, many) => h('div', { class: 'week-overview-count' },
    h('dt', {}, value === 1 ? one : many),
    h('dd', {}, String(value)));
  const overview = h('div', { class: 'week-overview' },
    h('dl', { class: 'week-overview-metrics' },
      metric('week-overview-logged', 'Total logged',
        h('dd', { class: 'week-overview-value week-overview-logged-value', 'data-logged-seconds': String(summary.totalSeconds) }, formatTotal(summary.totalSeconds))),
      metric('week-overview-target', 'Weekly target', h('dd', { class: 'week-overview-value week-overview-target-value' })),
      metric('week-overview-remaining-time', 'Remaining', h('dd', { class: 'week-overview-value week-overview-remaining-time-value' })),
      unlabeled('week-overview-schedule', 'Schedule',
        h('dd', { class: 'week-overview-schedule-value' },
          h('span', { class: 'week-overview-difference' }),
          h('span', { class: 'week-overview-standing' })))),
    h('div', { class: 'week-overview-progress' },
      h('div', { class: 'week-overview-track', role: 'progressbar', 'aria-label': 'Weekly target', 'aria-valuemin': '0', 'aria-valuemax': '100' },
        h('span', { class: 'week-overview-fill' })),
      h('div', { class: 'week-overview-progress-details' },
        h('span', { class: 'week-overview-percent' }),
        h('span', { class: 'week-overview-remaining' }))),
    h('dl', { class: 'week-overview-counts' },
      count(worklogCount, 'worklog', 'worklogs'),
      count(summary.issues.length, 'Jira issue', 'Jira issues')));
  fillWeekOverview(overview, targets);
  return overview;
}

/**
 * Shows a week's targets in its overview (renderWeekOverview()): the weekly target, the schedule,
 * and the progress bar, or only the total (in the week total's green, or grey when nothing is
 * logged) without targets. A week still to come has no schedule ("Upcoming week"), and a week
 * without a target (only days off and public holidays) no bar either.
 *
 * @param {HTMLElement} overview
 * @param {ReturnType<typeof import('../worklog/workingHours.js').evaluateWeek> | null | undefined} targets
 */
function fillWeekOverview(overview, targets) {
  const part = (name) => overview.querySelector(`.week-overview-${name}`);
  const show = (name, shown) => part(name).classList.toggle('hidden', !shown);
  const progress = targets ? weekProgressState(targets) : { hasTarget: false, state: null };
  setScheduleState(overview, progress.state);
  overview.classList.toggle('has-schedule', Boolean(targets?.schedule));

  const logged = part('logged-value');
  const loggedSeconds = targets?.loggedSeconds ?? Number(logged.dataset.loggedSeconds);
  logged.classList.toggle('is-time', !targets?.schedule && loggedSeconds > 0);
  logged.classList.toggle('is-zero', !targets?.schedule && !(loggedSeconds > 0));

  show('target', Boolean(targets));
  show('remaining-time', Boolean(targets) && progress.hasTarget);
  show('schedule', Boolean(targets) && progress.hasTarget);
  show('progress', Boolean(targets) && progress.hasTarget);
  if (!targets) return;

  const target = part('target-value');
  target.textContent = progress.hasTarget ? formatTotal(targets.expectedSeconds) : 'No target';
  target.classList.toggle('is-zero', !progress.hasTarget);
  if (!progress.hasTarget) return;

  fillTargetBar(part('track'), targets, true);
  part('percent').textContent = `${targets.percent}% of target`;
  part('remaining-time-value').textContent = formatTotal(remainingSeconds(targets));
  part('remaining').textContent = `${formatTotal(remainingSeconds(targets))} remaining`;

  const { schedule } = targets;
  const scheduleValue = part('schedule-value');
  const seconds = schedule ? Math.abs(schedule.differenceSeconds) : 0;
  part('difference').textContent = !schedule || schedule.status === 'on' ? ''
    : schedule.status === 'ahead' ? `+${formatTotal(seconds)}` : formatTotal(seconds);
  part('difference').classList.toggle('hidden', !schedule || schedule.status === 'on');
  part('standing').textContent = schedule ? SCHEDULE_STATUS_LABELS[schedule.status] : 'Upcoming week';
  if (schedule) scheduleValue.title = scheduleExpectedNote(targets);
  else scheduleValue.removeAttribute('title');
}

/**
 * The Weekly Summary: the week's dates and its overview (renderWeekOverview(): its working hours,
 * then its worklogs and distinct issues); its time by issue, as in the selected day's Summary; then each day's total, all seven, on one scale (the
 * week's longest day fills its bar). Everything comes from the week already loaded, grouped by day
 * as the Daily view groups it.
 *
 * @param {{ weekDays: Array<object> }} week
 * @param {string} baseUrl
 * @param {{ onLogWork?: (issue: object) => void, timer?: object }} [actions] - Each issue's timer
 *   controls and log work button (renderDaySummary())
 * @param {object | null} [targets] - The week's targets (evaluateWeek()): the overview's weekly
 *   target, schedule, and progress; only the total without them
 * @returns {HTMLElement}
 */
function renderWeeklySummary(week, baseUrl, actions, targets) {
  const days = week.weekDays || [];
  const worklogs = days.flatMap((day) => day.worklogs || []);
  const summary = summarizeByIssue(worklogs);
  const range = days.length > 0 ? formatWeekSpan(days[0].date, days[days.length - 1].date) : '';
  // The week shown, by its ISO 8601 number: "Week 48 · 23–29 November 2026". A week starting on
  // Sunday takes its Monday's number (getIsoWeekOfWeek()).
  const heading = days.length > 0 ? `Week ${getIsoWeekOfWeek(days[0].date).week} \u00b7 ${range}` : 'Week';

  const daySeconds = days.map((day) => Math.max(0, Number(day.totalDurationSeconds) || 0));
  const longest = Math.max(0, ...daySeconds);
  const dailyTotals = h('ul', { class: 'week-daily-totals' }, days.map((day, index) => {
    const seconds = daySeconds[index];
    const width = longest > 0 ? (seconds / longest) * 100 : 0;
    return h('li', { class: `week-daily-row${seconds > 0 ? '' : ' is-empty'}`, 'data-date-key': day.dateKey },
      h('span', { class: 'week-daily-day' }, WEEKDAY_FORMAT.format(day.date)),
      h('span', { class: 'week-daily-date' }, SHORT_DATE_FORMAT.format(day.date)),
      h('span', { class: 'week-daily-track', 'aria-hidden': 'true' },
        seconds > 0 && h('span', { class: 'week-daily-fill', style: `width: ${width.toFixed(1)}%` })),
      h('span', { class: 'week-daily-total' }, formatTotal(seconds)),
      h('span', { class: 'week-daily-status sr-only' }));
  }));
  showDailyTotalTargets(dailyTotals, targets);

  return h('section', { class: 'week-summary', 'aria-labelledby': 'weekSummaryTitle' },
    h('h3', { id: 'weekSummaryTitle', class: 'week-summary-title' }, heading),
    renderWeekOverview(summary, worklogs.length, targets),
    h('h4', { class: 'week-summary-heading' }, 'Daily totals'),
    dailyTotals,
    h('h4', { class: 'week-summary-heading' }, 'Time distribution'),
    renderDaySummary(summary, baseUrl, 'No time logged this week.', actions));
}

/**
 * Renders the week's views, Daily (the 7 weekday cards, the week's progress, the Active timer, and
 * the selected day's worklog panel) and Weekly Summary, below the tabs that choose between them, then the My Work
 * section into `container`. Daily totals and weekly totals are never modified by changing the selection.
 *
 * @param {HTMLElement} container
 * @param {{ weekDays: Array<object> }} week - Aggregated week from aggregateWorklogsByWeek()
 * @param {object} options
 * @param {string} options.selectedDateKey - Selected day; falls back to the week's first day when not in this week
 * @param {string} [options.baseUrl] - Jira instance URL used for issue links
 * @param {(dateKey: string) => void} options.onSelectDay - Called when a weekday card is clicked
 * @param {(dateKey: string) => void} [options.onAddWorklog] - Called with the selected day when its panel's add
 *   button is clicked; no add button without it
 * @param {(worklogId: string) => void} [options.onEditWorklog] - Called when a worklog's edit button is clicked; no edit buttons without it
 * @param {(worklogId: string) => void} [options.onLogWork] - Called when a worklog's log work button is clicked; no log work buttons without it
 * @param {(worklogId: string) => void} [options.onDeleteWorklog] - Called when a worklog's delete button is clicked; no delete buttons without it
 * @param {string} [options.editingWorklogId] - Worklog currently open in the editor, highlighted in the list
 * @param {{ id: string, elapsedMs: number } | null} [options.justSaved] - The worklog just saved, by its
 *   ID, and how long its highlight has shown (src/ui/savedHighlight.js); highlighted in the list
 * @param {object} [options.workingIssues] - Options for renderWorkingIssues() (without `baseUrl`); no
 *   My Work section without it. The section has the ID `workingIssues`.
 * @param {Map<string, { icon: string, label: string, holidays?: Array<{ name: string, countryCodes: string[] }> }>} [options.holidays] -
 *   Public holidays shown as flags after a weekday's name, by date key (src/holidays/publicHolidays.js); display only
 * @param {(countryCode: string) => string} [options.holidayCountryName] - A country's name, for the holidays' tooltip
 * @param {Map<string, Array<{ id: string, startDate: string, endDate: string, reason: string, description: string, scope: string }>>} [options.timeOff] -
 *   The connection's time off entries, by date key (src/worklog/timeOff.js timeOffByDate()): marked
 *   on the weekday cards (the icon, the stripes, and a Time off badge beside Today's), named in the
 *   selected day's panel, and listed after its worklogs; display only (the targets come with `targets`)
 * @param {(id: string) => void} [options.onEditTimeOff] - Called when a time off entry's edit button
 *   is clicked; no edit buttons without it
 * @param {(id: string) => void} [options.onDeleteTimeOff] - Called when a time off entry's delete
 *   button is clicked; no delete buttons without it
 * @param {string} [options.editingTimeOffId] - The time off entry open in its panel, highlighted in the list
 * @param {(entry: object) => number | null} [options.timeOffWorkingDays] - How many of a time off entry's days
 *   are working days (null when they can't be counted), shown with its calendar days in the day's list
 * @param {boolean} [options.dayExpanded] - Whether the selected day's panel shows its worklogs;
 *   collapsed otherwise. One state for every day.
 * @param {(expanded: boolean) => void} [options.onToggleDay] - Called after the selected day's
 *   panel header expands or collapses it
 * @param {boolean} [options.weekExpanded=true] - Whether the Daily view shows the weekday cards
 *   under the tabs; collapsed, only the tabs (and everything below stays as it is)
 * @param {(expanded: boolean) => void} [options.onToggleWeek] - Called after the chevron right of the
 *   view tabs expands or collapses the weekday cards
 * @param {'worklogs' | 'summary'} [options.dayTab] - The selected day's tab: its worklogs one by
 *   one (the default), or its time by issue. One tab for every day.
 * @param {(tab: 'worklogs' | 'summary') => void} [options.onSelectDayTab] - Called after another
 *   tab of the selected day is chosen; the panel switches tabs itself
 * @param {'daily' | 'weekly' | 'history'} [options.view] - The week's view: Daily (the weekday cards
 *   and the selected day's panel; the default), Weekly Summary, or Timesheet History. My Work is below each.
 * @param {(view: 'daily' | 'weekly' | 'history') => void} [options.onSelectView] - Called after
 *   another view is chosen; the page switches views itself
 * @param {{ element: HTMLElement }} [options.history] - Timesheet History (src/ui/worklogHistory.js):
 *   the third view, its panel put in as it is (one element for the page); no such tab without it
 * @param {(issue: { issueId: string, issueKey: string, issueSummary: string }) => void} [options.onLogWorkOnIssue] -
 *   Called with an issue when its log work (plus) button in the Weekly Summary is clicked; no such
 *   buttons without it
 * @param {object} [options.timer] - The timer, as renderWorkingIssues()'s `timer`: the Active timer
 *   (renderActiveTimer(), which updates it), and each Weekly Summary issue's timer controls, as in
 *   My Work; none without it (updateWeekSummaryTimer() updates them)
 * @param {object | null} [options.targets] - The week's targets and balance, from evaluateWeek()
 *   (src/worklog/workingHours.js): each card's color against its day's target, the Daily view's
 *   weekly progress, and the Weekly Summary's overview. Without them (the week isn't loaded, or
 *   Working Hours & Targets is off), the cards are neutral and there's no progress, and the Weekly
 *   Summary shows only its totals.
 *   updateTargets() updates them in place.
 * @param {'24h' | '12h'} [options.timeFormat='24h'] - How the worklogs' start times are shown
 */
export function renderWeek(container, week, { selectedDateKey, baseUrl = '', onSelectDay, onAddWorklog, onEditWorklog, onLogWork, onDeleteWorklog, editingWorklogId, justSaved, workingIssues, holidays, holidayCountryName, timeOff, onEditTimeOff, onDeleteTimeOff, editingTimeOffId, timeOffWorkingDays, dayExpanded = false, onToggleDay, weekExpanded = true, onToggleWeek, dayTab = DAY_TABS[0].id, onSelectDayTab, view = VIEWS[0].id, onSelectView, onLogWorkOnIssue, timer, targets, timeFormat, history }) {
  const shownProgress = container.querySelector('.week-progress');
  const previousProgress = shownProgress && !shownProgress.classList.contains('hidden')
    ? shownProgress.querySelector('.week-progress-fill')?.getAttribute('style') ?? null
    : null;
  container.replaceChildren();

  const weekDays = week.weekDays || [];
  const selectedDay = weekDays.find((d) => d.dateKey === selectedDateKey) || weekDays[0];
  if (!selectedDay) return;

  // 1. Weekday cards strip
  const strip = document.createElement('div');
  strip.id = 'weekStrip';
  strip.className = 'week-strip';
  strip.setAttribute('role', 'tablist');
  strip.setAttribute('aria-label', 'Days of the week');

  weekDays.forEach((day) => {
    const isSelected = day === selectedDay;

    const dayCard = document.createElement('button');
    dayCard.type = 'button';
    const isWeekend = day.date.getDay() === 0 || day.date.getDay() === 6;
    dayCard.className = `day-card ${day.isToday ? 'is-today' : ''} ${isSelected ? 'is-selected' : ''} ${day.totalDurationSeconds > 0 ? 'has-time' : ''} ${isWeekend ? 'is-weekend' : ''}`;
    dayCard.dataset.dateKey = day.dateKey;
    dayCard.setAttribute('role', 'tab');
    dayCard.setAttribute('aria-selected', isSelected ? 'true' : 'false');
    dayCard.setAttribute('aria-controls', 'selectedDayPanel');
    dayCard.append(
      h('span', { class: 'day-card-top' },
        h('span', { class: 'day-name' }, day.shortDayName),
        // The public holidays' flags, right after the weekday name (filled by showHoliday()).
        h('span', { class: 'day-holidays' }),
        // The time off icon, after the flags, on a day off only.
        timeOff?.get(day.dateKey) && timeOffMarker(timeOff.get(day.dateKey))),
      // The day number, with the Today and Time off badges on the right of its row (both on a day
      // off today: side by side, or one above the other on a card too narrow for that).
      h('span', { class: 'day-date-row' },
        h('span', { class: 'day-date' }, String(day.dayOfMonth)),
        (day.isToday || timeOff?.get(day.dateKey)) && h('span', { class: 'day-badges' },
          day.isToday && h('span', { class: 'badge-today' }, 'Today'),
          timeOff?.get(day.dateKey) && h('span', { class: 'badge-time-off' }, 'Time off'))),
      h('span', { class: 'day-duration' }, day.formattedTotal),
      h('span', { class: 'day-count' }, `${day.worklogCount} ${day.worklogCount === 1 ? 'worklog' : 'worklogs'}`),
      h('span', { class: 'day-indicator', 'aria-hidden': 'true' },
        h('span', { class: 'day-indicator-fill' })),
      // The day's target, for assistive technology (showDayTarget()).
      h('span', { class: 'day-target-status sr-only' })
    );

    showDayTarget(dayCard, day, targets?.days.get(day.dateKey));
    showHoliday(dayCard, day, holidays?.get(day.dateKey), holidayCountryName);
    showTimeOff(dayCard, day, timeOff?.get(day.dateKey));

    dayCard.addEventListener('click', () => onSelectDay(day.dateKey));
    strip.appendChild(dayCard);
  });

  // The chevron right of the view tabs shows or hides the weekday cards (only in Daily, the one view
  // with them); collapsed, nothing takes their place.
  const weekToggle = h('button', { type: 'button', class: 'week-strip-toggle', 'aria-controls': 'weekStrip', 'aria-label': 'Days of the week' },
    svg('svg', { class: 'week-strip-chevron', ...ICON_STROKE, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
      svg('polyline', { points: '6 9 12 15 18 9' })));
  let isDailyShown = true;
  const showStrip = () => strip.classList.toggle('hidden', !isDailyShown || weekToggle.getAttribute('aria-expanded') !== 'true');
  const setWeekExpanded = (expanded) => {
    weekToggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    weekToggle.title = expanded ? 'Collapse the days of the week' : 'Expand the days of the week';
    weekToggle.classList.toggle('is-collapsed', !expanded);
    showStrip();
  };
  weekToggle.addEventListener('click', () => {
    const expanded = weekToggle.getAttribute('aria-expanded') !== 'true';
    setWeekExpanded(expanded);
    onToggleWeek?.(expanded);
  });
  setWeekExpanded(weekExpanded);

  // The Daily view: the week's progress (hidden without targets), the Active timer (hidden while no
  // timer is active), then the selected day's panel. Its weekday cards are above, with the tabs.
  const progress = renderWeekProgress(targets);
  const activeTimer = h('div', { id: 'activeTimer', class: 'active-timer hidden', role: 'group', 'aria-label': 'Active timer' });
  renderActiveTimer(activeTimer, timer, baseUrl);
  const dailyView = h('div', { id: 'dailyView', class: 'week-view-panel', role: 'tabpanel', 'aria-labelledby': 'viewTab-daily' },
    progress, activeTimer);

  // 2. Selected-day worklogs panel
  const panel = document.createElement('section');
  panel.id = 'selectedDayPanel';
  panel.className = 'day-panel';
  panel.setAttribute('role', 'tabpanel');

  const countLabel = `${selectedDay.worklogCount} ${selectedDay.worklogCount === 1 ? 'worklog' : 'worklogs'}`;
  const selectedTimeOff = timeOff?.get(selectedDay.dateKey);
  const addButton = onAddWorklog && h('button', {
    // Logs work on today, whichever day is selected (the panel's date can be changed there).
    type: 'button', class: 'day-add-btn', 'data-date-key': selectedDay.dateKey, title: 'Add worklog', 'aria-label': 'Add worklog'
  },
  buttonIcon(
    svg('line', { x1: '12', y1: '5', x2: '12', y2: '19' }),
    svg('line', { x1: '5', y1: '12', x2: '19', y2: '12' })));
  addButton?.addEventListener('click', () => onAddWorklog(selectedDay.dateKey));

  // The header button expands and collapses the day's worklogs, as My Work's does; the
  // add button is beside it, not in it (buttons can't go in a button), so it never toggles.
  const toggle = h('button', { type: 'button', class: 'day-panel-toggle', 'aria-controls': 'selectedDayBody' },
    svg('svg', { class: 'day-panel-chevron', ...ICON_STROKE, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
      svg('polyline', { points: '6 9 12 15 18 9' })),
    h('span', { class: 'day-panel-titles' },
      h('span', { class: 'day-panel-title' }, `${selectedDay.dayName}, ${LONG_DATE_FORMAT.format(selectedDay.date)}`),
      // A day with time off tells its worked time apart from it: "1 worklog • 4h 00m worked".
      h('span', { class: 'day-panel-meta' }, `${countLabel} \u2022 ${selectedDay.formattedTotal} ${selectedTimeOff ? 'worked' : 'total'}`),
      // The day's time off and its reason, when it's one: "Time off · Annual Leave · Trip".
      selectedTimeOff && h('span', { class: 'day-panel-time-off' },
        timeOffIcon('day-panel-time-off-icon'), `Time off \u00b7 ${timeOffLabel(selectedTimeOff)}`)));
  toggle.addEventListener('click', () => {
    const expanded = toggle.getAttribute('aria-expanded') !== 'true';
    setDayPanelExpanded(panel, expanded);
    onToggleDay?.(expanded);
  });
  const header = h('div', { class: 'day-panel-header' },
    h('h3', { class: 'day-panel-heading' }, toggle),
    h('div', { class: 'day-panel-side' },
      h('span', { class: `day-panel-total ${selectedDay.totalDurationSeconds > 0 ? 'has-time' : ''}`, 'data-date-key': selectedDay.dateKey }, selectedDay.formattedTotal),
      addButton));
  // The day's total in its status color, as on its card.
  setTargetStatusClass(header.querySelector('.day-panel-total'), targets?.days.get(selectedDay.dateKey)?.status);
  // A click elsewhere in the header (the day's total) toggles too; the add button doesn't.
  header.addEventListener('click', (event) => {
    if (!event.target.closest('button')) toggle.click();
  });
  const body = h('div', { id: 'selectedDayBody', class: 'day-panel-body' });
  panel.append(header, body);
  // The Worklogs tab's panel: the day's worklogs, one by one, as they've always been shown.
  const worklogsPanel = h('div', { id: 'selectedDayWorklogs', class: 'day-tab-panel', role: 'tabpanel', 'aria-labelledby': 'dayTab-worklogs' });

  if (selectedDay.worklogs.length > 0) {
    const listEl = document.createElement('div');
    listEl.className = 'worklog-list';

    selectedDay.worklogs.forEach((wl) => {
      const itemEl = document.createElement('div');
      const saved = savedRowAttributes(wl.id, justSaved);
      itemEl.className = `worklog-item ${editingWorklogId && String(wl.id) === editingWorklogId ? 'is-editing' : ''}${saved.highlighted ? ' is-just-saved' : ''}`;
      if (saved.style) itemEl.setAttribute('style', saved.style);
      itemEl.append(renderWorklogItem(wl, baseUrl, {
        editable: Boolean(onEditWorklog) && isEditableWorklog(wl),
        canLogWork: Boolean(onLogWork) && Boolean(wl.issueId || wl.issueKey),
        deletable: Boolean(onDeleteWorklog) && isEditableWorklog(wl),
        saved: saved.highlighted,
        timeFormat
      }));
      listEl.appendChild(itemEl);
    });

    if (onEditWorklog || onLogWork || onDeleteWorklog) {
      listEl.addEventListener('click', (event) => {
        const editBtn = event.target.closest('.worklog-edit-btn');
        if (editBtn) onEditWorklog?.(editBtn.dataset.worklogId);
        const logBtn = event.target.closest('.worklog-log-btn');
        if (logBtn) onLogWork?.(logBtn.dataset.worklogId);
        const deleteBtn = event.target.closest('.worklog-delete-btn');
        if (deleteBtn) onDeleteWorklog?.(deleteBtn.dataset.worklogId);
      });
    }

    worklogsPanel.appendChild(listEl);
  } else {
    const emptyPlaceholder = document.createElement('div');
    emptyPlaceholder.className = 'empty-day-placeholder';
    emptyPlaceholder.textContent = 'No worklogs logged for this day.';
    worklogsPanel.appendChild(emptyPlaceholder);
  }

  // The day's time off entries, after its worklogs (before the empty state of a day without any).
  if (selectedTimeOff) {
    const entries = h('div', { class: 'time-off-entries' }, selectedTimeOff.map((entry) => renderTimeOffEntry(entry, {
      editable: Boolean(onEditTimeOff), deletable: Boolean(onDeleteTimeOff), editing: entry.id === editingTimeOffId,
      workingDays: timeOffWorkingDays
    })));
    entries.addEventListener('click', (event) => {
      const editBtn = event.target.closest('.time-off-edit-btn');
      if (editBtn) onEditTimeOff?.(editBtn.dataset.timeOffId);
      const deleteBtn = event.target.closest('.time-off-delete-btn');
      if (deleteBtn) onDeleteTimeOff?.(deleteBtn.dataset.timeOffId);
    });
    if (selectedDay.worklogs.length > 0) worklogsPanel.appendChild(entries);
    else worklogsPanel.prepend(entries);
  }

  if (selectedDay.worklogs.length === 0) {
    // A day without worklogs: only its empty state (and its time off), without the tabs.
    body.append(...worklogsPanel.childNodes);
  } else {
    const summary = summarizeByIssue(selectedDay.worklogs);
    const summaryPanel = h('div', { id: 'selectedDaySummary', class: 'day-tab-panel', role: 'tabpanel', 'aria-labelledby': 'dayTab-summary' },
      renderDaySummary(summary, baseUrl),
      // A day with time off: its time worked, and its time off apart from it (never counted as worked).
      selectedTimeOff && h('dl', { class: 'day-summary-breakdown' },
        h('dt', {}, 'Time worked'),
        h('dd', {}, selectedDay.formattedTotal),
        h('dt', {}, 'Time off'),
        h('dd', {}, `${selectedTimeOff.map((entry) => reasonLabel(entry.reason)).join(', ')} \u00b7 Full day`)));
    body.append(
      renderTabs(DAY_TABS.map((tab) => ({ ...tab, count: tab.id === 'worklogs' ? selectedDay.worklogs.length : summary.issues.length })),
        { worklogs: worklogsPanel, summary: summaryPanel }, dayTab, onSelectDayTab, { className: 'day-tabs', idPrefix: 'dayTab', label: 'Selected day' }),
      worklogsPanel,
      summaryPanel);
  }

  setDayPanelExpanded(panel, dayExpanded);
  dailyView.appendChild(panel);

  // The Weekly Summary view, from the same week, and the tabs that choose between the two views.
  const weeklyView = h('div', { id: 'weeklySummaryView', class: 'week-view-panel', role: 'tabpanel', 'aria-labelledby': 'viewTab-weekly' },
    renderWeeklySummary(week, baseUrl, { onLogWork: onLogWorkOnIssue, timer }, targets));
  // Timesheet History, the worklogs and time off submitted recently, whatever week is shown.
  const historyView = history && h('div', { id: 'worklogHistoryView', class: 'week-view-panel worklog-history-view', role: 'tabpanel', 'aria-labelledby': 'viewTab-history' },
    history.element);
  // The one Active timer follows the selected view: below the weekly progress in Daily, at the top
  // of the Weekly Summary and of Timesheet History (which have no weekly progress).
  const viewPanels = { daily: dailyView, weekly: weeklyView, history: historyView };
  // The weekday cards' chevron, right of the tabs, only matters in Daily: elsewhere it keeps its place
  // (the tabs don't move) but is out of sight and reach.
  const placeActiveTimer = (id) => {
    if (id === 'daily') progress.after(activeTimer);
    else viewPanels[id]?.prepend(activeTimer);
    weekToggle.classList.toggle('is-idle', id !== 'daily');
    isDailyShown = id === 'daily';
    showStrip();
  };
  placeActiveTimer(viewPanels[view] ? view : VIEWS[0].id);
  // All of them in one card (options.css).
  container.appendChild(h('div', { class: 'week-views' },
    // The tabs and, below them in Daily, the weekday cards, in one box.
    h('div', { class: 'week-calendar' },
      h('div', { class: 'view-tabs-row' },
        renderTabs(VIEWS.filter(({ id }) => id !== 'history' || historyView), viewPanels, view, (id) => {
          placeActiveTimer(id);
          onSelectView?.(id);
        },
          { className: 'view-tabs', idPrefix: 'viewTab', label: 'Week views' }),
        weekToggle),
      strip),
    dailyView,
    weeklyView,
    historyView));
  continueWeekProgress(container, previousProgress);

  // 3. My Work, below the selected day's worklogs: the user's issues in progress or with
  // work logged recently
  if (workingIssues) {
    const section = h('section', { id: 'workingIssues', class: 'working-issues', 'aria-label': 'My Work' });
    renderWorkingIssues(section, { ...workingIssues, baseUrl });
    container.appendChild(section);
  }
}

/**
 * Shows or hides the selected day's worklogs, keeping its header (date, count, and total).
 * @param {HTMLElement} panel
 * @param {boolean} expanded
 */
function setDayPanelExpanded(panel, expanded) {
  panel.querySelector('.day-panel-toggle').setAttribute('aria-expanded', expanded ? 'true' : 'false');
  panel.classList.toggle('is-collapsed', !expanded);
  panel.querySelector('.day-panel-body').classList.toggle('hidden', !expanded);
}

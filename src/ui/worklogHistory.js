/**
 * Worklog History, the week's third view: the worklogs the user submitted to Jira in a recent
 * period (the last 7 days unless another is chosen in Submitted), grouped by the day they were
 * submitted, newest first unless Sort says otherwise. Each row shows when it was submitted, its
 * issue (a link to Jira), its worklog date (the day the work was logged against, with how far that
 * is from the submission day when they differ), its duration, and its comment. For reviewing what
 * was logged, not changing it: no row has actions.
 *
 * The panel is one element, kept for the page: the week's views are drawn again often, and put
 * this same element back each time, so what's typed in the search keeps its place. Its own controls
 * (search, period, sort, Show more) redraw only the list; a change of period or order is also
 * reported, to load what's missing and to remember the order. Its controls have focus keys.
 */

import { h, svg, fragment } from './dom.js';
import { issueBrowseUrl } from './weekView.js';
import { formatClockTime, formatDuration, formatShortDate, getLocalDateKey, parseWorklogComment } from '../worklog/worklogUtils.js';
import { DEFAULT_HISTORY_DAYS, HISTORY_PERIODS, historyPeriodLabel, historySince, normalizeHistoryDays } from '../jira/worklogHistory.js';
import {
  DEFAULT_HISTORY_SORT, filterWorklogHistory, groupBySubmittedDay, hasHistoryFilters, isEditedWorklog, normalizeHistoryFilters,
  normalizeHistorySort, sortWorklogHistory, submittedSince, totalSeconds, worklogDayOffset
} from '../worklog/worklogHistory.js';

// How many rows show at first, and how many more each Show more adds.
export const HISTORY_PAGE_SIZE = 30;
// What the list says while the worklogs load for the first time, or again with the last ones shown.
export const HISTORY_LOADING = 'Retrieving your worklogs from Jira…';
export const HISTORY_UPDATING = 'Updating your worklog history…';
export const HISTORY_NO_MATCHES = 'No worklogs match these filters.';

// Weekdays by getDay(), in local time like the dates beside them.
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_MS = 24 * 60 * 60 * 1000;

const ICON_STROKE = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' };

/** A duration as the rows, day headings, and summary show it, like the day's worklog cards: "31h 15m", "0h 30m". */
const formatTotal = (seconds) => formatDuration(seconds, { alwaysShowHours: true, padZeroMinutes: true });

/** "1 worklog", "12 worklogs". */
const worklogCount = (count) => `${count} ${count === 1 ? 'worklog' : 'worklogs'}`;

/** A date and time as the row's tooltips give them: "03 Nov 2026, Tuesday, 09:00". */
const dateTime = (date, timeFormat) => `${formatShortDate(date)}, ${WEEKDAYS[date.getDay()]}, ${formatClockTime(date, timeFormat)}`;

/**
 * How far a worklog date is from its submission day: "3 days earlier", "1 day later".
 * @param {number} offset - worklogDayOffset(), not 0
 * @returns {string}
 */
export function dayOffsetLabel(offset) {
  return `${dayCount(offset)} ${offset < 0 ? 'earlier' : 'later'}`;
}

/** "1 day", "3 days", for an offset either way. */
const dayCount = (offset) => `${Math.abs(offset)} ${Math.abs(offset) === 1 ? 'day' : 'days'}`;

/**
 * The heading of a submission day: "Submitted today · 30 Nov 2026", "Submitted yesterday · 29 Nov
 * 2026", or "Submitted Friday · 27 Nov 2026".
 * @param {Date} date - The day, at local midnight
 * @param {Date} now
 * @returns {string}
 */
export function submittedDayLabel(date, now) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const daysAgo = Math.round((Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) -
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())) / DAY_MS);
  const day = daysAgo === 0 ? 'today' : daysAgo === 1 ? 'yesterday' : WEEKDAYS[date.getDay()];
  return `Submitted ${day} · ${formatShortDate(date)}`;
}

/**
 * Builds one submitted worklog's row: submitted time | issue key (a link to Jira) and summary, then
 * the worklog date (with how far it is from the submission day, and Edited when it was changed
 * since), then the comment | duration.
 * @param {object} wl - From JiraClient.getSubmittedWorklogs()
 * @param {{ baseUrl: string, timeFormat: '24h' | '12h' }} context
 * @returns {HTMLElement}
 */
function renderHistoryRow(wl, { baseUrl, timeFormat }) {
  const created = new Date(wl.created);
  const started = new Date(wl.started);
  const offset = worklogDayOffset(wl);
  const comment = parseWorklogComment(wl.comment);
  const issueKey = wl.issueKey || '';
  return h('li', { class: 'worklog-history-item', 'data-worklog-id': wl.id },
    h('time', { class: 'worklog-history-submitted', datetime: created.toISOString(), title: `Submitted ${dateTime(created, timeFormat)}` },
      h('span', { class: 'sr-only' }, 'Submitted at '), formatClockTime(created, timeFormat)),
    h('div', { class: 'worklog-history-main' },
      h('div', { class: 'worklog-history-issue' },
        h('a', {
          href: issueBrowseUrl(baseUrl, issueKey), target: '_blank', rel: 'noopener noreferrer', class: 'issue-key-badge',
          title: `Open ${issueKey} in Jira`, 'data-focus-key': `history-issue:${wl.id}`
        }, issueKey),
        // The summary opens the issue too. The key is the row's link for the keyboard, so the
        // summary isn't a second stop in the tab order.
        h('a', {
          href: issueBrowseUrl(baseUrl, issueKey), target: '_blank', rel: 'noopener noreferrer', class: 'worklog-history-issue-summary',
          tabindex: '-1', title: wl.issueSummary ? `${wl.issueSummary} (open ${issueKey} in Jira)` : undefined
        }, wl.issueSummary)),
      h('div', { class: 'worklog-history-meta' },
        h('span', { class: 'worklog-history-date', title: `Worklog date: ${dateTime(started, timeFormat)}` },
          h('span', { class: 'worklog-history-label' }, 'Worklog date'), ' ',
          h('time', { datetime: getLocalDateKey(started) }, `${formatShortDate(started)}, ${formatClockTime(started, timeFormat)}`)),
        Boolean(offset) && h('span', {
          class: `worklog-history-flag${offset > 0 ? ' is-warning' : ''}`,
          title: `The worklog date is ${dayCount(offset)} ${offset < 0 ? 'before' : 'after'} the day it was submitted`
        }, dayOffsetLabel(offset)),
        isEditedWorklog(wl) && h('span', { class: 'worklog-history-flag', title: `Edited ${dateTime(new Date(wl.updated), timeFormat)}` }, 'Edited')),
      comment && h('p', { class: 'worklog-history-comment', title: comment }, comment)),
    h('span', { class: 'worklog-history-duration' },
      h('span', { class: 'sr-only' }, 'Time logged: '), formatTotal(wl.timeSpentSeconds)));
}

/**
 * Creates the Worklog History panel.
 * @param {object} [options]
 * @param {(days: number) => void} [options.onPeriodChange] - Called with the period chosen, in days
 * @param {(sort: 'newest' | 'oldest') => void} [options.onSortChange] - Called with the order chosen in Sort
 * @param {'newest' | 'oldest'} [options.sort='newest'] - The order shown at first, by submission time
 * @param {() => void} [options.onRetry] - Called from Retry, after a load failed
 * @param {number} [options.days=DEFAULT_HISTORY_DAYS] - The period shown at first
 * @returns {{
 *   element: HTMLElement,
 *   readonly days: number,
 *   update: (input: { state: object | null, baseUrl?: string, timeFormat?: '24h' | '12h', now?: Date }) => void,
 *   header: () => { label: string, count: number | null, seconds: number | null }
 * }}
 */
export function createWorklogHistoryPanel({ onPeriodChange, onSortChange, onRetry, days = DEFAULT_HISTORY_DAYS, sort = DEFAULT_HISTORY_SORT } = {}) {
  let period = normalizeHistoryDays(days);
  let order = normalizeHistorySort(sort);
  let filters = normalizeHistoryFilters();
  let limit = HISTORY_PAGE_SIZE;
  // What update() was last given, and what the list was last drawn from.
  let input = { state: null, baseUrl: '', timeFormat: '24h', now: new Date() };
  let drawnFrom = null;

  const search = h('input', {
    type: 'search', class: 'worklog-history-search', placeholder: 'Issue key or summary',
    'aria-label': 'Search by issue key or summary', autocomplete: 'off', spellcheck: 'false', 'data-focus-key': 'history-search'
  });
  const periodSelect = h('select', { class: 'worklog-history-period', 'aria-label': 'Submitted in', 'data-focus-key': 'history-period' },
    HISTORY_PERIODS.map((value) => h('option', { value: String(value), selected: value === period }, historyPeriodLabel(value))));
  periodSelect.value = String(period);
  // The order, by when the worklogs were submitted: the days, and the rows in each day.
  const sortSelect = h('select', { class: 'worklog-history-sort', 'aria-label': 'Sort by submission time', 'data-focus-key': 'history-sort' },
    h('option', { value: 'newest', selected: order === 'newest' }, 'Newest first'),
    h('option', { value: 'oldest', selected: order === 'oldest' }, 'Oldest first'));
  sortSelect.value = order;
  // Beside what's listed, while a filter is set.
  const clearButton = h('button', { type: 'button', class: 'worklog-history-clear hidden', 'data-focus-key': 'history-clear' }, 'Clear search');
  // What's listed, said to assistive technology as it changes.
  const summary = h('p', { class: 'worklog-history-summary hidden', role: 'status' });
  const results = h('div', { class: 'worklog-history-results' });

  const element = h('div', { class: 'worklog-history' },
    h('div', { class: 'worklog-history-toolbar', role: 'search', 'aria-label': 'Filter Worklog History' },
      h('div', { class: 'worklog-history-search-field' },
        svg('svg', { class: 'worklog-history-search-icon', ...ICON_STROKE },
          svg('circle', { cx: '11', cy: '11', r: '7' }), svg('path', { d: 'm20 20-3.5-3.5' })),
        search),
      h('label', { class: 'worklog-history-field' },
        h('span', { class: 'worklog-history-field-label' }, 'Submitted'), periodSelect),
      h('label', { class: 'worklog-history-field' },
        h('span', { class: 'worklog-history-field-label' }, 'Sort'), sortSelect)),
    h('div', { class: 'worklog-history-status-row' }, summary, clearButton),
    results);

  /** The period's start, for the current day. */
  const periodSince = () => historySince(input.now, period).getTime();

  /** The worklogs loaded that were submitted in the period; null while none are loaded. */
  function inPeriod() {
    const state = input.state;
    return state && state.since !== null ? submittedSince(state.worklogs, periodSince()) : null;
  }

  /** Draws the list (and the summary) from what's loaded, the period, and the filters. */
  function draw() {
    const state = input.state;
    const worklogs = inPeriod();
    const matching = worklogs ? sortWorklogHistory(filterWorklogHistory(worklogs, filters), order) : [];
    const filtered = hasHistoryFilters(filters);
    clearButton.classList.toggle('hidden', !filtered);
    // The submitted times' column fits "12:05 PM" in the 12-hour format, "12:05" otherwise.
    element.classList.toggle('is-12h', input.timeFormat === '12h');

    summary.classList.toggle('hidden', !worklogs);
    summary.textContent = !worklogs ? ''
      : `${filtered ? `${matching.length} of ${worklogCount(worklogs.length)}` : worklogCount(worklogs.length)} · ${formatTotal(totalSeconds(matching))}`;

    const retryButton = state?.status === 'error' && onRetry
      ? h('button', { type: 'button', class: 'btn btn-secondary btn-sm', 'data-focus-key': 'history-retry' }, 'Retry')
      : null;
    retryButton?.addEventListener('click', () => {
      // The button goes with the error: keep focus in the panel.
      search.focus();
      onRetry();
    });

    let list = null;
    let more = null;
    if (worklogs && matching.length) {
      const context = { baseUrl: input.baseUrl, timeFormat: input.timeFormat };
      // Each day's total is all of its matching worklogs', also while Show more hasn't listed them
      // all yet; only the rows stop at the limit.
      let left = limit;
      const days = groupBySubmittedDay(matching).map((day) => {
        const shown = day.worklogs.slice(0, Math.max(0, left));
        left -= shown.length;
        return { ...day, shown };
      }).filter((day) => day.shown.length > 0);
      list = h('div', { class: 'worklog-history-days' },
        days.map((day) => h('section', { class: 'worklog-history-day', 'aria-label': submittedDayLabel(day.date, input.now) },
          h('h5', { class: 'worklog-history-day-heading' },
            h('span', { class: 'worklog-history-day-name' }, submittedDayLabel(day.date, input.now)),
            h('span', { class: 'worklog-history-day-total', title: `Total time submitted that day: ${formatTotal(day.seconds)}` }, formatTotal(day.seconds))),
          h('ul', { class: 'worklog-history-list' }, day.shown.map((wl) => renderHistoryRow(wl, context))))));
      const remaining = matching.length - limit;
      if (remaining > 0) {
        more = h('button', { type: 'button', class: 'btn btn-secondary btn-sm worklog-history-more', 'data-focus-key': 'history-more' },
          `Show ${Math.min(HISTORY_PAGE_SIZE, remaining)} more`);
        more.addEventListener('click', () => {
          const first = limit;
          limit += HISTORY_PAGE_SIZE;
          draw();
          // On to the first row just shown.
          results.querySelectorAll('.issue-key-badge')[first]?.focus();
        });
      }
    }

    results.replaceChildren(fragment(
      state?.status === 'error' && h('div', { class: 'working-issues-message', role: 'alert' }, h('p', {}, state.message), retryButton),
      state?.status === 'loading' && worklogs && h('p', { class: 'working-issues-view-updating', role: 'status' },
        h('span', { class: 'working-issues-spinner', 'aria-hidden': 'true' }), HISTORY_UPDATING),
      (!state || state.status === 'loading') && !worklogs && h('p', { class: 'working-issues-empty' }, HISTORY_LOADING),
      worklogs && !worklogs.length && h('p', { class: 'working-issues-empty' }, `No worklogs submitted in the ${historyPeriodLabel(period).toLowerCase()}.`),
      worklogs && worklogs.length > 0 && !matching.length && h('p', { class: 'working-issues-empty' }, HISTORY_NO_MATCHES),
      list,
      more));
  }

  /** Narrows the list to new filters, from its first rows. */
  function setFilters(next) {
    filters = normalizeHistoryFilters({ ...filters, ...next });
    limit = HISTORY_PAGE_SIZE;
    draw();
  }

  search.addEventListener('input', () => setFilters({ query: search.value }));
  clearButton.addEventListener('click', () => {
    search.value = '';
    // The button goes with the search text: on to the search.
    search.focus();
    setFilters({ query: '' });
  });
  sortSelect.addEventListener('change', () => {
    const next = normalizeHistorySort(sortSelect.value);
    if (next === order) return;
    order = next;
    // From the first rows, in the new order.
    limit = HISTORY_PAGE_SIZE;
    draw();
    onSortChange?.(order);
  });
  periodSelect.addEventListener('change', () => {
    const next = normalizeHistoryDays(periodSelect.value);
    if (next === period) return;
    period = next;
    limit = HISTORY_PAGE_SIZE;
    draw();
    onPeriodChange?.(period);
  });

  draw();

  return {
    element,

    /** The period shown, in days. */
    get days() {
      return period;
    },

    /** The order shown, by submission time. */
    get sort() {
      return order;
    },

    /**
     * Shows a new state, or the same one in another time format or on another day; the list is
     * drawn again only when one of them changed.
     * @param {object} next
     * @param {object | null} next.state - The loader's state for the connected Jira site (createWorklogHistoryLoader())
     * @param {string} [next.baseUrl] - The Jira site's URL, for the issue links
     * @param {'24h' | '12h'} [next.timeFormat='24h']
     * @param {Date} [next.now=new Date()]
     */
    update({ state, baseUrl = '', timeFormat = '24h', now = new Date() }) {
      input = { state: state ?? null, baseUrl, timeFormat, now };
      const from = [input.state, baseUrl, timeFormat, getLocalDateKey(now)];
      if (drawnFrom && from.every((value, index) => value === drawnFrom[index])) return;
      drawnFrom = from;
      draw();
    },

    /**
     * What the group's header shows: the period's name, and, once the worklogs loaded cover the
     * whole period, how many were submitted in it and their total time (whatever the filters).
     * @returns {{ label: string, count: number | null, seconds: number | null }}
     */
    header() {
      const state = input.state;
      const covered = state && state.since !== null && state.since <= periodSince();
      const worklogs = covered ? submittedSince(state.worklogs, periodSince()) : null;
      return { label: historyPeriodLabel(period), count: worklogs ? worklogs.length : null, seconds: worklogs ? totalSeconds(worklogs) : null };
    }
  };
}

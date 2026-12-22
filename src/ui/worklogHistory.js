/**
 * Timesheet History, the week's third view: the worklogs the user submitted to Jira and the time
 * off they recorded here in a recent period (the last 7 days unless another is chosen in
 * Submitted), both unless Type says one, grouped by the day they were submitted, newest first
 * unless Sort says otherwise. A worklog's row shows when it was submitted, its issue (a link to
 * Jira), its worklog date (the day the work was logged against, with how far that is from the
 * submission day when they differ), its duration, and its comment; worklogs have no actions here.
 * A time off row shows when it was recorded, its reason, its days (with how many calendar days and
 * working days), and its description, with its edit and delete buttons. Time off is never worked
 * time: the totals of time leave it out, and give its days apart.
 *
 * The panel is one element, kept for the page: the week's views are drawn again often, and put
 * this same element back each time, so what's typed in the search keeps its place. Its own controls
 * (search, period, sort, Show more) redraw only the list; a change of period or order is also
 * reported, to load what's missing and to remember the order. Its controls have focus keys.
 */

import { h, svg, fragment } from './dom.js';
import { issueBrowseUrl, renderTimeOffActions, timeOffIcon } from './weekView.js';
import { formatClockTime, formatDuration, formatShortDate, getLocalDateKey, parseWorklogComment } from '../worklog/worklogUtils.js';
import { formatPeriodDates, reasonLabel } from '../worklog/timeOff.js';
import { DEFAULT_HISTORY_DAYS, HISTORY_PERIODS, historyPeriodLabel, historySince, normalizeHistoryDays } from '../jira/worklogHistory.js';
import {
  DEFAULT_HISTORY_SORT, filterWorklogHistory, groupBySubmittedDay, hasHistoryFilters, historyTotals, isEditedWorklog, isTimeOffItem,
  normalizeHistoryFilters, normalizeHistorySort, normalizeHistoryType, sortWorklogHistory, submittedSince, totalSeconds, worklogDayOffset
} from '../worklog/worklogHistory.js';

// How many rows show at first, and how many more each Show more adds.
export const HISTORY_PAGE_SIZE = 30;
// What the list says while the worklogs load for the first time, or again with the last ones shown.
export const HISTORY_LOADING = 'Retrieving your worklogs from Jira…';
export const HISTORY_UPDATING = 'Updating your timesheet history…';
export const HISTORY_NO_MATCHES = 'No worklogs match these filters.';

// The Type choices, and what each one's search looks in, its placeholder, and what it says when
// nothing in the period matches.
export const HISTORY_TYPE_OPTIONS = Object.freeze([
  { value: 'all', label: 'All types', placeholder: 'Issue, summary, or reason', search: 'Search by issue key, summary, time off reason, or description',
    noMatches: 'Nothing matches these filters.' },
  { value: 'worklogs', label: 'Worklogs', placeholder: 'Issue key or summary', search: 'Search by issue key or summary', noMatches: HISTORY_NO_MATCHES },
  { value: 'time-off', label: 'Time Off', placeholder: 'Reason or description', search: 'Search by time off reason or description',
    noMatches: 'No time off matches these filters.' }
]);
const NO_TIME_OFF = Object.freeze([]);
const typeOption = (type) => HISTORY_TYPE_OPTIONS.find((option) => option.value === type);

/** What the list says when nothing of the type was submitted in the period ("last 7 days"). */
const emptyMessage = (type, period) => (type === 'worklogs' ? `No worklogs submitted in the ${period}.`
  : type === 'time-off' ? `No time off recorded in the ${period}.` : `No worklogs or time off submitted in the ${period}.`);

// Weekdays by getDay(), in local time like the dates beside them.
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DAY_MS = 24 * 60 * 60 * 1000;

const ICON_STROKE = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' };

/** A duration as the rows, day headings, and summary show it, like the day's worklog cards: "31h 15m", "0h 30m". */
const formatTotal = (seconds) => formatDuration(seconds, { alwaysShowHours: true, padZeroMinutes: true });

/** "1 worklog", "12 worklogs". */
const worklogCount = (count) => `${count} ${count === 1 ? 'worklog' : 'worklogs'}`;

/** "1 entry", "12 entries"; "1 time off entry", "2 time off entries"; "1 working day", "3 working days". */
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const entryCount = (count) => plural(count, 'entry', 'entries');
const timeOffCount = (count) => plural(count, 'time off entry', 'time off entries');

/**
 * What the summary says of the entries listed, by type, time worked and time off apart: "3 of 12
 * worklogs · 4h 30m" (Worklogs, as before Type); "2 time off entries · 5 calendar days · 3 working
 * days" (Time Off); "14 entries · 31h 15m worked · Time off: 2 entries, 3 working days" (All types,
 * the time off part only when some is listed). "N of" while something is searched for.
 * @param {'all' | 'worklogs' | 'time-off'} type
 * @param {Array<object>} listed - The entries of the type in the period
 * @param {Array<object>} matching - Those of them that match the search
 * @param {boolean} filtered - Whether something is searched for
 * @returns {string}
 */
export function historySummary(type, listed, matching, filtered) {
  const all = historyTotals(listed);
  const shown = historyTotals(matching);
  const of = (count, total) => (filtered ? `${count} of ${total}` : total);
  if (type === 'worklogs') return `${of(shown.worklogs, worklogCount(all.worklogs))} · ${formatTotal(shown.seconds)}`;
  const days = `${plural(shown.calendarDays, 'calendar day', 'calendar days')} · ${plural(shown.workingDays, 'working day', 'working days')}`;
  if (type === 'time-off') return `${of(shown.timeOff, timeOffCount(all.timeOff))} · ${days}`;
  return [
    of(matching.length, entryCount(listed.length)),
    `${formatTotal(shown.seconds)} worked`,
    shown.timeOff > 0 && `Time off: ${plural(shown.timeOff, 'entry', 'entries')}, ${plural(shown.workingDays, 'working day', 'working days')}`
  ].filter(Boolean).join(' · ');
}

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
 * Builds one time off entry's row, in a worklog row's layout: when it was recorded | Time off and
 * its reason, then its days (how many calendar days and working days, and Edited when it was changed
 * since), then its description | its edit and delete buttons. No issue, link, or duration: it's not
 * a worklog, and never worked time.
 * @param {object} item - From timeOffHistoryItems()
 * @param {{ timeFormat: '24h' | '12h', onEditTimeOff?: (id: string) => void, onDeleteTimeOff?: (id: string) => void }} context
 * @returns {HTMLElement}
 */
function renderTimeOffHistoryRow(item, { timeFormat, onEditTimeOff, onDeleteTimeOff }) {
  const created = new Date(item.created);
  const dates = formatPeriodDates(item);
  const days = [plural(item.calendarDays, 'calendar day', 'calendar days'),
    item.workingDays !== null && plural(item.workingDays, 'working day', 'working days')].filter(Boolean).join(' · ');
  return h('li', { class: 'worklog-history-item is-time-off', 'data-time-off-id': item.id },
    h('time', { class: 'worklog-history-submitted', datetime: created.toISOString(), title: `Recorded ${dateTime(created, timeFormat)}` },
      h('span', { class: 'sr-only' }, 'Submitted at '), formatClockTime(created, timeFormat)),
    h('div', { class: 'worklog-history-main' },
      h('div', { class: 'worklog-history-issue' },
        h('span', { class: 'worklog-history-time-off-badge' }, timeOffIcon('worklog-history-time-off-icon'), 'Time off'),
        h('span', { class: 'worklog-history-time-off-reason' }, reasonLabel(item.reason))),
      h('div', { class: 'worklog-history-meta' },
        h('span', { class: 'worklog-history-date' },
          h('span', { class: 'worklog-history-label' }, item.startDate === item.endDate ? 'Time off date' : 'Time off dates'), ' ',
          h('time', { datetime: item.startDate }, dates)),
        h('span', { class: 'worklog-history-days' }, days),
        isEditedWorklog(item) && h('span', { class: 'worklog-history-flag', title: `Edited ${dateTime(new Date(item.updated), timeFormat)}` }, 'Edited')),
      item.description && h('p', { class: 'worklog-history-comment', title: item.description }, item.description)),
    renderTimeOffActions(item, { editable: Boolean(onEditTimeOff), deletable: Boolean(onDeleteTimeOff), className: 'worklog-history-actions' }));
}

/**
 * Creates the Timesheet History panel.
 * @param {object} [options]
 * @param {(days: number) => void} [options.onPeriodChange] - Called with the period chosen, in days
 * @param {(sort: 'newest' | 'oldest') => void} [options.onSortChange] - Called with the order chosen in Sort
 * @param {'newest' | 'oldest'} [options.sort='newest'] - The order shown at first, by submission time
 * @param {() => void} [options.onRetry] - Called from Retry, after a load failed
 * @param {number} [options.days=DEFAULT_HISTORY_DAYS] - The period shown at first
 * @param {(id: string) => void} [options.onEditTimeOff] - Called with a time off entry's ID from its edit button; none without it
 * @param {(id: string) => void} [options.onDeleteTimeOff] - Called with a time off entry's ID from its delete button; none without it
 * @returns {{
 *   element: HTMLElement,
 *   readonly days: number,
 *   update: (input: { state: object | null, timeOff?: Array<object>, baseUrl?: string, timeFormat?: '24h' | '12h', now?: Date }) => void,
 *   header: () => { label: string, count: number | null, seconds: number | null }
 * }}
 */
export function createWorklogHistoryPanel({ onPeriodChange, onSortChange, onRetry, onEditTimeOff, onDeleteTimeOff, days = DEFAULT_HISTORY_DAYS, sort = DEFAULT_HISTORY_SORT } = {}) {
  let period = normalizeHistoryDays(days);
  let order = normalizeHistorySort(sort);
  let filters = normalizeHistoryFilters();
  let limit = HISTORY_PAGE_SIZE;
  // What update() was last given, and what the list was last drawn from.
  let input = { state: null, timeOff: NO_TIME_OFF, baseUrl: '', timeFormat: '24h', now: new Date() };
  let drawnFrom = null;

  const search = h('input', {
    type: 'search', class: 'worklog-history-search', placeholder: typeOption(filters.type).placeholder,
    'aria-label': typeOption(filters.type).search, autocomplete: 'off', spellcheck: 'false', 'data-focus-key': 'history-search'
  });
  const periodSelect = h('select', { class: 'worklog-history-period', 'aria-label': 'Submitted in', 'data-focus-key': 'history-period' },
    HISTORY_PERIODS.map((value) => h('option', { value: String(value), selected: value === period }, historyPeriodLabel(value))));
  periodSelect.value = String(period);
  // What's listed: worklogs and time off (the default), or one of them.
  const typeSelect = h('select', { class: 'worklog-history-type', 'aria-label': 'Type', 'data-focus-key': 'history-type' },
    HISTORY_TYPE_OPTIONS.map(({ value, label }) => h('option', { value, selected: value === filters.type }, label)));
  typeSelect.value = filters.type;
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
    h('div', { class: 'worklog-history-toolbar', role: 'search', 'aria-label': 'Filter Timesheet History' },
      h('div', { class: 'worklog-history-search-field' },
        svg('svg', { class: 'worklog-history-search-icon', ...ICON_STROKE },
          svg('circle', { cx: '11', cy: '11', r: '7' }), svg('path', { d: 'm20 20-3.5-3.5' })),
        search),
      h('label', { class: 'worklog-history-field' },
        h('span', { class: 'worklog-history-field-label' }, 'Submitted'), periodSelect),
      h('label', { class: 'worklog-history-field' },
        h('span', { class: 'worklog-history-field-label' }, 'Type'), typeSelect),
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

  /**
   * The entries of the type chosen submitted in the period: the time off recorded in it, with the
   * worklogs once they're loaded; null while a type with worklogs waits for them. Time off alone
   * needs nothing from Jira.
   */
  function listedInPeriod() {
    const worklogs = inPeriod();
    const timeOff = submittedSince(input.timeOff, periodSince());
    if (filters.type === 'time-off') return timeOff;
    if (!worklogs) return null;
    return filters.type === 'worklogs' ? worklogs : [...worklogs, ...timeOff];
  }

  /** Draws the list (and the summary) from what's loaded, the period, and the filters. */
  function draw() {
    const { type } = filters;
    // Jira's state matters to the types with worklogs only.
    const state = type === 'time-off' ? null : input.state;
    const listed = listedInPeriod();
    const matching = listed ? sortWorklogHistory(filterWorklogHistory(listed, filters), order) : [];
    const filtered = hasHistoryFilters(filters);
    clearButton.classList.toggle('hidden', !filtered);
    // The submitted times' column fits "12:05 PM" in the 12-hour format, "12:05" otherwise.
    element.classList.toggle('is-12h', input.timeFormat === '12h');

    summary.classList.toggle('hidden', !listed);
    summary.textContent = listed ? historySummary(type, listed, matching, filtered) : '';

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
    if (listed && matching.length) {
      const context = { baseUrl: input.baseUrl, timeFormat: input.timeFormat, onEditTimeOff, onDeleteTimeOff };
      // Each day's total is all of its matching worklogs', also while Show more hasn't listed them
      // all yet; only the rows stop at the limit. A day of time off alone has no total of time.
      let left = limit;
      const days = groupBySubmittedDay(matching).map((day) => {
        const shown = day.entries.slice(0, Math.max(0, left));
        left -= shown.length;
        return { ...day, shown };
      }).filter((day) => day.shown.length > 0);
      list = h('div', { class: 'worklog-history-days' },
        days.map((day) => h('section', { class: 'worklog-history-day', 'aria-label': submittedDayLabel(day.date, input.now) },
          h('h5', { class: 'worklog-history-day-heading' },
            h('span', { class: 'worklog-history-day-name' }, submittedDayLabel(day.date, input.now)),
            day.hasWorklogs && h('span', { class: 'worklog-history-day-total', title: `Total time submitted that day: ${formatTotal(day.seconds)}` }, formatTotal(day.seconds))),
          h('ul', { class: 'worklog-history-list' }, day.shown.map((item) =>
            isTimeOffItem(item) ? renderTimeOffHistoryRow(item, context) : renderHistoryRow(item, context))))));
      const remaining = matching.length - limit;
      if (remaining > 0) {
        more = h('button', { type: 'button', class: 'btn btn-secondary btn-sm worklog-history-more', 'data-focus-key': 'history-more' },
          `Show ${Math.min(HISTORY_PAGE_SIZE, remaining)} more`);
        more.addEventListener('click', () => {
          const first = limit;
          limit += HISTORY_PAGE_SIZE;
          draw();
          // On to the first row just shown: its issue, or its edit button (each row has one or the other).
          results.querySelectorAll('.issue-key-badge, .time-off-edit-btn')[first]?.focus();
        });
      }
    }

    results.replaceChildren(fragment(
      state?.status === 'error' && h('div', { class: 'working-issues-message', role: 'alert' }, h('p', {}, state.message), retryButton),
      state?.status === 'loading' && listed && h('p', { class: 'working-issues-view-updating', role: 'status' },
        h('span', { class: 'working-issues-spinner', 'aria-hidden': 'true' }), HISTORY_UPDATING),
      (!state || state.status === 'loading') && !listed && h('p', { class: 'working-issues-empty' }, HISTORY_LOADING),
      listed && !listed.length && h('p', { class: 'working-issues-empty' }, emptyMessage(type, historyPeriodLabel(period).toLowerCase())),
      listed && listed.length > 0 && !matching.length && h('p', { class: 'working-issues-empty' }, typeOption(type).noMatches),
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
  // A new type searches its own fields: the search says which.
  typeSelect.addEventListener('change', () => {
    const next = normalizeHistoryType(typeSelect.value);
    if (next === filters.type) return;
    search.placeholder = typeOption(next).placeholder;
    search.setAttribute('aria-label', typeOption(next).search);
    setFilters({ type: next });
  });
  // A time off row's edit and delete buttons.
  results.addEventListener('click', (event) => {
    const editBtn = event.target.closest('.time-off-edit-btn');
    if (editBtn) onEditTimeOff?.(editBtn.dataset.timeOffId);
    const deleteBtn = event.target.closest('.time-off-delete-btn');
    if (deleteBtn) onDeleteTimeOff?.(deleteBtn.dataset.timeOffId);
  });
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

    /** The type shown: 'all', 'worklogs', or 'time-off'. */
    get type() {
      return filters.type;
    },

    /**
     * Shows a new state, or the same one in another time format or on another day; the list is
     * drawn again only when one of them changed.
     * @param {object} next
     * @param {object | null} next.state - The loader's state for the connected Jira site (createWorklogHistoryLoader())
     * @param {Array<object>} [next.timeOff] - The connection's time off, from timeOffHistoryItems(); the
     *   same list (not a copy) while it's unchanged, so the list isn't drawn again for nothing
     * @param {string} [next.baseUrl] - The Jira site's URL, for the issue links
     * @param {'24h' | '12h'} [next.timeFormat='24h']
     * @param {Date} [next.now=new Date()]
     */
    update({ state, timeOff = NO_TIME_OFF, baseUrl = '', timeFormat = '24h', now = new Date() }) {
      input = { state: state ?? null, timeOff, baseUrl, timeFormat, now };
      const from = [input.state, timeOff, baseUrl, timeFormat, getLocalDateKey(now)];
      if (drawnFrom && from.every((value, index) => value === drawnFrom[index])) return;
      drawnFrom = from;
      draw();
    },

    /**
     * What the group's header shows: the period's name, and, once the worklogs loaded cover the
     * whole period, how many were submitted in it and their total time (whatever the filters; worklogs only).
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

/**
 * Timesheet History's lists: the submitted worklogs from JiraClient.getSubmittedWorklogs() and the
 * time off entries recorded here (src/worklog/timeOff.js), narrowed to the period shown, the type,
 * and the search, in the order chosen, grouped by the day they were submitted, with their totals.
 * No DOM, and nothing is asked of Jira: a new search works on what's loaded.
 *
 * Each entry has two dates, never confused: when it was submitted (`created`: a worklog's in Jira,
 * a time off entry's when it was recorded), which the period, the order, and the day groups follow,
 * and the days it's for (a worklog's `started`, the worklog date; time off's first and last day),
 * which each row shows. Time off is never worked time: no total of time includes it.
 */

import { getLocalDateKey } from './worklogUtils.js';
import { periodDays, reasonLabel } from './timeOff.js';

// A worklog updated more than this long after it was submitted was edited since.
const EDITED_AFTER_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

// The types Timesheet History can list: both (the default), worklogs only, or time off only.
export const HISTORY_TYPES = Object.freeze(['all', 'worklogs', 'time-off']);
export const DEFAULT_HISTORY_TYPE = 'all';

/**
 * A type, checked: 'worklogs', 'time-off', or the default, 'all'.
 * @param {unknown} value
 * @returns {'all' | 'worklogs' | 'time-off'}
 */
export function normalizeHistoryType(value) {
  return HISTORY_TYPES.includes(value) ? value : DEFAULT_HISTORY_TYPE;
}

/**
 * The filters, checked: what's searched for, trimmed, and the type (the period and the order
 * aren't filters).
 * @param {{ query?: string, type?: string }} [filters]
 * @returns {{ query: string, type: 'all' | 'worklogs' | 'time-off' }}
 */
export function normalizeHistoryFilters({ query = '', type } = {}) {
  return { query: String(query ?? '').trim(), type: normalizeHistoryType(type) };
}

/**
 * Whether something is searched for (the type chooses what's listed, and the summary names it).
 * @param {{ query?: string }} filters
 * @returns {boolean}
 */
export function hasHistoryFilters(filters) {
  return Boolean(normalizeHistoryFilters(filters).query);
}

/** Whether a history entry is time off (timeOffHistoryItems()), not a worklog. */
export const isTimeOffItem = (item) => item?.kind === 'time-off';

/**
 * Time off entries as history entries: each with `kind` 'time-off', and how many calendar days and
 * working days it covers. An entry with no record of when it was recorded (1.3.0's, until the page
 * dates it on opening) has no place by submission time, and is left out.
 * @param {Array<{ id: string, startDate: string, endDate: string, created?: string }>} entries
 * @param {{ workingDays?: (entry: object) => number | null }} [options] - Its working days, or null
 *   when they can't be counted
 * @returns {Array<object>}
 */
export function timeOffHistoryItems(entries, { workingDays } = {}) {
  return (entries ?? []).filter((entry) => !isNaN(Date.parse(entry.created))).map((entry) => ({
    ...entry, kind: 'time-off', calendarDays: periodDays(entry).length, workingDays: workingDays?.(entry) ?? null
  }));
}

/**
 * The worklogs submitted at or after an instant, in the order given.
 * @param {Array<{ created: string }>} worklogs
 * @param {Date | number} since
 * @returns {Array<object>}
 */
export function submittedSince(worklogs, since) {
  const sinceTime = new Date(since).getTime();
  return worklogs.filter((wl) => Date.parse(wl.created) >= sinceTime);
}

/**
 * The entries of the type chosen that match the search, in the order given, any case: a worklog by
 * its issue key or summary, time off by its reason or description.
 * @param {Array<object>} items - Worklogs, and time off from timeOffHistoryItems()
 * @param {{ query?: string, type?: string }} filters
 * @returns {Array<object>}
 */
export function filterWorklogHistory(items, filters) {
  const { query, type } = normalizeHistoryFilters(filters);
  const needle = query.toLowerCase();
  const has = (value) => String(value ?? '').toLowerCase().includes(needle);
  return items.filter((item) => {
    const timeOff = isTimeOffItem(item);
    if (type === 'worklogs' ? timeOff : type === 'time-off' ? !timeOff : false) return false;
    if (!needle) return true;
    return timeOff ? has(reasonLabel(item.reason)) || has(item.description) : has(item.issueKey) || has(item.issueSummary);
  });
}

// The orders Timesheet History can list in, by when each worklog was submitted: newest first (the
// default) or oldest first.
export const HISTORY_SORTS = Object.freeze(['newest', 'oldest']);
export const DEFAULT_HISTORY_SORT = 'newest';

/**
 * A sort order, checked: 'oldest', or the default, 'newest'.
 * @param {unknown} value
 * @returns {'newest' | 'oldest'}
 */
export function normalizeHistorySort(value) {
  return value === 'oldest' ? 'oldest' : DEFAULT_HISTORY_SORT;
}

/**
 * The entries in the order chosen, by when they were submitted (`created`), never the days they're
 * for: newest first, or oldest first, worklogs and time off alike. Entries submitted in the same
 * millisecond follow their IDs the same way (Jira's by number). A new list; the one given isn't changed.
 * @param {Array<{ id: string, created: string }>} items
 * @param {'newest' | 'oldest'} order
 * @returns {Array<object>}
 */
export function sortWorklogHistory(items, order) {
  const direction = normalizeHistorySort(order) === 'oldest' ? 1 : -1;
  return [...items].sort((a, b) =>
    direction * ((Date.parse(a.created) - Date.parse(b.created)) || ((Number(a.id) || 0) - (Number(b.id) || 0)) ||
      String(a.id).localeCompare(String(b.id))));
}

/**
 * The total time of some worklogs, in seconds; time off among them counts for nothing (it's never worked time).
 * @param {Array<{ timeSpentSeconds?: number }>} items
 * @returns {number}
 */
export function totalSeconds(items) {
  return items.reduce((sum, item) => sum + (isTimeOffItem(item) ? 0 : Number(item.timeSpentSeconds) || 0), 0);
}

/**
 * What some entries add up to, worked time and time off apart: how many worklogs, and their time;
 * how many time off entries, and their calendar days and working days (those that can be counted).
 * @param {Array<object>} items
 * @returns {{ worklogs: number, seconds: number, timeOff: number, calendarDays: number, workingDays: number }}
 */
export function historyTotals(items) {
  const totals = { worklogs: 0, seconds: 0, timeOff: 0, calendarDays: 0, workingDays: 0 };
  for (const item of items) {
    if (isTimeOffItem(item)) {
      totals.timeOff += 1;
      totals.calendarDays += item.calendarDays || 0;
      totals.workingDays += item.workingDays || 0;
    } else {
      totals.worklogs += 1;
      totals.seconds += Number(item.timeSpentSeconds) || 0;
    }
  }
  return totals;
}

/**
 * The entries grouped by the local day they were submitted, in the order given (sortWorklogHistory()):
 * the days, and each day's entries, keep that order. Each day once, with its entries, the total
 * time of its worklogs, and whether it has any.
 * @param {Array<{ created: string, timeSpentSeconds?: number }>} items
 * @returns {Array<{ dateKey: string, date: Date, entries: Array<object>, seconds: number, hasWorklogs: boolean }>}
 */
export function groupBySubmittedDay(items) {
  const days = new Map();
  for (const item of items) {
    const date = new Date(item.created);
    const dateKey = getLocalDateKey(date);
    if (!dateKey) continue;
    if (!days.has(dateKey)) {
      days.set(dateKey, { dateKey, date: new Date(date.getFullYear(), date.getMonth(), date.getDate()), entries: [], seconds: 0, hasWorklogs: false });
    }
    const day = days.get(dateKey);
    day.entries.push(item);
    if (!isTimeOffItem(item)) {
      day.hasWorklogs = true;
      day.seconds += Number(item.timeSpentSeconds) || 0;
    }
  }
  return [...days.values()];
}

/**
 * How many calendar days, in local time, the worklog date is from the day it was submitted:
 * negative when the work was logged against an earlier day (-3: three days before it was
 * submitted), positive for a later one, 0 for the same day; null when either date is missing.
 * @param {{ started: string, created: string }} worklog
 * @returns {number | null}
 */
export function worklogDayOffset({ started, created }) {
  const day = (value) => {
    const date = new Date(value);
    return isNaN(date.getTime()) ? null : Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  };
  const worked = day(started);
  const submitted = day(created);
  return worked === null || submitted === null ? null : Math.round((worked - submitted) / DAY_MS);
}

/**
 * Whether a worklog, or a time off entry, was changed after it was submitted (`updated` well after `created`).
 * @param {{ created: string, updated?: string }} worklog
 * @returns {boolean}
 */
export function isEditedWorklog({ created, updated }) {
  const createdTime = Date.parse(created);
  const updatedTime = Date.parse(updated);
  return !isNaN(createdTime) && !isNaN(updatedTime) && updatedTime - createdTime > EDITED_AFTER_MS;
}

/**
 * Worklog History's lists: the submitted worklogs from JiraClient.getSubmittedWorklogs(), narrowed
 * to the period shown and the search, in the order chosen, grouped by the day they were submitted,
 * with their totals. No DOM, and nothing is asked of Jira: a new search works on what's loaded.
 *
 * A worklog has two dates, never confused: when it was submitted (`created`), which the period,
 * the order, and the day groups follow, and the day its work was logged against (`started`, the
 * worklog date), which each row shows.
 */

import { getLocalDateKey } from './worklogUtils.js';

// A worklog updated more than this long after it was submitted was edited since.
const EDITED_AFTER_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The filters, checked: what's searched for, trimmed (the period and the order aren't filters).
 * @param {{ query?: string }} [filters]
 * @returns {{ query: string }}
 */
export function normalizeHistoryFilters({ query = '' } = {}) {
  return { query: String(query ?? '').trim() };
}

/**
 * Whether any filter is set: something is searched for.
 * @param {{ query?: string }} filters
 * @returns {boolean}
 */
export function hasHistoryFilters(filters) {
  return Boolean(normalizeHistoryFilters(filters).query);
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
 * The worklogs that match the search, in the order given: in the issue key or summary, any case.
 * @param {Array<{ issueKey: string, issueSummary?: string }>} worklogs
 * @param {{ query?: string }} filters
 * @returns {Array<object>}
 */
export function filterWorklogHistory(worklogs, filters) {
  const needle = normalizeHistoryFilters(filters).query.toLowerCase();
  if (!needle) return [...worklogs];
  return worklogs.filter((wl) => String(wl.issueKey ?? '').toLowerCase().includes(needle) ||
    String(wl.issueSummary ?? '').toLowerCase().includes(needle));
}

// The orders Worklog History can list in, by when each worklog was submitted: newest first (the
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
 * The worklogs in the order chosen, by when they were submitted (`created`), never their worklog
 * date: newest first, or oldest first. Worklogs submitted in the same millisecond follow their
 * Jira IDs the same way. A new list; the one given isn't changed.
 * @param {Array<{ id: string, created: string }>} worklogs
 * @param {'newest' | 'oldest'} order
 * @returns {Array<object>}
 */
export function sortWorklogHistory(worklogs, order) {
  const direction = normalizeHistorySort(order) === 'oldest' ? 1 : -1;
  return [...worklogs].sort((a, b) =>
    direction * ((Date.parse(a.created) - Date.parse(b.created)) || ((Number(a.id) || 0) - (Number(b.id) || 0))));
}

/**
 * The total time of some worklogs, in seconds.
 * @param {Array<{ timeSpentSeconds?: number }>} worklogs
 * @returns {number}
 */
export function totalSeconds(worklogs) {
  return worklogs.reduce((sum, wl) => sum + (Number(wl.timeSpentSeconds) || 0), 0);
}

/**
 * The worklogs grouped by the local day they were submitted, in the order given (sortWorklogHistory()):
 * the days, and each day's worklogs, keep that order. Each day once, with its worklogs and their total time.
 * @param {Array<{ created: string, timeSpentSeconds?: number }>} worklogs
 * @returns {Array<{ dateKey: string, date: Date, worklogs: Array<object>, seconds: number }>}
 */
export function groupBySubmittedDay(worklogs) {
  const days = new Map();
  for (const wl of worklogs) {
    const date = new Date(wl.created);
    const dateKey = getLocalDateKey(date);
    if (!dateKey) continue;
    if (!days.has(dateKey)) {
      days.set(dateKey, { dateKey, date: new Date(date.getFullYear(), date.getMonth(), date.getDate()), worklogs: [], seconds: 0 });
    }
    const day = days.get(dateKey);
    day.worklogs.push(wl);
    day.seconds += Number(wl.timeSpentSeconds) || 0;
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
 * Whether a worklog was changed after it was submitted (Jira's `updated` well after `created`).
 * @param {{ created: string, updated?: string }} worklog
 * @returns {boolean}
 */
export function isEditedWorklog({ created, updated }) {
  const createdTime = Date.parse(created);
  const updatedTime = Date.parse(updated);
  return !isNaN(createdTime) && !isNaN(updatedTime) && updatedTime - createdTime > EDITED_AFTER_MS;
}

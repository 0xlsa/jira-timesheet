/**
 * Worklog History's lists (My Work): the submitted worklogs from JiraClient.getSubmittedWorklogs(),
 * narrowed to the period shown and the user's filters, grouped by the day they were submitted, with
 * their totals. No DOM, and nothing is asked of Jira: a change of filter works on what's loaded.
 *
 * A worklog has two dates, never confused: when it was submitted (`created`), which the period,
 * the order, and the day groups follow, and the day its work was logged against (`started`, the
 * worklog date), which the worklog date filter follows.
 */

import { getLocalDateKey } from './worklogUtils.js';

// A worklog updated more than this long after it was submitted was edited since.
const EDITED_AFTER_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The filters, checked: what's searched for (trimmed), and the worklog date range's ends as local
 * date keys ('YYYY-MM-DD'), each empty when not set.
 * @param {{ query?: string, from?: string, to?: string }} [filters]
 * @returns {{ query: string, from: string, to: string }}
 */
export function normalizeHistoryFilters({ query = '', from = '', to = '' } = {}) {
  const dateKey = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value ?? '')) ? String(value) : '');
  return { query: String(query ?? '').trim(), from: dateKey(from), to: dateKey(to) };
}

/**
 * Whether any filter is set (the period isn't a filter).
 * @param {{ query?: string, from?: string, to?: string }} filters
 * @returns {boolean}
 */
export function hasHistoryFilters(filters) {
  const { query, from, to } = normalizeHistoryFilters(filters);
  return Boolean(query || from || to);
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
 * The worklogs that match the filters, in the order given: the search in the issue key or summary
 * (any case), and the worklog date (`started`, in local time) within the range, both ends included.
 * An end that isn't set doesn't limit it; a range that ends before it starts matches nothing.
 * @param {Array<{ issueKey: string, issueSummary?: string, started: string }>} worklogs
 * @param {{ query?: string, from?: string, to?: string }} filters
 * @returns {Array<object>}
 */
export function filterWorklogHistory(worklogs, filters) {
  const { query, from, to } = normalizeHistoryFilters(filters);
  const needle = query.toLowerCase();
  return worklogs.filter((wl) => {
    if (needle && !String(wl.issueKey ?? '').toLowerCase().includes(needle) &&
        !String(wl.issueSummary ?? '').toLowerCase().includes(needle)) return false;
    if (!from && !to) return true;
    const dateKey = getLocalDateKey(new Date(wl.started));
    return Boolean(dateKey) && (!from || dateKey >= from) && (!to || dateKey <= to);
  });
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
 * The worklogs grouped by the local day they were submitted, in the order given (newest first from
 * Jira): each day once, with its worklogs and their total time.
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

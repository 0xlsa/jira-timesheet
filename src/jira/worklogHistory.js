/**
 * Timesheet History (My Work): the worklogs the user submitted to Jira in a recent period, found by
 * when each was submitted (its `created` time), whatever day its work was logged against. Only the
 * query and the period live here; JiraClient.getSubmittedWorklogs() reads the worklogs.
 *
 * JQL can't search worklogs by when they were created: `worklogDate` is the day the work was logged
 * against, so a worklog submitted today for a day last year would be missed. Adding a worklog
 * updates its issue, though, so every issue with a worklog submitted since a date has been updated
 * since then. The search asks for the issues the user has logged work on that were updated since
 * (or have work logged since, for good measure); each worklog's own `created` time then decides.
 */

// The period shown when the page opens, in days: the last week.
export const DEFAULT_HISTORY_DAYS = 7;
// The periods that can be chosen, in days: up to 90, which bounds what one load asks of Jira.
export const HISTORY_PERIODS = Object.freeze([7, 14, 30, 45, 90]);

/**
 * A period, checked: one of HISTORY_PERIODS, or the default.
 * @param {unknown} value
 * @returns {number}
 */
export function normalizeHistoryDays(value) {
  const days = Number(value);
  return HISTORY_PERIODS.includes(days) ? days : DEFAULT_HISTORY_DAYS;
}

/**
 * When a period starts: midnight, local time, at the start of its first day. The last 7 days are
 * today and the 6 days before it, so the period grows by the hours of today as it goes on, and
 * moves on a day at midnight.
 * @param {Date | number} now
 * @param {number} days - normalizeHistoryDays()
 * @returns {Date}
 */
export function historySince(now, days) {
  const since = new Date(now);
  since.setHours(0, 0, 0, 0);
  since.setDate(since.getDate() - (normalizeHistoryDays(days) - 1));
  return since;
}

/**
 * A period's name, as its header and menu show it: "Last 7 days".
 * @param {number} days
 * @returns {string}
 */
export function historyPeriodLabel(days) {
  return `Last ${normalizeHistoryDays(days)} days`;
}

/**
 * The search for the issues that can hold a worklog the user submitted since a day: those the user
 * has logged work on, updated since that day or with work logged since. Most recently updated first.
 * @param {string} dateKey - 'YYYY-MM-DD', a day before the period starts (Jira's time zone may differ)
 * @returns {string}
 */
export function buildWorklogHistoryJql(dateKey) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateKey))) throw new Error('A date (YYYY-MM-DD) is required.');
  return `worklogAuthor = currentUser() AND (updated >= "${dateKey}" OR worklogDate >= "${dateKey}") ORDER BY updated DESC`;
}

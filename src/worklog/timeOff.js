/**
 * Time Off: periods the user won't be working (annual leave, sick leave, and so on), which take
 * their working days' targets off in Working Hours & Targets (src/worklog/workingHours.js
 * evaluateWeek()). No DOM, no storage, and no Jira: Settings edits the periods, the settings store
 * keeps them, and the week view shows them.
 *
 * A period is { id, startDate, endDate, reason, description, scope }:
 * - startDate, endDate: calendar dates, 'YYYY-MM-DD', both included; the end never before the
 *   start. They're compared as text, never as timestamps, so no time zone can move a day.
 * - reason: a TIME_OFF_REASONS id.
 * - description: optional, plain text, at most MAX_DESCRIPTION_LENGTH characters.
 * - scope: TIME_OFF_ALL_CONNECTIONS, or one Jira connection's site (`${deploymentType}|${baseUrl}`,
 *   connectionSite() in src/settings/connections.js), the identity every connection's own settings
 *   use. A period for a connection applies only while that connection is in use.
 */

import { getLocalDateKey } from './worklogUtils.js';
import { evaluateWeek } from './workingHours.js';

export const TIME_OFF_ALL_CONNECTIONS = 'all';
export const MAX_DESCRIPTION_LENGTH = 200;
// The longest period the form takes, in calendar days: a year, leap day included.
export const MAX_PERIOD_DAYS = 366;

export const TIME_OFF_REASONS = Object.freeze([
  { id: 'annual', label: 'Annual Leave' },
  { id: 'personal', label: 'Personal Leave' },
  { id: 'sick', label: 'Sick Leave' },
  { id: 'other', label: 'Other' }
]);

const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Whether a value is a real calendar date as 'YYYY-MM-DD' (2026-02-30 isn't).
 * @param {unknown} value
 */
export function isDateKey(value) {
  const match = typeof value === 'string' && value.match(DATE_KEY);
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

/** A reason's label: "Annual Leave". */
export function reasonLabel(reason) {
  return TIME_OFF_REASONS.find((item) => item.id === reason)?.label ?? 'Other';
}

/**
 * What's wrong with a period's fields, for the form: { startDate?, endDate? } messages; empty when
 * it can be saved.
 * @param {{ startDate?: string, endDate?: string }} fields
 * @returns {{ startDate?: string, endDate?: string }}
 */
export function validateTimeOff({ startDate, endDate }) {
  const errors = {};
  if (!isDateKey(startDate)) errors.startDate = 'Enter the first day off.';
  if (!isDateKey(endDate)) errors.endDate = 'Enter the last day off.';
  else if (!errors.startDate && endDate < startDate) errors.endDate = "The last day can't be before the first.";
  else if (!errors.startDate && periodDays({ startDate, endDate }).length > MAX_PERIOD_DAYS) errors.endDate = 'Time off can be at most a year.';
  return errors;
}

/**
 * A stored period, checked: null when its dates aren't valid (it's then left out). A reason it
 * doesn't know reads as Other, a missing scope as every connection.
 * @param {unknown} raw
 */
export function normalizePeriod(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id) return null;
  if (!isDateKey(raw.startDate) || !isDateKey(raw.endDate) || raw.endDate < raw.startDate) return null;
  return {
    id: raw.id,
    startDate: raw.startDate,
    endDate: raw.endDate,
    reason: TIME_OFF_REASONS.some((item) => item.id === raw.reason) ? raw.reason : 'other',
    description: typeof raw.description === 'string' ? raw.description.trim().slice(0, MAX_DESCRIPTION_LENGTH) : '',
    scope: typeof raw.scope === 'string' && raw.scope ? raw.scope : TIME_OFF_ALL_CONNECTIONS
  };
}

/**
 * Stored periods, checked, in date order (by first day, then last); the invalid ones left out.
 * @param {unknown} raw
 */
export function normalizeTimeOff(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.map(normalizePeriod).filter(Boolean)
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate));
}

/**
 * The periods that apply to a connection: every connection's, and its own.
 * @param {Array<ReturnType<typeof normalizePeriod>>} periods
 * @param {string | null} site - The connection's site; null before one is saved (only every
 *   connection's periods apply then)
 */
export function periodsForSite(periods, site) {
  return (periods ?? []).filter((period) => period.scope === TIME_OFF_ALL_CONNECTIONS || (site && period.scope === site));
}

/**
 * A period's days, first to last, each with its date key and local date (counted on the calendar,
 * so a daylight saving change never skips or repeats a day).
 * @param {{ startDate: string, endDate: string }} period
 * @returns {Array<{ dateKey: string, date: Date }>}
 */
export function periodDays({ startDate, endDate }) {
  const [year, month, day] = startDate.split('-').map(Number);
  const days = [];
  for (let offset = 0; ; offset++) {
    const date = new Date(year, month - 1, day + offset);
    const dateKey = getLocalDateKey(date);
    if (dateKey > endDate) return days;
    days.push({ dateKey, date });
  }
}

/**
 * How many of some days are working days: a working weekday in the schedule that a public holiday
 * that counts doesn't take off. The same rule as the targets (evaluateWeek()), whatever time off
 * there is.
 * @param {Array<{ dateKey: string, date: Date }>} days - From periodDays()
 * @param {ReturnType<typeof import('./workingHours.js').normalizeWorkingHours>} hours - The connection's schedule
 * @param {object} options
 * @param {Map<string, object>} options.holidays - The public holidays on those days, by date key
 * @param {string} options.holidayDaysOff - From effectiveHolidayDaysOff(): the primary holiday country's
 */
export function countWorkingDays(days, hours, { holidays, holidayDaysOff }) {
  const evaluated = evaluateWeek(days.map((day) => ({ ...day, totalDurationSeconds: 0 })), hours, { todayKey: '', holidays, holidayDaysOff });
  return [...evaluated.days.values()].filter((day) => day.scheduledSeconds > 0 && !day.holidayOff).length;
}

/**
 * The days off among some dates: each date key that falls in a period, with its periods (in date
 * order; overlapping periods all count, and still take the day off once).
 * @param {Array<ReturnType<typeof normalizePeriod>>} periods - Already for the connection (periodsForSite())
 * @param {string[]} dateKeys
 * @returns {Map<string, Array<ReturnType<typeof normalizePeriod>>>}
 */
export function timeOffByDate(periods, dateKeys) {
  const days = new Map();
  for (const dateKey of dateKeys) {
    const matching = periods.filter((period) => period.startDate <= dateKey && dateKey <= period.endDate);
    if (matching.length) days.set(dateKey, matching);
  }
  return days;
}

/**
 * A day's time off as one line: "Annual Leave", or "Sick Leave · Flu"; several periods' joined with
 * "; ".
 * @param {Array<{ reason: string, description: string }>} periods
 */
export function timeOffLabel(periods) {
  return periods.map((period) => [reasonLabel(period.reason), period.description].filter(Boolean).join(' · ')).join('; ');
}

/**
 * The periods with one added, or replacing the one with its ID; in date order.
 * @param {Array<object>} periods
 * @param {object} period
 */
export function withPeriod(periods, period) {
  const valid = normalizePeriod(period);
  if (!valid) return normalizeTimeOff(periods);
  return normalizeTimeOff([...(periods ?? []).filter((item) => item?.id !== valid.id), valid]);
}

/**
 * The periods scoped to one site, moved to another (a connection whose site changes takes its time
 * off along, as it does its other settings); null when none was.
 * @param {unknown} raw - The stored periods
 * @param {string} from
 * @param {string} to
 */
export function movedTimeOff(raw, from, to) {
  if (!Array.isArray(raw) || !raw.some((period) => period?.scope === from)) return null;
  return raw.map((period) => (period?.scope === from ? { ...period, scope: to } : period));
}

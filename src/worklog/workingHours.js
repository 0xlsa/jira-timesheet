/**
 * Working Hours & Targets: the user's expected hours for each weekday, how far over a day's target
 * counts as overtime, and how a week's logged time compares with them. No DOM and no Jira: every
 * figure comes from the week already loaded, the saved schedule, and the public holidays shown.
 *
 * The daily targets are the source of truth. The weekly target is always their sum (adjusted for
 * public holidays), never a value of its own that could contradict them; setting a weekly total in
 * Settings only spreads it over the working days (spreadWeeklyMinutes()).
 *
 * Calculation rules:
 * - A day's target is its weekday's hours when that weekday is a working day (on, with more than 0
 *   hours), else 0. A public holiday on a working day takes the day off: its target becomes 0. One
 *   on a non-working day changes nothing. Which countries' holidays count is a setting
 *   (`holidayDaysOff`): every selected country's, one of them, or none.
 * - Time off (src/worklog/timeOff.js) on a working day takes it off too, the same way. A day that's
 *   already off (a non-working day, or a public holiday that counts) stays as it is: its target is
 *   never taken off twice, and `holidayOff` wins.
 * - A day with no target (non-working, a holiday, or time off) is neutral, whatever is logged on it.
 * - Over target by strictly more than the overtime threshold: overtime (green by default). Exactly
 *   at the threshold, or anywhere from the target up to it: target reached (blue by default). The threshold is a
 *   percentage of each day's own target (30% by default), to two decimals; Settings also shows it
 *   as the time it adds to the first working day (overtimeMinutesFor(), percentForMinutes()).
 *   Compared in whole seconds and hundredths of a percent with integer arithmetic, so 130% of 4h
 *   (5h 12m) and 125% of 6h 24m (8h) are exactly at the threshold.
 * - Below target: below target (amber) only once the day is over. Today it's still in progress,
 *   and a day still to come is upcoming; neither is flagged for time not logged yet.
 * - The week's expected hours are the sum of its days' targets; its difference is logged minus
 *   expected, and its share the logged hours as a whole percentage of expected. Each week stands
 *   alone: nothing carries over to the next. The daily overtime threshold plays no part in it.
 * - The week's schedule (its weekly progress) compares everything logged in the week with what's
 *   expected of it so far: the full targets of the days already over, and today's only as far as
 *   it's logged (up to its target). The schedule knows how many hours each day has, not when they
 *   start or end, so today, like its card, is in progress: time not logged yet is never a
 *   shortfall, and time logged past its target is extra. Days still to come and days without a
 *   target expect nothing; once the week is over, all of it. Within SCHEDULE_TOLERANCE_SECONDS
 *   either way, it's on target; further below, behind schedule; further above, extra time. A
 *   week still to come, or one without any target, has no schedule. It never changes a day's
 *   status.
 */

import { normalizeFirstDayOfWeek } from './worklogUtils.js';

// Weekdays, Monday first (ISO 8601), as stored, whatever day the timesheet's weeks start on
// (weekdayOrder() gives the order they're shown in).
export const WEEKDAYS = Object.freeze([
  { key: 'mon', short: 'Mon', name: 'Monday' },
  { key: 'tue', short: 'Tue', name: 'Tuesday' },
  { key: 'wed', short: 'Wed', name: 'Wednesday' },
  { key: 'thu', short: 'Thu', name: 'Thursday' },
  { key: 'fri', short: 'Fri', name: 'Friday' },
  { key: 'sat', short: 'Sat', name: 'Saturday' },
  { key: 'sun', short: 'Sun', name: 'Sunday' }
]);

export const DEFAULT_DAY_MINUTES = 8 * 60;
export const MAX_DAY_MINUTES = 24 * 60;
// The overtime threshold: a percentage of each day's target, to two decimals (the hundredths are
// what's compared), more than 0 and up to 200.
export const DEFAULT_OVERTIME_PERCENT = 30;
export const MIN_OVERTIME_PERCENT = 0.01;
export const MAX_OVERTIME_PERCENT = 200;

/** A percentage in whole hundredths (23.44% is 2344). */
const hundredths = (percent) => Math.round(percent * 100);

/**
 * Whether a value is a valid overtime threshold: a number more than 0 and up to 200, to two
 * decimals at most.
 * @param {unknown} value
 */
export function isOvertimePercent(value) {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value * 100 - hundredths(value)) < 1e-6 &&
    hundredths(value) >= hundredths(MIN_OVERTIME_PERCENT) && hundredths(value) <= hundredths(MAX_OVERTIME_PERCENT);
}

/**
 * The time a percentage adds to a target, in whole minutes, rounded to the nearest: 20% of 6h 24m
 * is 1h 17m.
 * @param {number} percent
 * @param {number} targetMinutes
 */
export function overtimeMinutesFor(percent, targetMinutes) {
  return Math.round((targetMinutes * hundredths(percent)) / 10000);
}

/**
 * The percentage of a target a time adds, to two decimals, rounded to the nearest hundredth: 1h 30m
 * on 6h 24m is 23.44%. Converting back gives the same minutes for any target up to 24 hours.
 * @param {number} minutes
 * @param {number} targetMinutes - More than 0
 */
export function percentForMinutes(minutes, targetMinutes) {
  return Math.round((minutes * 10000) / targetMinutes) / 100;
}

// The colors a status can be shown in (options.css defines each, for both themes, as
// --palette-<id>), and the statuses that have one, with their defaults: amber below target, blue
// once it's reached, green for overtime. Any color can be chosen for any status, the same one for
// several too. Days in progress, still to come, or without a target always keep the cards' own
// colors.
export const STATUS_COLORS = Object.freeze([
  { id: 'amber', name: 'Amber' },
  { id: 'orange', name: 'Orange' },
  { id: 'green', name: 'Green' },
  { id: 'purple', name: 'Purple' },
  { id: 'blue', name: 'Blue' },
  { id: 'red', name: 'Red' },
  { id: 'teal', name: 'Teal' },
  { id: 'grey', name: 'Grey' }
]);
export const COLORED_STATUSES = Object.freeze([
  { status: 'below', label: 'Below target' },
  { status: 'met', label: 'Target reached' },
  { status: 'overtime', label: 'Overtime' }
]);
export const DEFAULT_STATUS_COLORS = Object.freeze({ below: 'amber', met: 'blue', overtime: 'green' });

/**
 * Stored status colors, checked: each status's color when it's one of STATUS_COLORS, else its
 * default (so users who never chose any get the defaults).
 * @param {unknown} raw
 * @returns {{ below: string, met: string, overtime: string }}
 */
export function normalizeStatusColors(raw) {
  const valid = (id) => STATUS_COLORS.some((color) => color.id === id);
  const source = raw && typeof raw === 'object' ? raw : {};
  return Object.fromEntries(COLORED_STATUSES.map(({ status }) =>
    [status, valid(source[status]) ? source[status] : DEFAULT_STATUS_COLORS[status]]));
}

// How far, either way, a week's logged time may be from its schedule and still be on it: a few
// minutes, so a day logged a minute short or over doesn't flip the status.
export const SCHEDULE_TOLERANCE_SECONDS = 5 * 60;

/**
 * A week's standing against its schedule, from logged minus expected so far (SCHEDULE_TOLERANCE_SECONDS
 * either way is on target).
 * @param {number} differenceSeconds
 * @returns {'behind' | 'on' | 'ahead'}
 */
export function classifySchedule(differenceSeconds) {
  if (differenceSeconds < -SCHEDULE_TOLERANCE_SECONDS) return 'behind';
  if (differenceSeconds > SCHEDULE_TOLERANCE_SECONDS) return 'ahead';
  return 'on';
}

// Whose public holidays take a working day off: every selected country's, none, or one country's
// (its ISO 3166-1 alpha-2 code).
export const HOLIDAYS_ALL = 'all';
export const HOLIDAYS_NONE = 'none';

/**
 * The schedule for users who never set one: the feature on; Monday to Friday, 8 hours a day (40
 * hours a week); overtime past 30% over a day's target; every selected country's public holidays
 * are days off; the default status colors. Turning the feature off (`enabled`) keeps the rest as
 * it is, for when it's turned on again.
 * @returns {{ enabled: boolean, days: Array<{ enabled: boolean, minutes: number }>, overtimePercent: number, holidayDaysOff: string, colors: { below: string, met: string, overtime: string } }}
 */
export function defaultWorkingHours() {
  return {
    enabled: true,
    days: WEEKDAYS.map((_, index) => (index < 5 ? { enabled: true, minutes: DEFAULT_DAY_MINUTES } : { enabled: false, minutes: 0 })),
    overtimePercent: DEFAULT_OVERTIME_PERCENT,
    holidayDaysOff: HOLIDAYS_ALL,
    colors: { ...DEFAULT_STATUS_COLORS }
  };
}

const isWholeNumberIn = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

/**
 * Stored Working Hours & Targets, checked. Missing or unreadable as a whole: the defaults. A day,
 * the threshold, or the holiday choice that isn't valid: its default alone. The feature is on
 * unless it was turned off (missing reads as on).
 *
 * @param {unknown} [raw]
 * @returns {ReturnType<typeof defaultWorkingHours>}
 */
export function normalizeWorkingHours(raw) {
  const defaults = defaultWorkingHours();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return defaults;
  const days = Array.isArray(raw.days) && raw.days.length === WEEKDAYS.length
    ? raw.days.map((day, index) => (day && typeof day.enabled === 'boolean' && isWholeNumberIn(day.minutes, 0, MAX_DAY_MINUTES)
      ? { enabled: day.enabled, minutes: day.minutes }
      : defaults.days[index]))
    : defaults.days;
  const holidayDaysOff = raw.holidayDaysOff === HOLIDAYS_NONE || (typeof raw.holidayDaysOff === 'string' && /^[A-Z]{2}$/.test(raw.holidayDaysOff))
    ? raw.holidayDaysOff
    : HOLIDAYS_ALL;
  return {
    enabled: raw.enabled !== false,
    days,
    // A whole percentage saved before decimals were allowed reads as it was.
    overtimePercent: isOvertimePercent(raw.overtimePercent) ? raw.overtimePercent : defaults.overtimePercent,
    holidayDaysOff,
    colors: normalizeStatusColors(raw.colors)
  };
}

/** Whether a weekday is a working day: on, with a target. */
export const isWorkingDay = (day) => Boolean(day?.enabled) && day.minutes > 0;

/**
 * The schedule's weekdays (WEEKDAYS positions) in the order a week shows them: Monday to Sunday,
 * or Sunday to Saturday when weeks start on Sunday. Only the order shown changes: the schedule is
 * always stored Monday first.
 *
 * @param {'monday' | 'sunday'} [firstDayOfWeek='monday']
 * @returns {number[]}
 */
export function weekdayOrder(firstDayOfWeek) {
  return normalizeFirstDayOfWeek(firstDayOfWeek) === 'sunday' ? [6, 0, 1, 2, 3, 4, 5] : [0, 1, 2, 3, 4, 5, 6];
}

/**
 * A weekday's position in the schedule (Monday 0 … Sunday 6).
 * @param {Date} date
 */
export const weekdayIndex = (date) => (date.getDay() + 6) % 7;

/**
 * The weekly total: the sum of the working days' targets, in minutes.
 * @param {{ days: Array<{ enabled: boolean, minutes: number }> }} hours
 */
export function weeklyMinutes(hours) {
  return hours.days.reduce((sum, day) => sum + (isWorkingDay(day) ? day.minutes : 0), 0);
}

/**
 * Spreads a weekly total evenly over the working days (Monday to Friday when there are none), in
 * whole minutes, the first days taking any minute left over. Days off stay off, with their hours
 * kept for when they're turned on again.
 *
 * @param {ReturnType<typeof defaultWorkingHours>} hours
 * @param {number} totalMinutes - At most MAX_DAY_MINUTES per working day
 * @returns {ReturnType<typeof defaultWorkingHours>} A new schedule
 */
export function spreadWeeklyMinutes(hours, totalMinutes) {
  let working = hours.days.map((day, index) => (isWorkingDay(day) ? index : -1)).filter((index) => index >= 0);
  if (working.length === 0) working = [0, 1, 2, 3, 4];
  const total = Math.max(0, Math.round(totalMinutes));
  const each = Math.floor(total / working.length);
  const extra = total - each * working.length;
  const days = hours.days.map((day, index) => {
    const position = working.indexOf(index);
    if (position < 0) return { ...day, enabled: false };
    const minutes = each + (position < extra ? 1 : 0);
    return { enabled: minutes > 0, minutes };
  });
  return { ...hours, days };
}

/**
 * Hours as Settings shows them: whole hours ("8"), else hours and minutes ("7:30").
 * @param {number} minutes
 * @returns {string}
 */
export function formatHoursInput(minutes) {
  const whole = Math.max(0, Math.round(minutes));
  const h = Math.floor(whole / 60);
  const m = whole % 60;
  return m === 0 ? String(h) : `${h}:${String(m).padStart(2, '0')}`;
}

/**
 * Hours as typed in Settings, in whole minutes: "8", "7.5" or "7,5", "7:30", "7h 30m", "7h", or
 * "45m". Null for anything else.
 *
 * @param {string} text
 * @returns {number | null}
 */
export function parseHoursInput(text) {
  const value = String(text ?? '').trim().toLowerCase();
  let match;
  if ((match = value.match(/^(\d+)(?:[.,](\d+))?$/))) {
    return Math.round(Number(`${match[1]}.${match[2] ?? 0}`) * 60);
  }
  if ((match = value.match(/^(\d+):([0-5]\d)$/))) {
    return Number(match[1]) * 60 + Number(match[2]);
  }
  if ((match = value.match(/^(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?$/)) && (match[1] || match[2])) {
    return Number(match[1] ?? 0) * 60 + Number(match[2] ?? 0);
  }
  return null;
}

/**
 * The most a day may log before it counts as overtime, in seconds: its target plus the threshold.
 * @param {number} targetSeconds
 * @param {number} overtimePercent
 */
export function overtimeLimitSeconds(targetSeconds, overtimePercent) {
  return Math.round((targetSeconds * (10000 + hundredths(overtimePercent))) / 10000);
}

/**
 * A day's standing against its target:
 * - 'off': no target (a non-working day or a public holiday), whatever is logged
 * - 'overtime': strictly more than the target plus the overtime threshold
 * - 'met': the target, up to and including the threshold
 * - 'below': less than the target, on a day that's over
 * - 'in-progress': less than the target, today
 * - 'upcoming': less than the target, on a day still to come
 *
 * @param {object} day
 * @param {number} day.loggedSeconds
 * @param {number} day.targetSeconds
 * @param {number} day.overtimePercent
 * @param {'past' | 'today' | 'future'} day.timing
 * @returns {'off' | 'overtime' | 'met' | 'below' | 'in-progress' | 'upcoming'}
 */
export function classifyDay({ loggedSeconds, targetSeconds, overtimePercent, timing }) {
  if (!(targetSeconds > 0)) return 'off';
  const logged = Math.max(0, Math.round(loggedSeconds) || 0);
  // Integer arithmetic, in hundredths of a percent: logged > target × (100 + threshold) / 100,
  // without rounding.
  if (logged * 10000 > targetSeconds * (10000 + hundredths(overtimePercent))) return 'overtime';
  if (logged >= targetSeconds) return 'met';
  if (timing === 'today') return 'in-progress';
  if (timing === 'future') return 'upcoming';
  return 'below';
}

/**
 * Whose public holidays take a working day off, given the countries selected now: the saved
 * choice, or every selected country's when it names a country that's no longer selected.
 *
 * @param {string} holidayDaysOff - From normalizeWorkingHours()
 * @param {string[]} countryCodes - The selected countries
 * @returns {string} HOLIDAYS_ALL, HOLIDAYS_NONE, or a selected country's code
 */
export function effectiveHolidayDaysOff(holidayDaysOff, countryCodes = []) {
  if (holidayDaysOff === HOLIDAYS_NONE || holidayDaysOff === HOLIDAYS_ALL) return holidayDaysOff;
  return countryCodes.includes(holidayDaysOff) ? holidayDaysOff : HOLIDAYS_ALL;
}

/**
 * Whether a day's public holidays (an indicator from src/holidays/publicHolidays.js) take it off.
 * @param {{ holidays?: Array<{ countryCodes: string[] }> } | undefined} indicator
 * @param {string} holidayDaysOff - From effectiveHolidayDaysOff()
 */
export function isHolidayOff(indicator, holidayDaysOff) {
  if (!indicator || holidayDaysOff === HOLIDAYS_NONE) return false;
  if (holidayDaysOff === HOLIDAYS_ALL) return true;
  return (indicator.holidays ?? []).some((holiday) => holiday.countryCodes?.includes(holidayDaysOff));
}

/**
 * A week's targets and balance.
 *
 * @param {Array<{ dateKey: string, date: Date, totalDurationSeconds: number }>} weekDays - From aggregateWorklogsByWeek()
 * @param {ReturnType<typeof defaultWorkingHours>} hours
 * @param {object} options
 * @param {string} options.todayKey - Today's local date (YYYY-MM-DD)
 * @param {Map<string, object>} [options.holidays] - Public holiday indicators by date key (only
 *   while the feature is on)
 * @param {string} [options.holidayDaysOff] - From effectiveHolidayDaysOff()
 * @param {Map<string, unknown>} [options.timeOff] - The connection's days off, by date key
 *   (timeOffByDate() in src/worklog/timeOff.js)
 * @returns {{
 *   days: Map<string, { status: string, loggedSeconds: number, targetSeconds: number, scheduledSeconds: number, holidayOff: boolean, timeOff: boolean, timing: string }>,
 *   overtimePercent: number,
 *   loggedSeconds: number,
 *   expectedSeconds: number,
 *   differenceSeconds: number,
 *   percent: number | null,
 *   timing: 'past' | 'current' | 'future',
 *   schedule: { expectedSeconds: number, differenceSeconds: number, status: 'behind' | 'on' | 'ahead' } | null
 * }} `percent` is null without expected hours. `schedule` is the week's logged time against
 *   what's expected so far: the targets of the days already over, plus today's as far as it's
 *   logged (the whole week once it's over); null for a week still to come, or without expected
 *   hours.
 */
export function evaluateWeek(weekDays, hours, { todayKey, holidays = new Map(), holidayDaysOff = HOLIDAYS_ALL, timeOff = new Map() }) {
  const days = new Map();
  let loggedSeconds = 0;
  let expectedSeconds = 0;
  let expectedSoFarSeconds = 0;
  for (const day of weekDays) {
    const scheduled = hours.days[weekdayIndex(day.date)];
    const scheduledSeconds = isWorkingDay(scheduled) ? scheduled.minutes * 60 : 0;
    const holidayOff = scheduledSeconds > 0 && isHolidayOff(holidays.get(day.dateKey), holidayDaysOff);
    const dayTimeOff = scheduledSeconds > 0 && !holidayOff && timeOff.has(day.dateKey);
    const targetSeconds = holidayOff || dayTimeOff ? 0 : scheduledSeconds;
    const logged = Math.max(0, Number(day.totalDurationSeconds) || 0);
    const timing = day.dateKey < todayKey ? 'past' : day.dateKey === todayKey ? 'today' : 'future';
    days.set(day.dateKey, {
      status: classifyDay({
        loggedSeconds: logged, targetSeconds, overtimePercent: hours.overtimePercent, timing
      }),
      loggedSeconds: logged,
      targetSeconds,
      scheduledSeconds,
      holidayOff,
      timeOff: dayTimeOff,
      timing
    });
    loggedSeconds += logged;
    expectedSeconds += targetSeconds;
    // Days over: their whole target. Today: as far as it's logged, up to its target (in progress).
    if (timing === 'past') expectedSoFarSeconds += targetSeconds;
    else if (timing === 'today') expectedSoFarSeconds += Math.min(targetSeconds, logged);
  }
  const keys = weekDays.map((day) => day.dateKey);
  const timing = keys.length && keys[keys.length - 1] < todayKey ? 'past' : keys.length && keys[0] > todayKey ? 'future' : 'current';
  return {
    days,
    overtimePercent: hours.overtimePercent,
    loggedSeconds,
    expectedSeconds,
    differenceSeconds: loggedSeconds - expectedSeconds,
    percent: expectedSeconds > 0 ? Math.round((loggedSeconds / expectedSeconds) * 100) : null,
    timing,
    schedule: timing === 'future' || !(expectedSeconds > 0) ? null : {
      expectedSeconds: expectedSoFarSeconds,
      differenceSeconds: loggedSeconds - expectedSoFarSeconds,
      status: classifySchedule(loggedSeconds - expectedSoFarSeconds)
    }
  };
}

/**
 * Timesheet for Jira Worklog Utility Module
 *
 * Provides date calculations for weeks starting on Monday or Sunday (the Week starts on setting),
 * ISO 8601 week numbers, local timezone grouping, duration formatting, comment text parsing, and
 * worklog aggregation.
 */

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const SHORT_DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * The days a week can start on (the Week starts on setting, in Calendar Preferences), as stored.
 * Monday unless the user chose Sunday.
 */
export const FIRST_DAYS_OF_WEEK = Object.freeze(['monday', 'sunday']);
export const DEFAULT_FIRST_DAY_OF_WEEK = 'monday';

/**
 * A stored first day of the week, checked: 'sunday' when it's Sunday, else 'monday' (also when it's
 * missing, for settings saved before the choice existed).
 *
 * @param {unknown} value
 * @returns {'monday' | 'sunday'}
 */
export function normalizeFirstDayOfWeek(value) {
  return value === 'sunday' ? 'sunday' : DEFAULT_FIRST_DAY_OF_WEEK;
}

/**
 * The first day of the week a date is in, at 00:00:00.000 local time: its Monday (weeks run Monday
 * to Sunday) or its Sunday (Sunday to Saturday). Every week the timesheet shows, navigates, and
 * totals starts here. Counted in calendar days, so a daylight-saving change never shifts it.
 *
 * @param {Date | string | number} [referenceDate=new Date()]
 * @param {'monday' | 'sunday'} [firstDayOfWeek='monday']
 * @returns {Date}
 */
export function getWeekStart(referenceDate = new Date(), firstDayOfWeek = DEFAULT_FIRST_DAY_OF_WEEK) {
  const date = new Date(referenceDate);
  if (isNaN(date.getTime())) {
    throw new Error('Invalid date provided to getWeekStart.');
  }

  // Set to local start of day
  date.setHours(0, 0, 0, 0);

  // Days back to the week's first day (getDay(): 0 is Sunday, 1 is Monday, ..., 6 is Saturday).
  const firstDay = normalizeFirstDayOfWeek(firstDayOfWeek) === 'sunday' ? 0 : 1;
  date.setDate(date.getDate() - ((date.getDay() - firstDay + 7) % 7));

  return date;
}

/**
 * Returns the Monday of the week for a given reference date, at 00:00:00.000 local time: the start
 * of its ISO 8601 week, whatever day the timesheet's weeks start on.
 *
 * @param {Date | string | number} [referenceDate=new Date()]
 * @returns {Date}
 */
export function getMondayOfWeek(referenceDate = new Date()) {
  const date = new Date(referenceDate);
  if (isNaN(date.getTime())) {
    throw new Error('Invalid date provided to getMondayOfWeek.');
  }
  return getWeekStart(date, 'monday');
}

/**
 * The ISO 8601 week of a date: its number (1 to 53) and its week-year, which can differ from the
 * calendar year near New Year. A week belongs to the year of its Thursday, so week 1 is the week
 * with 4 January in it: Monday 29 December 2025 starts week 1 of 2026, and Friday 1 January 2027 is
 * in week 53 of 2026. Counted in calendar days, so a daylight-saving change never shifts it.
 *
 * @param {Date | string | number} date - Any day of the week
 * @returns {{ week: number, year: number }}
 */
export function getIsoWeek(date) {
  const monday = getMondayOfWeek(date);
  const thursday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 3);
  const year = thursday.getFullYear();
  const firstMonday = getMondayOfWeek(new Date(year, 0, 4));
  // Whole days between the two Mondays (UTC, so a daylight-saving hour doesn't count).
  const days = (Date.UTC(monday.getFullYear(), monday.getMonth(), monday.getDate()) -
    Date.UTC(firstMonday.getFullYear(), firstMonday.getMonth(), firstMonday.getDate())) / 86400000;
  return { week: days / 7 + 1, year };
}

/**
 * The ISO 8601 week a week shown is numbered by: the ISO week of its Monday. A week starting on
 * Monday is exactly one ISO week. A week starting on Sunday has its Sunday in the ISO week before,
 * so it takes the number of its other six days, Monday to Saturday: Sunday 27 December 2026 to
 * Saturday 2 January 2027 is week 53 of 2026, as Monday 28 December 2026 is. The week-numbering
 * rules themselves never change.
 *
 * @param {Date | string | number} weekStart - The week's first day (getWeekStart())
 * @returns {{ week: number, year: number }}
 */
export function getIsoWeekOfWeek(weekStart) {
  const start = new Date(weekStart);
  // Monday is the first day itself, or the day after a Sunday.
  return getIsoWeek(new Date(start.getFullYear(), start.getMonth(), start.getDate() + ((8 - start.getDay()) % 7)));
}

/**
 * Formats a Date object into 'YYYY-MM-DD' using local timezone.
 *
 * @param {Date} date
 * @returns {string} e.g. "2026-10-21"
 */
export function getLocalDateKey(date) {
  if (!(date instanceof Date) || isNaN(date.getTime())) {
    return '';
  }
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Generates metadata for all 7 days of the week, from its first day (Monday or Sunday, as
 * getWeekStart() gives it), in order.
 *
 * @param {Date} monday - The week's first day (named for the default, Monday-first week)
 * @param {Date} [todayRef=new Date()] - Reference for identifying "today"
 * @returns {Array<{
 *   dateKey: string,
 *   date: Date,
 *   dayName: string,
 *   shortDayName: string,
 *   formattedDate: string,
 *   dayOfMonth: number,
 *   isToday: boolean
 * }>}
 */
export function getWeekDays(monday, todayRef = new Date()) {
  const mon = new Date(monday);
  mon.setHours(0, 0, 0, 0);

  const todayKey = getLocalDateKey(todayRef);
  const days = [];

  for (let i = 0; i < 7; i++) {
    const d = new Date(mon);
    d.setDate(mon.getDate() + i);

    const dateKey = getLocalDateKey(d);
    const dayIndex = d.getDay();
    const month = MONTH_NAMES[d.getMonth()];
    const dayOfMonth = d.getDate();

    days.push({
      dateKey,
      date: d,
      dayName: DAY_NAMES[dayIndex],
      shortDayName: SHORT_DAY_NAMES[dayIndex],
      formattedDate: `${month} ${dayOfMonth}`,
      dayOfMonth,
      isToday: dateKey === todayKey
    });
  }

  return days;
}

/**
 * Formats the weekly date range for display, from the week's first day to its last.
 * e.g. "Oct 19 – Oct 25, 2026" or "Oct 27 – Nov 2, 2026" or "Dec 29, 2025 – Jan 4, 2026"
 *
 * @param {Date} start - The week's first day
 * @param {Date} end - Its last day
 * @returns {string}
 */
export function formatWeekRange(start, end) {
  const startMonth = MONTH_NAMES[start.getMonth()];
  const startDay = start.getDate();
  const startYear = start.getFullYear();

  const endMonth = MONTH_NAMES[end.getMonth()];
  const endDay = end.getDate();
  const endYear = end.getFullYear();

  if (startYear === endYear) {
    if (startMonth === endMonth) {
      return `${startMonth} ${startDay} – ${endDay}, ${startYear}`;
    }
    return `${startMonth} ${startDay} – ${endMonth} ${endDay}, ${startYear}`;
  }

  return `${startMonth} ${startDay}, ${startYear} – ${endMonth} ${endDay}, ${endYear}`;
}

/**
 * Formats a worklog's date in local time as "DD Mon YYYY · Weekday", e.g. "28 Oct 2026 · Wednesday".
 *
 * @param {Date} date
 * @returns {string} Empty for an invalid date
 */
export function formatWorklogDate(date) {
  if (!(date instanceof Date) || isNaN(date.getTime())) return '';
  const day = String(date.getDate()).padStart(2, '0');
  return `${day} ${MONTH_NAMES[date.getMonth()]} ${date.getFullYear()} · ${DAY_NAMES[date.getDay()]}`;
}

/**
 * Formats a duration in seconds into human-readable hours and minutes.
 * Examples:
 *   3600 -> "1h"
 *   5400 -> "1h 30m"
 *   1800 -> "30m"
 *   0    -> "0m" (or "0h 00m" if formatAsDigital is true)
 *
 * @param {number} totalSeconds
 * @param {object} [options]
 * @param {boolean} [options.padZeroMinutes=false] - If true, formats "1h 05m" instead of "1h 5m"
 * @param {boolean} [options.alwaysShowHours=false] - If true, formats "0h 30m" instead of "30m"
 * @param {string} [options.zeroLabel='0m'] - Label to show when seconds === 0
 * @returns {string}
 */
export function formatDuration(totalSeconds, options = {}) {
  const seconds = Math.max(0, Math.round(Number(totalSeconds) || 0));
  const {
    padZeroMinutes = false,
    alwaysShowHours = false,
    zeroLabel = alwaysShowHours ? (padZeroMinutes ? '0h 00m' : '0h 0m') : '0m'
  } = options;

  if (seconds === 0) {
    return zeroLabel;
  }

  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);

  const formattedMinutes = padZeroMinutes ? String(minutes).padStart(2, '0') : String(minutes);

  if (hours > 0 && minutes > 0) {
    return `${hours}h ${formattedMinutes}m`;
  }

  if (hours > 0) {
    return padZeroMinutes ? `${hours}h 00m` : `${hours}h`;
  }

  if (alwaysShowHours) {
    return `0h ${formattedMinutes}m`;
  }

  return `${minutes}m`;
}

/**
 * Parses Atlassian Document Format (ADF) or plain string comments into clean plain text.
 *
 * @param {string | object} comment
 * @returns {string}
 */
export function parseWorklogComment(comment) {
  if (!comment) {
    return '';
  }

  if (typeof comment === 'string') {
    return comment.trim();
  }

  // Handle Jira Cloud Atlassian Document Format (ADF)
  if (typeof comment === 'object' && comment !== null) {
    const textParts = [];

    function extractText(node) {
      if (!node) return;
      if (node.type === 'text' && typeof node.text === 'string') {
        textParts.push(node.text);
      }
      if (Array.isArray(node.content)) {
        node.content.forEach(extractText);
      }
    }

    extractText(comment);
    return textParts.join(' ').replace(/\s+/g, ' ').trim();
  }

  return '';
}

/**
 * Aggregates a list of Jira worklogs into days for a target week.
 *
 * Guarantees:
 * - Aggregation is computed strictly in seconds to prevent floating-point/rounding errors.
 * - Week total equals the sum of all daily totals.
 * - Daily totals equal the sum of their displayed worklogs.
 * - Local timezone is used to determine which day a worklog belongs to.
 * - Worklogs are deduplicated by ID.
 *
 * @param {Array<object>} rawWorklogs - Worklog items
 * @param {Array<object>} weekDays - Array of day descriptors from getWeekDays()
 * @returns {{
 *   weekDays: Array<{
 *     dateKey: string,
 *     dayName: string,
 *     shortDayName: string,
 *     formattedDate: string,
 *     dayOfMonth: number,
 *     isToday: boolean,
 *     totalDurationSeconds: number,
 *     formattedTotal: string,
 *     worklogCount: number,
 *     worklogs: Array<object>
 *   }>,
 *   weekTotalSeconds: number,
 *   formattedWeekTotal: string,
 *   totalWorklogsCount: number,
 *   hasAnyWorklogs: boolean
 * }}
 */
export function aggregateWorklogsByWeek(rawWorklogs = [], weekDays = []) {
  // Map of dateKey -> Array of worklogs
  const dayMap = new Map();
  weekDays.forEach((day) => {
    dayMap.set(day.dateKey, []);
  });

  const seenWorklogIds = new Set();
  let totalWorklogsCount = 0;

  (rawWorklogs || []).forEach((worklog) => {
    if (!worklog) return;

    // Deduplicate by worklog ID if present
    const worklogId = worklog.id ? String(worklog.id) : null;
    if (worklogId) {
      if (seenWorklogIds.has(worklogId)) {
        return; // Skip duplicate
      }
      seenWorklogIds.add(worklogId);
    }

    // Determine start date in local timezone
    const startedRaw = worklog.started;
    if (!startedRaw) return;

    const startDate = new Date(startedRaw);
    if (isNaN(startDate.getTime())) return;

    const localDateKey = getLocalDateKey(startDate);

    // Only include if it falls within one of the week's days
    if (dayMap.has(localDateKey)) {
      const durationSeconds = Math.max(0, Number(worklog.timeSpentSeconds) || 0);

      const parsedWorklog = {
        id: worklogId || `temp-${Math.random()}`,
        issueId: worklog.issueId || '',
        issueKey: worklog.issueKey || '',
        issueSummary: worklog.issueSummary || 'No summary available',
        issueStatus: worklog.issueStatus?.name ? worklog.issueStatus : null,
        comment: parseWorklogComment(worklog.comment),
        started: startDate,
        formattedStartTime: startDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        timeSpentSeconds: durationSeconds,
        // Same "0h 00m" shape as the day and week totals, so badges read consistently.
        formattedDuration: formatDuration(durationSeconds, { padZeroMinutes: true, alwaysShowHours: true }),
        author: {
          displayName: worklog.author?.displayName || 'Unknown Author',
          name: worklog.author?.name || '',
          accountId: worklog.author?.accountId || '',
          emailAddress: worklog.author?.emailAddress || ''
        }
      };

      dayMap.get(localDateKey).push(parsedWorklog);
      totalWorklogsCount++;
    }
  });

  let weekTotalSeconds = 0;

  const populatedDays = weekDays.map((day) => {
    const worklogs = dayMap.get(day.dateKey) || [];

    // Sort worklogs chronologically by start time
    worklogs.sort((a, b) => a.started.getTime() - b.started.getTime());

    // Aggregate day duration strictly in seconds
    const dayTotalSeconds = worklogs.reduce((acc, wl) => acc + wl.timeSpentSeconds, 0);
    weekTotalSeconds += dayTotalSeconds;

    return {
      ...day,
      totalDurationSeconds: dayTotalSeconds,
      formattedTotal: formatDuration(dayTotalSeconds, { padZeroMinutes: true, alwaysShowHours: true }),
      worklogCount: worklogs.length,
      worklogs
    };
  });

  return {
    weekDays: populatedDays,
    weekTotalSeconds,
    formattedWeekTotal: formatDuration(weekTotalSeconds, { padZeroMinutes: true, alwaysShowHours: true }),
    totalWorklogsCount,
    hasAnyWorklogs: totalWorklogsCount > 0
  };
}

/**
 * Returns the local-time range of the week starting at `monday`, its first day: 00:00:00.000 that
 * day to 23:59:59.999 six days later (Monday to Sunday, or Sunday to Saturday when weeks start on
 * Sunday). The keys are named for the default, Monday-first week. Uses calendar arithmetic, so
 * weeks containing a daylight-saving change still end on their last day.
 *
 * @param {Date | string | number} monday - The week's first day (getWeekStart())
 * @returns {{ monday: Date, sunday: Date }} The first day's start and the last day's end
 */
export function getWeekRange(monday) {
  const start = new Date(monday);
  start.setHours(0, 0, 0, 0);

  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  end.setHours(23, 59, 59, 999);

  return { monday: start, sunday: end };
}

/**
 * Returns an aggregated week with no worklogs (all totals 0h 00m).
 *
 * @param {Date} monday - The week's first day (getWeekStart())
 * @param {Date} [todayRef=new Date()]
 * @returns {ReturnType<typeof aggregateWorklogsByWeek>}
 */
export function buildEmptyWeek(monday, todayRef = new Date()) {
  return aggregateWorklogsByWeek([], getWeekDays(monday, todayRef));
}

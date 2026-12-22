import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDocument } from './support/fakeDom.js';
import { h } from '../src/ui/dom.js';
import { renderWeek, updateTargets } from '../src/ui/weekView.js';
import { aggregateWorklogsByWeek, getWeekDays } from '../src/worklog/worklogUtils.js';
import { buildHolidayIndicators } from '../src/holidays/holidayIcons.js';
import { createSettingsStore, normalizeSettings } from '../src/settings/settingsStore.js';
import { createMemoryStorageArea } from '../src/compat/browser-api.js';
import {
  defaultWorkingHours, normalizeWorkingHours, normalizeStatusColors, STATUS_COLORS, DEFAULT_STATUS_COLORS, weeklyMinutes, spreadWeeklyMinutes, classifyDay, evaluateWeek,
  overtimeLimitSeconds, overtimeMinutesFor, percentForMinutes, isOvertimePercent, parseHoursInput, formatHoursInput, effectiveHolidayDaysOff, isHolidayOff, HOLIDAYS_ALL, HOLIDAYS_NONE,
  classifySchedule, SCHEDULE_TOLERANCE_SECONDS
} from '../src/worklog/workingHours.js';
import { createWorkingHoursSettings, applyStatusColors, OVERTIME_TIME_MESSAGE, DAY_HOURS_MESSAGE, WEEKLY_HOURS_MESSAGE, THRESHOLD_MESSAGE } from '../src/ui/workingHoursSettings.js';
import { createCollapsibleSection, createConnectionSection } from '../src/ui/connectionSection.js';

const HOUR = 3600;
const MINUTE = 60;
// Mon 16 to Sun 22 November 2026 (a past week when today is Mon 23 November), and the week of
// today (Mon 23 to Sun 29).
const PAST_MONDAY = new Date(2026, 10, 16);
const THIS_MONDAY = new Date(2026, 10, 23);
const TODAY = new Date(2026, 10, 25, 11, 0);
const TODAY_KEY = '2026-11-25';

const schedule = (hoursByDay, overrides = {}) => ({
  ...defaultWorkingHours(),
  days: hoursByDay.map((hours) => (hours > 0 ? { enabled: true, minutes: Math.round(hours * 60) } : { enabled: false, minutes: 0 })),
  ...overrides
});
const wl = (id, dateKey, seconds) => ({ id, issueId: `9${id}`, issueKey: `EKB-${id}`, issueSummary: 'Work', started: `${dateKey}T09:00:00`, timeSpentSeconds: seconds });
/** A week with the given hours logged on each day, Monday first. */
function weekWith(monday, loggedHours) {
  const days = getWeekDays(monday, TODAY);
  const source = loggedHours.flatMap((hours, index) => (hours > 0 ? [wl(String(index + 1), days[index].dateKey, Math.round(hours * HOUR))] : []));
  return { sourceWorklogs: source, ...aggregateWorklogsByWeek(source, days) };
}
const evaluate = (week, hours, options = {}) => evaluateWeek(week.weekDays, hours, { todayKey: TODAY_KEY, ...options });
const statuses = (evaluation) => [...evaluation.days.values()].map((day) => day.status);
const targets = (evaluation) => [...evaluation.days.values()].map((day) => day.targetSeconds / HOUR);

describe('Working Hours & Targets - schedules', () => {
  it('1. full time by default: 8 hours Monday to Friday, 40 a week, weekends off', () => {
    const hours = defaultWorkingHours();
    assert.equal(weeklyMinutes(hours), 40 * 60);
    assert.equal(hours.overtimePercent, 30);
    const evaluation = evaluate(weekWith(PAST_MONDAY, [8, 8, 8, 8, 8, 0, 0]), hours);
    assert.deepEqual(targets(evaluation), [8, 8, 8, 8, 8, 0, 0]);
    assert.equal(evaluation.expectedSeconds, 40 * HOUR);
    assert.deepEqual(statuses(evaluation), ['met', 'met', 'met', 'met', 'met', 'off', 'off']);
    assert.equal(evaluation.differenceSeconds, 0);
    assert.equal(evaluation.percent, 100);
  });

  it('2. part time: 20 hours spread as 4 hours Monday to Friday', () => {
    const hours = spreadWeeklyMinutes(defaultWorkingHours(), 20 * 60);
    assert.deepEqual(hours.days.map((d) => [d.enabled, d.minutes]), [[true, 240], [true, 240], [true, 240], [true, 240], [true, 240], [false, 0], [false, 0]]);
    assert.equal(weeklyMinutes(hours), 20 * 60);
    const evaluation = evaluate(weekWith(PAST_MONDAY, [4, 3, 5, 6, 4, 0, 0]), hours);
    assert.deepEqual(statuses(evaluation), ['met', 'below', 'met', 'overtime', 'met', 'off', 'off']);
    assert.equal(evaluation.expectedSeconds, 20 * HOUR, 'never 40 hours');
    assert.equal(evaluation.differenceSeconds, 2 * HOUR);
    assert.equal(evaluation.percent, 110);
  });

  it('3. uneven: 8 hours Monday to Thursday, Friday off (time logged on it is neutral)', () => {
    const hours = schedule([8, 8, 8, 8, 0, 0, 0]);
    assert.equal(weeklyMinutes(hours), 32 * 60);
    const evaluation = evaluate(weekWith(PAST_MONDAY, [8, 8, 8, 8, 2, 0, 0]), hours);
    assert.deepEqual(statuses(evaluation), ['met', 'met', 'met', 'met', 'off', 'off', 'off']);
    assert.equal(evaluation.expectedSeconds, 32 * HOUR);
    assert.equal(evaluation.differenceSeconds, 2 * HOUR);
  });

  it('4. custom: different hours each weekday', () => {
    const hours = schedule([9, 7.5, 6, 8, 4.5, 0, 0]);
    assert.equal(weeklyMinutes(hours), 35 * 60);
    const evaluation = evaluate(weekWith(PAST_MONDAY, [9, 7, 8, 8, 4.5, 0, 0]), hours);
    assert.deepEqual(targets(evaluation), [9, 7.5, 6, 8, 4.5, 0, 0]);
    // Wednesday: 8h on a 6h day is 133% (over 130%).
    assert.deepEqual(statuses(evaluation), ['met', 'below', 'overtime', 'met', 'met', 'off', 'off']);
  });

  it('5. weekend working: Saturday and Sunday are targets, Monday and Tuesday are off', () => {
    const hours = schedule([0, 0, 8, 8, 8, 6, 6]);
    assert.equal(weeklyMinutes(hours), 36 * 60);
    const evaluation = evaluate(weekWith(PAST_MONDAY, [1, 0, 8, 8, 8, 6, 3]), hours);
    assert.deepEqual(statuses(evaluation), ['off', 'off', 'met', 'met', 'met', 'met', 'below']);
    assert.equal(evaluation.expectedSeconds, 36 * HOUR);
  });

  it('keeps a day\'s hours when it\'s turned off, and a day on with 0 hours is not a working day', () => {
    const hours = normalizeWorkingHours({ days: [
      { enabled: false, minutes: 300 }, { enabled: true, minutes: 0 }, ...defaultWorkingHours().days.slice(2)
    ] });
    assert.deepEqual(hours.days.slice(0, 2), [{ enabled: false, minutes: 300 }, { enabled: true, minutes: 0 }]);
    assert.equal(weeklyMinutes(hours), 24 * 60);
  });

  it('spreads a weekly total over the working days in whole minutes, the first days taking any left over', () => {
    const uneven = spreadWeeklyMinutes(schedule([8, 8, 8, 0, 0, 0, 0]), 20 * 60 + 1);
    assert.deepEqual(uneven.days.slice(0, 3).map((d) => d.minutes), [401, 400, 400]);
    assert.equal(weeklyMinutes(uneven), 20 * 60 + 1);
    // No working day: Monday to Friday.
    const none = spreadWeeklyMinutes(schedule([0, 0, 0, 0, 0, 0, 0]), 37.5 * 60);
    assert.deepEqual(none.days.map((d) => d.enabled ? d.minutes : 0), [450, 450, 450, 450, 450, 0, 0]);
  });
});

describe('Working Hours & Targets - daily colors and the overtime threshold', () => {
  const day = (loggedSeconds, targetSeconds = 4 * HOUR, overtimePercent = 30, timing = 'past') =>
    classifyDay({ loggedSeconds, targetSeconds, overtimePercent, timing });

  it('7. below target: amber once the day is over', () => {
    assert.equal(day(3 * HOUR), 'below');
  });

  it('6. target reached exactly: green', () => {
    assert.equal(day(4 * HOUR), 'met');
  });

  it('8. above target but within the threshold: still green', () => {
    assert.equal(day(5 * HOUR), 'met');
  });

  it('9. exactly at the threshold (130% of 4h is 5h 12m): still green', () => {
    assert.equal(overtimeLimitSeconds(4 * HOUR, 30), 5 * HOUR + 12 * MINUTE);
    assert.equal(day(5 * HOUR + 12 * MINUTE), 'met');
  });

  it('10. strictly over the threshold: purple', () => {
    assert.equal(day(5 * HOUR + 12 * MINUTE + 1), 'overtime');
    assert.equal(day(6 * HOUR), 'overtime');
  });

  it('works relative to each day\'s own target (4, 6, or 8 hours) and threshold', () => {
    for (const [target, limit] of [[4, 5 * HOUR + 12 * MINUTE], [6, 7 * HOUR + 48 * MINUTE], [8, 10 * HOUR + 24 * MINUTE]]) {
      assert.equal(overtimeLimitSeconds(target * HOUR, 30), limit);
      assert.equal(day(limit, target * HOUR), 'met', `${target}h at the limit`);
      assert.equal(day(limit + 1, target * HOUR), 'overtime', `${target}h over the limit`);
    }
    assert.equal(day(4 * HOUR + 12 * MINUTE, 4 * HOUR, 5), 'met');
    assert.equal(day(4 * HOUR + 12 * MINUTE + 1, 4 * HOUR, 5), 'overtime');
    assert.equal(day(8 * HOUR, 4 * HOUR, 100), 'met');
    assert.equal(day(8 * HOUR + 1, 4 * HOUR, 100), 'overtime');
  });

  it('is neutral on a day without a target, whatever is logged', () => {
    assert.equal(day(0, 0), 'off');
    assert.equal(day(12 * HOUR, 0), 'off');
  });
});

describe('Working Hours & Targets - public holidays', () => {
  // Thursday 19 November is a holiday in Italy, Saturday 21 in Portugal.
  const holidays = buildHolidayIndicators([
    { date: '2026-11-19', name: 'Festa', countryCode: 'IT' },
    { date: '2026-11-21', name: 'Feriado', countryCode: 'PT' }
  ]);

  it('11. a holiday on a working day takes it off; one on a non-working day adds nothing', () => {
    const evaluation = evaluate(weekWith(PAST_MONDAY, [8, 8, 8, 0, 8, 0, 0]), defaultWorkingHours(), { holidays });
    assert.deepEqual(targets(evaluation), [8, 8, 8, 0, 8, 0, 0]);
    assert.equal(evaluation.days.get('2026-11-19').holidayOff, true);
    assert.equal(evaluation.days.get('2026-11-19').scheduledSeconds, 8 * HOUR);
    assert.equal(evaluation.days.get('2026-11-21').holidayOff, false, 'Saturday was off anyway');
    assert.deepEqual(statuses(evaluation), ['met', 'met', 'met', 'off', 'met', 'off', 'off']);
    assert.equal(evaluation.expectedSeconds, 32 * HOUR);
    assert.equal(evaluation.differenceSeconds, 0);
  });

  it('counts only the chosen country\'s holidays, or none', () => {
    const week = weekWith(PAST_MONDAY, [8, 8, 8, 0, 8, 0, 0]);
    assert.equal(evaluate(week, defaultWorkingHours(), { holidays, holidayDaysOff: 'IT' }).expectedSeconds, 32 * HOUR);
    assert.equal(evaluate(week, defaultWorkingHours(), { holidays, holidayDaysOff: 'PT' }).expectedSeconds, 40 * HOUR);
    const none = evaluate(week, defaultWorkingHours(), { holidays, holidayDaysOff: HOLIDAYS_NONE });
    assert.equal(none.expectedSeconds, 40 * HOUR);
    assert.equal(none.days.get('2026-11-19').status, 'below');
    assert.equal(isHolidayOff(holidays.get('2026-11-19'), HOLIDAYS_ALL), true);
    assert.equal(isHolidayOff(undefined, HOLIDAYS_ALL), false);
  });

  it('falls back to every selected country\'s holidays when the chosen country is no longer selected', () => {
    assert.equal(effectiveHolidayDaysOff('IT', ['IT', 'PT']), 'IT');
    assert.equal(effectiveHolidayDaysOff('IT', ['PT']), HOLIDAYS_ALL);
    assert.equal(effectiveHolidayDaysOff(HOLIDAYS_NONE, []), HOLIDAYS_NONE);
  });

  it('weekly expected hours always equal the sum of the daily targets, adjusted for holidays', () => {
    const schedules = [defaultWorkingHours(), schedule([4, 4, 4, 4, 4, 0, 0]), schedule([8, 8, 8, 8, 0, 0, 0]),
      schedule([9, 7.5, 6, 8, 4.5, 0, 0]), schedule([0, 0, 8, 8, 8, 6, 6])];
    for (const hours of schedules) {
      const plain = evaluate(weekWith(PAST_MONDAY, [0, 0, 0, 0, 0, 0, 0]), hours);
      assert.equal(plain.expectedSeconds, weeklyMinutes(hours) * MINUTE);
      const withHolidays = evaluate(weekWith(PAST_MONDAY, [0, 0, 0, 0, 0, 0, 0]), hours, { holidays });
      // Thursday's and Saturday's holidays come off where those are working days.
      const off = [3, 5].reduce((sum, index) => sum + (hours.days[index].enabled ? hours.days[index].minutes * MINUTE : 0), 0);
      assert.equal(withHolidays.expectedSeconds, weeklyMinutes(hours) * MINUTE - off);
      assert.equal(withHolidays.expectedSeconds, [...withHolidays.days.values()].reduce((sum, d) => sum + d.targetSeconds, 0));
    }
  });
});

describe('Working Hours & Targets - current, future, and past weeks', () => {
  it('12. never flags today or a day to come for time not logged yet', () => {
    // This week: Mon 23, Tue 24 are over; Wed 25 is today.
    const evaluation = evaluate(weekWith(THIS_MONDAY, [3, 8, 2, 0, 11, 0, 0]), defaultWorkingHours());
    assert.deepEqual(statuses(evaluation), ['below', 'met', 'in-progress', 'upcoming', 'overtime', 'off', 'off']);
    assert.equal(evaluation.timing, 'current');
    assert.deepEqual([...evaluation.days.values()].map((d) => d.timing), ['past', 'past', 'today', 'future', 'future', 'future', 'future']);
    // Today, once the target is reached, is green, and purple past the threshold.
    assert.equal(evaluate(weekWith(THIS_MONDAY, [0, 0, 8, 0, 0, 0, 0]), defaultWorkingHours()).days.get(TODAY_KEY).status, 'met');
    assert.equal(evaluate(weekWith(THIS_MONDAY, [0, 0, 11, 0, 0, 0, 0]), defaultWorkingHours()).days.get(TODAY_KEY).status, 'overtime');
  });

  it('13. a past week is judged as a whole, and nothing carries over to the next', () => {
    const past = evaluate(weekWith(PAST_MONDAY, [8, 6, 8, 8, 8, 0, 0]), defaultWorkingHours());
    assert.equal(past.timing, 'past');
    assert.equal(past.differenceSeconds, -2 * HOUR);
    assert.equal(past.percent, 95);
    const next = evaluate(weekWith(THIS_MONDAY, [0, 0, 0, 0, 0, 0, 0]), defaultWorkingHours());
    assert.equal(next.expectedSeconds, 40 * HOUR);
    assert.equal(next.differenceSeconds, -40 * HOUR);
    const future = evaluate(weekWith(new Date(2026, 10, 30), [0, 0, 0, 0, 0, 0, 0]), defaultWorkingHours());
    assert.equal(future.timing, 'future');
    assert.deepEqual(statuses(future), ['upcoming', 'upcoming', 'upcoming', 'upcoming', 'upcoming', 'off', 'off']);
  });

  it('has no percentage without expected hours', () => {
    const evaluation = evaluate(weekWith(PAST_MONDAY, [0, 0, 0, 0, 0, 3, 0]), schedule([0, 0, 0, 0, 0, 0, 0]));
    assert.equal(evaluation.expectedSeconds, 0);
    assert.equal(evaluation.percent, null);
  });
});

describe('Working Hours & Targets - settings', () => {
  it('14. existing users without saved settings get the feature on, Monday to Friday, 8 hours, 30%', () => {
    assert.equal(defaultWorkingHours().enabled, true);
    assert.deepEqual(normalizeSettings({}).workingHours, defaultWorkingHours());
    // Saved before the switch existed: on.
    assert.equal(normalizeWorkingHours({ overtimePercent: 40 }).enabled, true);
    assert.equal(normalizeWorkingHours({ enabled: 'no' }).enabled, true);
    assert.equal(normalizeWorkingHours({ enabled: false }).enabled, false);
    assert.deepEqual(normalizeSettings({ jiraBaseUrl: 'https://acme.atlassian.net', token: 't' }).workingHours, defaultWorkingHours());
  });

  it('reads what isn\'t valid as its default, part by part', () => {
    assert.deepEqual(normalizeWorkingHours('yes'), defaultWorkingHours());
    assert.deepEqual(normalizeWorkingHours({ days: [1, 2, 3] }).days, defaultWorkingHours().days);
    const hours = normalizeWorkingHours({
      days: [{ enabled: true, minutes: 240 }, { enabled: true, minutes: 2000 }, null, { enabled: 'yes', minutes: 60 }, { enabled: true, minutes: 1.5 }, { enabled: false, minutes: 0 }, { enabled: true, minutes: 300 }],
      overtimePercent: 250,
      holidayDaysOff: 'Italy'
    });
    assert.deepEqual(hours.days.map((d) => [d.enabled, d.minutes]), [[true, 240], [true, 480], [true, 480], [true, 480], [true, 480], [false, 0], [true, 300]]);
    assert.equal(hours.overtimePercent, 30);
    assert.equal(hours.holidayDaysOff, HOLIDAYS_ALL);
    assert.equal(normalizeWorkingHours({ overtimePercent: 5 }).overtimePercent, 5);
    assert.equal(normalizeWorkingHours({ overtimePercent: 23.44 }).overtimePercent, 23.44);
    assert.equal(normalizeWorkingHours({ overtimePercent: 200 }).overtimePercent, 200);
    for (const invalid of [0, -5, 200.01, 23.444, '30', NaN]) assert.equal(normalizeWorkingHours({ overtimePercent: invalid }).overtimePercent, 30, String(invalid));
    assert.equal(normalizeWorkingHours({ holidayDaysOff: 'PT' }).holidayDaysOff, 'PT');
  });

  it('keeps the schedule when the feature is turned off, and brings it back when it\'s turned on', async () => {
    const store = createSettingsStore(createMemoryStorageArea());
    const partTime = { ...spreadWeeklyMinutes(defaultWorkingHours(), 20 * 60), overtimePercent: 25 };
    await store.saveWorkingHours(partTime);
    await store.saveWorkingHours({ ...partTime, enabled: false });
    assert.deepEqual((await store.load()).workingHours, { ...partTime, enabled: false });
    await store.saveWorkingHours({ ...(await store.load()).workingHours, enabled: true });
    assert.deepEqual((await store.load()).workingHours, partTime);
  });

  it('is saved on its own and restored, keeping everything else, and Save Settings doesn\'t touch it', async () => {
    const store = createSettingsStore(createMemoryStorageArea());
    const jira = { deploymentType: 'cloud', email: 'a@b.co', baseUrlsByType: { cloud: 'https://acme.atlassian.net', server: '' }, tokensByType: { cloud: 't', server: '' } };
    await store.save({ ...jira, publicHolidays: { enabled: true, countryCodes: ['IT'], showNext: true } });
    const before = await store.load();
    const partTime = { ...spreadWeeklyMinutes(defaultWorkingHours(), 20 * 60), overtimePercent: 25, holidayDaysOff: 'IT' };
    await store.saveWorkingHours(partTime);
    const after = await store.load();
    assert.deepEqual(after.workingHours, partTime);
    assert.deepEqual({ ...after, workingHours: before.workingHours }, before, 'nothing else changed');
    await store.save(jira);
    assert.deepEqual((await store.load()).workingHours, partTime);
  });

  it('parses and shows hours as typed', () => {
    assert.deepEqual(['8', '7.5', '7,5', '7:30', '7h 30m', '7h30m', '7h', '45m', ' 0 '].map(parseHoursInput), [480, 450, 450, 450, 450, 450, 420, 45, 0]);
    assert.deepEqual(['', 'abc', '7:75', '-1', '1.2.3'].map(parseHoursInput), [null, null, null, null, null]);
    assert.deepEqual([480, 450, 400, 0].map(formatHoursInput), ['8', '7:30', '6:40', '0']);
  });
});

describe('Working Hours & Targets - weekday cards and the Weekly Summary', () => {
  let restoreDocument;
  before(() => { restoreDocument = installFakeDocument(); });
  after(() => restoreDocument());

  const render = (week, evaluation, selectedDateKey = week.weekDays[0].dateKey) => {
    const container = h('div', {});
    renderWeek(container, week, { selectedDateKey, onSelectDay: () => {}, targets: evaluation });
    return container;
  };
  const card = (container, dateKey) => container.querySelector(`.day-card[data-date-key="${dateKey}"]`);
  const targetClass = (el) => el.className.split(/\s+/).filter((c) => c.startsWith('target-'));

  it('colors each card by its day\'s target, selected or not, and says why', () => {
    const week = weekWith(THIS_MONDAY, [3, 8, 2, 0, 11, 1, 0]);
    const container = render(week, evaluate(week, defaultWorkingHours()), '2026-11-23');
    assert.deepEqual(week.weekDays.map((d) => targetClass(card(container, d.dateKey))),
      [['target-below'], ['target-met'], ['target-in-progress'], ['target-upcoming'], ['target-overtime'], ['target-off'], ['target-off']]);
    const monday = card(container, '2026-11-23');
    assert.ok(monday.classList.contains('is-selected'));
    assert.equal(monday.title, 'Monday, Nov 23\n3h 00m of 8h 00m · Below target');
    assert.equal(monday.querySelector('.day-target-status').textContent, ', 3h 00m of 8h 00m · Below target');
    assert.equal(card(container, '2026-11-28').title, 'Saturday, Nov 28\nNon-working day · No target');
    // The duration, worklog count, and progress bar stay; the bar is full at the day's target.
    assert.equal(monday.querySelector('.day-duration').textContent, '3h 00m');
    assert.equal(monday.querySelector('.day-count').textContent, '1 worklog');
    assert.equal(monday.querySelector('.day-indicator-fill').getAttribute('style'), 'width: 37.5%');
    assert.equal(card(container, '2026-11-27').querySelector('.day-indicator-fill').getAttribute('style'), 'width: 100.0%');
  });

  it('fills a part-time day\'s bar at its own target', () => {
    const week = weekWith(PAST_MONDAY, [2, 0, 0, 0, 0, 0, 0]);
    const container = render(week, evaluate(week, schedule([4, 4, 4, 4, 4, 0, 0])));
    assert.equal(card(container, '2026-11-16').querySelector('.day-indicator-fill').getAttribute('style'), 'width: 50.0%');
  });

  it('marks a public holiday on a working day as having no target', () => {
    const holidays = buildHolidayIndicators([{ date: '2026-11-19', name: 'Festa', countryCode: 'IT' }]);
    const week = weekWith(PAST_MONDAY, [8, 8, 8, 0, 8, 0, 0]);
    const container = h('div', {});
    renderWeek(container, week, { selectedDateKey: '2026-11-16', onSelectDay: () => {}, holidays, targets: evaluate(week, defaultWorkingHours(), { holidays }) });
    const thursday = card(container, '2026-11-19');
    assert.deepEqual(targetClass(thursday), ['target-off']);
    assert.equal(thursday.title, 'Thursday, Nov 19\nPublic holiday · No target');
  });

  it('leaves the cards neutral, as before, without targets (a week not loaded)', () => {
    const week = weekWith(PAST_MONDAY, [1, 0, 0, 0, 0, 0, 0]);
    const container = render(week, null);
    assert.deepEqual(week.weekDays.flatMap((d) => targetClass(card(container, d.dateKey))), []);
    assert.equal(card(container, '2026-11-16').title, 'Monday, Nov 16');
    assert.equal(card(container, '2026-11-16').querySelector('.day-indicator-fill').getAttribute('style'), 'width: 12.5%');
    assert.ok(container.querySelector('.week-overview-target').classList.contains('hidden'));
  });

  it('updates the cards and the Weekly Summary\'s target in place', () => {
    const week = weekWith(PAST_MONDAY, [4, 4, 4, 4, 4, 0, 0]);
    const container = render(week, evaluate(week, defaultWorkingHours()));
    const monday = card(container, '2026-11-16');
    assert.deepEqual(targetClass(monday), ['target-below']);

    updateTargets(container, week, evaluate(week, schedule([4, 4, 4, 4, 4, 0, 0])));
    assert.ok(card(container, '2026-11-16') === monday, 'the same card');
    assert.deepEqual(targetClass(monday), ['target-met']);
    assert.equal(container.querySelector('.week-overview-target-value').textContent, '20h 00m');

    updateTargets(container, week, null);
    assert.deepEqual(targetClass(monday), []);
    assert.ok(container.querySelector('.week-overview-target').classList.contains('hidden'));
  });
});

describe('Working Hours & Targets - weekly progress', () => {
  let restoreDocument;
  before(() => { restoreDocument = installFakeDocument(); });
  after(() => restoreDocument());

  // 32 hours as 6h 24m Monday to Friday, weekends off.
  const FOUR_DAY_FIVE = schedule([6.4, 6.4, 6.4, 6.4, 6.4, 0, 0]);
  const TUESDAY = '2026-11-24';
  const NEXT_MONDAY = new Date(2026, 10, 30);
  const hm = (h, m = 0) => h + m / 60;

  const render = (week, evaluation) => {
    const container = h('div', {});
    renderWeek(container, week, { selectedDateKey: week.weekDays[0].dateKey, onSelectDay: () => {}, targets: evaluation });
    return container;
  };
  const progressOf = (container) => {
    const progress = container.querySelector('.week-progress');
    const text = (selector) => progress.querySelector(selector).textContent;
    return {
      progress,
      hidden: progress.classList.contains('hidden'),
      state: progress.className.split(/\s+/).filter((c) => c.startsWith('schedule-')),
      status: text('.week-progress-status'),
      logged: text('.week-progress-logged'),
      // The second row, its two sides apart: "32h weekly target · 6h daily target | 10h remaining".
      target: progress.querySelector('.week-progress-target').classList.contains('hidden') ? ''
        : `${text('.week-progress-targets')} | ${text('.week-progress-remaining')}`,
      difference: progress.querySelector('.week-progress-difference').classList.contains('hidden') ? null : text('.week-progress-difference'),
      expected: progress.querySelector('.week-progress-difference').title,
      fill: progress.querySelector('.week-progress-fill').getAttribute('style'),
      track: progress.querySelector('.week-progress-track')
    };
  };

  it('compares the week with the targets of its days so far: the example, on a Tuesday', () => {
    const week = weekWith(THIS_MONDAY, [8, hm(6, 40), 0, 0, 0, 0, 0]);
    const evaluation = evaluate(week, FOUR_DAY_FIVE, { todayKey: TUESDAY });
    assert.equal(evaluation.loggedSeconds, (14 * 60 + 40) * MINUTE);
    assert.equal(evaluation.expectedSeconds, 32 * HOUR, 'the weekly target');
    assert.equal(evaluation.percent, 46);
    assert.deepEqual(evaluation.schedule, { expectedSeconds: (12 * 60 + 48) * MINUTE, differenceSeconds: (60 + 52) * MINUTE, status: 'ahead' });
  });

  it('is behind, on, or ahead, with a few minutes\' tolerance either way', () => {
    assert.equal(SCHEDULE_TOLERANCE_SECONDS, 5 * MINUTE);
    // Monday logged, on Tuesday with nothing logged yet: 6h 24m expected so far.
    const at = (h, m) => evaluate(weekWith(THIS_MONDAY, [hm(h, m), 0, 0, 0, 0, 0, 0]), FOUR_DAY_FIVE, { todayKey: TUESDAY }).schedule;
    assert.deepEqual(at(6, 24), { expectedSeconds: (6 * 60 + 24) * MINUTE, differenceSeconds: 0, status: 'on' }, 'exactly on schedule');
    assert.equal(at(6, 19).status, 'on', '5 minutes short');
    assert.equal(at(6, 29).status, 'on', '5 minutes over');
    assert.equal(at(6, 18).status, 'behind');
    assert.equal(at(6, 30).status, 'ahead');
    assert.equal(at(3, 0).status, 'behind');
    assert.deepEqual([-301, -300, 0, 300, 301].map(classifySchedule), ['behind', 'on', 'on', 'on', 'ahead']);
  });

  it('expects nothing of days still to come, but counts all the time logged in the week', () => {
    // Today is Wednesday, 4 of its 8 hours logged; 4 hours logged ahead on Friday are extra.
    const evaluation = evaluate(weekWith(THIS_MONDAY, [8, 8, 4, 0, 4, 0, 0]), defaultWorkingHours());
    assert.equal(evaluation.schedule.expectedSeconds, 20 * HOUR, 'Monday, Tuesday, and today as far as it\'s logged');
    assert.equal(evaluation.schedule.differenceSeconds, 4 * HOUR);
    assert.equal(evaluation.schedule.status, 'ahead');
  });

  it('follows different daily targets, part-time schedules, days off, and public holidays', () => {
    const today = (hours, logged, options = {}) => evaluate(weekWith(THIS_MONDAY, logged), hours, options).schedule;
    assert.equal(today(schedule([9, 7.5, 6, 8, 4.5, 0, 0]), [9, 7, 0, 0, 0, 0, 0]).expectedSeconds, 16.5 * HOUR, 'different targets');
    assert.equal(today(schedule([9, 7.5, 6, 8, 4.5, 0, 0]), [9, 7, 0, 0, 0, 0, 0]).status, 'behind', '30 minutes short on Tuesday');
    assert.equal(today(spreadWeeklyMinutes(defaultWorkingHours(), 20 * 60), [4, 4, 4, 0, 0, 0, 0]).status, 'on', 'part time, 4 hours a day');
    assert.equal(today(schedule([8, 0, 8, 8, 8, 0, 0]), [8, 0, 8, 0, 0, 0, 0]).expectedSeconds, 16 * HOUR, 'Tuesday off');
    // Part time from Wednesday: on Monday, nothing is expected yet.
    const lateStart = schedule([0, 0, 8, 8, 0, 0, 0]);
    assert.deepEqual(today(lateStart, [0, 0, 0, 0, 0, 0, 0], { todayKey: '2026-11-23' }), { expectedSeconds: 0, differenceSeconds: 0, status: 'on' });
    assert.equal(today(lateStart, [1, 0, 0, 0, 0, 0, 0], { todayKey: '2026-11-23' }).status, 'ahead');
    const holidays = buildHolidayIndicators([{ date: '2026-11-24', name: 'Festa', countryCode: 'IT' }]);
    assert.equal(today(defaultWorkingHours(), [8, 0, 8, 0, 0, 0, 0], { holidays }).expectedSeconds, 16 * HOUR, 'a public holiday on Tuesday');
  });

  it('uses the whole week for a past week, and has no schedule for a future week or a week without a target', () => {
    const past = evaluate(weekWith(PAST_MONDAY, [8, 8, 8, 8, 0, 0, 0]), defaultWorkingHours());
    assert.deepEqual(past.schedule, { expectedSeconds: 40 * HOUR, differenceSeconds: -8 * HOUR, status: 'behind' });
    assert.equal(evaluate(weekWith(NEXT_MONDAY, [0, 0, 0, 0, 0, 0, 0]), defaultWorkingHours()).schedule, null);
    const none = evaluate(weekWith(PAST_MONDAY, [2, 0, 0, 0, 0, 0, 0]), schedule([0, 0, 0, 0, 0, 0, 0]));
    assert.equal(none.percent, null);
    assert.equal(none.schedule, null);
  });

  it('shows the example below the weekday cards, above the selected day', () => {
    const week = weekWith(THIS_MONDAY, [8, hm(6, 40), 0, 0, 0, 0, 0]);
    const container = render(week, evaluate(week, FOUR_DAY_FIVE, { todayKey: TUESDAY }));
    const daily = [...container.querySelector('#dailyView').children].map((el) => el.className.split(' ')[0]);
    // The Active timer (hidden without a timer) between the progress and the selected day.
    assert.deepEqual(daily, ['week-progress', 'active-timer', 'day-panel']);
    const shown = progressOf(container);
    assert.equal(shown.hidden, false);
    assert.equal(shown.progress.querySelector('.week-progress-title').textContent, 'Weekly progress');
    assert.deepEqual(shown.state, ['schedule-ahead']);
    assert.equal(shown.status, 'Extra time');
    assert.equal(shown.logged, '14h 40m logged');
    assert.equal(shown.target, '32h weekly target \u00b7 6h 24m daily target | 17h 20m remaining');
    assert.equal(shown.difference, '+1h 52m extra time');
    // Header, bar, and a footer in two columns: logged over the difference; remaining over the targets.
    assert.deepEqual(shown.progress.children.map((el) => el.className), ['week-progress-header', 'week-progress-track', 'week-progress-details']);
    const footer = shown.progress.querySelector('.week-progress-details');
    assert.deepEqual(footer.children.map((el) => el.className), ['week-progress-summary', 'week-progress-target']);
    assert.deepEqual(footer.children[0].children.map((el) => el.className), ['week-progress-logged', 'week-progress-difference']);
    assert.deepEqual(footer.children[1].children.map((el) => el.className), ['week-progress-remaining', 'week-progress-targets']);
    assert.deepEqual(shown.progress.querySelector('.week-progress-header').children.map((el) => el.className), ['week-progress-title', 'week-progress-status']);
    assert.equal(shown.track.title, '14h 40m of 32h 00m · 46%');
    assert.equal(shown.expected, 'Expected so far: 12h 48m');
    assert.equal(shown.fill, 'width: 45.8%');
    assert.equal(shown.track.getAttribute('role'), 'progressbar');
    assert.equal(shown.track.getAttribute('aria-valuenow'), '46');
    assert.equal(shown.track.getAttribute('aria-valuetext'), '14h 40m of 32h 00m, 46%');
    // Never in the Weekly Summary.
    assert.equal(container.querySelector('#weeklySummaryView').querySelector('.week-progress'), null);
    // Its own words, never the days' (Below target, Target reached, Overtime), and never "ahead".
    assert.doesNotMatch(shown.progress.textContent, /ahead|Overtime|Target reached|Below target/i);
  });

  it('says behind schedule or on target, in their own states', () => {
    const behind = weekWith(THIS_MONDAY, [3, 0, 0, 0, 0, 0, 0]);
    const shownBehind = progressOf(render(behind, evaluate(behind, FOUR_DAY_FIVE, { todayKey: TUESDAY })));
    assert.deepEqual(shownBehind.state, ['schedule-behind']);
    assert.equal(shownBehind.status, 'Behind schedule');
    assert.equal(shownBehind.difference, '−3h 24m behind schedule', 'Monday short; Tuesday not logged yet');

    const on = weekWith(THIS_MONDAY, [6.4, 6.4, 0, 0, 0, 0, 0]);
    const shownOn = progressOf(render(on, evaluate(on, FOUR_DAY_FIVE, { todayKey: TUESDAY })));
    assert.deepEqual(shownOn.state, ['schedule-on']);
    assert.equal(shownOn.status, 'On target');
    assert.equal(shownOn.difference, 'On target', 'no negligible difference');
  });

  it('shows more than the target as it is, with the bar full', () => {
    const week = weekWith(PAST_MONDAY, [8, 8, 8, 8, 8, 0, 0]);
    const shown = progressOf(render(week, evaluate(week, FOUR_DAY_FIVE)));
    assert.equal(shown.target, '32h weekly target | 0h remaining', 'never negative once passed');
    assert.equal(shown.track.title, '40h 00m of 32h 00m · 125%');
    assert.equal(shown.fill, 'width: 100.0%');
    assert.equal(shown.track.getAttribute('aria-valuenow'), '100');
    assert.equal(shown.difference, '+8h 00m extra time');
    assert.equal(shown.expected, 'Expected for the week: 32h 00m', 'a past week, against all of it');
  });

  it('shows what remains of the target: never negative, 0h once it\'s reached, minutes alone under an hour', () => {
    const exact = weekWith(PAST_MONDAY, [8, 8, 8, 8, 0, 0, 0]);
    assert.equal(progressOf(render(exact, evaluate(exact, FOUR_DAY_FIVE))).target, '32h weekly target | 0h remaining');
    const close = weekWith(PAST_MONDAY, [8, 8, 8, hm(7, 15), 0, 0, 0]);
    assert.equal(progressOf(render(close, evaluate(close, FOUR_DAY_FIVE))).target, '32h weekly target | 45m remaining');
    const odd = weekWith(THIS_MONDAY, [hm(8, 10), hm(7, 30), 0, 0, 0, 0, 0]);
    const shown = progressOf(render(odd, evaluate(odd, schedule([8, 8, 8, 8, hm(6, 24), 0, 0]), { todayKey: TUESDAY })));
    assert.equal(shown.target, '38h 24m weekly target \u00b7 8h daily target | 22h 44m remaining');
  });

  // The footer's right side as [remaining, the weekly and today's targets, today's tooltip].
  const rightOf = (container) => {
    const target = container.querySelector('.week-progress-target');
    const today = target.querySelector('.week-progress-today');
    return [target.querySelector('.week-progress-remaining')?.textContent ?? null,
      target.querySelector('.week-progress-targets')?.textContent ?? null, today?.title ?? null];
  };

  it('shows today\'s target after the weekly target, under the remaining time, in the right column', () => {
    const week = weekWith(THIS_MONDAY, [8, hm(6, 40), 0, 0, 0, 0, 0]);
    const container = render(week, evaluate(week, schedule([6, 6, 6, 6, 6, 0, 0]), { todayKey: TUESDAY }));
    assert.deepEqual(rightOf(container), ['15h 20m remaining', '30h weekly target \u00b7 6h daily target', 'Today\'s target: 6h 00m']);
    assert.equal(progressOf(container).target, '30h weekly target \u00b7 6h daily target | 15h 20m remaining');
    assert.deepEqual(progressOf(container).progress.children.map((el) => el.className), ['week-progress-header', 'week-progress-track', 'week-progress-details'], 'no other row');
    // Today's own target, from the same schedule as its card: a part-time Tuesday.
    const partTime = render(week, evaluate(week, schedule([8, hm(4, 30), 8, 8, 8, 0, 0]), { todayKey: TUESDAY }));
    assert.equal(rightOf(partTime)[1], '36h 30m weekly target \u00b7 4h 30m daily target');
  });

  it('says when today is a non-working day or a public holiday, never a target it doesn\'t have', () => {
    const SATURDAY = '2026-11-28';
    const week = weekWith(THIS_MONDAY, [6, 6, 6, 6, 6, 0, 0]);
    const weekend = render(week, evaluate(week, schedule([6, 6, 6, 6, 6, 0, 0]), { todayKey: SATURDAY }));
    assert.deepEqual(rightOf(weekend), ['0h remaining', '30h weekly target \u00b7 Non-working day', 'Today is a non-working day: no target']);

    const holidays = buildHolidayIndicators([{ date: TUESDAY, name: 'Festa', countryCode: 'IT' }]);
    const holiday = render(week, evaluate(week, schedule([6, 6, 6, 6, 6, 0, 0]), { todayKey: TUESDAY, holidays }));
    assert.deepEqual(rightOf(holiday), ['0h remaining', '24h weekly target \u00b7 Public holiday', 'Today is a public holiday: no target'],
      'the holiday takes today\'s 6h off the week too, as before');
    // A holiday on a day that's already off is a non-working day; one whose country doesn't count
    // leaves today's target as it is.
    const sundayOff = buildHolidayIndicators([{ date: '2026-11-29', name: 'Festa', countryCode: 'IT' }]);
    assert.equal(rightOf(render(week, evaluate(week, schedule([6, 6, 6, 6, 6, 0, 0]), { todayKey: '2026-11-29', holidays: sundayOff })))[1],
      '30h weekly target \u00b7 Non-working day');
    assert.equal(rightOf(render(week, evaluate(week, schedule([6, 6, 6, 6, 6, 0, 0]), { todayKey: TUESDAY, holidays, holidayDaysOff: 'none' })))[1],
      '30h weekly target \u00b7 6h daily target');
  });

  it('leaves today out of a week that doesn\'t have it, and has nothing on the right without a target', () => {
    const past = weekWith(PAST_MONDAY, [6, 6, 6, 6, 6, 0, 0]);
    assert.deepEqual(rightOf(render(past, evaluate(past, schedule([6, 6, 6, 6, 6, 0, 0])))), ['0h remaining', '30h weekly target', null]);
    const future = weekWith(NEXT_MONDAY, [0, 0, 0, 0, 0, 0, 0]);
    assert.deepEqual(rightOf(render(future, evaluate(future, schedule([6, 6, 6, 6, 6, 0, 0])))), ['30h remaining', '30h weekly target', null]);
    const none = weekWith(THIS_MONDAY, [2, 0, 0, 0, 0, 0, 0]);
    const container = render(none, evaluate(none, schedule([0, 0, 0, 0, 0, 0, 0])));
    assert.equal(progressOf(container).target, '');
    assert.ok(container.querySelector('.week-progress-target').classList.contains('hidden'), 'no empty column');
    assert.equal(container.querySelector('.week-progress-target').textContent, '');
  });

  it('follows another schedule in place (a switch to a connection with other working hours)', () => {
    const week = weekWith(THIS_MONDAY, [6, 0, 0, 0, 0, 0, 0]);
    const container = render(week, evaluate(week, schedule([6, 6, 6, 6, 6, 0, 0])));
    const progress = container.querySelector('.week-progress');
    assert.equal(rightOf(container)[1], '30h weekly target \u00b7 6h daily target');
    updateTargets(container, week, evaluate(week, schedule([9, 9, 9, 9, 0, 0, 0])));
    assert.ok(container.querySelector('.week-progress') === progress, 'the same footer, updated');
    assert.deepEqual(rightOf(container), ['30h remaining', '36h weekly target \u00b7 9h daily target', 'Today\'s target: 9h 00m']);
    updateTargets(container, week, evaluate(week, schedule([6, 6, 0, 6, 6, 0, 0])));
    assert.equal(rightOf(container)[1], '24h weekly target \u00b7 Non-working day');
  });

  // Every declaration that applies to a selector in options.css, alone or in a group (comments aside).
  const rulesFor = (selector) => {
    const css = readFileSync(new URL('../options.css', import.meta.url), 'utf8').replace(/\/\*[^]*?\*\//g, '');
    return [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
      .filter((m) => m[1].split(',').map((x) => x.trim()).includes(selector)).map((m) => m[2]).join('\n');
  };

  it('titles itself as My Work\'s group headings are (Worklog Queue), the status on the right unchanged', () => {
    const font = (rules) => ['font-size', 'font-weight', 'color'].map((property) => rules.match(new RegExp(`\\n\\s*${property}: ([^;]+);`))?.[1]);
    assert.deepEqual(font(rulesFor('.week-progress-title')), font(rulesFor('.working-issues-group-toggle')));
    assert.deepEqual(font(rulesFor('.week-progress-title')), ['15px', '600', 'var(--text-main)']);
    assert.match(rulesFor('.week-progress-status'), /font-size: 12px;\s*font-weight: 600;\s*color: var\(--schedule-color\);/);
  });

  it('gives each column a main figure over a secondary one, lined up with the other column\'s', () => {
    for (const main of ['.week-progress-logged', '.week-progress-remaining']) {
      assert.match(rulesFor(main), /font-size: 13px;\s*font-weight: 700;\s*color: var\(--text-main\);/, main);
      assert.match(rulesFor(main), /line-height: 18px;/, main);
    }
    assert.match(rulesFor('.week-progress-difference'), /font-weight: 600;\s*color: var\(--schedule-color\);/);
    assert.match(rulesFor('.week-progress-targets'), /font-size: 11px;/);
    assert.doesNotMatch(rulesFor('.week-progress-targets'), /color|display|block/, 'the footer\'s own gray');
    for (const secondary of ['.week-progress-difference', '.week-progress-targets']) {
      assert.match(rulesFor(secondary), /line-height: 16px;/, secondary);
    }
    assert.match(rulesFor('.week-progress-details'), /font-size: 12px;\s*color: var\(--text-subtle\);/);
  });

  it('keeps the footer within the container: the right column goes under the left, whole and on the right, when there\'s no room', () => {
    assert.match(rulesFor('.week-progress-details'), /display: flex;[^]*flex-wrap: wrap;[^]*justify-content: space-between;/);
    assert.match(rulesFor('.week-progress-details'), /overflow: hidden;/);
    for (const column of ['.week-progress-summary', '.week-progress-target']) {
      assert.match(rulesFor(column), /display: flex;\s*flex-direction: column;/, column);
    }
    assert.match(rulesFor('.week-progress-target'), /align-items: flex-end;\s*margin-left: auto;\s*text-align: right;/);
    for (const part of ['.week-progress-logged', '.week-progress-difference', '.week-progress-remaining', '.week-progress-targets']) {
      assert.match(rulesFor(part), /white-space: nowrap;/, part);
    }
  });

  it('has a container of its own, like the Active timer\'s and always neutral', () => {
    const css = readFileSync(new URL('../options.css', import.meta.url), 'utf8');
    const block = (selector) => css.match(new RegExp(`\\n${selector.replace(/\./g, '\\.')} \\{([^}]*)\\}`))[1];
    const progress = block('.week-progress');
    const timer = block('.active-timer');
    for (const property of ['padding', 'border-radius']) {
      const value = (rules) => rules.match(new RegExp(`\\n\\s*${property}: ([^;]+);`))[1];
      assert.equal(value(progress), value(timer), property);
    }
    assert.match(progress, /border: 1px solid var\(--border-color\);/);
    assert.doesNotMatch(progress, /background|margin/, 'no fill, and spaced by its view as the timer is');
  });

  it('has no schedule for a week still to come, and no share without a target', () => {
    const future = weekWith(NEXT_MONDAY, [0, 0, 0, 0, 0, 0, 0]);
    const shownFuture = progressOf(render(future, evaluate(future, defaultWorkingHours())));
    assert.deepEqual(shownFuture.state, ['schedule-upcoming']);
    assert.equal(shownFuture.status, 'Upcoming week');
    assert.equal(shownFuture.target, '40h weekly target | 40h remaining');
    assert.equal(shownFuture.difference, null);
    assert.ok(shownFuture.progress.querySelector('.week-progress-difference').classList.contains('hidden'));

    const none = weekWith(PAST_MONDAY, [2, 0, 0, 0, 0, 0, 0]);
    const shownNone = progressOf(render(none, evaluate(none, schedule([0, 0, 0, 0, 0, 0, 0]))));
    assert.deepEqual(shownNone.state, ['schedule-none']);
    assert.equal(shownNone.status, 'No target this week');
    assert.equal(shownNone.logged, '2h 00m logged');
    assert.equal(shownNone.target, '');
    assert.equal(shownNone.fill, 'width: 0.0%');
    assert.equal(shownNone.difference, null);
    assert.doesNotMatch(shownNone.progress.textContent, /NaN|Infinity|null|undefined/);
  });

  it('is hidden without targets (Working Hours & Targets off), and follows them in place', () => {
    const week = weekWith(THIS_MONDAY, [8, 8, 0, 0, 0, 0, 0]);
    const container = render(week, null);
    const progress = container.querySelector('.week-progress');
    assert.ok(progress.classList.contains('hidden'));

    // Turned on, a schedule changed, a worklog logged: updated in place, the same element.
    updateTargets(container, week, evaluate(week, defaultWorkingHours()));
    assert.ok(container.querySelector('.week-progress') === progress);
    assert.deepEqual(progressOf(container).state, ['schedule-on']);
    updateTargets(container, week, evaluate(week, schedule([10, 8, 4, 0, 0, 0, 0])));
    assert.deepEqual(progressOf(container).state, ['schedule-behind']);
    assert.equal(progressOf(container).target, '22h weekly target \u00b7 4h daily target | 6h remaining');
    const logged = weekWith(THIS_MONDAY, [10, 8, 9, 0, 0, 0, 0]);
    updateTargets(container, logged, evaluate(logged, schedule([10, 8, 4, 0, 0, 0, 0])));
    assert.equal(progressOf(container).status, 'Extra time', '5 hours past today\'s target');

    updateTargets(container, week, null);
    assert.ok(progress.classList.contains('hidden'));
    assert.deepEqual(progressOf(container).state, []);
  });

  it('ends at the new week\'s width when the week is drawn again', () => {
    const container = h('div', {});
    const draw = (week) => renderWeek(container, week, { selectedDateKey: week.weekDays[0].dateKey, onSelectDay: () => {}, targets: evaluate(week, defaultWorkingHours()) });
    draw(weekWith(PAST_MONDAY, [8, 0, 0, 0, 0, 0, 0]));
    assert.equal(progressOf(container).fill, 'width: 20.0%');
    draw(weekWith(PAST_MONDAY, [8, 8, 0, 0, 0, 0, 0]));
    assert.equal(progressOf(container).fill, 'width: 40.0%');
  });

  it('takes its colors from the status colors, behind as below target and extra time as overtime', () => {
    const css = readFileSync(new URL('../options.css', import.meta.url), 'utf8');
    for (const [state, color] of [['behind', 'status-below'], ['on', 'status-met'], ['ahead', 'status-overtime']]) {
      assert.match(css, new RegExp(`\\n\\.schedule-${state} \\{\\s*--schedule-color: var\\(--${color}\\);`));
    }
    for (const part of ['status', 'fill', 'difference']) {
      const rule = rulesFor(`.week-progress-${part}`);
      assert.match(rule, /var\(--schedule-color\)/, part);
    }
    const rules = css.slice(css.indexOf('.week-progress {'), css.indexOf('@media', css.indexOf('.week-progress {')));
    assert.doesNotMatch(rules, /#[0-9a-f]{3,6}\b|--palette-/i, 'no colors of its own');
    assert.match(rules, /\.week-progress-track,\s*\.week-overview-track \{[^}]*height: 8px;/);
  });
});

describe('Working Hours & Targets - Weekly Summary overview', () => {
  let restoreDocument;
  before(() => { restoreDocument = installFakeDocument(); });
  after(() => restoreDocument());

  const FOUR_DAY_FIVE = schedule([6.4, 6.4, 6.4, 6.4, 6.4, 0, 0]);
  const TUESDAY = '2026-11-24';
  const NEXT_MONDAY = new Date(2026, 10, 30);
  const hm = (h, m = 0) => h + m / 60;
  const render = (week, evaluation) => {
    const container = h('div', {});
    renderWeek(container, week, { selectedDateKey: week.weekDays[0].dateKey, onSelectDay: () => {}, view: 'weekly', targets: evaluation });
    return container;
  };
  const overviewOf = (container) => {
    const overview = container.querySelector('#weeklySummaryView').querySelector('.week-overview');
    const part = (name) => overview.querySelector(`.week-overview-${name}`);
    const shown = (name) => !part(name).classList.contains('hidden');
    return {
      overview,
      part,
      shown,
      state: overview.className.split(/\s+/).filter((c) => c.startsWith('schedule-') || c === 'has-schedule'),
      logged: part('logged-value').textContent,
      loggedClass: part('logged-value').className,
      target: shown('target') ? part('target-value').textContent : null,
      remaining: shown('remaining-time') ? part('remaining-time-value').textContent : null,
      schedule: shown('schedule') ? [shown('difference') ? part('difference').textContent : null, part('standing').textContent] : null,
      expected: part('schedule-value').title,
      progress: shown('progress') ? [part('percent').textContent, part('remaining').textContent, part('fill').getAttribute('style')] : null,
      counts: overview.querySelectorAll('.week-overview-count').map((el) => [el.querySelector('dd').textContent, el.querySelector('dt').textContent])
    };
  };

  it('puts the hours first: total, target, and remaining, the schedule, the bar, then the counts', () => {
    const week = weekWith(THIS_MONDAY, [8, hm(6, 40), 0, 0, 0, 0, 0]);
    const container = render(week, evaluate(week, FOUR_DAY_FIVE, { todayKey: TUESDAY }));
    const summary = container.querySelector('.week-summary');
    // The dates above the block; in it, the hours, the bar, and the counts; Daily totals, then
    // Time distribution, after it.
    assert.deepEqual(summary.children.map((el) => el.className.split(' ')[0]),
      ['week-summary-title', 'week-overview', 'week-summary-heading', 'week-daily-totals', 'week-summary-heading', 'day-summary']);
    assert.equal(summary.querySelector('#weekSummaryTitle').textContent, 'Week 48 \u00b7 23\u201329 November 2026');
    assert.equal(summary.getAttribute('aria-labelledby'), 'weekSummaryTitle');
    const shown = overviewOf(container);
    assert.deepEqual(shown.overview.children.map((el) => el.className), ['week-overview-metrics', 'week-overview-progress', 'week-overview-counts']);
    assert.deepEqual(shown.overview.querySelectorAll('.week-overview-metric').map((el) => el.querySelector('dt').textContent), ['Total logged', 'Weekly target', 'Remaining', 'Schedule']);
    // The schedule's label is for assistive technology only: no visible "Schedule" above it.
    assert.deepEqual(shown.overview.querySelectorAll('.week-overview-metric').map((el) => el.querySelector('dt').className), ['stat-label', 'stat-label', 'stat-label', 'sr-only']);
    assert.equal(shown.logged, '14h 40m');
    assert.equal(shown.target, '32h 00m');
    assert.equal(shown.remaining, '17h 20m');
    // A primary metric like the other two: the same value style.
    assert.match(shown.part('remaining-time-value').className, /\bweek-overview-value\b/);
    // Against the targets up to today (12h 48m), never the whole week's 32h.
    assert.deepEqual(shown.schedule, ['+1h 52m', 'Extra time']);
    assert.equal(shown.expected, 'Expected so far: 12h 48m');
    assert.deepEqual(shown.progress, ['46% of target', '17h 20m remaining', 'width: 45.8%']);
    assert.equal(shown.part('track').title, '14h 40m of 32h 00m · 46%');
    assert.deepEqual(shown.counts, [['2', 'worklogs'], ['2', 'Jira issues']]);
    // The total and the schedule in the week's status color (the stylesheet's, from has-schedule).
    assert.deepEqual(shown.state, ['schedule-ahead', 'has-schedule']);
    assert.ok(!/is-time|is-zero/.test(shown.loggedClass));
  });

  it('says how far behind, without a sign, or just On target', () => {
    const behind = weekWith(THIS_MONDAY, [hm(3, 32), 0, 0, 0, 0, 0, 0]);
    const shownBehind = overviewOf(render(behind, evaluate(behind, FOUR_DAY_FIVE, { todayKey: TUESDAY })));
    assert.deepEqual(shownBehind.schedule, ['2h 52m', 'Behind schedule']);
    assert.deepEqual(shownBehind.state, ['schedule-behind', 'has-schedule']);

    const on = weekWith(THIS_MONDAY, [6.4, hm(6, 27), 0, 0, 0, 0, 0]);
    const shownOn = overviewOf(render(on, evaluate(on, FOUR_DAY_FIVE, { todayKey: TUESDAY })));
    assert.deepEqual(shownOn.schedule, [null, 'On target'], '3 minutes over is negligible');
    assert.deepEqual(shownOn.state, ['schedule-on', 'has-schedule']);
  });

  it('follows days off and public holidays, and a past week against all of it, past 100%', () => {
    const holidays = buildHolidayIndicators([{ date: '2026-11-24', name: 'Festa', countryCode: 'IT' }]);
    const current = weekWith(THIS_MONDAY, [8, 0, 8, 0, 0, 0, 0]);
    const shownCurrent = overviewOf(render(current, evaluate(current, schedule([8, 8, 8, 8, 0, 0, 0]), { holidays })));
    assert.equal(shownCurrent.target, '24h 00m', 'Friday off, Tuesday a public holiday');
    assert.deepEqual(shownCurrent.schedule, [null, 'On target'], 'Monday and Wednesday expected by today');

    const past = weekWith(PAST_MONDAY, [8, 8, 8, 8, 8, 0, 0]);
    const shownPast = overviewOf(render(past, evaluate(past, FOUR_DAY_FIVE)));
    assert.deepEqual(shownPast.schedule, ['+8h 00m', 'Extra time']);
    assert.equal(shownPast.expected, 'Expected for the week: 32h 00m');
    assert.deepEqual(shownPast.progress, ['125% of target', '0h 00m remaining', 'width: 100.0%']);
    assert.equal(shownPast.remaining, '0h 00m', 'never negative once passed');
    const reached = weekWith(PAST_MONDAY, [8, 8, 8, 8, 0, 0, 0]);
    assert.equal(overviewOf(render(reached, evaluate(reached, FOUR_DAY_FIVE))).remaining, '0h 00m', 'exactly reached');
  });

  it('has no schedule for a week still to come, and no bar without a target', () => {
    const future = weekWith(NEXT_MONDAY, [0, 0, 0, 0, 0, 0, 0]);
    const shownFuture = overviewOf(render(future, evaluate(future, defaultWorkingHours())));
    assert.deepEqual(shownFuture.state, ['schedule-upcoming']);
    assert.deepEqual(shownFuture.schedule, [null, 'Upcoming week']);
    assert.equal(shownFuture.expected, '');
    assert.deepEqual(shownFuture.progress, ['0% of target', '40h 00m remaining', 'width: 0.0%']);
    assert.equal(shownFuture.remaining, '40h 00m');
    assert.match(shownFuture.loggedClass, /is-zero/);

    const none = weekWith(PAST_MONDAY, [2, 0, 0, 0, 0, 0, 0]);
    const shownNone = overviewOf(render(none, evaluate(none, schedule([0, 0, 0, 0, 0, 0, 0]))));
    assert.equal(shownNone.target, 'No target');
    assert.equal(shownNone.remaining, null, 'nothing to remain without a target');
    assert.equal(shownNone.schedule, null);
    assert.equal(shownNone.progress, null);
    assert.doesNotMatch(shownNone.overview.textContent, /NaN|Infinity|null|undefined/);
  });

  it('shows only the total and the counts without targets, and follows them in place', () => {
    const week = weekWith(THIS_MONDAY, [8, 4, 0, 0, 0, 0, 0]);
    const container = render(week, null);
    const before = overviewOf(container);
    assert.deepEqual([before.target, before.remaining, before.schedule, before.progress], [null, null, null, null]);
    assert.match(before.loggedClass, /is-time/, 'the week total\'s green, as before');
    assert.deepEqual(before.state, []);

    updateTargets(container, week, evaluate(week, defaultWorkingHours()));
    const after = overviewOf(container);
    assert.ok(after.overview === before.overview, 'the same overview');
    assert.equal(after.target, '40h 00m');
    assert.equal(after.remaining, '28h 00m');
    assert.deepEqual(after.schedule, ['4h 00m', 'Behind schedule']);
    assert.doesNotMatch(after.loggedClass, /is-time/);

    updateTargets(container, week, null);
    assert.deepEqual(overviewOf(container).state, []);
    assert.equal(overviewOf(container).target, null);
    assert.equal(overviewOf(container).remaining, null);
    assert.match(overviewOf(container).loggedClass, /is-time/);
  });

  it('colors the daily totals\' bars by each day\'s status, as the weekday cards are, and follows the targets in place', () => {
    const rowsOf = (container) => container.querySelector('#weeklySummaryView').querySelectorAll('.week-daily-row');
    const statusOf = (row) => row.className.split(/\s+/).find((c) => c.startsWith('target-')) ?? null;
    const spokenOf = (row) => row.querySelector('.week-daily-status').textContent;
    const past = weekWith(PAST_MONDAY, [6, 8, 11, 0, 0, 0, 0]);
    const container = render(past, evaluate(past, defaultWorkingHours()));
    assert.deepEqual(rowsOf(container).map(statusOf),
      ['target-below', 'target-met', 'target-overtime', 'target-below', 'target-below', 'target-off', 'target-off']);
    // The same status as the day's card.
    const cards = container.querySelectorAll('.day-card');
    rowsOf(container).forEach((row, index) => assert.equal(statusOf(row), statusOf(cards[index])));
    assert.deepEqual(rowsOf(container).map(spokenOf),
      [', Below target', ', Target reached', ', Overtime', ', Below target', ', Below target', '', '']);
    // The bars' scale is unchanged: the longest day fills its bar.
    assert.equal(rowsOf(container)[2].querySelector('.week-daily-fill').getAttribute('style'), 'width: 100.0%');

    // This week: today in progress and the days ahead upcoming, in the usual color.
    const current = weekWith(THIS_MONDAY, [6, 8, 2, 0, 0, 0, 0]);
    assert.deepEqual(rowsOf(render(current, evaluate(current, defaultWorkingHours()))).map(statusOf),
      ['target-below', 'target-met', 'target-in-progress', 'target-upcoming', 'target-upcoming', 'target-off', 'target-off']);

    // Without targets: no status, and in place when they change.
    const plain = render(past, null);
    assert.ok(rowsOf(plain).every((row) => statusOf(row) === null && spokenOf(row) === ''));
    updateTargets(plain, past, evaluate(past, schedule([4, 4, 4, 4, 4, 0, 0])));
    assert.deepEqual(rowsOf(plain).map(statusOf).slice(0, 3), ['target-overtime', 'target-overtime', 'target-overtime']);
    updateTargets(plain, past, null);
    assert.ok(rowsOf(plain).every((row) => statusOf(row) === null && spokenOf(row) === ''));
  });

  it('colors the daily totals\' bars in the status colors chosen in Settings', () => {
    const css = readFileSync(new URL('../options.css', import.meta.url), 'utf8');
    for (const [status, color] of [['below', '--status-below'], ['met', '--status-met'], ['overtime', '--status-overtime'], ['off', '--text-muted']]) {
      assert.match(css, new RegExp(`\\n\\.week-daily-row\\.target-${status} \\.week-daily-fill \\{\\s*background-color: var\\(${color}\\);`), status);
    }
    // In progress and upcoming keep the bar's usual color.
    assert.doesNotMatch(css, /\.week-daily-row\.target-(in-progress|upcoming)/);
    assert.match(css, /\n\.week-daily-fill \{[^}]*background-color: var\(--primary\);/);
  });

  it('is one lightweight block: a thin border, the inner containers\' radius, no background or shadow', () => {
    const css = readFileSync(new URL('../options.css', import.meta.url), 'utf8');
    const rule = [...css.matchAll(/\n\.week-overview \{([^}]*)\}/g)].map((m) => m[1]).join('\n');
    assert.match(rule, /padding: 16px 18px;/);
    assert.doesNotMatch(rule, /background/);
    assert.match(rule, /border: 1px solid var\(--border-color\);/);
    assert.match(rule, /border-radius: var\(--radius-md\);/);
    assert.doesNotMatch(rule, /shadow/);
    // Only the overview: no card per metric.
    assert.doesNotMatch(css, /\.week-overview-metric \{[^}]*(border|background|shadow)/);
    // The bar's track as everywhere else: no surface of the block's to stand out from.
    assert.doesNotMatch(css, /\.week-overview \.week-overview-track \{/);
  });

  it('takes its colors from the shared schedule colors, as the weekly progress does', () => {
    const css = readFileSync(new URL('../options.css', import.meta.url), 'utf8');
    assert.match(css, /\.week-overview\.has-schedule \.week-overview-logged-value \{\s*color: var\(--schedule-color\);/);
    // Remaining in the secondary grey, after (and as specific as) the totals' own color.
    assert.match(css, /\n\.week-overview-remaining-time-value \{\s*color: var\(--text-subtle\);/);
    assert.ok(css.indexOf('\n.week-overview-remaining-time-value {') > css.indexOf('\n.week-overview-value {'));
    assert.match(css, /\.week-overview-schedule-value \{[^}]*color: var\(--schedule-color\);/);
    assert.match(css, /\.week-progress-fill,\s*\.week-overview-fill \{[^}]*background-color: var\(--schedule-color\);/);
    const rules = css.slice(css.indexOf('.week-overview {\n  display: flex;'), css.indexOf('.week-summary-heading {'));
    assert.ok(rules.length > 1000);
    assert.doesNotMatch(rules, /#[0-9a-f]{3,6}\b|--palette-|--status-/i, 'no colors of its own');
    assert.equal(css.match(/--schedule-color: var\(--status-overtime\);/g).length, 1, 'one mapping for both views');
  });
});

describe('Working Hours & Targets - expected so far, through the week', () => {
  let restoreDocument;
  before(() => { restoreDocument = installFakeDocument(); });
  after(() => restoreDocument());

  // 32 hours as 6h 24m Monday to Friday. The schedule has hours per weekday, not times of day, so
  // a moment in the day is what's logged by then on a given date.
  const FOUR_DAY_FIVE = schedule([6.4, 6.4, 6.4, 6.4, 6.4, 0, 0]);
  const [MON, TUE, WED] = ['2026-11-23', '2026-11-24', '2026-11-25'];
  const hm = (h, m = 0) => h + m / 60;
  const at = (todayKey, logged, hours = FOUR_DAY_FIVE, options = {}) => evaluate(weekWith(THIS_MONDAY, logged), hours, { todayKey, ...options });
  const summary = ({ schedule: { expectedSeconds, differenceSeconds, status } }) =>
    [formatHoursInput(expectedSeconds / 60), Math.round(differenceSeconds / 60), status];

  it('the reported case: Wednesday 08:27, 8h 10m on Monday and 7h 30m on Tuesday, is extra time', () => {
    const evaluation = at(WED, [hm(8, 10), hm(7, 30), 0, 0, 0, 0, 0]);
    assert.deepEqual(summary(evaluation), ['12:48', 2 * 60 + 52, 'ahead'], 'not 19h 12m expected, nor −3h 32m');
    assert.equal(evaluation.percent, 49, 'the bar still measures the whole week\'s 32h');
    const container = h('div', {});
    renderWeek(container, weekWith(THIS_MONDAY, [hm(8, 10), hm(7, 30), 0, 0, 0, 0, 0]), { selectedDateKey: WED, onSelectDay: () => {}, targets: evaluation });
    const progress = container.querySelector('.week-progress');
    assert.equal(progress.querySelector('.week-progress-status').textContent, 'Extra time');
    assert.equal(progress.querySelector('.week-progress-difference').textContent, '+2h 52m extra time');
    assert.equal(progress.querySelector('.week-progress-difference').title, 'Expected so far: 12h 48m');
    assert.equal(progress.querySelector('.week-progress-targets').textContent, '32h weekly target \u00b7 6h 24m daily target');
    assert.equal(progress.querySelector('.week-progress-remaining').textContent, '16h 20m remaining');
  });

  it('1-2. Monday: nothing expected before any work, then as it\'s logged, never a shortfall until it\'s over', () => {
    assert.deepEqual(summary(at(MON, [0, 0, 0, 0, 0, 0, 0])), ['0', 0, 'on'], 'Monday morning');
    assert.deepEqual(summary(at(MON, [3, 0, 0, 0, 0, 0, 0])), ['3', 0, 'on'], 'Monday midway');
    assert.deepEqual(summary(at(MON, [6.4, 0, 0, 0, 0, 0, 0])), ['6:24', 0, 'on'], 'Monday\'s target logged');
    assert.deepEqual(summary(at(MON, [7, 0, 0, 0, 0, 0, 0])), ['6:24', 36, 'ahead'], 'past Monday\'s target: extra time');
    // Without times of day, Monday is in progress until it ends: 3 hours that evening are on target,
    // and the shortfall shows once it's over.
    assert.deepEqual(summary(at(TUE, [3, 0, 0, 0, 0, 0, 0])), ['6:24', -(3 * 60 + 24), 'behind'], 'the next morning');
  });

  it('3-5. Tuesday: Monday in full, Tuesday as it\'s logged', () => {
    assert.deepEqual(summary(at(TUE, [6.4, 0, 0, 0, 0, 0, 0])), ['6:24', 0, 'on'], 'early morning');
    assert.deepEqual(summary(at(TUE, [6.4, 3, 0, 0, 0, 0, 0])), ['9:24', 0, 'on'], 'midway');
    assert.deepEqual(summary(at(TUE, [6.4, 6.4, 0, 0, 0, 0, 0])), ['12:48', 0, 'on'], 'its target logged');
    assert.deepEqual(summary(at(TUE, [6.4, 8, 0, 0, 0, 0, 0])), ['12:48', 96, 'ahead'], 'past its target');
    assert.deepEqual(summary(at(TUE, [5, 2, 0, 0, 0, 0, 0])), ['8:24', -(60 + 24), 'behind'], 'Monday short, whatever Tuesday logs');
  });

  it('uses each day\'s own target, today\'s too', () => {
    const uneven = schedule([9, 7.5, 6, 8, 4.5, 0, 0]);
    assert.deepEqual(summary(at(TUE, [9, 8, 0, 0, 0, 0, 0], uneven)), ['16:30', 30, 'ahead']);
    assert.deepEqual(summary(at(WED, [9, 7.5, 2, 0, 0, 0, 0], uneven)), ['18:30', 0, 'on']);
  });

  it('6. a public holiday expects nothing, today included', () => {
    const holidays = buildHolidayIndicators([{ date: TUE, name: 'Festa', countryCode: 'IT' }]);
    assert.deepEqual(summary(at(WED, [6.4, 0, 2, 0, 0, 0, 0], FOUR_DAY_FIVE, { holidays })), ['8:24', 0, 'on']);
    assert.deepEqual(summary(at(TUE, [6.4, 1, 0, 0, 0, 0, 0], FOUR_DAY_FIVE, { holidays })), ['6:24', 60, 'ahead'], 'time logged on a holiday is extra');
  });

  it('7. days off expect nothing', () => {
    const noMonday = schedule([0, 8, 8, 8, 8, 0, 0]);
    assert.deepEqual(summary(at(TUE, [0, 3, 0, 0, 0, 0, 0], noMonday)), ['3', 0, 'on']);
    assert.deepEqual(summary(at(WED, [0, 8, 0, 0, 0, 0, 0], noMonday)), ['8', 0, 'on']);
    assert.deepEqual(summary(at(TUE, [2, 3, 0, 0, 0, 0, 0], noMonday)), ['3', 120, 'ahead'], 'time logged on a day off is extra');
  });

  it('8-9. a past week against all of it, whatever today is; a future week has no schedule', () => {
    const past = evaluate(weekWith(PAST_MONDAY, [6.4, 6.4, 6.4, 6.4, 3, 0, 0]), FOUR_DAY_FIVE, { todayKey: MON });
    assert.deepEqual(summary(past), ['32', -(3 * 60 + 24), 'behind'], 'Friday was short');
    assert.equal(evaluate(weekWith(new Date(2026, 10, 30), [0, 0, 0, 0, 0, 0, 0]), FOUR_DAY_FIVE, { todayKey: WED }).schedule, null);
  });
});

describe('Working Hours & Targets - Settings section', () => {
  let restoreDocument;
  before(() => { restoreDocument = installFakeDocument(); });
  after(() => restoreDocument());

  function createSection(hours = defaultWorkingHours()) {
    const elements = {
      enabled: h('input', { type: 'checkbox' }),
      controls: h('fieldset', {}),
      summary: h('span', {}),
      days: h('div', {}),
      weekly: h('input', { type: 'text' }),
      threshold: h('input', { type: 'text' }),
      overtimeHours: h('input', { type: 'text' }),
      overtimeMinutes: h('input', { type: 'text' }),
      timeReference: h('span', {}),
      overtimePreview: h('ul', {}),
      legend: h('ul', {}),
      colorsReset: h('button', { type: 'button' }),
      error: h('div', { class: 'field-error' })
    };
    const changes = [];
    const section = createWorkingHoursSettings(elements, { onChange: (hours) => changes.push(hours) });
    section.fill(hours);
    const toggles = elements.days.querySelectorAll('.working-hours-day-toggle');
    const inputs = elements.days.querySelectorAll('.working-hours-day-input');
    const type = (input, value) => {
      input.value = value;
      input.dispatchEvent({ type: 'input' });
      input.dispatchEvent({ type: 'change' });
    };
    return { ...elements, section, changes, toggles, inputs, type };
  }

  it('shows the saved schedule: each weekday, on or off, with its hours, and the weekly total', () => {
    const { toggles, inputs, weekly, threshold } = createSection();
    assert.deepEqual(toggles.map((t) => [t.textContent, t.getAttribute('aria-pressed')]),
      [['Mon', 'true'], ['Tue', 'true'], ['Wed', 'true'], ['Thu', 'true'], ['Fri', 'true'], ['Sat', 'false'], ['Sun', 'false']]);
    assert.deepEqual(inputs.map((i) => [i.value, i.disabled]), [['8', false], ['8', false], ['8', false], ['8', false], ['8', false], ['', true], ['', true]]);
    assert.equal(inputs[0].getAttribute('aria-label'), 'Monday target, in hours');
    assert.equal(weekly.value, '40');
    assert.equal(threshold.value, '30');
  });

  it('saves a day\'s new hours, and the weekly total follows as they\'re typed', () => {
    const { inputs, weekly, changes, type } = createSection();
    inputs[4].value = '4';
    inputs[4].dispatchEvent({ type: 'input' });
    assert.equal(weekly.value, '36', 'updated while typing');
    assert.equal(changes.length, 0);
    type(inputs[4], '4h 30m');
    assert.equal(changes.at(-1).days[4].minutes, 270);
    assert.equal(weekly.value, '36:30');
    assert.equal(inputs[4].value, '4:30');
  });

  it('turns a day on with the first working day\'s hours, and off keeping its hours', () => {
    const { toggles, inputs, weekly, changes, type } = createSection();
    type(inputs[0], '6');
    toggles[5].click();
    assert.deepEqual(changes.at(-1).days[5], { enabled: true, minutes: 360 });
    assert.equal(weekly.value, '44');
    toggles[0].click();
    assert.deepEqual(changes.at(-1).days[0], { enabled: false, minutes: 360 });
    assert.equal(inputs[0].disabled, true);
    // 0 turns a day off too.
    type(inputs[1], '0');
    assert.deepEqual(changes.at(-1).days[1], { enabled: false, minutes: 480 });
  });

  it('recalculates the weekly total at once when a day is turned off or on', () => {
    const { toggles, inputs, weekly, summary, changes, type } = createSection();
    type(inputs[4], '6:24');
    assert.equal(weekly.value, '38:24');

    // Uneven: Friday off just goes, keeping its hours.
    toggles[4].click();
    assert.equal(weekly.value, '32', 'Friday off');
    assert.deepEqual(changes.at(-1).days[4], { enabled: false, minutes: 384 }, 'its hours kept');
    assert.equal(summary.textContent, '32h/week');

    // Monday to Thursday are even now: Friday back shares the 32 hours with them.
    toggles[4].click();
    assert.deepEqual(inputs.map((i) => i.value), ['6:24', '6:24', '6:24', '6:24', '6:24', '', '']);
    assert.equal(weekly.value, '32');
    assert.equal(summary.textContent, '32h/week');

    // Several days off, then one back: always the same 32 hours over the days on.
    toggles[0].click();
    assert.deepEqual(inputs.map((i) => i.value), ['', '8', '8', '8', '8', '', '']);
    toggles[2].click();
    assert.deepEqual(inputs.map((i) => i.value), ['', '10:40', '', '10:40', '10:40', '', '']);
    toggles[0].click();
    assert.deepEqual(inputs.map((i) => i.value), ['8', '8', '', '8', '8', '', '']);
    assert.equal(weekly.value, '32');
    assert.equal(weeklyMinutes(changes.at(-1)), 32 * 60, 'what\'s saved is what\'s shown');
  });

  it('spreads the total over every day on when one is turned on, whatever hours it last had', () => {
    // Monday to Thursday 8 hours, Friday off remembering 10 hours.
    const saved = { ...defaultWorkingHours(), days: [...defaultWorkingHours().days.slice(0, 4), { enabled: false, minutes: 600 }, ...defaultWorkingHours().days.slice(5)] };
    const { toggles, inputs, weekly, changes } = createSection(saved);
    assert.equal(weekly.value, '32');
    toggles[4].click();
    assert.deepEqual(inputs.map((i) => i.value), ['6:24', '6:24', '6:24', '6:24', '6:24', '', '']);
    assert.equal(weekly.value, '32');
    assert.equal(weeklyMinutes(changes.at(-1)), 32 * 60);
  });

  it('adds a day with its own hours when the days on are uneven', () => {
    const saved = { ...defaultWorkingHours(), days: [{ enabled: true, minutes: 540 }, { enabled: true, minutes: 420 }, ...defaultWorkingHours().days.slice(2, 4), { enabled: false, minutes: 300 }, ...defaultWorkingHours().days.slice(5)] };
    const { toggles, inputs, weekly } = createSection(saved);
    assert.equal(weekly.value, '32');
    toggles[4].click();
    assert.deepEqual(inputs.map((i) => i.value), ['9', '7', '8', '8', '5', '', '']);
    assert.equal(weekly.value, '37');
  });

  it('keeps an even schedule\'s weekly total when a day is turned off or on, spreading it again', () => {
    const { toggles, inputs, weekly, summary, changes, type } = createSection();
    type(weekly, '32');
    assert.deepEqual(inputs.map((i) => i.value), ['6:24', '6:24', '6:24', '6:24', '6:24', '', '']);

    toggles[4].click();
    assert.deepEqual(inputs.map((i) => i.value), ['8', '8', '8', '8', '', '', ''], 'Friday off');
    assert.equal(weekly.value, '32');
    assert.equal(summary.textContent, '32h/week');
    assert.equal(weeklyMinutes(changes.at(-1)), 32 * 60, 'saved as shown');

    toggles[4].click();
    assert.deepEqual(inputs.map((i) => i.value), ['6:24', '6:24', '6:24', '6:24', '6:24', '', ''], 'Friday back');
    assert.equal(weekly.value, '32');

    toggles[5].click();
    assert.deepEqual(inputs.map((i) => i.value), ['5:20', '5:20', '5:20', '5:20', '5:20', '5:20', ''], 'Saturday on');
    toggles[0].click();
    toggles[1].click();
    assert.deepEqual(inputs.map((i) => i.value), ['', '', '8', '8', '8', '8', ''], 'Monday and Tuesday off');
    assert.equal(weekly.value, '32');
  });

  it('keeps the minute a spread leaves over in the total, and the total itself where a spread can\'t', () => {
    const { toggles, inputs, weekly, type } = createSection();
    type(weekly, '20:01');
    assert.deepEqual(inputs.map((i) => i.value).slice(0, 5), ['4:01', '4', '4', '4', '4']);
    toggles[4].click();
    assert.equal(weekly.value, '20:01', 'still even (to the minute): spread again');
    assert.deepEqual(inputs.map((i) => i.value).slice(0, 4), ['5:01', '5', '5', '5']);

  });

  it('lets the total follow the days when a day would need more than 24 hours, or none is left', () => {
    // A day can't take more than 24 hours: then the day turned off just goes, and the total follows.
    const { toggles, inputs, weekly, type } = createSection();
    type(weekly, '40');
    toggles[0].click();
    toggles[1].click();
    toggles[2].click();
    assert.deepEqual(inputs.map((i) => i.value).slice(0, 5), ['', '', '', '20', '20'], '40 hours over Thursday and Friday');
    toggles[3].click();
    assert.deepEqual(inputs.map((i) => i.value).slice(0, 5), ['', '', '', '', '20'], '40 hours can\'t fit on Friday alone');
    assert.equal(weekly.value, '20');
    toggles[4].click();
    assert.equal(weekly.value, '0', 'no working day left');
    toggles[4].click();
    assert.equal(weekly.value, '20', 'Friday back with its hours: nothing to spread');
  });

  it('keeps the weekly total in step with the days even while its own field has focus', () => {
    // Enter in the weekly total keeps focus there; on macOS, Firefox and Safari don't move focus to a
    // button that's clicked. The days must still recalculate it.
    const { toggles, inputs, weekly, changes, type } = createSection();
    weekly.focus();
    type(weekly, '20');
    assert.equal(weekly.value, '20');
    assert.ok(document.activeElement === weekly, 'still focused');

    toggles[4].click();
    assert.equal(weekly.value, '20', 'Friday off: the even 20 hours spread over Monday to Thursday');
    assert.deepEqual(inputs.map((i) => i.value), ['5', '5', '5', '5', '', '', '']);
    toggles[4].click();
    assert.equal(weekly.value, '20', 'Friday back');
    assert.deepEqual(inputs.map((i) => i.value), ['4', '4', '4', '4', '4', '', '']);
    type(inputs[0], '6');
    assert.equal(weekly.value, '22', 'Monday 4 to 6');
    weekly.focus();
    inputs[1].value = '2';
    inputs[1].dispatchEvent({ type: 'input' });
    assert.equal(weekly.value, '20', 'follows the days as they\'re typed: Tuesday 4 to 2');
    inputs[1].dispatchEvent({ type: 'change' });
    assert.equal(weekly.value, '20');
    assert.equal(weeklyMinutes(changes.at(-1)), 20 * 60);
  });

  it('switches between full-time and part-time schedules, the days and total always agreeing', () => {
    const { toggles, inputs, weekly, changes, type } = createSection();
    type(weekly, '20');
    assert.deepEqual(inputs.map((i) => i.value), ['4', '4', '4', '4', '4', '', '']);
    toggles[4].click();
    assert.equal(weekly.value, '20');
    type(weekly, '40');
    assert.deepEqual(inputs.map((i) => i.value), ['10', '10', '10', '10', '', '', ''], 'spread over the four working days');
    toggles[4].click();
    assert.deepEqual(inputs.map((i) => i.value), ['8', '8', '8', '8', '8', '', ''], 'Friday back: 40 hours over five days');
    assert.equal(weekly.value, '40');
    assert.equal(weeklyMinutes(changes.at(-1)), 40 * 60);
  });

  it('spreads a weekly total over the working days', () => {
    const { weekly, inputs, changes, type } = createSection();
    type(weekly, '20');
    assert.deepEqual(changes.at(-1).days.map((d) => (d.enabled ? d.minutes : 0)), [240, 240, 240, 240, 240, 0, 0]);
    assert.deepEqual(inputs.map((i) => i.value), ['4', '4', '4', '4', '4', '', '']);
    type(weekly, '37.5');
    assert.deepEqual(inputs.map((i) => i.value).slice(0, 5), ['7:30', '7:30', '7:30', '7:30', '7:30']);
  });

  it('refuses what isn\'t valid, saving nothing, until it\'s corrected', () => {
    const { inputs, weekly, threshold, error, changes, type } = createSection();
    type(inputs[0], 'lots');
    assert.equal(error.textContent, DAY_HOURS_MESSAGE);
    assert.ok(inputs[0].classList.contains('is-invalid'));
    type(inputs[0], '25');
    assert.equal(error.textContent, DAY_HOURS_MESSAGE);
    type(weekly, '200');
    assert.equal(error.textContent, WEEKLY_HOURS_MESSAGE);
    for (const invalid of ['0', '250', '33.555', 'lots', '-5']) {
      type(threshold, invalid);
      assert.equal(error.textContent, THRESHOLD_MESSAGE, invalid);
    }
    assert.equal(changes.length, 0);
    type(threshold, '50');
    assert.equal(changes.at(-1).overtimePercent, 50);
    assert.equal(error.textContent, '');
    assert.ok(!threshold.classList.contains('is-invalid'));
  });

  it('previews the colors compactly: each status\'s color and name only, whatever the threshold', () => {
    const { legend, threshold, changes, type } = createSection();
    const text = () => legend.querySelectorAll('.working-hours-legend-preview').map((preview) => preview.textContent);
    assert.deepEqual(text(), ['Below target', 'Target reached', 'Overtime']);
    assert.deepEqual(legend.querySelectorAll('.working-hours-legend-preview')[0].children.map((el) => el.className),
      ['working-hours-legend-swatch', 'working-hours-legend-label']);
    assert.equal(legend.querySelectorAll('.working-hours-legend-detail').length, 0);
    assert.deepEqual(legend.querySelectorAll('li').map((li) => li.className.split(' ')[1]), ['target-below', 'target-met', 'target-overtime']);
    // The threshold works as before, and the preview doesn't change with it.
    type(threshold, '50');
    assert.equal(changes.at(-1).overtimePercent, 50);
    assert.deepEqual(text(), ['Below target', 'Target reached', 'Overtime']);
  });

  it('has no public holidays choice of its own, and keeps the saved one through every change', () => {
    // The primary holiday country is chosen in Public Holidays' Countries list.
    const { section, inputs, threshold, changes, type } = createSection(normalizeWorkingHours({ ...defaultWorkingHours(), holidayDaysOff: 'PT' }));
    assert.equal(section.setPublicHolidays, undefined);
    type(inputs[0], '6');
    type(threshold, '45');
    assert.ok(changes.length > 0 && changes.every((hours) => hours.holidayDaysOff === 'PT'));
    for (const choice of ['all', 'none', 'IT']) {
      section.fill(normalizeWorkingHours({ ...defaultWorkingHours(), holidayDaysOff: choice }));
      type(inputs[1], '7');
      assert.equal(changes.at(-1).holidayDaysOff, choice, choice);
    }
  });

  it('says the weekly target in the header summary, following the schedule as it changes', () => {
    const { summary, inputs, weekly, type } = createSection();
    assert.equal(summary.textContent, '40h/week');
    type(inputs[4], '0');
    assert.equal(summary.textContent, '32h/week');
    type(weekly, '37.5');
    assert.equal(summary.textContent, '37h 30m/week');
    // Typed but not left yet: the summary waits for the change.
    inputs[0].value = '1';
    inputs[0].dispatchEvent({ type: 'input' });
    assert.equal(summary.textContent, '37h 30m/week');
  });

  it('turns the feature off and on, keeping the schedule, and disables the settings while it\'s off', () => {
    const { section, enabled, controls, summary, inputs, threshold, changes, type } = createSection();
    assert.equal(enabled.checked, true);
    assert.equal(controls.disabled, false);
    type(inputs[0], '6');
    type(threshold, '45');

    enabled.checked = false;
    enabled.dispatchEvent({ type: 'change' });
    assert.equal(changes.at(-1).enabled, false);
    assert.deepEqual(changes.at(-1).days[0], { enabled: true, minutes: 360 }, 'the schedule is kept');
    assert.equal(changes.at(-1).overtimePercent, 45);
    assert.equal(controls.disabled, true);
    assert.equal(summary.textContent, 'Disabled');
    assert.ok(summary.classList.contains('is-disabled'));
    assert.equal(inputs[0].value, '6', 'still shown');

    enabled.checked = true;
    enabled.dispatchEvent({ type: 'change' });
    assert.equal(changes.at(-1).enabled, true);
    assert.deepEqual(changes.at(-1).days, changes.at(-2).days);
    assert.equal(controls.disabled, false);
    assert.equal(summary.textContent, '38h/week', 'the weekly target again');
    assert.ok(!summary.classList.contains('is-disabled'));

    // Saved as off (in another tab, or before): shown off.
    section.fill({ ...defaultWorkingHours(), enabled: false });
    assert.equal(enabled.checked, false);
    assert.equal(controls.disabled, true);
    assert.equal(summary.textContent, 'Disabled');
    section.fill({ ...defaultWorkingHours(), enabled: true });
    assert.equal(summary.textContent, '40h/week');
    assert.ok(!summary.classList.contains('is-disabled'));
  });

  it('shows saved values again, discarding anything typed that wasn\'t valid', () => {
    const { section, inputs, error, type } = createSection();
    type(inputs[0], 'lots');
    section.fill(spreadWeeklyMinutes(defaultWorkingHours(), 20 * 60));
    assert.equal(inputs[0].value, '4');
    assert.equal(error.textContent, '');
    assert.ok(!inputs[0].classList.contains('is-invalid'));
  });
});

describe('Working Hours & Targets - stylesheet and page', () => {
  const css = readFileSync(new URL('../options.css', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../options.html', import.meta.url), 'utf8');

  it('defines every status color for both themes, the statuses amber, blue, and green by default', () => {
    const block = (selector) => css.slice(css.indexOf(`${selector} {`), css.indexOf('}', css.indexOf(`${selector} {`)));
    const dark = block(':root');
    const light = block('[data-theme="light"]');
    const hex = (theme, id) => theme.match(new RegExp(`--palette-${id}: (#[0-9a-f]{6});`))?.[1];
    for (const { id } of STATUS_COLORS) {
      assert.ok(hex(dark, id) && hex(light, id), id);
      assert.notEqual(hex(dark, id), hex(light, id), `${id} is stepped for each theme`);
    }
    assert.equal(hex(dark, 'purple'), '#a371f7');
    assert.equal(hex(light, 'purple'), '#8250df');
    assert.match(dark, /--status-below: var\(--palette-amber\);\s*--status-met: var\(--palette-blue\);\s*--status-overtime: var\(--palette-green\);/);

    // Readable: at least 4.5:1 on the cards (3:1 for the light theme's green, the existing --success, and its vivid orange).
    const luminance = (color) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255)
        .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a, b) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    for (const { id } of STATUS_COLORS) {
      assert.ok(contrast(hex(dark, id), '#161b22') >= 4.5, `${id} on the dark cards`);
      assert.ok(contrast(hex(light, id), '#ffffff') >= (['green', 'orange'].includes(id) ? 3 : 4.5), `${id} on the light cards`);
    }
  });

  it('colors only the duration and bar by target, in the status colors', () => {
    for (const [status, color] of [['below', 'status-below'], ['met', 'status-met'], ['overtime', 'status-overtime']]) {
      assert.match(css, new RegExp(`\\.day-card\\.has-time\\.target-${status} \\.day-duration \\{\\s*color: var\\(--${color}\\);`));
      assert.match(css, new RegExp(`\\.day-card\\.target-${status} \\.day-indicator-fill \\{\\s*background-color: var\\(--${color}\\);`));
    }
    // After the selected card's rules, so they win there too; the selected border and background stay.
    assert.ok(css.indexOf('.day-card.target-below .day-indicator-fill') > css.indexOf('.day-card.is-selected .day-indicator-fill'));
    assert.doesNotMatch(css, /\.target-[\w-]+[^{]*\{[^}]*(border|box-shadow|padding|width|height)/);
    // The selected day's totals, the legend, and a finished week's shortfall too.
    for (const status of ['below', 'met', 'overtime']) {
      assert.match(css, new RegExp(`\\.stat-value\\.target-${status},\\s*\\.day-panel-total\\.has-time\\.target-${status} \\{\\s*color: var\\(--status-${status}\\);`));
      assert.match(css, new RegExp(`\\.working-hours-legend-item\\.target-${status} \\.working-hours-legend-swatch \\{\\s*background-color: var\\(--status-${status}\\);`));
    }
    assert.doesNotMatch(css, /var\(--overtime\)/);
  });

  it('has the section in Settings, after Public Holidays, with only Time Off after it in the form', () => {
    assert.ok(html.indexOf('id="publicHolidaysSection"') < html.indexOf('id="workingHoursSection"'));
    assert.ok(html.indexOf('id="workingHoursSection"') < html.indexOf('id="timeOffSection"'));
    assert.ok(html.indexOf('id="timeOffSection"') < html.indexOf('</form>'));
    assert.doesNotMatch(html.slice(html.indexOf('id="workingHoursSection"'), html.indexOf('<section id="timeOffSection"')), /<section /, 'nothing else after it');
    for (const id of ['workingHoursDays', 'workingHoursWeekly', 'workingHoursThreshold', 'workingHoursLegend', 'workingHoursError']) {
      assert.match(html, new RegExp(`id="${id}"`));
    }
    // Named for what it does, never for a color (the overtime color can be any).
    assert.match(html, /<span id="workingHoursOvertimeLabel" class="working-hours-subtitle">Overtime threshold<\/span>/);
    assert.match(html, /<p id="workingHoursOvertimeDescription" class="field-hint working-hours-overtime-description">\s*Consider overtime when a day exceeds its target by:\s*<\/p>/);
    assert.match(html, /aria-labelledby="workingHoursOvertimeLabel"\s+aria-describedby="workingHoursOvertimeDescription"/);
    assert.match(html, /<div id="workingHoursWeeklyHint" class="field-hint working-hours-hint">\s*Weekly hours are distributed evenly across your working days\.\s*<\/div>/);
    // When overtime starts: one compact line for each daily target, no table.
    assert.match(html, /<ul id="workingHoursOvertimePreview" class="working-hours-overtime-summary"><\/ul>/);
    assert.doesNotMatch(html, /Overtime starts above|<table id="workingHoursOvertimePreview"/);
    // One subtle line between the weekly total and the overtime threshold, and none before Status Colors.
    const css = readFileSync(new URL('../options.css', import.meta.url), 'utf8');
    const rule = (selector) => css.match(new RegExp(`\\n${selector.replace(/\./g, '\\.')} \\{([^}]*)\\}`))?.[1] ?? '';
    assert.match(rule('.working-hours-overtime'), /margin-top: 12px;\s*padding-top: 12px;\s*border-top: 1px solid var\(--border-subtle\);/);
    assert.doesNotMatch(rule('.working-hours-colors-header') + rule('.working-hours-overtime-summary'), /border/);
    // Two linked fields, both always shown: no mode list.
    assert.doesNotMatch(html, /workingHoursOvertimeMode|Additional time<\/option>/);
    assert.match(html, /<span class="working-hours-amount-label">Percentage<\/span>/);
    assert.match(html, /<span id="workingHoursTimeLabel">Additional time<\/span>/);
    for (const id of ['workingHoursThreshold', 'workingHoursOvertimeHours', 'workingHoursOvertimeMinutes', 'workingHoursTimeReference', 'workingHoursOvertimePreview']) {
      assert.match(html, new RegExp(`id="${id}"`));
    }
    const section = html.slice(html.indexOf('id="workingHoursSection"'), html.indexOf('</section>', html.indexOf('id="workingHoursSection"')));
    assert.doesNotMatch(section, /Show purple|up to \d+% over|when the target is/);
  });
});

describe('Working Hours & Targets - collapsible section', () => {
  let restoreDocument;
  before(() => { restoreDocument = installFakeDocument(); });
  after(() => restoreDocument());

  const html = readFileSync(new URL('../options.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../options.css', import.meta.url), 'utf8');
  const markup = html.slice(html.indexOf('<section id="workingHoursSection"'), html.indexOf('</section>', html.indexOf('<section id="workingHoursSection"')));

  function parts() {
    const section = h('section', {});
    const toggle = h('button', { type: 'button' });
    const body = h('div', {});
    section.append(toggle, body);
    return { section, toggle, body };
  }

  it('is drawn like Jira Connection: its header, a clock icon, the title, the summary, and the chevron, all in one button', () => {
    assert.match(markup, /class="connection-section working-hours-section is-collapsed"/);
    assert.match(markup, /<h3 class="connection-heading">\s*<button type="button" id="workingHoursToggle" class="connection-toggle" aria-expanded="false"\s+aria-controls="workingHoursBody">/);
    const button = markup.slice(markup.indexOf('<button'), markup.indexOf('</button>'));
    const order = ['class="connection-icon"', '<circle cx="12" cy="12" r="10" />', 'class="connection-title">Working Hours &amp; Targets', 'id="workingHoursSummary"', 'class="connection-chevron"']
      .map((marker) => button.indexOf(marker));
    assert.ok(order.every((index, i) => index >= 0 && (i === 0 || index > order[i - 1])), 'icon, title, summary, chevron');
    assert.match(markup, /<div id="workingHoursBody" class="connection-body hidden">/);
  });

  it('has the Enable switch first in the collapsible body, outside the fieldset that disables the settings', () => {
    const switchAt = markup.indexOf('id="workingHoursEnabled"');
    const bodyAt = markup.indexOf('id="workingHoursBody"');
    const fieldsetAt = markup.indexOf('<fieldset id="workingHoursControls"');
    assert.ok(bodyAt > markup.indexOf('</h3>'), 'nothing between the header and the body');
    assert.ok(bodyAt < switchAt && switchAt < fieldsetAt, 'hidden with the body while collapsed, and never disabled itself');
    assert.equal(markup.slice(bodyAt, fieldsetAt).split('<input').length, 2, 'the first control');
    assert.match(markup, /Enable Working Hours &amp; Targets/);
    const body = markup.slice(bodyAt);
    assert.match(body, /<fieldset id="workingHoursControls" class="working-hours-group">/);
    for (const id of ['workingHoursDays', 'workingHoursWeekly', 'workingHoursThreshold', 'workingHoursLegend', 'workingHoursError']) {
      assert.ok(body.includes(`id="${id}"`), id);
    }
  });

  it('shows the summary only while collapsed, never squeezing the title or chevron', () => {
    assert.match(css, /\.settings-section-summary \{\s*display: none;\s*flex-shrink: 0;/);
    assert.match(css, /\.connection-section\.is-collapsed \.settings-section-summary \{\s*display: inline;/);
    assert.match(css, /\.working-hours-group:disabled \{\s*opacity: 0\.6;/);
  });

  it('expands and collapses on its own, independently of Jira Connection', () => {
    const hours = parts();
    const connection = parts();
    const workingHours = createCollapsibleSection(hours, { expanded: false });
    const jira = createConnectionSection({ ...connection, title: h('span', {}), setupHint: h('span', {}) });
    assert.equal(workingHours.isExpanded(), false);
    assert.ok(hours.section.classList.contains('is-collapsed') && hours.body.classList.contains('hidden'));
    assert.equal(jira.isExpanded(), true);

    hours.toggle.click();
    assert.equal(workingHours.isExpanded(), true);
    assert.equal(hours.toggle.getAttribute('aria-expanded'), 'true');
    assert.ok(!hours.section.classList.contains('is-collapsed') && !hours.body.classList.contains('hidden'));
    assert.equal(jira.isExpanded(), true, 'Jira Connection unchanged');

    connection.toggle.click();
    assert.equal(jira.isExpanded(), false);
    assert.equal(workingHours.isExpanded(), true, 'Working Hours unchanged');
    hours.toggle.click();
    assert.equal(workingHours.isExpanded(), false);
    assert.equal(jira.isExpanded(), false);
  });
});

describe('Working Hours & Targets - status colors', () => {
  let restoreDocument;
  before(() => { restoreDocument = installFakeDocument(); });
  after(() => restoreDocument());

  function createSection(hours = defaultWorkingHours()) {
    const elements = {
      enabled: h('input', { type: 'checkbox' }),
      controls: h('fieldset', {}),
      summary: h('span', {}),
      days: h('div', {}),
      weekly: h('input', { type: 'text' }),
      threshold: h('input', { type: 'text' }),
      overtimeHours: h('input', { type: 'text' }),
      overtimeMinutes: h('input', { type: 'text' }),
      timeReference: h('span', {}),
      overtimePreview: h('ul', {}),
      legend: h('ul', {}),
      colorsReset: h('button', { type: 'button' }),
      error: h('div', { class: 'field-error' })
    };
    const changes = [];
    const section = createWorkingHoursSettings(elements, { onChange: (next) => changes.push(next) });
    section.fill(hours);
    const radios = (status) => elements.legend.querySelectorAll(`.status-color-input[data-status="${status}"]`);
    const checked = (status) => radios(status).find((input) => input.checked)?.value;
    const choose = (status, color) => {
      const input = radios(status).find((radio) => radio.value === color);
      input.checked = true;
      input.dispatchEvent({ type: 'change' });
    };
    return { ...elements, section, changes, radios, checked, choose };
  }

  it('defaults to amber, blue, and green, for existing users too, and reads unknown colors as their defaults', () => {
    assert.deepEqual(DEFAULT_STATUS_COLORS, { below: 'amber', met: 'blue', overtime: 'green' });
    assert.deepEqual(defaultWorkingHours().colors, DEFAULT_STATUS_COLORS);
    assert.deepEqual(normalizeSettings({}).workingHours.colors, DEFAULT_STATUS_COLORS);
    assert.deepEqual(normalizeWorkingHours({ days: defaultWorkingHours().days }).colors, DEFAULT_STATUS_COLORS, 'saved before colors existed');
    assert.deepEqual(normalizeStatusColors({ below: 'teal', met: 'pink', overtime: 7 }), { below: 'teal', met: 'blue', overtime: 'green' });
    // Colors already saved are kept as they are, the former defaults (amber, green, purple) too.
    assert.deepEqual(normalizeStatusColors({ below: 'amber', met: 'green', overtime: 'purple' }), { below: 'amber', met: 'green', overtime: 'purple' });
    assert.deepEqual(normalizeWorkingHours({ ...defaultWorkingHours(), colors: { below: 'red', met: 'teal', overtime: 'grey' } }).colors, { below: 'red', met: 'teal', overtime: 'grey' });
    assert.deepEqual(STATUS_COLORS.map((color) => color.id), ['amber', 'orange', 'green', 'purple', 'blue', 'red', 'teal', 'grey']);
  });

  it('offers every color for each status, as labeled swatches, the chosen one checked', () => {
    const { legend, radios, checked } = createSection();
    for (const status of ['below', 'met', 'overtime']) {
      assert.deepEqual(radios(status).map((input) => input.value), ['amber', 'orange', 'green', 'purple', 'blue', 'red', 'teal', 'grey']);
      assert.ok(radios(status).every((input) => input.getAttribute('name') === `workingHoursColor-${status}` && input.getAttribute('type') === 'radio'));
    }
    assert.deepEqual(['below', 'met', 'overtime'].map(checked), ['amber', 'blue', 'green']);
    const groups = legend.querySelectorAll('[role="radiogroup"]');
    assert.deepEqual(groups.map((group) => group.getAttribute('aria-label')), ['Below target color', 'Target reached color', 'Overtime color']);
    const swatches = groups[0].querySelectorAll('.status-color');
    assert.deepEqual(swatches.map((swatch) => [swatch.title, swatch.querySelector('.sr-only').textContent]),
      [['Amber', 'Amber'], ['Orange', 'Orange'], ['Green', 'Green'], ['Purple', 'Purple'], ['Blue', 'Blue'], ['Red', 'Red'], ['Teal', 'Teal'], ['Grey', 'Grey']]);
    assert.equal(swatches[1].querySelector('.status-color-dot').getAttribute('style'), 'background-color: var(--palette-orange)');
    assert.equal(swatches[6].querySelector('.status-color-dot').getAttribute('style'), 'background-color: var(--palette-teal)');
  });

  it('changes each status\'s color on its own, the same color for several if wanted, and nothing else', () => {
    const { choose, checked, changes } = createSection();
    choose('below', 'red');
    assert.deepEqual(changes.at(-1).colors, { below: 'red', met: 'blue', overtime: 'green' });
    choose('overtime', 'teal');
    assert.deepEqual(changes.at(-1).colors, { below: 'red', met: 'blue', overtime: 'teal' });
    choose('met', 'teal');
    assert.deepEqual(changes.at(-1).colors, { below: 'red', met: 'teal', overtime: 'teal' });
    assert.deepEqual(['below', 'met', 'overtime'].map(checked), ['red', 'teal', 'teal']);
    const { colors, ...rest } = changes.at(-1);
    const { colors: _, ...defaults } = defaultWorkingHours();
    assert.deepEqual(rest, defaults, 'the schedule and threshold are untouched');
  });

  it('resets the three colors only, keeping the schedule and threshold', () => {
    const custom = { ...spreadWeeklyMinutes(defaultWorkingHours(), 20 * 60), overtimePercent: 45, colors: { below: 'red', met: 'blue', overtime: 'grey' } };
    const { colorsReset, checked, changes } = createSection(custom);
    colorsReset.click();
    assert.deepEqual(changes.at(-1), { ...custom, colors: { below: 'amber', met: 'blue', overtime: 'green' } });
    assert.deepEqual(['below', 'met', 'overtime'].map(checked), ['amber', 'blue', 'green']);
  });

  it('keeps the color rows (and their focus) when the schedule changes', () => {
    const { legend, choose } = createSection();
    const before = legend.querySelectorAll('.status-color-input');
    choose('below', 'blue');
    const after = legend.querySelectorAll('.status-color-input');
    assert.ok(before.every((input, index) => input === after[index]), 'the same radio buttons');
  });

  it('points each status variable at its palette color, on the page root', () => {
    const set = {};
    applyStatusColors({ style: { setProperty: (name, value) => { set[name] = value; } } }, { below: 'red', met: 'green', overtime: 'teal' });
    assert.deepEqual(set, { '--status-below': 'var(--palette-red)', '--status-met': 'var(--palette-green)', '--status-overtime': 'var(--palette-teal)' });
  });

  it('is saved with the schedule and restored (as after a restart), and a reset keeps the rest', async () => {
    const storage = createMemoryStorageArea();
    const store = createSettingsStore(storage);
    const custom = { ...spreadWeeklyMinutes(defaultWorkingHours(), 30 * 60), colors: { below: 'grey', met: 'blue', overtime: 'red' } };
    await store.saveWorkingHours(custom);
    assert.deepEqual((await createSettingsStore(storage).load()).workingHours, custom, 'a new store reads them back');
    await store.saveWorkingHours({ ...custom, colors: { ...DEFAULT_STATUS_COLORS } });
    assert.deepEqual((await store.load()).workingHours, { ...custom, colors: { ...DEFAULT_STATUS_COLORS } });
  });

  it('colors the selected day\'s panel total by its status, and updates it in place', () => {
    const week = weekWith(PAST_MONDAY, [3, 8, 0, 0, 0, 0, 0]);
    const container = h('div', {});
    renderWeek(container, week, { selectedDateKey: '2026-11-16', onSelectDay: () => {}, targets: evaluate(week, defaultWorkingHours()) });
    const total = container.querySelector('.day-panel-total');
    assert.ok(total.classList.contains('target-below'));
    updateTargets(container, week, evaluate(week, schedule([3, 3, 3, 3, 3, 0, 0])));
    assert.ok(total.classList.contains('target-met') && !total.classList.contains('target-below'));
    updateTargets(container, week, null);
    assert.ok(!total.className.includes('target-'));
  });
});


describe('Working Hours & Targets - linked percentage and additional time', () => {
  it('converts between a percentage and the time it adds, in whole minutes and hundredths', () => {
    const T = 6 * 60 + 24;
    assert.equal(overtimeMinutesFor(20, T), 77, '20% of 6h 24m is 1h 17m (76.8 minutes)');
    assert.equal(percentForMinutes(90, T), 23.44, '1h 30m on 6h 24m is 23.44% (23.4375%)');
    assert.equal(overtimeMinutesFor(30, 8 * 60), 144);
    assert.equal(percentForMinutes(144, 8 * 60), 30);
    // Back and forth never drifts: any time on any target up to 24 hours comes back the same.
    for (let target = 1; target <= 24 * 60; target += 7) {
      for (const minutes of [1, 15, 30, 59, 60, 77, 90, 125, target]) {
        const percent = percentForMinutes(minutes, target);
        if (!isOvertimePercent(percent)) continue;
        assert.equal(overtimeMinutesFor(percent, target), minutes, `${minutes} minutes on ${target}`);
      }
    }
  });

  it('applies one percentage to each day\'s own target: 20% is 1h 36m on 8h, 1h 12m on 6h, 48m on 4h', () => {
    assert.deepEqual([8, 6, 4].map((h) => overtimeLimitSeconds(h * HOUR, 20) - h * HOUR), [96 * MINUTE, 72 * MINUTE, 48 * MINUTE]);
    const hours = { ...schedule([8, 6, 4, 0, 0, 0, 0]), overtimePercent: 20 };
    // Each exactly at its own limit, then a second over.
    const atLimit = weekWith(PAST_MONDAY, [9.6, 7.2, 4.8, 0, 0, 0, 0]);
    assert.deepEqual(statuses(evaluate(atLimit, hours)).slice(0, 3), ['met', 'met', 'met']);
    const week = weekWith(PAST_MONDAY, [0, 0, 0, 0, 0, 0, 0]);
    for (const [index, limit] of [[0, 9.6 * HOUR], [1, 7.2 * HOUR], [2, 4.8 * HOUR]]) {
      const over = { ...week, weekDays: week.weekDays.map((d, i) => ({ ...d, totalDurationSeconds: i === index ? limit + 1 : 0 })) };
      assert.equal(statuses(evaluate(over, hours))[index], 'overtime');
    }
  });

  it('keeps the exact boundary with a percentage to two decimals', () => {
    const T = (6 * 60 + 24) * MINUTE;
    // 23.44% of 6h 24m is 1h 30m 0.576s: 1h 30m over is still the target reached.
    assert.equal(classifyDay({ loggedSeconds: T + 90 * MINUTE, targetSeconds: T, overtimePercent: 23.44, timing: 'past' }), 'met');
    assert.equal(classifyDay({ loggedSeconds: T + 90 * MINUTE + 1, targetSeconds: T, overtimePercent: 23.44, timing: 'past' }), 'overtime');
    assert.equal(classifyDay({ loggedSeconds: 8 * HOUR, targetSeconds: T, overtimePercent: 25, timing: 'past' }), 'met');
    assert.equal(classifyDay({ loggedSeconds: 8 * HOUR + 1, targetSeconds: T, overtimePercent: 25, timing: 'past' }), 'overtime');
  });

  it('keeps existing users\' percentage, and stores only the percentage', async () => {
    assert.equal(normalizeWorkingHours({ days: defaultWorkingHours().days, overtimePercent: 25 }).overtimePercent, 25);
    // Saved by the version with a mode: the percentage is what counts.
    const withMode = normalizeWorkingHours({ overtimeMode: 'time', overtimePercent: 40, overtimeMinutes: 90 });
    assert.equal(withMode.overtimePercent, 40);
    assert.ok(!('overtimeMode' in withMode) && !('overtimeMinutes' in withMode));
    const storage = createMemoryStorageArea();
    await createSettingsStore(storage).saveWorkingHours({ ...defaultWorkingHours(), overtimePercent: 23.44 });
    const { workingHours } = await storage.get(['workingHours']);
    assert.equal(workingHours.overtimePercent, 23.44);
    assert.ok(!('overtimeMode' in workingHours) && !('overtimeMinutes' in workingHours));
    assert.equal((await createSettingsStore(storage).load()).workingHours.overtimePercent, 23.44, 'reopened');
  });

  describe('Settings', () => {
    let restoreDocument;
    before(() => { restoreDocument = installFakeDocument(); });
    after(() => restoreDocument());

    function createSection(hours = defaultWorkingHours()) {
      const elements = {
        enabled: h('input', { type: 'checkbox' }),
        controls: h('fieldset', {}),
        summary: h('span', {}),
        days: h('div', {}),
        weekly: h('input', { type: 'text' }),
        threshold: h('input', { type: 'text' }),
        overtimeHours: h('input', { type: 'text' }),
        overtimeMinutes: h('input', { type: 'text' }),
        timeReference: h('span', {}),
        overtimePreview: h('ul', {}),
        legend: h('ul', {}),
        colorsReset: h('button', { type: 'button' }),
        error: h('div', { class: 'field-error' })
      };
      const changes = [];
      const section = createWorkingHoursSettings(elements, { onChange: (next) => changes.push(next) });
      section.fill(hours);
      const typeOnly = (input, value) => {
        input.value = value;
        input.dispatchEvent({ type: 'input' });
      };
      const type = (input, value) => {
        typeOnly(input, value);
        input.dispatchEvent({ type: 'change' });
      };
      const time = () => `${elements.overtimeHours.value}h ${elements.overtimeMinutes.value}m`;
      // Each daily target's line: its days, the target, and when overtime starts.
      const preview = () => elements.overtimePreview.querySelectorAll('.working-hours-overtime-summary-item')
        .map((line) => ['days', 'target', 'limit'].map((part) => line.querySelector(`.working-hours-overtime-summary-${part}`).textContent));
      const inputs = elements.days.querySelectorAll('.working-hours-day-input');
      const toggles = elements.days.querySelectorAll('.working-hours-day-toggle');
      return { ...elements, section, changes, type, typeOnly, time, preview, inputs, toggles };
    }

    it('shows both fields at once: 30% by default, and the time it adds to the first working day', () => {
      const { threshold, time, timeReference, preview } = createSection();
      assert.equal(threshold.value, '30');
      assert.equal(time(), '2h 24m');
      assert.equal(timeReference.textContent, 'on Mon (8h 00m)');
      assert.deepEqual(preview(), [['Mon\u2013Fri', '8h 00m', '10h 24m']]);
      // One compact line, read as a sentence (the dots are only visual).
      const [line] = createSection().overtimePreview.querySelectorAll('.working-hours-overtime-summary-item');
      assert.equal(line.textContent, 'Mon\u2013Fri \u00b7 Daily target: 8h 00m \u00b7 Overtime after: 10h 24m');
      assert.ok(line.querySelectorAll('.working-hours-overtime-summary-separator').every((dot) => dot.getAttribute('aria-hidden') === 'true'));
    });

    it('updates the time as the percentage is typed, then saves the percentage', () => {
      const { threshold, time, inputs, changes, type, typeOnly } = createSection();
      type(inputs[0], '6:24');
      typeOnly(threshold, '20');
      assert.equal(time(), '1h 17m', '20% of 6h 24m');
      assert.equal(threshold.value, '20', 'what\'s typed stays');
      assert.equal(changes.at(-1).overtimePercent, 30, 'not saved yet');
      threshold.dispatchEvent({ type: 'change' });
      assert.equal(changes.at(-1).overtimePercent, 20);
      assert.equal(time(), '1h 17m');
      assert.equal(threshold.value, '20');
      // Partly typed, not valid yet: the time waits.
      typeOnly(threshold, '');
      assert.equal(time(), '1h 17m');
    });

    it('updates the percentage as the time is typed, then saves it, without changing what\'s typed', () => {
      const { threshold, overtimeHours, overtimeMinutes, inputs, changes, type, typeOnly, preview } = createSection();
      type(inputs[0], '6:24');
      typeOnly(overtimeHours, '1');
      typeOnly(overtimeMinutes, '30');
      assert.equal(threshold.value, '23.44', '1h 30m on 6h 24m');
      assert.deepEqual([overtimeHours.value, overtimeMinutes.value], ['1', '30'], 'what\'s typed stays');
      assert.deepEqual(preview()[0], ['Mon', '6h 24m', '7h 54m']);
      overtimeMinutes.dispatchEvent({ type: 'change' });
      assert.equal(changes.at(-1).overtimePercent, 23.44);
      assert.deepEqual([overtimeHours.value, overtimeMinutes.value], ['1', '30'], 'shown again from 23.44%: the same time');
      assert.deepEqual(preview(), [['Mon', '6h 24m', '7h 54m'], ['Tue\u2013Fri', '8h 00m', '9h 52m']]);
    });

    it('shows a new time for the same percentage when the reference day changes', () => {
      const { inputs, toggles, time, timeReference, changes, type } = createSection({ ...defaultWorkingHours(), overtimePercent: 20 });
      assert.equal(time(), '1h 36m');
      type(inputs[0], '6');
      assert.equal(time(), '1h 12m', 'Monday 6h');
      assert.equal(timeReference.textContent, 'on Mon (6h 00m)');
      // As Monday's hours are typed, before they're saved.
      inputs[0].value = '4';
      inputs[0].dispatchEvent({ type: 'input' });
      assert.equal(time(), '0h 48m');
      inputs[0].dispatchEvent({ type: 'change' });
      // Monday off: Tuesday is the reference.
      toggles[0].click();
      assert.equal(timeReference.textContent.startsWith('on Tue'), true);
      assert.equal(changes.at(-1).overtimePercent, 20, 'the percentage never changes with the reference');
    });

    it('has no time without a working day, and keeps the percentage', () => {
      const { toggles, overtimeHours, overtimeMinutes, threshold, timeReference, changes } = createSection();
      for (const toggle of toggles) if (toggle.getAttribute('aria-pressed') === 'true') toggle.click();
      assert.equal(overtimeHours.disabled && overtimeMinutes.disabled, true);
      assert.deepEqual([overtimeHours.value, overtimeMinutes.value, timeReference.textContent], ['', '', '']);
      assert.equal(threshold.value, '30');
      assert.equal(changes.at(-1).overtimePercent, 30);
    });

    it('refuses a time that isn\'t valid, saving nothing', () => {
      const { overtimeHours, overtimeMinutes, error, changes, type } = createSection();
      const saved = changes.length;
      for (const [hours, minutes] of [['0', '0'], ['1', '60'], ['1.5', '0'], ['', '30'], ['17', '0']]) {
        overtimeHours.value = hours;
        type(overtimeMinutes, minutes);
        assert.equal(error.textContent, OVERTIME_TIME_MESSAGE, `${hours}h ${minutes}m`);
        assert.ok(overtimeHours.classList.contains('is-invalid') && overtimeMinutes.classList.contains('is-invalid'));
      }
      assert.equal(changes.length, saved);
    });

    it('accepts a percentage with two decimals, or a comma', () => {
      const { threshold, time, changes, type } = createSection();
      type(threshold, '12,5');
      assert.equal(changes.at(-1).overtimePercent, 12.5);
      assert.equal(threshold.value, '12.5');
      assert.equal(time(), '1h 00m');
    });

    it('shows the saved percentage and its time again on reopening, as another tab saved them', () => {
      const { section, threshold, time } = createSection();
      section.fill({ ...defaultWorkingHours(), overtimePercent: 23.44 });
      assert.equal(threshold.value, '23.44');
      assert.equal(time(), '1h 53m', '23.44% of 8h');
    });
  });
});

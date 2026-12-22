// A time zone with a daylight saving change in the spring (Apr 5, 2026) and far from UTC (UTC+13 in
// December), so a day computed from timestamps rather than calendar dates would show up.
process.env.TZ = 'Pacific/Auckland';

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  TIME_OFF_ALL_CONNECTIONS, isDateKey, validateTimeOff, normalizeTimeOff, periodsForSite, timeOffByDate,
  timeOffLabel, withPeriod, movedTimeOff, reasonLabel, periodDays, countWorkingDays
} from '../src/worklog/timeOff.js';
import { evaluateWeek, defaultWorkingHours, spreadWeeklyMinutes, effectiveHolidayDaysOff, HOLIDAYS_ALL } from '../src/worklog/workingHours.js';
import { buildEmptyWeek, getLocalDateKey } from '../src/worklog/worklogUtils.js';
import { buildHolidayIndicators } from '../src/holidays/holidayIcons.js';
import { createSettingsStore, normalizeSettings } from '../src/settings/settingsStore.js';
import { createConnectionsStore } from '../src/settings/connections.js';
import { createTimeTrackingStore, siteId } from '../src/timer/timeTrackingStore.js';
import { createMutex, createTestArea } from './support/testStorage.js';
import { installFakeDocument } from './support/fakeDom.js';
import { h } from '../src/ui/dom.js';
import { renderWeek, updateTargets } from '../src/ui/weekView.js';
import { createTimeOffSettings, formatPeriodDates, SAVE_FAILED_MESSAGE } from '../src/ui/timeOffSettings.js';

// Monday Dec 21, 2026 to Sunday Dec 27, and the week after.
const MONDAY = new Date(2026, 11, 21);
const NEXT_MONDAY = new Date(2026, 11, 28);
const SITE_ACME = siteId('cloud', 'https://acme.atlassian.net');
const SITE_DC = siteId('server', 'https://jira.acme.example');
const HOUR = 3600;

const period = (fields) => ({ id: fields.id ?? `p-${fields.startDate}`, reason: 'annual', description: '', scope: TIME_OFF_ALL_CONNECTIONS, ...fields });
const keysOf = (monday) => buildEmptyWeek(monday, monday).weekDays.map((day) => day.dateKey);

/** A week with these hours logged per date key (the rest empty), as evaluateWeek() reads it. */
function weekWith(monday, logged = {}, today = monday) {
  const week = buildEmptyWeek(monday, today);
  week.weekDays = week.weekDays.map((day) => ({ ...day, totalDurationSeconds: (logged[day.dateKey] ?? 0) * HOUR }));
  return week;
}

/** Monday to Friday, 6 hours a day: 30 hours a week. */
const thirtyHours = () => spreadWeeklyMinutes(defaultWorkingHours(), 30 * 60);

describe('Time Off - periods', () => {
  it('takes calendar dates, both ends included, the last never before the first', () => {
    assert.deepEqual(validateTimeOff({ startDate: '2026-12-21', endDate: '2026-12-21' }), {});
    assert.deepEqual(validateTimeOff({ startDate: '2026-12-21', endDate: '2026-12-23' }), {});
    assert.deepEqual(validateTimeOff({ startDate: '', endDate: '' }), { startDate: 'Enter the first day off.', endDate: 'Enter the last day off.' });
    assert.deepEqual(validateTimeOff({ startDate: '2026-12-23', endDate: '2026-12-21' }), { endDate: "The last day can't be before the first." });
    assert.equal(isDateKey('2026-02-30'), false);
    assert.equal(isDateKey('2026-2-3'), false);
    assert.equal(isDateKey('2028-02-29'), true);
    assert.deepEqual(validateTimeOff({ startDate: '2027-01-01', endDate: '2027-12-31' }), {}, 'a year');
    assert.deepEqual(validateTimeOff({ startDate: '2028-01-01', endDate: '2028-12-31' }), {}, 'a leap year');
    assert.deepEqual(validateTimeOff({ startDate: '2027-01-01', endDate: '2028-01-01' }), {}, '366 days');
    assert.deepEqual(validateTimeOff({ startDate: '2027-01-01', endDate: '2028-01-02' }), { endDate: 'Time off can be at most a year.' });
  });

  it('reads stored periods in date order, leaving out invalid ones; an unknown reason is Other, a missing scope every connection', () => {
    const stored = [
      period({ id: 'b', startDate: '2027-01-04', endDate: '2027-01-08', reason: 'sick', scope: SITE_ACME }),
      { id: 'bad', startDate: '2026-12-24', endDate: '2026-12-22', reason: 'annual', scope: 'all' },
      { id: 'no-dates', reason: 'annual' },
      { id: 'a', startDate: '2026-12-21', endDate: '2026-12-21', reason: 'sabbatical', description: `  ${'x'.repeat(250)}  ` },
      null
    ];
    const periods = normalizeTimeOff(stored);
    assert.deepEqual(periods.map((p) => p.id), ['a', 'b']);
    assert.equal(periods[0].reason, 'other');
    assert.equal(periods[0].scope, TIME_OFF_ALL_CONNECTIONS);
    assert.equal(periods[0].description.length, 200);
    assert.deepEqual(normalizeTimeOff(undefined), []);
    assert.equal(reasonLabel('personal'), 'Personal Leave');
  });

  it('finds a single day, several days, and a period spanning two weeks, by calendar date', () => {
    const single = [period({ startDate: '2026-12-22', endDate: '2026-12-22' })];
    assert.deepEqual([...timeOffByDate(single, keysOf(MONDAY)).keys()], ['2026-12-22']);

    const several = [period({ startDate: '2026-12-21', endDate: '2026-12-23' })];
    assert.deepEqual([...timeOffByDate(several, keysOf(MONDAY)).keys()], ['2026-12-21', '2026-12-22', '2026-12-23']);

    const spanning = [period({ startDate: '2026-12-24', endDate: '2026-12-29' })];
    assert.deepEqual([...timeOffByDate(spanning, keysOf(MONDAY)).keys()], ['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27']);
    assert.deepEqual([...timeOffByDate(spanning, keysOf(NEXT_MONDAY)).keys()], ['2026-12-28', '2026-12-29']);
  });

  it('keeps every day on its calendar date, far from UTC and across a daylight saving change', () => {
    // UTC+13: a local midnight is the day before in UTC; the week's days keep their own dates.
    assert.deepEqual(keysOf(MONDAY), ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27']);
    assert.equal(formatPeriodDates({ startDate: '2026-12-21', endDate: '2026-12-21' }), 'Mon, Dec 21, 2026');
    assert.equal(formatPeriodDates({ startDate: '2026-12-21', endDate: '2026-12-23' }), 'Mon, Dec 21 – Wed, Dec 23, 2026');
    assert.equal(formatPeriodDates({ startDate: '2026-12-28', endDate: '2027-01-02' }), 'Mon, Dec 28, 2026 – Sat, Jan 2, 2027');
    // Apr 5, 2026 has 25 hours here; the period is still three days, each once.
    assert.deepEqual(periodDays({ startDate: '2026-04-04', endDate: '2026-04-06' }).map((day) => day.dateKey), ['2026-04-04', '2026-04-05', '2026-04-06']);
    assert.equal(periodDays({ startDate: '2026-12-21', endDate: '2026-12-21' }).length, 1);
    assert.equal(periodDays({ startDate: '2026-12-28', endDate: '2027-01-03' }).length, 7, 'across a new year');
  });

  it('applies every connection\'s periods and the connection\'s own, never another\'s', () => {
    const periods = normalizeTimeOff([
      period({ id: 'all', startDate: '2026-12-21', endDate: '2026-12-21' }),
      period({ id: 'acme', startDate: '2026-12-22', endDate: '2026-12-22', scope: SITE_ACME }),
      period({ id: 'dc', startDate: '2026-12-23', endDate: '2026-12-23', scope: SITE_DC })
    ]);
    assert.deepEqual(periodsForSite(periods, SITE_ACME).map((p) => p.id), ['all', 'acme']);
    assert.deepEqual(periodsForSite(periods, SITE_DC).map((p) => p.id), ['all', 'dc']);
    assert.deepEqual(periodsForSite(periods, null).map((p) => p.id), ['all']);
  });

  it('says a day\'s reason, with its description, and every overlapping period\'s', () => {
    assert.equal(timeOffLabel([period({ startDate: '2026-12-21', endDate: '2026-12-21' })]), 'Annual Leave');
    assert.equal(timeOffLabel([period({ startDate: '2026-12-21', endDate: '2026-12-21', reason: 'sick', description: 'Flu' })]), 'Sick Leave · Flu');
    assert.equal(timeOffLabel([
      period({ startDate: '2026-12-21', endDate: '2026-12-21' }),
      period({ startDate: '2026-12-21', endDate: '2026-12-21', reason: 'other', description: 'Move' })
    ]), 'Annual Leave; Other · Move');
  });

  it('adds a period, or replaces the one with its ID, and moves a connection\'s periods to its new site', () => {
    const first = period({ id: 'x', startDate: '2026-12-21', endDate: '2026-12-21' });
    const added = withPeriod([], first);
    assert.deepEqual(added, [first]);
    const edited = withPeriod(added, { ...first, endDate: '2026-12-22', reason: 'personal' });
    assert.equal(edited.length, 1);
    assert.equal(edited[0].endDate, '2026-12-22');
    assert.equal(edited[0].reason, 'personal');

    const stored = [period({ id: 'all', startDate: '2026-12-21', endDate: '2026-12-21' }), period({ id: 'dc', startDate: '2026-12-22', endDate: '2026-12-22', scope: SITE_DC })];
    const moved = movedTimeOff(stored, SITE_DC, 'server|https://jira2.acme.example');
    assert.deepEqual(moved.map((p) => p.scope), [TIME_OFF_ALL_CONNECTIONS, 'server|https://jira2.acme.example']);
    assert.equal(movedTimeOff(stored, SITE_ACME, SITE_DC), null, 'nothing to move');
  });
});

describe('Time Off - Working Hours & Targets', () => {
  const evaluate = (week, timeOffPeriods, options = {}) => evaluateWeek(week.weekDays, options.hours ?? thirtyHours(), {
    todayKey: options.todayKey ?? '2027-01-04',
    holidays: options.holidays,
    timeOff: timeOffByDate(timeOffPeriods, week.weekDays.map((day) => day.dateKey))
  });

  it('takes Monday to Wednesday off a 30-hour week of 6-hour days: a 12-hour weekly target', () => {
    const targets = evaluate(weekWith(MONDAY), [period({ startDate: '2026-12-21', endDate: '2026-12-23' })]);
    assert.equal(targets.expectedSeconds, 12 * HOUR);
    for (const key of ['2026-12-21', '2026-12-22', '2026-12-23']) {
      assert.deepEqual(
        (({ status, targetSeconds, timeOff, holidayOff }) => ({ status, targetSeconds, timeOff, holidayOff }))(targets.days.get(key)),
        { status: 'off', targetSeconds: 0, timeOff: true, holidayOff: false });
    }
    assert.equal(targets.days.get('2026-12-24').targetSeconds, 6 * HOUR);
  });

  it('takes a single day off, and recalculates remaining hours and progress', () => {
    const targets = evaluate(weekWith(MONDAY, { '2026-12-22': 6, '2026-12-23': 6 }), [period({ startDate: '2026-12-21', endDate: '2026-12-21' })]);
    assert.equal(targets.expectedSeconds, 24 * HOUR);
    assert.equal(targets.differenceSeconds, -12 * HOUR, '12 hours left');
    assert.equal(targets.percent, 50);
  });

  it('takes off both weeks of a period spanning them', () => {
    const periods = [period({ startDate: '2026-12-24', endDate: '2026-12-29' })];
    assert.equal(evaluate(weekWith(MONDAY), periods).expectedSeconds, 18 * HOUR, 'Mon–Wed');
    assert.equal(evaluate(weekWith(NEXT_MONDAY), periods).expectedSeconds, 18 * HOUR, 'Wed–Fri');
  });

  it('never takes a public holiday off twice: the holiday wins, and the target is reduced once', () => {
    const holidays = buildHolidayIndicators([{ date: '2026-12-25', name: 'Christmas Day', countryCode: 'GB' }]);
    const targets = evaluate(weekWith(MONDAY), [period({ startDate: '2026-12-24', endDate: '2026-12-25' })], { holidays });
    assert.equal(targets.expectedSeconds, 18 * HOUR, 'Thursday and the holiday off: 3 days of 6 hours');
    assert.equal(targets.days.get('2026-12-25').holidayOff, true);
    assert.equal(targets.days.get('2026-12-25').timeOff, false);
    assert.equal(targets.days.get('2026-12-24').timeOff, true);
  });

  it('leaves a non-working day as it is', () => {
    const targets = evaluate(weekWith(MONDAY, { '2026-12-26': 2 }), [period({ startDate: '2026-12-26', endDate: '2026-12-27' })]);
    assert.equal(targets.expectedSeconds, 30 * HOUR);
    assert.equal(targets.days.get('2026-12-26').timeOff, false);
    assert.equal(targets.days.get('2026-12-26').status, 'off');
  });

  it('counts worklogs on a day off in the week, as neither overtime nor below target', () => {
    const targets = evaluate(weekWith(MONDAY, { '2026-12-21': 10 }), [period({ startDate: '2026-12-21', endDate: '2026-12-21' })]);
    assert.equal(targets.days.get('2026-12-21').status, 'off');
    assert.equal(targets.days.get('2026-12-21').loggedSeconds, 10 * HOUR);
    assert.equal(targets.loggedSeconds, 10 * HOUR);
    assert.equal(targets.expectedSeconds, 24 * HOUR);
  });

  it('expects nothing of the days off so far: not behind schedule after three days off', () => {
    const today = new Date(2026, 11, 24);
    const targets = evaluate(weekWith(MONDAY, {}, today), [period({ startDate: '2026-12-21', endDate: '2026-12-23' })], { todayKey: '2026-12-24' });
    assert.equal(targets.schedule.expectedSeconds, 0);
    assert.equal(targets.schedule.status, 'on');
  });

  it('counts a period\'s working days by the schedule, less the primary holiday country\'s holidays', () => {
    // Christmas and Boxing Day 2026, in the UK, and Santo Stefano (Dec 26) in Italy.
    const holidays = buildHolidayIndicators([
      { date: '2026-12-25', name: 'Christmas Day', countryCode: 'GB' },
      { date: '2027-01-01', name: "New Year's Day", countryCode: 'IT' }
    ]);
    const days = periodDays({ startDate: '2026-12-21', endDate: '2027-01-03' });
    const count = (hours, holidayDaysOff) => countWorkingDays(days, hours, { holidays, holidayDaysOff });
    assert.equal(days.length, 14, 'calendar days');
    assert.equal(count(thirtyHours(), HOLIDAYS_ALL), 8, 'ten weekdays, less Christmas and New Year');
    assert.equal(count(thirtyHours(), 'GB'), 9, 'the primary country\'s holidays only: Christmas');
    assert.equal(count(thirtyHours(), effectiveHolidayDaysOff('IT', ['GB', 'IT'])), 9, 'New Year in Italy');
    assert.equal(count(thirtyHours(), 'none'), 10);
    // Monday to Thursday: four working days a week.
    const fourDays = { ...thirtyHours(), days: thirtyHours().days.map((day, index) => (index === 4 ? { ...day, enabled: false } : day)) };
    assert.equal(count(fourDays, HOLIDAYS_ALL), 8, 'Mon–Thu twice: Christmas and New Year fall on Fridays, not working days anyway');
    // A weekend only: no working days.
    assert.equal(countWorkingDays(periodDays({ startDate: '2026-12-26', endDate: '2026-12-27' }), thirtyHours(), { holidays, holidayDaysOff: HOLIDAYS_ALL }), 0);
  });

  it('changes nothing without time off', () => {
    const week = weekWith(MONDAY, { '2026-12-21': 5, '2026-12-22': 7 });
    const options = { todayKey: '2026-12-23' };
    const without = evaluateWeek(week.weekDays, thirtyHours(), options);
    const empty = evaluateWeek(week.weekDays, thirtyHours(), { ...options, timeOff: new Map() });
    assert.deepEqual(empty, without);
    assert.equal(without.expectedSeconds, 30 * HOUR);
    assert.ok([...without.days.values()].every((day) => day.timeOff === false));
  });
});

describe('Time Off - storage', () => {
  function setup() {
    const area = createTestArea();
    const lock = createMutex();
    let ids = 0;
    return {
      area,
      settings: createSettingsStore(area),
      connections: createConnectionsStore(area, { lock, newId: () => `c${++ids}` }),
      timer: createTimeTrackingStore(area, { lock, newId: () => `t${++ids}` })
    };
  }

  it('has none until one is saved', () => {
    assert.deepEqual(normalizeSettings({}).timeOff, []);
  });

  it('saves, edits, and deletes one period at a time, keeping the others and every other setting', async () => {
    const { settings } = setup();
    await settings.saveWorkingHours(thirtyHours(), SITE_ACME);
    const a = period({ id: 'a', startDate: '2026-12-21', endDate: '2026-12-23' });
    const b = period({ id: 'b', startDate: '2027-01-04', endDate: '2027-01-04', reason: 'sick', scope: SITE_ACME, description: 'Dentist' });
    await settings.saveTimeOffPeriod(b);
    await settings.saveTimeOffPeriod(a);
    assert.deepEqual((await settings.load()).timeOff.map((p) => p.id), ['a', 'b'], 'in date order');

    await settings.saveTimeOffPeriod({ ...a, endDate: '2026-12-24', description: 'Trip' });
    const edited = (await settings.load()).timeOff;
    assert.equal(edited.length, 2);
    assert.deepEqual(edited.find((p) => p.id === 'a'), { ...a, endDate: '2026-12-24', description: 'Trip' });

    await settings.removeTimeOffPeriod('a');
    assert.deepEqual((await settings.load()).timeOff, [b]);
    await assert.rejects(settings.saveTimeOffPeriod({ ...a, endDate: '2026-12-01' }));
    assert.deepEqual((await settings.load()).timeOff, [b], 'an invalid period is never stored');
  });

  it('reads another connection\'s Working Hours and Public Holidays, for its periods\' working days, without switching to it', async () => {
    const { settings } = setup();
    await settings.saveWorkingHours(thirtyHours(), SITE_DC);
    await settings.savePublicHolidays({ enabled: true, countryCodes: ['IT'], showNext: true }, SITE_DC);
    const dc = await settings.loadForSite(SITE_DC);
    assert.equal(dc.workingHours.days[0].minutes, 360);
    assert.deepEqual(dc.publicHolidays.countryCodes, ['IT']);
    assert.equal((await settings.load()).workingHours.days[0].minutes, 480, 'the connection in use\'s unchanged');
  });

  it('keeps the connection-specific periods with their connection as it switches, and moves them with its URL', async () => {
    const { settings, connections, area } = setup();
    const { connection: acme } = await connections.save({ deploymentType: 'cloud', baseUrl: 'https://acme.atlassian.net', email: 'dev@acme.example', token: 't' });
    const { connection: dc } = await connections.save({ deploymentType: 'server', baseUrl: 'https://jira.acme.example', token: 'pat' });
    await settings.saveTimeOffPeriod(period({ id: 'all', startDate: '2026-12-21', endDate: '2026-12-21' }));
    await settings.saveTimeOffPeriod(period({ id: 'dc', startDate: '2026-12-22', endDate: '2026-12-22', scope: SITE_DC }));

    await connections.activate(acme.id);
    let loaded = await settings.load();
    assert.deepEqual(periodsForSite(loaded.timeOff, siteId(loaded.deploymentType, loaded.jiraBaseUrl)).map((p) => p.id), ['all']);
    await connections.activate(dc.id);
    loaded = await settings.load();
    assert.deepEqual(periodsForSite(loaded.timeOff, siteId(loaded.deploymentType, loaded.jiraBaseUrl)).map((p) => p.id), ['all', 'dc']);

    await connections.save({ deploymentType: 'server', baseUrl: 'https://jira2.acme.example', token: 'pat' }, { id: dc.id });
    assert.deepEqual(area.snapshot().timeOff.map((p) => p.scope), [TIME_OFF_ALL_CONNECTIONS, siteId('server', 'https://jira2.acme.example')]);
  });
});

describe('Time Off - calendar', () => {
  let restoreDocument;
  beforeEach(() => { restoreDocument = installFakeDocument(); });
  afterEach(() => restoreDocument());

  function render({ periods, selectedDateKey = '2026-12-22', today = new Date(2026, 11, 22), logged = {} }) {
    const container = h('div');
    const week = weekWith(MONDAY, logged, today);
    const timeOff = timeOffByDate(periods, week.weekDays.map((day) => day.dateKey));
    const targets = evaluateWeek(week.weekDays, thirtyHours(), { todayKey: getLocalDateKey(today), timeOff });
    renderWeek(container, week, { selectedDateKey, onSelectDay: () => {}, timeOff, targets, dayExpanded: true });
    return container;
  }
  const card = (container, key) => container.querySelector(`.day-card[data-date-key="${key}"]`);

  it('marks the days off with a subtle stripe and an icon labeled with the reason, and only those', () => {
    const container = render({ periods: [period({ startDate: '2026-12-22', endDate: '2026-12-23', description: 'Trip' })] });
    for (const key of ['2026-12-22', '2026-12-23']) {
      assert.ok(card(container, key).classList.contains('is-time-off'));
      assert.equal(card(container, key).querySelector('.day-time-off').getAttribute('aria-label'), 'Time off: Annual Leave · Trip');
      assert.match(card(container, key).title, /Time off: Annual Leave · Trip\nTime off · No target/);
    }
    assert.equal(card(container, '2026-12-21').classList.contains('is-time-off'), false);
    assert.equal(card(container, '2026-12-21').querySelector('.day-time-off'), null);
  });

  it('names the reason in the selected day\'s panel, and says today is time off in the weekly progress', () => {
    const container = render({ periods: [period({ startDate: '2026-12-22', endDate: '2026-12-22', reason: 'sick', description: 'Flu' })] });
    assert.equal(container.querySelector('.day-panel-time-off').textContent, 'Time off · Sick Leave · Flu');
    assert.equal(container.querySelector('.week-progress-today').textContent, ' · Time off');
    const other = render({ periods: [period({ startDate: '2026-12-22', endDate: '2026-12-22' })], selectedDateKey: '2026-12-21' });
    assert.equal(other.querySelector('.day-panel-time-off'), null);
  });

  it('keeps the worklogs logged on a day off, and their total', () => {
    const container = render({ periods: [period({ startDate: '2026-12-21', endDate: '2026-12-21' })], logged: { '2026-12-21': 3 } });
    assert.ok(card(container, '2026-12-21').classList.contains('has-time'), 'its logged time shows');
    assert.ok(card(container, '2026-12-21').classList.contains('target-off'), 'neutral, never overtime');
    assert.match(card(container, '2026-12-21').title, /Time off · No target/);
  });

  it('greys out a working day the primary holiday country\'s public holiday takes off, like a weekend, never for another country\'s', () => {
    const holidays = buildHolidayIndicators([
      { date: '2026-12-25', name: 'Christmas Day', countryCode: 'GB' },
      { date: '2026-12-24', name: 'Christmas Eve', countryCode: 'DE' },
      { date: '2026-12-26', name: 'Boxing Day', countryCode: 'GB' }
    ]);
    const today = new Date(2026, 11, 22);
    const container = h('div');
    const week = weekWith(MONDAY, {}, today);
    const targets = evaluateWeek(week.weekDays, thirtyHours(), { todayKey: '2026-12-22', holidays, holidayDaysOff: 'GB' });
    renderWeek(container, week, { selectedDateKey: '2026-12-22', onSelectDay: () => {}, holidays, targets });
    const greyed = (key) => card(container, key).classList.contains('is-holiday-off');
    assert.equal(greyed('2026-12-25'), true, 'the primary country\'s, on a working day');
    assert.equal(greyed('2026-12-24'), false, 'another country\'s');
    assert.equal(greyed('2026-12-26'), false, 'on a weekend');
    assert.equal(card(container, '2026-12-25').querySelector('.day-time-off'), null, 'no time off icon');
    assert.equal(card(container, '2026-12-25').classList.contains('is-time-off'), false, 'no stripes');
    const css = readFileSync(new URL('../options.css', import.meta.url), 'utf8');
    assert.match(css, /\.day-card\.is-weekend,\n\.day-card\.is-holiday-off \{\s*background-color: var\(--bg-card-highlight\);\s*\}/);
    assert.match(css, /\.day-card\.is-weekend \.day-indicator,\n\.day-card\.is-holiday-off \.day-indicator \{\s*background-color: var\(--bg-hover\);\s*\}/);
    // Another primary country: the stripes follow, in place.
    updateTargets(container, week, evaluateWeek(week.weekDays, thirtyHours(), { todayKey: '2026-12-22', holidays, holidayDaysOff: 'DE' }));
    assert.equal(greyed('2026-12-25'), false);
    assert.equal(greyed('2026-12-24'), true);
    updateTargets(container, week, null);
    assert.equal(greyed('2026-12-24'), false, 'none without targets');
  });

  it('tints a day off and stripes it, before the selected card\'s background, which still wins', () => {
    const css = readFileSync(new URL('../options.css', import.meta.url), 'utf8');
    const rule = css.match(/\.day-card\.is-time-off \{[^}]*\}/)[0];
    assert.match(rule, /background-color: var\(--time-off-tint\);/);
    assert.match(rule, /background-image: repeating-linear-gradient\(135deg, transparent 0 7px, var\(--time-off-stripe\) 7px 8px\);/);
    // Stronger on the dark canvas (the default) than in the light theme.
    assert.match(css, /:root \{[^}]*--time-off-tint: color-mix\(in srgb, var\(--text-subtle\) 12%, var\(--bg-card\)\);\s*--time-off-stripe: color-mix\(in srgb, var\(--text-subtle\) 30%, transparent\);/);
    assert.match(css, /\[data-theme="light"\] \{[^}]*--time-off-tint: color-mix\(in srgb, var\(--text-muted\) 7%, var\(--bg-card\)\);\s*--time-off-stripe: color-mix\(in srgb, var\(--text-muted\) 20%, transparent\);/);
    assert.ok(css.indexOf('.day-card.is-time-off {') < css.indexOf('.day-card.is-selected,\n.day-card.is-selected:hover {'));
  });
});

describe('Time Off - Settings', () => {
  let restoreDocument;
  beforeEach(() => { restoreDocument = installFakeDocument(); });
  afterEach(() => restoreDocument());

  function setup({ onSave, onRemove } = {}) {
    const elements = { list: h('ul'), addButton: h('button'), form: h('div', { class: 'hidden' }), status: h('div', { class: 'hidden' }), summary: h('span') };
    const saved = [];
    const removed = [];
    let ids = 0;
    const section = createTimeOffSettings(elements, {
      onSave: onSave ?? (async (p) => { saved.push(p); }),
      onRemove: onRemove ?? (async (id) => { removed.push(id); }),
      newId: () => `new-${++ids}`
    });
    section.setConnections([
      { site: SITE_ACME, name: 'acme.atlassian.net · Cloud' },
      { site: SITE_DC, name: 'jira.acme.example · Data Center' }
    ]);
    return { ...elements, section, saved, removed };
  }
  const field = (view, id) => view.form.querySelector(`#${id}`);
  const click = (view, action) => view.form.querySelector(`[data-action="${action}"]`).click();

  it('lists the periods with their dates, reason, length, and connection, and sums them up in the header', () => {
    const view = setup();
    view.section.fill(normalizeTimeOff([
      period({ id: 'a', startDate: '2026-12-21', endDate: '2026-12-23', description: 'Trip' }),
      period({ id: 'b', startDate: '2027-01-04', endDate: '2027-01-04', reason: 'sick', scope: SITE_DC }),
      period({ id: 'c', startDate: '2027-02-01', endDate: '2027-02-01', reason: 'other', scope: 'cloud|https://old.atlassian.net' })
    ]));
    const items = view.list.querySelectorAll('.time-off-item');
    assert.deepEqual(items.map((item) => item.querySelector('.time-off-item-dates').textContent), [
      'Mon, Dec 21 – Wed, Dec 23, 2026', 'Mon, Jan 4, 2027', 'Mon, Feb 1, 2027'
    ]);
    assert.deepEqual(items.map((item) => item.querySelector('.time-off-item-meta').textContent), [
      'Annual Leave · 3 calendar days · All connections',
      'Sick Leave · 1 calendar day · jira.acme.example · Data Center',
      'Other · 1 calendar day · old.atlassian.net (removed connection)'
    ]);
    assert.equal(items[0].querySelector('.time-off-item-description').textContent, 'Trip');
    assert.equal(view.summary.textContent, '3 periods');
    view.section.fill([]);
    assert.equal(view.summary.textContent, 'None');
    assert.ok(view.list.classList.contains('hidden'));
  });

  it('says how many calendar days and working days each period has, and counts again when asked', () => {
    let fridayOff = false;
    const elements = { list: h('ul'), addButton: h('button'), form: h('div'), status: h('div'), summary: h('span') };
    const section = createTimeOffSettings(elements, {
      onSave: async () => {}, onRemove: async () => {}, newId: () => 'x',
      workingDays: (p) => (p.scope === SITE_DC ? null : fridayOff ? 4 : 5)
    });
    section.fill(normalizeTimeOff([
      period({ id: 'a', startDate: '2026-12-21', endDate: '2026-12-28' }),
      period({ id: 'b', startDate: '2026-12-26', endDate: '2026-12-26', scope: SITE_DC })
    ]));
    const meta = () => elements.list.querySelectorAll('.time-off-item-meta').map((item) => item.textContent);
    assert.equal(meta()[0], 'Annual Leave · 8 calendar days · 5 working days · All connections');
    assert.equal(meta()[1], 'Annual Leave · 1 calendar day · jira.acme.example (removed connection)', 'calendar days alone until its working days are known');
    fridayOff = true;
    section.refresh();
    assert.equal(meta()[0], 'Annual Leave · 8 calendar days · 4 working days · All connections');
  });

  it('adds a period for every connection, or for one, and checks its dates first', async () => {
    const view = setup();
    view.section.fill([]);
    view.addButton.click();
    assert.equal(view.form.classList.contains('hidden'), false);
    assert.ok(view.addButton.classList.contains('hidden'));
    assert.equal(field(view, 'timeOffScope').value, TIME_OFF_ALL_CONNECTIONS, 'every connection by default');
    assert.deepEqual(field(view, 'timeOffScope').querySelectorAll('option').map((o) => o.textContent),
      ['All connections', 'acme.atlassian.net · Cloud', 'jira.acme.example · Data Center']);

    click(view, 'save-time-off');
    await Promise.resolve();
    assert.equal(view.saved.length, 0);
    assert.equal(view.form.querySelector('#timeOffStartError').textContent, 'Enter the first day off.');

    field(view, 'timeOffStart').value = '2026-12-21';
    field(view, 'timeOffEnd').value = '2026-12-23';
    field(view, 'timeOffReason').value = 'personal';
    field(view, 'timeOffScope').value = SITE_DC;
    field(view, 'timeOffDescription').value = '  Moving house ';
    click(view, 'save-time-off');
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(view.saved, [{ id: 'new-1', startDate: '2026-12-21', endDate: '2026-12-23', reason: 'personal', description: 'Moving house', scope: SITE_DC }]);
    assert.ok(view.form.classList.contains('hidden'), 'closed once saved');
  });

  it('edits a period in the same form, filled in, and deletes one', async () => {
    const view = setup();
    const a = period({ id: 'a', startDate: '2026-12-21', endDate: '2026-12-23', reason: 'sick', scope: SITE_ACME });
    view.section.fill([a]);
    view.list.querySelector('[data-action="edit-time-off"]').click();
    assert.equal(field(view, 'timeOffStart').value, '2026-12-21');
    assert.equal(field(view, 'timeOffReason').value, 'sick');
    assert.equal(field(view, 'timeOffScope').value, SITE_ACME);
    assert.ok(view.list.querySelector('.time-off-item').classList.contains('is-editing'));
    field(view, 'timeOffEnd').value = '2026-12-24';
    click(view, 'save-time-off');
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(view.saved, [{ ...a, endDate: '2026-12-24' }]);

    view.list.querySelector('[data-action="delete-time-off"]').click();
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(view.removed, ['a']);
  });

  it('keeps the form open, saying so, when the period couldn\'t be saved', async () => {
    const view = setup({ onSave: async () => { throw new Error('quota'); } });
    view.section.fill([]);
    view.addButton.click();
    field(view, 'timeOffStart').value = '2026-12-21';
    field(view, 'timeOffEnd').value = '2026-12-21';
    click(view, 'save-time-off');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(view.status.textContent, SAVE_FAILED_MESSAGE);
    assert.equal(view.form.classList.contains('hidden'), false);
  });

  it('saves on Enter in the form, never submitting the Settings form around it', async () => {
    const view = setup();
    view.section.fill([]);
    view.addButton.click();
    field(view, 'timeOffStart').value = '2026-12-21';
    field(view, 'timeOffEnd').value = '2026-12-21';
    const allowed = field(view, 'timeOffDescription').dispatchEvent({ type: 'keydown', key: 'Enter' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(allowed, false, 'default prevented');
    assert.equal(view.saved.length, 1);
  });

  it('is a collapsible section after Working Hours & Targets, last in Settings, wired to the page', () => {
    const html = readFileSync(new URL('../options.html', import.meta.url), 'utf8');
    const js = readFileSync(new URL('../options.js', import.meta.url), 'utf8');
    assert.ok(html.indexOf('id="workingHoursSection"') < html.indexOf('id="timeOffSection"'));
    assert.ok(html.indexOf('id="timeOffSection"') < html.indexOf('</form>'));
    for (const id of ['timeOffToggle', 'timeOffBody', 'timeOffSummary', 'timeOffList', 'timeOffForm', 'timeOffAddBtn', 'timeOffStatus']) {
      assert.match(html, new RegExp(`id="${id}"`));
    }
    assert.match(js, /createCollapsibleSection\(\{ section: timeOffSection, toggle: timeOffToggle, body: timeOffBody \}, \{ expanded: false \}\);/);
    assert.match(js, /timeOff: timeOffForWeek\(week\)/);
    assert.match(js, /timeOff: timeOffForWeek\(aggregatedData\),/);
    assert.match(js, /if \(!\('timeOff' in changes\)\) return;/);
  });
});

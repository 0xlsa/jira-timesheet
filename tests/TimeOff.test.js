// A time zone with a daylight saving change in the spring (Apr 5, 2026) and far from UTC (UTC+13 in
// December), so a day computed from timestamps rather than calendar dates would show up.
process.env.TZ = 'Pacific/Auckland';

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  TIME_OFF_ALL_CONNECTIONS, isDateKey, validateTimeOff, normalizeTimeOff, periodsForSite, timeOffByDate,
  timeOffLabel, movedTimeOff, reasonLabel, periodDays, countWorkingDays, formatPeriodDates
} from '../src/worklog/timeOff.js';
import { evaluateWeek, defaultWorkingHours, spreadWeeklyMinutes, effectiveHolidayDaysOff, HOLIDAYS_ALL } from '../src/worklog/workingHours.js';
import { buildEmptyWeek, getLocalDateKey, getWeekDays, aggregateWorklogsByWeek } from '../src/worklog/worklogUtils.js';
import { buildHolidayIndicators } from '../src/holidays/holidayIcons.js';
import { createSettingsStore, normalizeSettings } from '../src/settings/settingsStore.js';
import { createConnectionsStore } from '../src/settings/connections.js';
import { createTimeTrackingStore, siteId } from '../src/timer/timeTrackingStore.js';
import { createMutex, createTestArea } from './support/testStorage.js';
import { installFakeDocument } from './support/fakeDom.js';
import { h } from '../src/ui/dom.js';
import { renderWeek, updateTargets } from '../src/ui/weekView.js';
import { openTimeOffEditor, scopeName, SAVE_FAILED_MESSAGE, DELETE_FAILED_MESSAGE } from '../src/ui/timeOffEditor.js';
import { renderDeleteWorklogDialog } from '../src/ui/deleteWorklogDialog.js';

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

  it('moves a connection\'s entries to its new site', () => {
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

  it('records, edits, and deletes one entry at a time, keeping the others and every other setting', async () => {
    const { settings } = setup();
    await settings.saveWorkingHours(thirtyHours(), SITE_ACME);
    const a = period({ id: 'a', startDate: '2026-12-21', endDate: '2026-12-23' });
    const b = period({ id: 'b', startDate: '2027-01-04', endDate: '2027-01-04', reason: 'sick', scope: SITE_ACME, description: 'Dentist' });
    await settings.saveTimeOffEntry(b);
    await settings.saveTimeOffEntry(a);
    assert.deepEqual((await settings.load()).timeOff.map((p) => p.id), ['a', 'b'], 'in date order');

    const recorded = (await settings.load()).timeOff.find((p) => p.id === 'a');
    assert.ok(!isNaN(Date.parse(recorded.created)), 'when it was recorded, for Timesheet History');
    assert.equal(recorded.updated, recorded.created);

    const later = new Date(Date.parse(recorded.created) + 3_600_000);
    await settings.saveTimeOffEntry({ ...a, endDate: '2026-12-24', description: 'Trip' }, later);
    const edited = (await settings.load()).timeOff;
    assert.equal(edited.length, 2);
    assert.deepEqual(edited.find((p) => p.id === 'a'), { ...a, endDate: '2026-12-24', description: 'Trip', created: recorded.created, updated: later.toISOString() },
      'when it was recorded stays; when it was saved follows');

    const stamped = edited.find((p) => p.id === 'b');
    await settings.removeTimeOffEntry('a');
    assert.deepEqual((await settings.load()).timeOff, [stamped]);
    await assert.rejects(settings.saveTimeOffEntry({ ...a, endDate: '2026-12-01' }));
    assert.deepEqual((await settings.load()).timeOff, [stamped], 'an invalid entry is never stored');
  });

  it('reads 1.3.0\'s Time Off periods (Settings) as entries, unchanged: dates, reasons, descriptions, and scopes', async () => {
    const { settings, area } = setup();
    const stored = [
      { id: 'p1', startDate: '2026-12-21', endDate: '2026-12-23', reason: 'annual', description: 'Trip', scope: 'all' },
      { id: 'p2', startDate: '2026-11-02', endDate: '2026-11-02', reason: 'sick', description: '', scope: SITE_DC }
    ];
    await area.set({ timeOff: stored });
    const loaded = (await settings.load()).timeOff;
    assert.deepEqual(loaded, [stored[1], stored[0]], 'in date order, every field as it was');
    assert.deepEqual(periodsForSite(loaded, SITE_DC).map((p) => p.id), ['p2', 'p1'], 'past entries stay');
    assert.deepEqual(area.snapshot().timeOff, stored, 'nothing rewritten by reading');
  });

  it('stamps when an entry was recorded on its first save, 1.3.0\'s included, and keeps it through edits', async () => {
    const { settings, area } = setup();
    const legacy = { id: 'p1', startDate: '2026-12-21', endDate: '2026-12-23', reason: 'annual', description: 'Trip', scope: 'all' };
    await area.set({ timeOff: [legacy] });
    assert.equal((await settings.load()).timeOff[0].created, undefined, 'unknown until it\'s saved');
    const first = new Date('2026-12-22T10:00:00.000Z');
    await settings.saveTimeOffEntry({ ...legacy, description: 'Trip abroad' }, first);
    const second = new Date('2026-12-23T10:00:00.000Z');
    await settings.saveTimeOffEntry({ ...legacy, endDate: '2026-12-24' }, second);
    assert.deepEqual(area.snapshot().timeOff, [{ ...legacy, endDate: '2026-12-24', created: first.toISOString(), updated: second.toISOString() }]);
    // A stored time that isn't one is ignored.
    await area.set({ timeOff: [{ ...legacy, created: 'yesterday', updated: 42 }] });
    assert.deepEqual((await settings.load()).timeOff, [legacy]);
  });

  it('dates the time off recorded before 1.4.0 once, with the moment it\'s first opened, so Timesheet History lists it', async () => {
    const { settings, area } = setup();
    const legacy = { id: 'p1', startDate: '2026-12-21', endDate: '2026-12-23', reason: 'annual', description: 'Trip', scope: 'all' };
    const dated = { ...legacy, id: 'p2', created: '2026-12-01T09:00:00.000Z', updated: '2026-12-02T09:00:00.000Z' };
    const unreadable = { id: 'broken', startDate: '2026-13-01', endDate: '2026-13-02' };
    await area.set({ timeOff: [legacy, dated, unreadable] });
    const now = new Date('2026-12-22T10:00:00.000Z');
    assert.equal(await settings.stampTimeOffRecordedTimes(now), 1);
    assert.deepEqual(area.snapshot().timeOff, [{ ...legacy, created: now.toISOString(), updated: now.toISOString() }, dated, unreadable],
      'only the entry with no such time; every field and every other entry as stored');
    // Once: opening again writes nothing.
    const writes = [];
    const set = area.set.bind(area);
    area.set = async (items) => { writes.push(items); return set(items); };
    assert.equal(await settings.stampTimeOffRecordedTimes(new Date('2026-12-23T10:00:00.000Z')), 0);
    assert.deepEqual(writes, []);
    assert.equal((await settings.load()).timeOff.find((p) => p.id === 'p1').created, now.toISOString());
  });

  it('dates nothing without time off', async () => {
    const { settings, area } = setup();
    assert.equal(await settings.stampTimeOffRecordedTimes(), 0);
    assert.equal(area.snapshot().timeOff, undefined);
  });

  it('never drops a stored entry it can\'t read when saving or deleting another', async () => {
    const { settings, area } = setup();
    const unreadable = { id: 'later', startDate: '2026-12-21', endDate: '2026-12-21', reason: 'annual', scope: 'all', halfDay: 'am' };
    const broken = { id: 'broken', startDate: '2026-13-01', endDate: '2026-13-02' };
    const sabbatical = { id: 's', startDate: '2027-03-01', endDate: '2027-03-05', reason: 'sabbatical', description: '', scope: 'all' };
    await area.set({ timeOff: [unreadable, broken, sabbatical] });
    await settings.saveTimeOffEntry(period({ id: 'new', startDate: '2026-12-28', endDate: '2026-12-28' }));
    await settings.removeTimeOffEntry('nothing-like-it');
    const stored = area.snapshot().timeOff;
    assert.deepEqual(stored.slice(0, 3), [unreadable, broken, sabbatical], 'kept exactly as stored');
    assert.equal(stored[3].id, 'new');
    await settings.removeTimeOffEntry('later');
    assert.deepEqual(area.snapshot().timeOff.map((p) => p.id), ['broken', 's', 'new']);
  });

  it('keeps the connection-specific periods with their connection as it switches, and moves them with its URL', async () => {
    const { settings, connections, area } = setup();
    const { connection: acme } = await connections.save({ deploymentType: 'cloud', baseUrl: 'https://acme.atlassian.net', email: 'dev@acme.example', token: 't' });
    const { connection: dc } = await connections.save({ deploymentType: 'server', baseUrl: 'https://jira.acme.example', token: 'pat' });
    await settings.saveTimeOffEntry(period({ id: 'all', startDate: '2026-12-21', endDate: '2026-12-21' }));
    await settings.saveTimeOffEntry(period({ id: 'dc', startDate: '2026-12-22', endDate: '2026-12-22', scope: SITE_DC }));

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

describe('Time Off - calendar entries', () => {
  let restoreDocument;
  beforeEach(() => { restoreDocument = installFakeDocument(); });
  afterEach(() => restoreDocument());

  const IN_PROGRESS = { name: 'In Progress', categoryKey: 'indeterminate' };
  // Local times (UTC+13 in December): Thursday Dec 24, 4 hours of Development.
  const RAW = [
    { id: '41', issueId: '1', issueKey: 'DEV-1', issueSummary: 'Development', issueStatus: IN_PROGRESS, started: '2026-12-24T09:00:00.000+1300', timeSpentSeconds: 4 * HOUR, author: { displayName: 'Dev' } }
  ];

  function show({ periods, selectedDateKey = '2026-12-24', today = new Date(2026, 11, 22), raw = RAW, monday = MONDAY, ...options }) {
    const container = h('div');
    const week = { sourceWorklogs: raw, ...aggregateWorklogsByWeek(raw, getWeekDays(monday, today)) };
    const timeOff = timeOffByDate(normalizeTimeOff(periods), week.weekDays.map((day) => day.dateKey));
    const targets = evaluateWeek(week.weekDays, thirtyHours(), { todayKey: getLocalDateKey(today), timeOff });
    const calls = { edited: [], deleted: [], worklogEdits: [] };
    renderWeek(container, week, {
      selectedDateKey, dayExpanded: true, onSelectDay: () => {}, timeOff, targets,
      onEditTimeOff: (id) => calls.edited.push(id),
      onDeleteTimeOff: (id) => calls.deleted.push(id),
      onEditWorklog: (id) => calls.worklogEdits.push(id),
      ...options
    });
    return { container, calls, week, targets };
  }
  const card = (container, key) => container.querySelector(`.day-card[data-date-key="${key}"]`);
  const badges = (container, key) => ['day-date', ...(card(container, key).querySelector('.day-badges')?.children.map((el) => el.className) ?? [])];

  it('shows a Time off badge beside the day number on every day of an entry, and Today\'s beside it on a day off today', () => {
    const { container } = show({ periods: [period({ startDate: '2026-12-22', endDate: '2026-12-24' })] });
    assert.deepEqual(badges(container, '2026-12-22'), ['day-date', 'badge-today', 'badge-time-off'], 'both, Today first');
    assert.equal(card(container, '2026-12-22').querySelector('.badge-time-off').textContent, 'Time off');
    assert.deepEqual(badges(container, '2026-12-23'), ['day-date', 'badge-time-off']);
    assert.deepEqual(badges(container, '2026-12-24'), ['day-date', 'badge-time-off']);
    assert.deepEqual(badges(container, '2026-12-21'), ['day-date']);
    for (const key of ['2026-12-22', '2026-12-23', '2026-12-24']) {
      assert.ok(card(container, key).querySelector('.day-time-off'), 'the calendar icon');
      assert.ok(card(container, key).classList.contains('is-time-off'), 'the stripes');
    }
    // Selecting a day off keeps the selected styling.
    assert.ok(card(container, '2026-12-24').classList.contains('is-selected'));
  });

  it('lists the day\'s time off after its worklogs, as an entry of its own, never as worked time', () => {
    const { container } = show({ periods: [period({ id: 'leave', startDate: '2026-12-24', endDate: '2026-12-24', description: 'Christmas Eve' })] });
    const panel = container.querySelector('.day-panel');
    // (Only the weekday: the module's date formatter was made before this file set its time zone.)
    assert.match(panel.querySelector('.day-panel-title').textContent, /^Thursday, /);
    assert.equal(panel.querySelector('.day-panel-meta').textContent, '1 worklog \u2022 4h 00m worked');
    assert.equal(panel.querySelector('.day-panel-time-off').textContent, 'Time off \u00b7 Annual Leave \u00b7 Christmas Eve');
    assert.equal(panel.querySelector('.day-panel-total').textContent, '4h 00m', 'the worked time alone');

    const worklogs = panel.querySelector('#selectedDayWorklogs');
    const list = worklogs.querySelector('.worklog-list');
    const entries = worklogs.querySelector('.time-off-entries');
    assert.ok(list && entries);
    assert.ok(worklogs.childNodes.indexOf(list) < worklogs.childNodes.indexOf(entries), 'after the worklogs');
    assert.equal(list.querySelector('.issue-summary').textContent, 'Development');
    assert.equal(list.querySelector('.worklog-duration-badge').textContent, '4h 00m', 'the worklog unchanged');
    const entry = entries.querySelector('.time-off-entry');
    // The icon and the whole text block side by side (the icon centered on it), then the badge and buttons.
    assert.deepEqual(entry.children.map((el) => el.className), ['time-off-entry-main', 'time-off-entry-side']);
    assert.deepEqual(entry.children[0].children.map((el) => el.className), ['time-off-entry-icon', 'time-off-entry-body']);
    assert.equal(entry.querySelector('.time-off-entry-reason').textContent, 'Annual Leave');
    assert.equal(entry.querySelector('.time-off-entry-badge').textContent, 'Time off');
    assert.equal(entry.querySelector('.time-off-entry-meta').textContent, 'Full day \u00b7 All connections');
    assert.equal(entry.querySelector('.time-off-entry-description').textContent, 'Christmas Eve');
    assert.equal(panel.querySelector('#dayTab-worklogs').textContent, 'Worklogs (1)', 'the Worklogs tab counts worklogs only');

    // The Summary tab: time worked, and time off apart from it.
    const breakdown = panel.querySelector('#selectedDaySummary').querySelector('.day-summary-breakdown');
    assert.deepEqual(breakdown.children.map((el) => el.textContent), ['Time worked', '4h 00m', 'Time off', 'Annual Leave \u00b7 Full day']);
  });

  it('shows a multi-day entry on each of its days, with its dates, and a day off without worklogs too', () => {
    const periods = [period({ id: 'trip', startDate: '2026-12-21', endDate: '2026-12-23', reason: 'personal', scope: SITE_ACME })];
    for (const key of ['2026-12-21', '2026-12-22', '2026-12-23']) {
      const { container } = show({ periods, selectedDateKey: key });
      const panel = container.querySelector('.day-panel');
      assert.equal(panel.querySelector('.time-off-entry-meta').textContent, 'Mon, Dec 21 \u2013 Wed, Dec 23, 2026 \u00b7 3 calendar days',
        'its calendar days alone when its working days can\'t be counted; nothing said of the connection in use');
      assert.equal(panel.querySelector('.day-panel-meta').textContent, '0 worklogs \u2022 0h 00m worked');
      // No worklogs: the entry, then the empty state, and no tabs.
      const body = panel.querySelector('.day-panel-body');
      assert.deepEqual(body.children.map((el) => el.className), ['time-off-entries', 'empty-day-placeholder']);
    }
    // With its working days, as the time off panel and Timesheet History count them.
    const counted = show({ periods, selectedDateKey: '2026-12-22', timeOffWorkingDays: (entry) => (entry.id === 'trip' ? 2 : null) });
    assert.equal(counted.container.querySelector('.time-off-entry-meta').textContent,
      'Mon, Dec 21 \u2013 Wed, Dec 23, 2026 \u00b7 3 calendar days \u00b7 2 working days');
    const one = show({ periods, selectedDateKey: '2026-12-22', timeOffWorkingDays: () => 1 });
    assert.match(one.container.querySelector('.time-off-entry-meta').textContent, /\u00b7 1 working day$/);
    const { container } = show({ periods, selectedDateKey: '2026-12-24' });
    assert.equal(container.querySelector('.time-off-entry'), null);
    assert.equal(container.querySelector('.day-panel-meta').textContent, '1 worklog \u2022 4h 00m total', 'a day without time off as always');
    assert.equal(container.querySelector('.day-summary-breakdown'), null);
  });

  it('keeps past entries in the timesheet: a week long over still shows them, editable', () => {
    const periods = [period({ id: 'old', startDate: '2025-08-04', endDate: '2025-08-08', reason: 'sick' })];
    const { container, calls } = show({ periods, monday: new Date(2025, 7, 4), selectedDateKey: '2025-08-06', raw: [] });
    assert.deepEqual(['2025-08-04', '2025-08-05', '2025-08-06', '2025-08-07', '2025-08-08'].map((key) => badges(container, key).includes('badge-time-off')), [true, true, true, true, true]);
    container.querySelector('.time-off-edit-btn').click();
    assert.deepEqual(calls.edited, ['old']);
  });

  it('edits and deletes an entry from its buttons, and records none from the day (Time Off is in the calendar navigation)', () => {
    const { container, calls } = show({ periods: [period({ id: 'leave', startDate: '2026-12-24', endDate: '2026-12-24' })], editingTimeOffId: 'leave' });
    const side = container.querySelector('.day-panel-side');
    assert.deepEqual(side.children.map((el) => el.className), ['day-panel-total has-time target-off'], 'the total alone (no Add worklog without its handler)');
    assert.equal(container.querySelector('.day-time-off-btn'), null);
    const entry = container.querySelector('.time-off-entry');
    assert.ok(entry.classList.contains('is-editing'), 'the entry open in the panel');
    assert.equal(entry.querySelector('.time-off-edit-btn').getAttribute('aria-label'), 'Edit time off: Annual Leave, Thu, Dec 24, 2026');
    entry.querySelector('.time-off-edit-btn').click();
    entry.querySelector('.time-off-delete-btn').click();
    assert.deepEqual(calls.edited, ['leave']);
    assert.deepEqual(calls.deleted, ['leave']);
    assert.deepEqual(calls.worklogEdits, [], 'never a worklog\'s');
  });

  it('has no buttons without their handlers (display only)', () => {
    const container = h('div');
    const week = weekWith(MONDAY);
    const timeOff = timeOffByDate([period({ startDate: '2026-12-21', endDate: '2026-12-21' })], keysOf(MONDAY));
    renderWeek(container, week, { selectedDateKey: '2026-12-21', onSelectDay: () => {}, timeOff, dayExpanded: true });
    assert.equal(container.querySelector('.day-time-off-btn'), null);
    assert.ok(container.querySelector('.time-off-entry'));
    assert.equal(container.querySelector('.time-off-entry').querySelector('.worklog-actions'), null);
  });

  it('takes the targets off only the connection\'s working days, and switching connections follows', () => {
    const periods = normalizeTimeOff([
      period({ id: 'all', startDate: '2026-12-21', endDate: '2026-12-21' }),
      period({ id: 'acme', startDate: '2026-12-22', endDate: '2026-12-22', scope: SITE_ACME }),
      period({ id: 'dc', startDate: '2026-12-23', endDate: '2026-12-23', scope: SITE_DC })
    ]);
    const forSite = (site) => {
      const { container, targets } = show({ periods: periodsForSite(periods, site), raw: [], selectedDateKey: '2026-12-21' });
      return { container, expected: targets.expectedSeconds / HOUR };
    };
    const acme = forSite(SITE_ACME);
    assert.equal(acme.expected, 18, '30h less Monday and Tuesday');
    assert.deepEqual(['2026-12-21', '2026-12-22', '2026-12-23'].map((key) => badges(acme.container, key).includes('badge-time-off')), [true, true, false]);
    const dc = forSite(SITE_DC);
    assert.equal(dc.expected, 18, '30h less Monday and Wednesday');
    assert.deepEqual(['2026-12-21', '2026-12-22', '2026-12-23'].map((key) => badges(dc.container, key).includes('badge-time-off')), [true, false, true]);
  });

  it('styles the badge like Today\'s, the entries like the worklogs\' container, and Time Off like Sync', () => {
    const css = readFileSync(new URL('../options.css', import.meta.url), 'utf8');
    assert.match(css, /\.badge-today,\n\.badge-time-off \{/);
    assert.match(css, /\.btn\.btn-time-off,\n\.btn\.btn-refresh \{\n  padding: 6px 12px;\n  font-size: 12px;\n\}/);
    assert.match(css, /\.btn-time-off \.icon,\n\.btn-refresh \.icon \{/);
    assert.doesNotMatch(css, /day-time-off-btn/, 'no button in the day\'s panel');
    // Time off's gold, one pair of colors for each theme, everywhere it's marked.
    assert.match(css, /:root \{[^}]*--time-off: #e6c98a;\s*--time-off-bg: rgba\(230, 201, 138, 0\.13\);/);
    assert.match(css, /\[data-theme="light"\] \{[^}]*--time-off: #a66a00;\s*--time-off-bg: #fff1cc;/);
    for (const selector of ['.badge-time-off', '.time-off-entry-icon', '.time-off-entry-badge', '.worklog-history-time-off-badge']) {
      // Its last rule: the badge's follows the one it shares with Today's.
      const rule = [...css.matchAll(new RegExp(`\\n${selector.replace(/\./g, '\\.')} \\{([^}]*)\\}`, 'g'))].at(-1)?.[1] ?? '';
      assert.match(rule, /color: var\(--time-off\);/, selector);
      assert.match(rule, /background-color: var\(--time-off-bg\);/, selector);
    }
    for (const selector of ['.day-time-off', '.day-panel-time-off-icon']) {
      assert.match(css.match(new RegExp(`\\n${selector.replace(/\./g, '\\.')} \\{([^}]*)\\}`))?.[1] ?? '', /color: var\(--time-off\);/, selector);
    }
    assert.match(css, /\.time-off-entries \{[^}]*border: 1px solid var\(--border-color\);[^}]*border-radius: var\(--radius-md\);/);
    assert.match(css, /\.time-off-entry \{[^}]*grid-template-columns: minmax\(0, 1fr\) auto;/);
    // The icon centered on the whole text block (reason, days, description), not its first line.
    assert.match(css, /\.time-off-entry-main \{[^}]*display: flex;[^}]*align-items: center;/);
  });
});

describe('Time Off - panel', () => {
  let restoreDocument;
  beforeEach(() => { restoreDocument = installFakeDocument(); });
  afterEach(() => restoreDocument());

  const CONNECTIONS = [
    { site: SITE_ACME, name: 'acme.atlassian.net · Cloud' },
    { site: SITE_DC, name: 'jira.acme.example · Data Center' }
  ];

  function open({ entry = null, dateKey = '2026-12-22', onSave, onDelete, workingDays } = {}) {
    const root = h('aside', { class: 'worklog-editor hidden' });
    const saved = [];
    const closed = [];
    let deleted = 0;
    let ids = 0;
    const panel = openTimeOffEditor(root, {
      entry,
      dateKey,
      connections: CONNECTIONS,
      newId: () => `new-${++ids}`,
      onSave: onSave ?? (async (value) => { saved.push(value); }),
      onDelete: onDelete ?? (async () => { deleted++; }),
      onClose: (reason) => closed.push(reason),
      workingDays: workingDays ?? ((value) => periodDays(value).filter((day) => day.date.getDay() % 6 !== 0).length)
    });
    return { root, panel, saved, closed, deleted: () => deleted };
  }
  const field = (view, id) => view.root.querySelector(`#${id}`);
  const action = (view, name) => view.root.querySelector(`[data-action="${name}"]`);
  const set = (view, id, value) => {
    const input = field(view, id);
    input.value = value;
    input.dispatchEvent({ type: input.localName === 'select' ? 'change' : 'input' });
  };
  const submit = async (view) => {
    view.root.querySelector('form').dispatchEvent({ type: 'submit' });
    await new Promise((resolve) => setImmediate(resolve));
  };

  it('records a single day, starting on the selected day, for every connection', async () => {
    const view = open();
    assert.equal(view.root.querySelector('.editor-title').textContent, 'Record time off');
    assert.equal(field(view, 'timeOffStart').value, '2026-12-22');
    assert.equal(field(view, 'timeOffEnd').value, '2026-12-22');
    assert.equal(field(view, 'timeOffReason').value, 'annual');
    assert.equal(field(view, 'timeOffScope').value, TIME_OFF_ALL_CONNECTIONS);
    assert.deepEqual(field(view, 'timeOffReason').children.map((el) => el.textContent), ['Annual Leave', 'Personal Leave', 'Sick Leave', 'Other']);
    assert.deepEqual(field(view, 'timeOffScope').children.map((el) => el.textContent), ['All connections', 'acme.atlassian.net · Cloud', 'jira.acme.example · Data Center']);
    assert.equal(view.root.querySelector('[data-days]').textContent, '1 calendar day \u00b7 1 working day');
    assert.equal(action(view, 'delete'), null, 'nothing to delete yet');
    assert.equal(view.panel.mode, 'time-off');
    assert.equal(view.panel.worklogId, null);
    assert.equal(view.panel.isDirty, false);
    await submit(view);
    assert.deepEqual(view.saved, [{ id: 'new-1', startDate: '2026-12-22', endDate: '2026-12-22', reason: 'annual', scope: 'all', description: '' }]);
    assert.deepEqual(view.closed, ['saved']);
  });

  it('records several days for one connection, with a reason and a description', async () => {
    const view = open();
    set(view, 'timeOffEnd', '2026-12-28');
    assert.equal(view.root.querySelector('[data-days]').textContent, '7 calendar days \u00b7 5 working days');
    set(view, 'timeOffReason', 'sick');
    set(view, 'timeOffScope', SITE_DC);
    set(view, 'timeOffDescription', '  Flu  ');
    assert.equal(view.panel.isDirty, true);
    await submit(view);
    assert.deepEqual(view.saved, [{ id: 'new-1', startDate: '2026-12-22', endDate: '2026-12-28', reason: 'sick', scope: SITE_DC, description: 'Flu' }]);
  });

  it('checks the dates before saving, and moves the last day with a first day picked after it', async () => {
    const view = open();
    set(view, 'timeOffEnd', '2026-12-20');
    await submit(view);
    assert.deepEqual(view.saved, []);
    assert.equal(view.root.querySelector('#timeOffEndError').textContent, "The last day can't be before the first.");
    assert.equal(field(view, 'timeOffEnd').getAttribute('aria-invalid'), 'true');
    assert.equal(view.root.querySelector('[data-days]').textContent, '');
    set(view, 'timeOffStart', '2026-12-30');
    assert.equal(field(view, 'timeOffEnd').value, '2026-12-30');
    assert.equal(view.root.querySelector('#timeOffEndError').textContent, '', 'fixed');
    set(view, 'timeOffStart', '');
    await submit(view);
    assert.equal(view.root.querySelector('#timeOffStartError').textContent, 'Enter the first day off.');
    assert.deepEqual(view.saved, []);
  });

  it('edits an entry, keeping its ID; Save needs a change', async () => {
    const entry = period({ id: 'leave', startDate: '2026-12-24', endDate: '2026-12-24', description: 'Eve' });
    const view = open({ entry });
    assert.equal(view.root.querySelector('.editor-title').textContent, 'Edit time off');
    assert.equal(view.panel.timeOffId, 'leave');
    assert.equal(field(view, 'timeOffDescription').value, 'Eve');
    assert.equal(action(view, 'save').disabled, true);
    set(view, 'timeOffEnd', '2026-12-25');
    assert.equal(action(view, 'save').disabled, false);
    await submit(view);
    assert.deepEqual(view.saved, [{ ...entry, endDate: '2026-12-25' }]);
    assert.deepEqual(view.closed, ['saved']);
  });

  it('deletes an entry after asking, and stays open, saying so, when it couldn\'t', async () => {
    const view = open({ entry: period({ id: 'leave', startDate: '2026-12-24', endDate: '2026-12-24' }) });
    action(view, 'delete').click();
    assert.equal(view.root.querySelector('[data-confirm="delete"]').classList.contains('hidden'), false);
    action(view, 'keep-entry').click();
    assert.equal(view.root.querySelector('[data-confirm="delete"]').classList.contains('hidden'), true);
    action(view, 'delete').click();
    action(view, 'confirm-delete').click();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(view.deleted(), 1);
    assert.deepEqual(view.closed, ['deleted']);

    const failing = open({ entry: period({ id: 'x', startDate: '2026-12-24', endDate: '2026-12-24' }), onDelete: async () => { throw new Error('quota'); } });
    action(failing, 'delete').click();
    action(failing, 'confirm-delete').click();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(failing.root.querySelector('[data-submit-error]').textContent, DELETE_FAILED_MESSAGE);
    assert.deepEqual(failing.closed, []);
  });

  it('stays open with the form when saving fails', async () => {
    const view = open({ onSave: async () => { throw new Error('quota'); } });
    await submit(view);
    assert.equal(view.root.querySelector('[data-submit-error]').textContent, SAVE_FAILED_MESSAGE);
    assert.equal(view.root.querySelector('.editor-submit-error').classList.contains('hidden'), false);
    assert.deepEqual(view.closed, []);
  });

  it('asks before discarding changes, as the worklog panel does', () => {
    const view = open();
    set(view, 'timeOffDescription', 'Trip');
    assert.equal(view.panel.requestClose(), false);
    assert.equal(view.root.querySelector('[data-confirm="discard"]').classList.contains('hidden'), false);
    action(view, 'keep-editing').click();
    assert.deepEqual(view.closed, []);
    action(view, 'cancel').click();
    action(view, 'discard').click();
    assert.deepEqual(view.closed, ['closed']);

    const untouched = open();
    assert.equal(untouched.panel.requestClose(), true);
    assert.deepEqual(untouched.closed, ['closed']);
  });

  it('keeps the scope of an entry for a connection that\'s no longer saved', () => {
    const view = open({ entry: period({ id: 'old', startDate: '2026-12-24', endDate: '2026-12-24', scope: 'cloud|https://old.atlassian.net' }) });
    assert.equal(field(view, 'timeOffScope').value, 'cloud|https://old.atlassian.net');
    assert.equal(field(view, 'timeOffScope').children.at(-1).textContent, 'old.atlassian.net (removed connection)');
    assert.equal(scopeName(TIME_OFF_ALL_CONNECTIONS, CONNECTIONS), 'All connections');
    assert.equal(scopeName(SITE_DC, CONNECTIONS), 'jira.acme.example · Data Center');
  });

  it('confirms a delete from the trash button with the entry\'s reason and dates', () => {
    const body = renderDeleteWorklogDialog({ rows: [['Reason', 'Annual Leave · Trip'], ['Dates', 'Mon, Dec 21 – Wed, Dec 23, 2026']] },
      { title: 'Delete time off?', text: 'Its working days get their targets back.', confirm: 'Delete time off', busy: 'Deleting…' });
    assert.deepEqual(body.querySelector('dl').children.map((el) => el.textContent), ['Reason', 'Annual Leave · Trip', 'Dates', 'Mon, Dec 21 – Wed, Dec 23, 2026']);
    assert.equal(body.querySelector('.confirm-dialog-title').textContent, 'Delete time off?');
  });
});

describe('Time Off - page', () => {
  it('is recorded from the calendar navigation, no longer in Settings, and the week follows any change', () => {
    const html = readFileSync(new URL('../options.html', import.meta.url), 'utf8');
    const js = readFileSync(new URL('../options.js', import.meta.url), 'utf8');
    const nav = html.slice(html.indexOf('<div class="week-nav-bar">'), html.indexOf('<!-- Alert / Notice Containers -->'));
    assert.doesNotMatch(html.replace(nav, ''), /timeOff|Time Off/, 'no Settings section');
    // Time Off, then Sync, on the right of the calendar navigation.
    const actions = nav.slice(nav.indexOf('<div class="week-nav-side week-actions">'));
    const button = actions.match(/<button type="button" id="recordTimeOffBtn" class="btn btn-secondary btn-time-off" title="Record time off">[\s\S]*?<\/button>/)?.[0];
    assert.ok(button, 'in the actions, beside Sync');
    assert.match(button, /<span>Time Off<\/span>/, 'labelled');
    assert.match(button, /<svg class="icon"[^>]*aria-hidden="true">/);
    assert.ok(actions.indexOf('id="recordTimeOffBtn"') < actions.indexOf('id="refreshWorklogsBtn"'), 'before Sync');
    // It opens the panel on the selected day, whichever day that is (no day to pick first).
    assert.match(js, /recordTimeOffBtn\.addEventListener\('click', \(\) => \{\n  startRecordTimeOff\(\);\n\}\);/);
    assert.match(js, /function startRecordTimeOff\(\) \{\n  openTimeOffPanel\(\{ dateKey: selectedDateKey \}\);\n\}/);
    assert.doesNotMatch(js, /onRecordTimeOff/, 'nothing in the day\'s panel');
    assert.match(js, /onEditTimeOff: editTimeOffEntry,/);
    assert.match(js, /onDeleteTimeOff: confirmDeleteTimeOff,/);
    assert.match(js, /editingTimeOffId: worklogEditor\?\.timeOffId,\n\s*timeOffWorkingDays,/, 'the day\'s list counts working days as the panel does');
    assert.match(js, /worklogEditor = openTimeOffEditor\(worklogEditorRoot, \{/, 'in the worklog panel\'s place');
    assert.match(js, /timeOff: timeOffForWeek\(week\)/);
    assert.match(js, /timeOff: timeOffForWeek\(aggregatedData\),/);
    assert.match(js, /if \(!\('timeOff' in changes\)\) return;/);
  });
});

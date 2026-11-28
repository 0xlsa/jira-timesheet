// Local dates throughout; pin a time zone so they're the same on every machine.
process.env.TZ = 'Europe/London';

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDocument } from './support/fakeDom.js';
import { h } from '../src/ui/dom.js';
import {
  getWeekStart, getMondayOfWeek, getIsoWeek, getIsoWeekOfWeek, normalizeFirstDayOfWeek, getLocalDateKey,
  getWeekDays, getWeekRange, formatWeekRange, aggregateWorklogsByWeek, buildEmptyWeek, FIRST_DAYS_OF_WEEK
} from '../src/worklog/worklogUtils.js';
import { createSettingsStore, normalizeSettings } from '../src/settings/settingsStore.js';
import { createMemoryStorageArea } from '../src/compat/browser-api.js';
import { createCalendarPreferences } from '../src/ui/calendarPreferences.js';
import { createWorkingHoursSettings } from '../src/ui/workingHoursSettings.js';
import { defaultWorkingHours, normalizeWorkingHours, evaluateWeek, weekdayOrder, WEEKDAYS } from '../src/worklog/workingHours.js';
import { renderWeek } from '../src/ui/weekView.js';
import { handleFetchWorklogs } from '../background.js';

const key = getLocalDateKey;
const day = (dateKey, hours = 12) => {
  const [year, month, date] = dateKey.split('-').map(Number);
  return new Date(year, month - 1, date, hours);
};
const startKey = (dateKey, firstDayOfWeek) => key(getWeekStart(day(dateKey), firstDayOfWeek));

describe('Week start - the first day of the week', () => {
  it('is Monday unless Sunday was chosen, also for missing or unknown values', () => {
    assert.deepEqual(FIRST_DAYS_OF_WEEK, ['monday', 'sunday']);
    assert.equal(normalizeFirstDayOfWeek('sunday'), 'sunday');
    for (const value of ['monday', undefined, null, '', 'Sunday', 'saturday', 0, 1, {}]) {
      assert.equal(normalizeFirstDayOfWeek(value), 'monday', String(value));
    }
  });

  it('starts every day\'s week on its Monday, or on its Sunday', () => {
    // Sunday 22 to Saturday 28 November 2026, and Sunday the 29th.
    const days = ['2026-11-22', '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29'];
    assert.deepEqual(days.map((d) => startKey(d, 'monday')),
      ['2026-11-16', '2026-11-23', '2026-11-23', '2026-11-23', '2026-11-23', '2026-11-23', '2026-11-23', '2026-11-23']);
    assert.deepEqual(days.map((d) => startKey(d, 'sunday')),
      ['2026-11-22', '2026-11-22', '2026-11-22', '2026-11-22', '2026-11-22', '2026-11-22', '2026-11-22', '2026-11-29']);
    assert.equal(startKey('2026-11-25'), '2026-11-23', 'Monday by default');
  });

  it('is midnight local time on that day, and the same as getMondayOfWeek() for Monday', () => {
    const start = getWeekStart(new Date(2026, 10, 28, 23, 59, 59, 999), 'sunday');
    assert.deepEqual([start.getDay(), start.getHours(), start.getMinutes(), start.getSeconds(), start.getMilliseconds()], [0, 0, 0, 0, 0]);
    for (let d = new Date(2026, 0, 1); d.getFullYear() === 2026; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
      assert.equal(key(getWeekStart(d, 'monday')), key(getMondayOfWeek(d)), d.toDateString());
    }
  });

  it('crosses month and year boundaries', () => {
    assert.equal(startKey('2026-11-01', 'monday'), '2026-10-26', 'a Sunday, in October\'s week');
    assert.equal(startKey('2026-11-01', 'sunday'), '2026-11-01', 'a Sunday starts its own week');
    assert.equal(startKey('2026-12-01', 'sunday'), '2026-11-29');
    assert.equal(startKey('2027-01-01', 'monday'), '2026-12-28');
    assert.equal(startKey('2027-01-01', 'sunday'), '2026-12-27');
    assert.equal(startKey('2027-01-02', 'sunday'), '2026-12-27', 'Saturday, the last day of a week across New Year');
    assert.equal(startKey('2027-01-03', 'sunday'), '2027-01-03');
    assert.equal(startKey('2028-02-29', 'sunday'), '2028-02-27', 'a leap day');
    assert.equal(startKey('2028-03-04', 'sunday'), '2028-02-27');
  });

  it('is never shifted by a daylight-saving change, in any time zone, as weeks go by', () => {
    const zone = process.env.TZ;
    try {
      for (const tz of ['Europe/Berlin', 'America/Sao_Paulo', 'America/New_York', 'Australia/Sydney', 'Pacific/Auckland']) {
        process.env.TZ = tz;
        for (const firstDayOfWeek of ['monday', 'sunday']) {
          // The week buttons: seven calendar days at a time, from a first day, through two years.
          const start = getWeekStart(new Date(2026, 0, 1), firstDayOfWeek);
          for (let i = 0; i < 104; i++) {
            assert.equal(start.getDay(), firstDayOfWeek === 'sunday' ? 0 : 1, `${tz} ${firstDayOfWeek} ${start.toDateString()}`);
            assert.equal(start.getHours(), 0, `${tz} ${start.toDateString()}`);
            assert.equal(key(getWeekStart(start, firstDayOfWeek)), key(start));
            const { sunday: end } = getWeekRange(start);
            assert.equal(end.getDay(), firstDayOfWeek === 'sunday' ? 6 : 0, 'six days later');
            start.setDate(start.getDate() + 7);
          }
        }
      }
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });

  it('throws for an invalid date', () => {
    assert.throws(() => getWeekStart('not a date', 'sunday'), /Invalid date provided to getWeekStart/);
  });
});

describe('Week start - weeks starting on Sunday', () => {
  const SUNDAY = new Date(2026, 9, 25); // Sunday 25 October 2026, the day Europe's clocks go back

  it('lists the days from Sunday to Saturday', () => {
    const days = getWeekDays(SUNDAY, new Date(2026, 9, 28));
    assert.deepEqual(days.map((d) => [d.dateKey, d.shortDayName]), [
      ['2026-10-25', 'Sun'], ['2026-10-26', 'Mon'], ['2026-10-27', 'Tue'], ['2026-10-28', 'Wed'],
      ['2026-10-29', 'Thu'], ['2026-10-30', 'Fri'], ['2026-10-31', 'Sat']
    ]);
    assert.equal(days.find((d) => d.isToday).dateKey, '2026-10-28');
  });

  it('loads the week from Sunday 00:00 to Saturday 23:59:59.999, labeled by those days', () => {
    const { monday: start, sunday: end } = getWeekRange(SUNDAY);
    assert.equal(start.toString(), new Date(2026, 9, 25, 0, 0, 0, 0).toString());
    assert.equal(end.toString(), new Date(2026, 9, 31, 23, 59, 59, 999).toString());
    assert.equal(formatWeekRange(start, end), 'Oct 25 – 31, 2026');
    const newYear = getWeekRange(new Date(2026, 11, 27));
    assert.equal(formatWeekRange(newYear.monday, newYear.sunday), 'Dec 27, 2026 – Jan 2, 2027');
  });

  it('totals the worklogs of its seven days only', () => {
    const at = (dateKey, hours) => day(dateKey, hours).toISOString();
    const week = aggregateWorklogsByWeek([
      { id: '1', started: at('2026-10-24', 18), timeSpentSeconds: 3600 }, // Saturday before
      { id: '2', started: at('2026-10-25', 9), timeSpentSeconds: 1800 }, // Sunday, the first day
      { id: '3', started: at('2026-10-31', 23), timeSpentSeconds: 7200 }, // Saturday, the last day
      { id: '4', started: at('2026-11-01', 0), timeSpentSeconds: 600 } // Sunday after
    ], getWeekDays(SUNDAY));
    assert.equal(week.weekTotalSeconds, 9000);
    assert.equal(week.totalWorklogsCount, 2);
    assert.deepEqual(week.weekDays.map((d) => d.totalDurationSeconds), [1800, 0, 0, 0, 0, 0, 7200]);
  });

  it('sets each day\'s target by its weekday, so the weekly target is the same as from Monday', () => {
    const hours = defaultWorkingHours();
    const fromSunday = evaluateWeek(buildEmptyWeek(new Date(2026, 10, 22)).weekDays, hours, { todayKey: '2026-11-01' });
    const fromMonday = evaluateWeek(buildEmptyWeek(new Date(2026, 10, 23)).weekDays, hours, { todayKey: '2026-11-01' });
    assert.equal(fromSunday.expectedSeconds, 40 * 3600);
    assert.equal(fromMonday.expectedSeconds, 40 * 3600);
    assert.equal(fromSunday.days.get('2026-11-22').targetSeconds, 0, 'Sunday is off');
    assert.equal(fromSunday.days.get('2026-11-23').targetSeconds, 8 * 3600, 'Monday is a working day');
    assert.equal(fromSunday.days.get('2026-11-28').targetSeconds, 0, 'Saturday is off');
  });

  it('reports a week\'s schedule so far from its own first day', () => {
    // Sunday 22 to Saturday 28 November, today Wednesday the 25th: Monday and Tuesday are over.
    const week = buildEmptyWeek(new Date(2026, 10, 22));
    const targets = evaluateWeek(week.weekDays, defaultWorkingHours(), { todayKey: '2026-11-25' });
    assert.equal(targets.timing, 'current');
    assert.equal(targets.schedule.expectedSeconds, 16 * 3600);
    assert.equal(evaluateWeek(week.weekDays, defaultWorkingHours(), { todayKey: '2026-11-21' }).timing, 'future', 'Saturday the 21st is the week before');
    assert.equal(evaluateWeek(week.weekDays, defaultWorkingHours(), { todayKey: '2026-11-29' }).timing, 'past', 'Sunday the 29th is the week after');
  });
});

describe('Week start - ISO 8601 week numbers', () => {
  const weekOf = (dateKey) => getIsoWeekOfWeek(day(dateKey, 0));

  it('numbers a week starting on Monday exactly as ISO 8601 numbers that Monday', () => {
    for (let monday = new Date(2015, 0, 5); monday.getFullYear() <= 2035; monday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 7)) {
      assert.deepEqual(getIsoWeekOfWeek(monday), getIsoWeek(monday), monday.toDateString());
    }
  });

  it('numbers a week starting on Sunday by its Monday to Saturday, never by its Sunday', () => {
    assert.deepEqual(weekOf('2026-11-22'), { week: 48, year: 2026 }, 'Sunday 22 November: its Sunday alone is in week 47');
    assert.deepEqual(getIsoWeek(day('2026-11-22')), { week: 47, year: 2026 }, 'the ISO rules themselves are unchanged');
    for (let sunday = new Date(2015, 0, 4); sunday.getFullYear() <= 2035; sunday = new Date(sunday.getFullYear(), sunday.getMonth(), sunday.getDate() + 7)) {
      const monday = new Date(sunday.getFullYear(), sunday.getMonth(), sunday.getDate() + 1);
      assert.deepEqual(getIsoWeekOfWeek(sunday), getIsoWeek(monday), sunday.toDateString());
    }
  });

  it('follows the ISO week-year around New Year', () => {
    assert.deepEqual(weekOf('2025-12-28'), { week: 1, year: 2026 }, 'Sunday 28 December 2025: Monday the 29th starts week 1 of 2026');
    assert.deepEqual(weekOf('2026-12-27'), { week: 53, year: 2026 }, 'Sunday 27 December 2026 to Saturday 2 January 2027');
    assert.deepEqual(weekOf('2027-01-03'), { week: 1, year: 2027 });
    assert.deepEqual(weekOf('2020-12-27'), { week: 53, year: 2020 });
    assert.deepEqual(weekOf('2021-01-03'), { week: 1, year: 2021 });
    assert.deepEqual(weekOf('2024-12-29'), { week: 1, year: 2025 });
  });

  it('heads the Weekly Summary with that number and the Sunday-to-Saturday dates', () => {
    const restore = installFakeDocument();
    try {
      const container = h('div', {});
      renderWeek(container, buildEmptyWeek(new Date(2026, 11, 27)), { selectedDateKey: '2026-12-30', onSelectDay: () => {}, view: 'weekly' });
      const weekly = container.querySelector('#weeklySummaryView');
      assert.equal(weekly.querySelector('.week-summary-title').textContent, 'Week 53 · 27 December 2026 – 2 January 2027');
      assert.deepEqual(weekly.querySelectorAll('.week-daily-row').map((row) => row.dataset.dateKey)[0], '2026-12-27');
      assert.deepEqual(container.querySelectorAll('.day-card').map((card) => card.getAttribute('data-date-key')),
        ['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    } finally {
      restore();
    }
  });
});

describe('Week start - saved setting', () => {
  it('reads as Monday for existing users, and for anything but Sunday', () => {
    assert.equal(normalizeSettings({}).firstDayOfWeek, 'monday');
    assert.equal(normalizeSettings({ jiraBaseUrl: 'https://acme.atlassian.net', token: 't', workingHours: {} }).firstDayOfWeek, 'monday');
    assert.equal(normalizeSettings({ firstDayOfWeek: 'sunday' }).firstDayOfWeek, 'sunday');
    assert.equal(normalizeSettings({ firstDayOfWeek: 'friday' }).firstDayOfWeek, 'monday');
  });

  it('is saved on its own, and kept when the other settings are saved', async () => {
    const storage = createMemoryStorageArea();
    const store = createSettingsStore(storage);
    await store.saveWorkingHours(defaultWorkingHours());
    assert.equal((await store.load()).firstDayOfWeek, 'monday');
    await store.saveFirstDayOfWeek('sunday');
    assert.deepEqual(await storage.get(['firstDayOfWeek']), { firstDayOfWeek: 'sunday' });
    await store.save({ deploymentType: 'cloud', email: 'a@b.co', baseUrlsByType: { cloud: 'https://acme.atlassian.net', server: '' }, tokensByType: { cloud: 't', server: '' } });
    await store.saveWorkingHours(defaultWorkingHours());
    const settings = await store.load();
    assert.equal(settings.firstDayOfWeek, 'sunday');
    assert.equal(settings.jiraBaseUrl, 'https://acme.atlassian.net', 'the other settings are kept');
    await store.saveFirstDayOfWeek('tuesday');
    assert.equal((await store.load()).firstDayOfWeek, 'monday', 'anything else is saved as Monday');
  });
});

describe('Week start - Calendar Preferences section', () => {
  let restoreDocument;
  before(() => { restoreDocument = installFakeDocument(); });
  after(() => restoreDocument());

  function createSection() {
    const radios = [h('input', { type: 'radio', name: 'firstDayOfWeek', value: 'monday' }), h('input', { type: 'radio', name: 'firstDayOfWeek', value: 'sunday' })];
    const timeFormatRadios = [h('input', { type: 'radio', name: 'timeFormat', value: '24h' }), h('input', { type: 'radio', name: 'timeFormat', value: '12h' })];
    const primaryCountryIndicatorSelect = h('select', {});
    const summary = h('span', {});
    const changes = [];
    const timeFormatChanges = [];
    const section = createCalendarPreferences({ weekStartRadios: radios, timeFormatRadios, primaryCountryIndicatorSelect, summary }, {
      onFirstDayOfWeekChange: (value) => changes.push(value),
      onTimeFormatChange: (value) => timeFormatChanges.push(value)
    });
    const pick = (group, index) => {
      group.forEach((radio, i) => { radio.checked = i === index; });
      group[index].dispatchEvent({ type: 'change' });
    };
    const choose = (index) => pick(radios, index);
    const chooseTimeFormat = (index) => pick(timeFormatRadios, index);
    return { radios, timeFormatRadios, summary, changes, timeFormatChanges, section, choose, chooseTimeFormat };
  }

  it('shows Monday and 24-hour until told otherwise, and both in its header', () => {
    const { radios, timeFormatRadios, summary, section } = createSection();
    assert.deepEqual(radios.map((r) => r.checked), [true, false]);
    assert.deepEqual(timeFormatRadios.map((r) => r.checked), [true, false]);
    assert.equal(summary.textContent, 'Mon\u2013Sun \u00b7 24-hour');
    assert.equal(section.firstDayOfWeek, 'monday');
    assert.equal(section.timeFormat, '24h');
  });

  it('shows the saved choices without reporting a change', () => {
    const { radios, timeFormatRadios, summary, section, changes, timeFormatChanges } = createSection();
    section.fill({ firstDayOfWeek: 'sunday', timeFormat: '12h' });
    assert.deepEqual(radios.map((r) => r.checked), [false, true]);
    assert.deepEqual(timeFormatRadios.map((r) => r.checked), [false, true]);
    assert.equal(summary.textContent, 'Sun\u2013Sat \u00b7 12-hour');
    section.fill({ timeFormat: undefined });
    assert.equal(section.timeFormat, '24h', 'missing reads as 24-hour');
    assert.equal(section.firstDayOfWeek, 'sunday', 'a choice left out is kept');
    section.fill({ firstDayOfWeek: undefined });
    assert.equal(section.firstDayOfWeek, 'monday', 'missing reads as Monday');
    assert.deepEqual(changes, []);
    assert.deepEqual(timeFormatChanges, []);
  });

  it('reports each new first day of the week at once, and only a new one', () => {
    const { summary, section, changes, timeFormatChanges, choose } = createSection();
    choose(1);
    assert.deepEqual(changes, ['sunday']);
    assert.equal(summary.textContent, 'Sun\u2013Sat \u00b7 24-hour');
    assert.equal(section.firstDayOfWeek, 'sunday');
    choose(1);
    assert.deepEqual(changes, ['sunday'], 'the same day again changes nothing');
    choose(0);
    assert.deepEqual(changes, ['sunday', 'monday']);
    assert.deepEqual(timeFormatChanges, [], 'the time format is its own choice');
  });

  it('reports each new time format at once, and only a new one', () => {
    const { summary, section, changes, timeFormatChanges, chooseTimeFormat } = createSection();
    chooseTimeFormat(1);
    assert.deepEqual(timeFormatChanges, ['12h']);
    assert.equal(summary.textContent, 'Mon\u2013Sun \u00b7 12-hour');
    assert.equal(section.timeFormat, '12h');
    chooseTimeFormat(1);
    assert.deepEqual(timeFormatChanges, ['12h']);
    chooseTimeFormat(0);
    assert.deepEqual(timeFormatChanges, ['12h', '24h']);
    assert.deepEqual(changes, [], 'the first day of the week is its own choice');
  });

  it('is a collapsible section before Working Hours & Targets, with Monday and Sunday as a segmented control', () => {
    const html = readFileSync(new URL('../options.html', import.meta.url), 'utf8');
    const section = html.slice(html.indexOf('<section id="calendarPreferencesSection"'), html.indexOf('</section>', html.indexOf('<section id="calendarPreferencesSection"')));
    assert.ok(html.indexOf('id="calendarPreferencesSection"') > 0);
    assert.ok(html.indexOf('id="calendarPreferencesSection"') < html.indexOf('id="workingHoursSection"'), 'before Working Hours & Targets');
    assert.match(section, /class="connection-section calendar-preferences-section is-collapsed"/);
    assert.match(section, /<button type="button" id="calendarPreferencesToggle" class="connection-toggle" aria-expanded="false"\s+aria-controls="calendarPreferencesBody">/);
    assert.match(section, /<span class="connection-title">Calendar Preferences<\/span>/);
    assert.match(section, /<span id="weekStartLabel"[^>]*>Week starts on<\/span>/);
    assert.match(section, /class="week-start-control" role="radiogroup" aria-labelledby="weekStartLabel"/);
    assert.match(section, /<input type="radio" name="firstDayOfWeek" id="weekStartMonday" value="monday" checked>\s*<span class="week-start-btn">Monday<\/span>/);
    assert.match(section, /<input type="radio" name="firstDayOfWeek" id="weekStartSunday" value="sunday">\s*<span class="week-start-btn">Sunday<\/span>/);
    assert.ok(section.indexOf('weekStartMonday') < section.indexOf('weekStartSunday'), 'Monday first');
  });
});

describe('Week start - Working Hours & Targets weekdays', () => {
  let restoreDocument;
  before(() => { restoreDocument = installFakeDocument(); });
  after(() => restoreDocument());

  // Sunday to Thursday, 8 hours a day (stored Monday first).
  const SUNDAY_TO_THURSDAY = normalizeWorkingHours({
    enabled: true,
    days: [480, 480, 480, 480, 0, 0, 480].map((minutes) => ({ enabled: minutes > 0, minutes })),
    overtimePercent: 25
  });

  function createSection(hours) {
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
      holidaysRow: h('div', { class: 'hidden' }),
      holidays: h('select', {}),
      error: h('div', { class: 'field-error' })
    };
    const changes = [];
    const section = createWorkingHoursSettings(elements, { onChange: (next) => changes.push(next) });
    section.fill(hours);
    const toggles = () => elements.days.querySelectorAll('.working-hours-day-toggle').map((t) => t.textContent);
    const preview = () => elements.overtimePreview.querySelectorAll('.working-hours-overtime-summary-days').map((days) => days.textContent);
    return { ...elements, section, changes, toggles, preview };
  }

  it('orders the weekdays from the first day of the week, keeping them stored Monday first', () => {
    assert.deepEqual(weekdayOrder('monday').map((i) => WEEKDAYS[i].short), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    assert.deepEqual(weekdayOrder('sunday').map((i) => WEEKDAYS[i].short), ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
    assert.deepEqual(weekdayOrder().map((i) => WEEKDAYS[i].short), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
  });

  it('shows the weekdays, the overtime preview, and the reference day from the first day of the week', () => {
    const view = createSection(SUNDAY_TO_THURSDAY);
    assert.deepEqual(view.toggles(), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    assert.deepEqual(view.preview(), ['Mon–Thu, Sun']);
    assert.equal(view.timeReference.textContent, 'on Mon (8h 00m)');

    view.section.setFirstDayOfWeek('sunday');
    assert.deepEqual(view.toggles(), ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
    assert.deepEqual(view.preview(), ['Sun–Thu']);
    assert.equal(view.timeReference.textContent, 'on Sun (8h 00m)');
    assert.equal(view.weekly.value, '40', 'the same schedule');
    assert.deepEqual(view.changes, [], 'nothing is saved');

    view.section.setFirstDayOfWeek('monday');
    assert.deepEqual(view.toggles(), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    assert.deepEqual(view.preview(), ['Mon–Thu, Sun']);
  });

  it('still changes the right weekday from its column, in either order', () => {
    const view = createSection(defaultWorkingHours());
    view.section.setFirstDayOfWeek('sunday');
    const sunday = view.days.querySelectorAll('.working-hours-day-toggle')[0];
    assert.equal(sunday.getAttribute('aria-label'), 'Sunday, working day');
    sunday.click();
    const saved = view.changes.at(-1);
    assert.equal(saved.days[6].enabled, true, 'Sunday is stored last');
    assert.equal(saved.days.filter((d) => d.enabled).length, 6);
  });
});

describe('Week start - background worklog requests', () => {
  const fetchFn = async (url) => {
    if (url.includes('/myself')) return { ok: true, status: 200, json: async () => ({ displayName: 'Worker', accountId: 'acc-1' }) };
    if (url.includes('/search')) return { ok: true, status: 200, json: async () => ({ startAt: 0, maxResults: 50, total: 0, issues: [] }) };
    throw new Error(`Unexpected url: ${url}`);
  };
  const payload = { baseUrl: 'https://test-company.atlassian.net', deploymentType: 'cloud', email: 'worker@example.com', token: 'api-token' };

  it('loads the current week from the first day of the week when no start date is given', async () => {
    const sunday = await handleFetchWorklogs({ ...payload, firstDayOfWeek: 'sunday' }, { fetchFn });
    assert.equal(sunday.success, true);
    assert.equal(sunday.weekDays[0].dayName, 'Sunday');
    assert.equal(sunday.weekDays[0].dateKey, key(getWeekStart(new Date(), 'sunday')));
    assert.equal(sunday.weekDays[6].dayName, 'Saturday');
    const monday = await handleFetchWorklogs(payload, { fetchFn });
    assert.equal(monday.weekDays[0].dayName, 'Monday', 'Monday without a first day of the week');
  });

  it('reads the saved first day of the week for FETCH_WORKLOGS', () => {
    const background = readFileSync(new URL('../background.js', import.meta.url), 'utf8');
    const handler = background.slice(background.indexOf("message.action === 'FETCH_WORKLOGS'"), background.indexOf('return true;', background.indexOf("message.action === 'FETCH_WORKLOGS'")));
    assert.match(handler, /createSettingsStore\(createPlatform\(\)\.storage\)\.load\(\)/);
    assert.match(handler, /handleFetchWorklogs\(message\.payload && \{ firstDayOfWeek, \.\.\.message\.payload \}\)/);
  });
});

describe('Week start - page wiring', () => {
  const options = readFileSync(new URL('../options.js', import.meta.url), 'utf8');
  const fn = (name) => {
    const start = options.indexOf(`function ${name}(`);
    return options.slice(start, options.indexOf('\n}\n', start));
  };

  it('has one definition of a week, from the saved first day of the week', () => {
    assert.match(options, /const weekStartOf = \(date\) => getWeekStart\(date, firstDayOfWeek\);/);
    assert.doesNotMatch(options, /getMondayOfWeek|currentMonday/);
    assert.equal([...options.matchAll(/firstDayOfWeek = day;/g)].length, 1, 'changed in applyFirstDayOfWeek() only');
  });

  it('keeps the selected day in the week shown when the first day of the week changes', () => {
    const apply = fn('applyFirstDayOfWeek');
    assert.match(apply, /workingHoursSettings\.setFirstDayOfWeek\(day\);/);
    assert.match(apply, /if \(day === firstDayOfWeek\) return false;/);
    assert.match(apply, /currentWeekStart = weekStartOf\(anchor\);/);
    assert.match(apply, /weekPicker\.close\(\);/);
  });

  it('applies the saved first day of the week before the first week loads, on every load, and from other tabs', () => {
    const initial = fn('loadSavedSettings');
    assert.ok(initial.indexOf('applyFirstDayOfWeek(settings.firstDayOfWeek);') > 0);
    assert.ok(initial.indexOf('applyFirstDayOfWeek(settings.firstDayOfWeek);') < initial.indexOf('loadAndRenderWorklogs({ initial: true });'));
    const load = fn('loadAndRenderWorklogs');
    assert.match(load, /if \(applyFirstDayOfWeek\(settings\.firstDayOfWeek\)\) \{\s*\(\{ monday, sunday \} = getWeekRange\(currentWeekStart\)\);/);
    assert.ok(load.indexOf('applyFirstDayOfWeek(') < load.indexOf('await loadWeek(client, { monday, sunday })'), 'before the week is fetched');
    assert.match(load, /if \(isReloadAfterBusy\) \{\s*isReloadAfterBusy = false;\s*loadAndRenderWorklogs\(\);/);
    assert.match(options, /if \(!\('firstDayOfWeek' in changes\)\) return;[\s\S]{0,300}if \(applyFirstDayOfWeek\(day\)\) loadAndRenderWorklogs\(\{ afterBusy: true \}\);/);
    assert.match(fn('fillSettingsForm'), /calendarPreferences\.fill\(\{ firstDayOfWeek: settings\.firstDayOfWeek, timeFormat: settings\.timeFormat, primaryCountryIndicator: settings\.primaryCountryIndicator \}\);/);
  });

  it('saves a new choice, then shows its week at once', () => {
    const wiring = options.slice(options.indexOf('const calendarPreferences = createCalendarPreferences({'));
    const block = wiring.slice(0, wiring.indexOf('\n});') + 4);
    assert.match(block, /await settingsStore\.saveFirstDayOfWeek\(day\);/);
    assert.match(block, /if \(applyFirstDayOfWeek\(day\)\) loadAndRenderWorklogs\(\{ afterBusy: true \}\);/);
    assert.match(block, /weekStartRadios: \[weekStartMonday, weekStartSunday\]/);
  });
});

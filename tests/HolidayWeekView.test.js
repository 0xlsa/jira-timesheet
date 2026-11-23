process.env.TZ = 'Europe/London';

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDocument, toHtml } from './support/fakeDom.js';
import { h } from '../src/ui/dom.js';
import { renderWeek, updateHolidays } from '../src/ui/weekView.js';
import { buildEmptyWeek } from '../src/worklog/worklogUtils.js';
import { buildHolidayIndicators } from '../src/holidays/holidayIcons.js';

// Monday 21 December 2026: Christmas is on the Friday, Boxing Day on the Saturday.
const MONDAY = new Date(2026, 11, 21);
const UK = buildHolidayIndicators([
  { date: '2026-12-25', name: 'Christmas Day' },
  { date: '2026-12-26', name: 'Boxing Day' },
  { date: '2026-12-26', name: "St. Stephen's Day" }
]);
const ITALY = buildHolidayIndicators([{ date: '2026-12-26', name: 'Santo Stefano' }]);
// Italy, South Africa, and Germany selected: Christmas in all three, the 26th in two, under two names.
const THREE = buildHolidayIndicators([
  { date: '2026-12-25', name: 'Christmas Day', countryCode: 'IT' },
  { date: '2026-12-25', name: 'Christmas Day', countryCode: 'ZA' },
  { date: '2026-12-25', name: 'Christmas Day', countryCode: 'DE' },
  { date: '2026-12-26', name: "St. Stephen's Day", countryCode: 'IT' },
  { date: '2026-12-26', name: 'Day of Goodwill', countryCode: 'ZA' },
  { date: '2026-12-26', name: "St. Stephen's Day", countryCode: 'DE' }
]);

describe('WeekView - public holidays', () => {
  let restoreDocument;
  beforeEach(() => { restoreDocument = installFakeDocument(); });
  afterEach(() => restoreDocument());

  function render(holidays) {
    const container = h('div');
    const week = buildEmptyWeek(MONDAY);
    renderWeek(container, week, { selectedDateKey: '2026-12-21', onSelectDay: () => {}, holidays });
    return { container, week };
  }

  const card = (container, dateKey) => container.querySelector(`.day-card[data-date-key="${dateKey}"]`);
  const iconsOn = (container) => container.querySelectorAll('.day-holiday').map((icon) => [icon.closest('.day-card').dataset.dateKey, icon.textContent]);

  it('shows one icon beside the weekday name on each holiday, with its name as the tooltip', () => {
    const { container } = render(UK);
    assert.deepEqual(iconsOn(container), [['2026-12-25', '🎄'], ['2026-12-26', '🎉']]);

    const christmas = card(container, '2026-12-25').querySelector('.day-holiday');
    assert.equal(christmas.getAttribute('title'), 'Christmas Day');
    assert.equal(christmas.getAttribute('aria-label'), 'Public holiday: Christmas Day');
    // The weekday name stays first (left); the icon is in the group on the right.
    const top = christmas.closest('.day-card-top');
    assert.equal(top.children[0].className, 'day-name');
    assert.equal(top.children[0].textContent, 'Fri');
    assert.equal(christmas.parentNode, top.children[1]);
    assert.equal(christmas.parentNode.className, 'day-card-end');
    assert.match(card(container, '2026-12-25').title, /· Christmas Day$/);

    // Two names on one date: one icon, both names.
    const boxingDay = card(container, '2026-12-26');
    assert.equal(boxingDay.querySelectorAll('.day-holiday').length, 1);
    assert.equal(boxingDay.querySelector('.day-holiday').getAttribute('title'), "Boxing Day / St. Stephen's Day");
  });

  it('puts the Today badge on the day number row, apart from the icon, and keeps it when the icons change', () => {
    const container = h('div');
    const week = buildEmptyWeek(MONDAY, new Date(2026, 11, 25));
    renderWeek(container, week, { selectedDateKey: '2026-12-21', onSelectDay: () => {}, holidays: UK });
    const friday = () => card(container, '2026-12-25');
    const end = () => friday().querySelector('.day-card-end').children.map((el) => el.className);
    const dateRow = () => friday().querySelector('.day-date-row').children.map((el) => [el.className, el.textContent]);
    assert.deepEqual(end(), ['day-holiday']);
    assert.deepEqual(dateRow(), [['day-date', '25'], ['badge-today', 'Today']]);
    const badge = friday().querySelector('.badge-today');

    updateHolidays(container, week, new Map());
    assert.deepEqual(end(), []);
    assert.equal(friday().querySelector('.badge-today'), badge, 'the badge is not rebuilt');

    updateHolidays(container, week, UK);
    assert.deepEqual(end(), ['day-holiday']);
    assert.deepEqual(dateRow(), [['day-date', '25'], ['badge-today', 'Today']]);
    assert.equal(container.querySelectorAll('.badge-today').length, 1);
  });

  it('shows the Today badge on a normal (non-holiday) day, and only the number on other days', () => {
    const container = h('div');
    renderWeek(container, buildEmptyWeek(MONDAY, new Date(2026, 11, 22)), { selectedDateKey: '2026-12-21', onSelectDay: () => {}, holidays: UK });
    const row = (dateKey) => card(container, dateKey).querySelector('.day-date-row').children.map((el) => el.className);
    assert.deepEqual(row('2026-12-22'), ['day-date', 'badge-today']);
    assert.deepEqual(row('2026-12-23'), ['day-date']);
    assert.equal(card(container, '2026-12-22').querySelector('.day-card-end').children.length, 0);
  });

  it('lays out the day number row with the Today badge at its right end', () => {
    const css = readFileSync(new URL('../options.css', import.meta.url), 'utf8');
    const rule = (selector) => css.match(new RegExp(`^${selector.replace(/\./g, '\\.')} \\{([^}]*)\\}`, 'm'))?.[1] ?? '';
    assert.match(rule('.day-date-row'), /display: flex;/);
    assert.match(rule('.day-date-row'), /justify-content: space-between;/);
    assert.match(rule('.day-date-row'), /width: 100%;/);
    assert.match(rule('.badge-today'), /flex-shrink: 0;/);
    assert.match(rule('.badge-today'), /font-size: 10px;/);
    assert.match(rule('.badge-today'), /padding: 2px 6px;/);
  });

  it('shows no icons without holidays, and keeps the weekday name unchanged', () => {
    const { container } = render(undefined);
    assert.equal(container.querySelectorAll('.day-holiday').length, 0);
    assert.equal(card(container, '2026-12-25').querySelector('.day-name').textContent, 'Fri');
    assert.doesNotMatch(card(container, '2026-12-25').title, /·/);
  });

  it('updates the icons in place: another country, or the feature turned off', () => {
    const { container, week } = render(UK);
    const before = card(container, '2026-12-25');
    before.focus();

    updateHolidays(container, week, ITALY);
    assert.deepEqual(iconsOn(container), [['2026-12-26', '🎉']]);
    assert.equal(card(container, '2026-12-26').querySelector('.day-holiday').getAttribute('title'), 'Santo Stefano');
    assert.equal(card(container, '2026-12-25'), before, 'the cards are not rebuilt');
    assert.equal(document.activeElement, before);

    updateHolidays(container, week, new Map());
    assert.equal(container.querySelectorAll('.day-holiday').length, 0);
    assert.doesNotMatch(card(container, '2026-12-26').title, /·/);
  });

  it('leaves worklog totals and the day cards otherwise as they were', () => {
    const plain = render(undefined).container;
    const withHolidays = render(UK).container;
    const withCountries = render(THREE).container;
    const strip = (html) => html.replace(/<span class="day-holiday"[^>]*>(?:<span[^>]*>[^<]*<\/span>)*<\/span>/g, '').replace(/ title="[^"]*"/g, '');
    assert.equal(strip(toHtml(withHolidays)), strip(toHtml(plain)));
    assert.equal(strip(toHtml(withCountries)), strip(toHtml(plain)));
  });

  it("shows each country's flag before the icon, with each holiday's name after its flags", () => {
    const single = render(buildHolidayIndicators([{ date: '2026-12-08', name: 'Immaculate Conception', countryCode: 'IT' }, { date: '2026-12-25', name: 'Christmas Day', countryCode: 'IT' }])).container;
    const christmas = card(single, '2026-12-25').querySelector('.day-holiday');
    assert.deepEqual(christmas.children.map((el) => [el.className, el.textContent]), [['day-holiday-flag', '🇮🇹'], ['day-holiday-icon', '🎄']]);
    assert.equal(christmas.getAttribute('title'), '🇮🇹 Christmas Day');
    assert.equal(christmas.getAttribute('aria-label'), 'Public holiday: 🇮🇹 Christmas Day');
    assert.match(card(single, '2026-12-25').title, /· 🇮🇹 Christmas Day$/);

    // Two countries: both flags, in the room the flag and icon take.
    const two = render(buildHolidayIndicators([
      { date: '2026-12-25', name: 'Christmas Day', countryCode: 'IT' },
      { date: '2026-12-25', name: 'Christmas Day', countryCode: 'ZA' }
    ])).container;
    const parts = (container, dateKey) => card(container, dateKey).querySelector('.day-holiday').children.map((el) => [el.className, el.textContent]);
    assert.deepEqual(parts(two, '2026-12-25'), [['day-holiday-flag', '🇮🇹'], ['day-holiday-flag', '🇿🇦']]);
    assert.equal(card(two, '2026-12-25').querySelector('.day-holiday').getAttribute('title'), '🇮🇹 🇿🇦 Christmas Day');

    // More: the first flag and how many others; the tooltip has them all.
    const { container } = render(THREE);
    assert.deepEqual(parts(container, '2026-12-25'), [['day-holiday-flag', '🇮🇹'], ['day-holiday-more', '+2']]);
    assert.equal(card(container, '2026-12-25').querySelector('.day-holiday').getAttribute('title'), '🇮🇹 🇿🇦 🇩🇪 Christmas Day');
    assert.equal(card(container, '2026-12-25').querySelector('.day-holiday').getAttribute('aria-label'), 'Public holiday: 🇮🇹 🇿🇦 🇩🇪 Christmas Day');
    // Two holidays on one date: each name after its own countries' flags.
    assert.deepEqual(parts(container, '2026-12-26'), [['day-holiday-flag', '🇮🇹'], ['day-holiday-more', '+2']]);
    assert.equal(card(container, '2026-12-26').querySelector('.day-holiday').getAttribute('title'), "🇮🇹 🇩🇪 St. Stephen's Day / 🇿🇦 Day of Goodwill");
    assert.match(card(container, '2026-12-26').title, /· 🇮🇹 🇩🇪 St\. Stephen's Day \/ 🇿🇦 Day of Goodwill$/);
    assert.equal(card(container, '2026-12-24').querySelector('.day-holiday'), null);
  });

  it('keeps holidays display-only: no worklog, timer, or Jira code depends on them', () => {
    for (const file of ['../src/holidays/publicHolidays.js', '../src/holidays/holidayCache.js', '../src/holidays/holidayIcons.js', '../src/holidays/nagerDateClient.js', '../src/ui/publicHolidaysSettings.js']) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      assert.doesNotMatch(source, /from\s+['"][^'"]*(jira|worklog|timer)\//i, file);
    }
    for (const file of ['../src/worklog/weeklyWorklogService.js', '../src/worklog/worklogUtils.js', '../src/timer/timeTrackingStore.js', '../src/timer/timerController.js', '../src/jira/JiraClient.js']) {
      assert.doesNotMatch(readFileSync(new URL(file, import.meta.url), 'utf8'), /holiday/i, file);
    }
  });
});

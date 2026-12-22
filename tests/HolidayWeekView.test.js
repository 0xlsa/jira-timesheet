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
  { date: '2026-12-25', name: 'Christmas Day', countryCode: 'GB' },
  { date: '2026-12-26', name: 'Boxing Day', countryCode: 'GB' },
  { date: '2026-12-26', name: "St. Stephen's Day", countryCode: 'GB' }
]);
const ITALY = buildHolidayIndicators([{ date: '2026-12-26', name: 'Santo Stefano', countryCode: 'IT' }]);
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

  const NAMES = { IT: 'Italy', ZA: 'South Africa', DE: 'Germany', GB: 'United Kingdom' };
  const countryName = (code) => NAMES[code] ?? code;

  function render(holidays, today) {
    const container = h('div');
    const week = buildEmptyWeek(MONDAY, today);
    renderWeek(container, week, { selectedDateKey: '2026-12-21', onSelectDay: () => {}, holidays, holidayCountryName: countryName });
    return { container, week };
  }

  const card = (container, dateKey) => container.querySelector(`.day-card[data-date-key="${dateKey}"]`);
  // What a card's holiday row shows: [class, text] for each part.
  const parts = (container, dateKey) => card(container, dateKey).querySelector('.day-holidays').querySelector('.day-holiday')?.children.map((el) => [el.className, el.textContent]) ?? [];
  const tooltip = (container, dateKey) => card(container, dateKey).querySelector('.day-holidays').getAttribute('data-tooltip');

  it('shows the flags right after the weekday name, on its line, with the day number on its own line', () => {
    const { container } = render(THREE, new Date(2026, 11, 25));
    const friday = card(container, '2026-12-25');
    assert.deepEqual(friday.children.map((el) => el.className), ['day-card-top', 'day-date-row', 'day-duration', 'day-count', 'day-indicator', 'day-target-status sr-only']);
    assert.deepEqual(friday.querySelector('.day-card-top').children.map((el) => el.className), ['day-name', 'day-holidays']);
    assert.equal(friday.querySelector('.day-name').textContent, 'Fri');
    assert.equal(friday.querySelector('.day-card-top').querySelectorAll('.day-holiday-flag').length, 2);
    assert.deepEqual(friday.querySelector('.day-date-row').children.map((el) => [el.className, el.textContent]), [['day-date', '25'], ['day-badges', 'Today']]);
    assert.deepEqual(friday.querySelector('.day-badges').children.map((el) => el.className), ['badge-today']);
  });

  it('shows country flags only, no festive icon: one, two, or two and "+N"', () => {
    const one = render(buildHolidayIndicators([{ date: '2026-12-25', name: 'Christmas Day', countryCode: 'IT' }])).container;
    assert.deepEqual(parts(one, '2026-12-25'), [['day-holiday-flag', '🇮🇹']]);

    const two = render(buildHolidayIndicators([
      { date: '2026-12-25', name: 'Christmas Day', countryCode: 'IT' },
      { date: '2026-12-25', name: 'Christmas Day', countryCode: 'ZA' }
    ])).container;
    assert.deepEqual(parts(two, '2026-12-25'), [['day-holiday-flag', '🇮🇹'], ['day-holiday-flag', '🇿🇦'], ['day-holiday-more day-holiday-more-narrow', '+1']]);

    // More: two flags and "+N", and, for a narrow card (the stylesheet picks), "+N" after the first.
    const NARROW = 'day-holiday-more day-holiday-more-narrow';
    const { container } = render(THREE);
    assert.deepEqual(parts(container, '2026-12-25'), [['day-holiday-flag', '🇮🇹'], ['day-holiday-flag', '🇿🇦'], ['day-holiday-more', '+1'], [NARROW, '+2']]);
    assert.deepEqual(parts(container, '2026-12-26'), [['day-holiday-flag', '🇮🇹'], ['day-holiday-flag', '🇩🇪'], ['day-holiday-more', '+1'], [NARROW, '+2']]);
    const four = render(buildHolidayIndicators(['IT', 'ZA', 'DE', 'GB'].map((countryCode) => ({ date: '2026-12-25', name: 'Christmas Day', countryCode })))).container;
    assert.deepEqual(parts(four, '2026-12-25').map(([, text]) => text), ['🇮🇹', '🇿🇦', '+2', '+3']);
    assert.equal(card(four, '2026-12-25').querySelector('.day-holiday').className, 'day-holiday day-holiday-count-3');
    assert.equal(card(two, '2026-12-25').querySelector('.day-holiday').className, 'day-holiday day-holiday-count-2');

    for (const page of [one, two, container, four]) {
      assert.doesNotMatch(page.querySelector('.week-strip').textContent, /[🎄🎁🎉✨🐰⚒✝]/u, 'no festive icon on the cards');
    }
  });

  it('gives each holiday, with its country and date, in the tooltip and the label', () => {
    const { container } = render(THREE);
    assert.equal(tooltip(container, '2026-12-25'),
      '🇮🇹 Italy · Christmas Day · Fri, Dec 25\n🇿🇦 South Africa · Christmas Day · Fri, Dec 25\n🇩🇪 Germany · Christmas Day · Fri, Dec 25');
    assert.equal(tooltip(container, '2026-12-26'),
      "🇮🇹 Italy · St. Stephen's Day · Sat, Dec 26\n🇩🇪 Germany · St. Stephen's Day · Sat, Dec 26\n🇿🇦 South Africa · Day of Goodwill · Sat, Dec 26");
    assert.equal(card(container, '2026-12-26').querySelector('.day-holiday').getAttribute('aria-label'),
      "Public holidays: Italy, St. Stephen's Day; Germany, St. Stephen's Day; South Africa, Day of Goodwill");
    assert.equal(tooltip(container, '2026-12-24'), null);
    assert.equal(card(container, '2026-12-25').title, 'Friday, Dec 25');
  });

  it('fits the flags in the room after the name, without changing the card: a narrow card shows fewer', () => {
    const css = readFileSync(new URL('../options.css', import.meta.url), 'utf8');
    assert.match(css, /\.day-holidays \{[^}]*flex: 1 1 0;[^}]*min-width: 0;[^}]*container-type: inline-size;/);
    assert.match(css, /\.day-holiday-more-narrow \{\s*display: none;/);
    assert.match(css, /@container \(max-width: 49\.98px\) \{\s*\.day-holiday-count-3 \.day-holiday-flag \+ \.day-holiday-flag,\s*\.day-holiday-count-3 \.day-holiday-more:not\(\.day-holiday-more-narrow\) \{\s*display: none;/);
    assert.match(css, /@container \(max-width: 32\.98px\) \{/);
    assert.doesNotMatch(css, /\.day-card-end|has-holidays/);
  });

  it('shows the Today badge on a normal (non-holiday) day, and only the number on other days', () => {
    const { container } = render(UK, new Date(2026, 11, 22));
    const row = (dateKey) => card(container, dateKey).querySelector('.day-date-row').children.map((el) => el.className);
    assert.deepEqual(row('2026-12-22'), ['day-date', 'day-badges']);
    assert.ok(card(container, '2026-12-22').querySelector('.day-badges').querySelector('.badge-today'));
    assert.deepEqual(row('2026-12-23'), ['day-date']);
    assert.equal(card(container, '2026-12-22').querySelector('.day-holidays').children.length, 0);
  });

  it('lays out the day number row with the Today badge (and Time off\'s, in the same style) at its right end', () => {
    const css = readFileSync(new URL('../options.css', import.meta.url), 'utf8');
    const rule = (selector) => css.match(new RegExp(`^${selector.replace(/\./g, '\\.')} \\{([^}]*)\\}`, 'm'))?.[1] ?? '';
    assert.match(rule('.day-date-row'), /display: flex;/);
    assert.match(rule('.day-date-row'), /justify-content: space-between;/);
    assert.match(rule('.day-date-row'), /width: 100%;/);
    assert.match(rule('.day-badges'), /flex-wrap: wrap;/, 'one above the other on a narrow card');
    assert.match(rule('.day-badges'), /justify-content: flex-end;/, 'at the right end');
    // Beside the day number, never under it: the badges take what's left of its line, one above the
    // other when two don't fit side by side, at their full size; the line always has room for two,
    // so every card has the same height, with badges or without.
    assert.match(rule('.day-badges'), /flex: 1 1 0;/);
    assert.match(rule('.day-badges'), /min-width: min-content;/);
    assert.match(rule('.day-badges'), /gap: 2px 4px;/);
    assert.match(rule('.day-date-row'), /min-height: 32px;/);
    assert.doesNotMatch(css, /\.day-badges > /, 'never squeezed');
    // The cards wide enough for Time off beside a two-digit day number.
    assert.match(rule('.app-container'), /max-width: 940px;/);
    assert.match(rule('.day-card'), /padding: 12px;/);
    const badges = css.match(/^\.badge-today,\n\.badge-time-off \{([^}]*)\}/m)?.[1] ?? '';
    assert.match(badges, /flex-shrink: 0;/);
    assert.match(badges, /font-size: 10px;/);
    assert.match(badges, /padding: 2px 6px;/);
    assert.match(badges, /text-transform: uppercase;/);
  });

  it('updates the flags in place: another country, or the feature turned off', () => {
    const { container, week } = render(THREE, new Date(2026, 11, 25));
    const before = card(container, '2026-12-25');
    const badge = before.querySelector('.badge-today');
    before.focus();

    updateHolidays(container, week, ITALY, { countryName });
    assert.deepEqual(parts(container, '2026-12-25'), []);
    assert.deepEqual(parts(container, '2026-12-26'), [['day-holiday-flag', '🇮🇹']]);
    assert.equal(tooltip(container, '2026-12-26'), '🇮🇹 Italy · Santo Stefano · Sat, Dec 26');
    assert.equal(card(container, '2026-12-25'), before, 'the cards are not rebuilt');
    assert.equal(before.querySelector('.badge-today'), badge);
    assert.equal(document.activeElement, before);

    updateHolidays(container, week, new Map());
    assert.equal(container.querySelectorAll('.day-holiday').length, 0);
    assert.equal(tooltip(container, '2026-12-26'), null);
  });

  it('leaves worklog totals and the day cards otherwise as they were', () => {
    const plain = render(undefined).container;
    const strip = (html) => html
      .replace(/<span class="day-holidays"[^>]*>(?:<span[^>]*>(?:<span[^>]*>[^<]*<\/span>)*<\/span>)?<\/span>/g, '')
      .replace(/ title="[^"]*"/g, '');
    for (const holidays of [UK, THREE]) assert.equal(strip(toHtml(render(holidays).container)), strip(toHtml(plain)));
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

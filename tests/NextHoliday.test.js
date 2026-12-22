import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDocument } from './support/fakeDom.js';
import { h } from '../src/ui/dom.js';
import { createPublicHolidays, RETRY_AFTER_MS } from '../src/holidays/publicHolidays.js';
import { HOLIDAY_ICONS } from '../src/holidays/holidayIcons.js';
import { dateFromKey, formatHolidayDate, renderUpcomingHolidaysBanner, setUpcomingHolidaysExpanded } from '../src/ui/nextHolidayBanner.js';
import { createPublicHolidaysSettings } from '../src/ui/publicHolidaysSettings.js';
import { createSettingsStore, normalizeSettings } from '../src/settings/settingsStore.js';
import { createMemoryStorageArea } from '../src/compat/browser-api.js';
import { getLocalDateKey, getMondayOfWeek, getWeekStart } from '../src/worklog/worklogUtils.js';

const NOW = Date.UTC(2026, 9, 30, 12);
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const DATA = {
  'IT:2026': [
    { date: '2026-04-06', name: 'Easter Monday' },
    { date: '2026-11-01', name: 'All Saints Day' },
    { date: '2026-12-08', name: 'Immaculate Conception' },
    { date: '2026-12-25', name: 'Christmas Day' },
    { date: '2026-12-26', name: "St. Stephen's Day" }
  ],
  'IT:2027': [{ date: '2027-01-01', name: "New Year's Day" }, { date: '2027-01-06', name: 'Epiphany' }],
  'FR:2026': [{ date: '2026-11-11', name: 'Armistice Day' }, { date: '2026-12-25', name: 'Christmas Day' }],
  // Two holidays on one date, as Nager.Date lists them for some countries.
  'CH:2026': [{ date: '2026-12-25', name: 'Christmas Day' }, { date: '2026-12-25', name: 'Weihnachten' }],
  'ZA:2026': [{ date: '2026-12-16', name: 'Day of Reconciliation' }, { date: '2026-12-25', name: 'Christmas Day' }, { date: '2026-12-26', name: 'Day of Goodwill' }],
  'ZA:2027': [{ date: '2027-01-01', name: "New Year's Day" }, { date: '2027-03-21', name: 'Human Rights Day' }],
  'FR:2027': [{ date: '2027-01-01', name: "New Year's Day" }],
  'GB:2026': [{ date: '2026-12-25', name: 'Christmas Day' }, { date: '2026-12-26', name: 'Boxing Day' }],
  'GB:2027': [{ date: '2027-01-01', name: "New Year's Day" }],
  // Listed out of date order.
  'US:2026': [{ date: '2026-12-25', name: 'Christmas Day' }, { date: '2026-11-26', name: 'Thanksgiving Day' }],
  'DE:2026': [{ date: '2026-12-25', name: 'Christmas Day' }, { date: '2026-12-26', name: "St. Stephen's Day" }],
  // A holiday listed twice for one country.
  'AT:2026': [{ date: '2026-12-08', name: 'Immaculate Conception' }, { date: '2026-12-08', name: 'Immaculate Conception' }]
};

/** A cache that records each request; `fail` makes every download fail. */
function fakeCache({ fail = false } = {}) {
  const calls = [];
  return {
    calls,
    async getHolidays(countryCode, year) {
      calls.push(`${countryCode}:${year}`);
      if (fail) throw new Error('offline');
      return { holidays: DATA[`${countryCode}:${year}`] ?? [], cachedAt: NOW, stale: false };
    }
  };
}

function setup({ cache = fakeCache(), year = 2026 } = {}) {
  let clock = NOW;
  const holidays = createPublicHolidays({ cache, now: () => clock, currentYear: () => year });
  return { holidays, cache, advance: (ms) => { clock += ms; } };
}

/** Configures the feature and waits for today's year to load, as the page does. */
async function loaded(settings, options) {
  const view = setup(options);
  view.holidays.configure(settings);
  await flush();
  return view;
}

const entry = (dateKey, countryCode, name, icon = HOLIDAY_ICONS.other) => ({ dateKey, countryCode, name, icon });

/** The upcoming holidays once the years they need have loaded. */
async function upcoming(holidays, todayKey) {
  holidays.upcomingHolidays(todayKey);
  await flush();
  return holidays.upcomingHolidays(todayKey);
}

describe('Upcoming public holidays - choosing them', () => {
  it("lists each country's next holiday, however far away, whatever week is displayed", async () => {
    const { holidays, cache } = await loaded({ enabled: true, countryCodes: ['IT', 'ZA'] });
    // Apr 7: Italy's next is 7 months away, South Africa's 8.
    assert.deepEqual(holidays.upcomingHolidays('2026-04-07'), [
      entry('2026-11-01', 'IT', 'All Saints Day'),
      entry('2026-12-16', 'ZA', 'Day of Reconciliation')
    ]);
    assert.deepEqual(cache.calls, ['IT:2026', 'ZA:2026'], 'this year has them: next year isn\'t loaded');
    // Showing other weeks loads their years but doesn't change the list.
    holidays.indicatorsFor(['2025-03-03']);
    await flush();
    assert.equal(holidays.upcomingHolidays('2026-04-07').length, 2);
  });

  it('shows at most one holiday per country', async () => {
    const { holidays } = await loaded({ enabled: true, countryCodes: ['IT', 'CH', 'AT'] });
    // Italy has four holidays left, Switzerland two on one date, Austria one listed twice.
    assert.deepEqual(holidays.upcomingHolidays('2026-12-01'), [
      entry('2026-12-08', 'IT', 'Immaculate Conception'),
      entry('2026-12-08', 'AT', 'Immaculate Conception'),
      entry('2026-12-25', 'CH', 'Christmas Day', HOLIDAY_ICONS.christmas)
    ]);
  });

  it('includes a holiday today, and not once it has passed', async () => {
    const { holidays } = await loaded({ enabled: true, countryCodes: ['IT'] });
    assert.deepEqual(holidays.upcomingHolidays('2026-11-01'), [entry('2026-11-01', 'IT', 'All Saints Day')]);
    assert.deepEqual(holidays.upcomingHolidays('2026-11-02'), [entry('2026-12-08', 'IT', 'Immaculate Conception')]);
  });

  it('finds the earliest holiday whatever order the data lists them in', async () => {
    const { holidays } = await loaded({ enabled: true, countryCodes: ['US'] });
    assert.deepEqual(holidays.upcomingHolidays('2026-11-02'), [entry('2026-11-26', 'US', 'Thanksgiving Day')]);
  });

  it('sorts the countries\' holidays by date, then in the order the countries were selected', async () => {
    const { holidays } = await loaded({ enabled: true, countryCodes: ['ZA', 'FR', 'IT'] });
    assert.deepEqual(holidays.upcomingHolidays('2026-11-02'), [
      entry('2026-11-11', 'FR', 'Armistice Day'),
      entry('2026-12-08', 'IT', 'Immaculate Conception'),
      entry('2026-12-16', 'ZA', 'Day of Reconciliation')
    ]);
    // The same date in several countries: each country's holiday, in the countries' order.
    const shared = await loaded({ enabled: true, countryCodes: ['IT', 'ZA', 'DE', 'GB'] });
    assert.deepEqual(shared.holidays.upcomingHolidays('2026-12-17'), [
      entry('2026-12-25', 'IT', 'Christmas Day', HOLIDAY_ICONS.christmas),
      entry('2026-12-25', 'ZA', 'Christmas Day', HOLIDAY_ICONS.christmas),
      entry('2026-12-25', 'DE', 'Christmas Day', HOLIDAY_ICONS.christmas),
      entry('2026-12-25', 'GB', 'Christmas Day', HOLIDAY_ICONS.christmas)
    ]);
  });

  it('loads next year only for a country with no holiday left in this one', async () => {
    const { holidays, cache } = await loaded({ enabled: true, countryCodes: ['IT', 'FR'] });
    // Dec 26: St. Stephen's Day is today in Italy; France's last holiday was Christmas.
    assert.equal(holidays.upcomingHolidays('2026-12-26'), null, 'loading next year for France');
    assert.deepEqual(cache.calls, ['IT:2026', 'FR:2026', 'FR:2027']);
    await flush();
    assert.deepEqual(holidays.upcomingHolidays('2026-12-26'), [
      entry('2026-12-26', 'IT', "St. Stephen's Day", HOLIDAY_ICONS.boxingDay),
      entry('2027-01-01', 'FR', "New Year's Day", HOLIDAY_ICONS.newYear)
    ]);
    assert.deepEqual(cache.calls, ['IT:2026', 'FR:2026', 'FR:2027']);
  });

  it('crosses the year boundary, including a next holiday months into next year', async () => {
    const { holidays } = await loaded({ enabled: true, countryCodes: ['IT', 'ZA', 'GB'] });
    assert.deepEqual(await upcoming(holidays, '2026-12-27'), [
      entry('2027-01-01', 'IT', "New Year's Day", HOLIDAY_ICONS.newYear),
      entry('2027-01-01', 'ZA', "New Year's Day", HOLIDAY_ICONS.newYear),
      entry('2027-01-01', 'GB', "New Year's Day", HOLIDAY_ICONS.newYear)
    ]);
    // Once in the new year, South Africa's next holiday is months away.
    const nextYear = await loaded({ enabled: true, countryCodes: ['ZA'] }, { year: 2027 });
    assert.deepEqual(await upcoming(nextYear.holidays, '2027-01-02'), [entry('2027-03-21', 'ZA', 'Human Rights Day')], 'about 11 weeks away');
    assert.equal(formatHolidayDate('2027-01-01', '2026-12-27'), 'Jan 1, 2027');
  });

  it('checks next year before leaving out a country with no holiday left, and stops there', async () => {
    const { holidays, cache } = await loaded({ enabled: true, countryCodes: ['IT', 'NZ'] });
    // No data for New Zealand in either year.
    assert.equal(holidays.upcomingHolidays('2026-12-01'), null);
    await flush();
    assert.deepEqual(holidays.upcomingHolidays('2026-12-01'), [entry('2026-12-08', 'IT', 'Immaculate Conception')]);
    assert.deepEqual(cache.calls, ['IT:2026', 'NZ:2026', 'NZ:2027'], 'no further years');
  });

  it('waits for every selected country, and leaves out one whose data is unavailable', async (t) => {
    t.mock.method(console, 'warn', () => {});
    const { holidays } = await loaded({ enabled: true, countryCodes: ['IT'] });
    holidays.configure({ enabled: true, countryCodes: ['IT', 'ZA'] });
    assert.equal(holidays.upcomingHolidays('2026-12-01'), null, 'South Africa is loading');
    await flush();
    assert.deepEqual(holidays.upcomingHolidays('2026-12-01').map((h) => h.countryCode), ['IT', 'ZA']);

    const cache = fakeCache();
    const getHolidays = cache.getHolidays;
    cache.getHolidays = async (code, year) => { if (code === 'ZA') throw new Error('offline'); return getHolidays(code, year); };
    const partial = await loaded({ enabled: true, countryCodes: ['IT', 'ZA'] }, { cache });
    assert.deepEqual(partial.holidays.upcomingHolidays('2026-12-01').map((h) => h.countryCode), ['IT']);
  });

  it('follows the countries selected, and is none while the feature is off or without a country', async () => {
    const { holidays } = await loaded({ enabled: true, countryCodes: ['IT', 'ZA'] });
    assert.deepEqual(holidays.upcomingHolidays('2026-12-10').map((h) => [h.countryCode, h.dateKey]), [['ZA', '2026-12-16'], ['IT', '2026-12-25']]);
    holidays.configure({ enabled: true, countryCodes: ['IT'] });
    assert.deepEqual(holidays.upcomingHolidays('2026-12-10').map((h) => h.countryCode), ['IT']);
    holidays.configure({ enabled: true, countryCodes: ['IT', 'GB'] });
    assert.equal(holidays.upcomingHolidays('2026-12-10'), null, 'loading the added country');
    await flush();
    assert.deepEqual(holidays.upcomingHolidays('2026-12-10').map((h) => h.countryCode), ['IT', 'GB']);
    holidays.configure({ enabled: true, countryCodes: [] });
    assert.equal(holidays.upcomingHolidays('2026-12-10'), null);
    holidays.configure({ enabled: false, countryCodes: ['IT'] });
    assert.equal(holidays.upcomingHolidays('2026-12-10'), null);

    const off = setup();
    off.holidays.configure({ enabled: false, countryCodes: ['IT'] });
    off.holidays.upcomingHolidays('2026-10-30');
    await flush();
    assert.deepEqual(off.cache.calls, [], 'nothing downloaded');
  });

  it('is none while the data is unavailable, and retries only after the usual wait', async (t) => {
    t.mock.method(console, 'warn', () => {});
    const { holidays, cache, advance } = await loaded({ enabled: true, countryCodes: ['IT'] }, { cache: fakeCache({ fail: true }) });
    for (let i = 0; i < 5; i++) assert.deepEqual(holidays.upcomingHolidays('2026-10-30'), []);
    await flush();
    assert.deepEqual(cache.calls, ['IT:2026'], 'one request, not one per render');
    advance(RETRY_AFTER_MS);
    holidays.upcomingHolidays('2026-10-30');
    assert.deepEqual(cache.calls, ['IT:2026', 'IT:2026']);
  });
});

describe('Upcoming public holidays - dates', () => {
  it('gives the month and day, with the year when it isn\'t this one', () => {
    assert.equal(formatHolidayDate('2026-12-16', '2026-12-01'), 'Dec 16');
    assert.equal(formatHolidayDate('2026-12-01', '2026-12-01'), 'Dec 1');
    assert.equal(formatHolidayDate('2027-01-01', '2026-12-20'), 'Jan 1, 2027');
  });
});

describe('Upcoming public holidays - banner', () => {
  let restoreDocument;
  beforeEach(() => { restoreDocument = installFakeDocument(); });
  afterEach(() => restoreDocument());

  const NAMES = { IT: 'Italy', ZA: 'South Africa', GB: 'United Kingdom' };
  const UPCOMING = [
    entry('2026-12-16', 'ZA', 'Day of Reconciliation'),
    entry('2026-12-25', 'IT', 'Christmas Day', HOLIDAY_ICONS.christmas),
    entry('2026-12-26', 'GB', 'Boxing Day', HOLIDAY_ICONS.boxingDay)
  ];
  const render = (banner, holidays = UPCOMING, options = {}) =>
    renderUpcomingHolidaysBanner(banner, holidays, '2026-12-01', { countryName: (code) => NAMES[code], ...options });
  const newBanner = () => h('section', { id: 'upcomingHolidaysBanner', class: 'upcoming-holidays hidden' });
  const rows = (banner) => banner.querySelectorAll('.upcoming-holiday').map((row) =>
    [row.querySelector('.upcoming-holiday-flag').textContent, row.querySelector('.upcoming-holiday-text').textContent]);

  it('shows every holiday with its flag, country, name, festive icon, and date', () => {
    const banner = newBanner();
    render(banner, UPCOMING, { expanded: true });
    assert.equal(banner.classList.contains('hidden'), false);
    assert.deepEqual(rows(banner), [
      ['🇿🇦', 'South Africa · Day of Reconciliation 🎉 · Dec 16'],
      ['🇮🇹', 'Italy · Christmas Day 🎄 · Dec 25'],
      ['🇬🇧', 'United Kingdom · Boxing Day 🎁 · Dec 26']
    ]);
    const first = banner.querySelector('.upcoming-holiday');
    assert.equal(first.dataset.date, '2026-12-16');
    assert.equal(first.getAttribute('aria-label'), 'South Africa, Day of Reconciliation, Dec 16. Show its week');
    assert.equal(first.getAttribute('type'), 'button');
  });

  it('marks the countries Working Hours & Targets counts before the flag, in a column kept on every entry', () => {
    const banner = newBanner();
    // Whether each entry's column has the mark (the green circle, by default); null without a column.
    const checks = () => banner.querySelectorAll('.upcoming-holiday').map((row) => {
      const column = row.querySelector('.upcoming-holiday-target');
      return column ? column.textContent !== '' || Boolean(column.querySelector('svg')) : null;
    });
    // Italy's: only its entry has the check; every entry keeps the column, before the flag.
    render(banner, UPCOMING, { expanded: true, targetCountryCodes: ['IT'] });
    assert.deepEqual(checks(), [false, true, false]);
    assert.ok(banner.querySelector('.upcoming-holidays-list').classList.contains('has-target-column'));
    for (const row of banner.querySelectorAll('.upcoming-holiday')) {
      // The default mark, the green circle.
      assert.deepEqual(row.children.map((el) => el.getAttribute('class')).slice(0, 2), ['upcoming-holiday-target is-circle', 'upcoming-holiday-flag']);
      assert.equal(row.querySelector('.upcoming-holiday-target').getAttribute('aria-hidden'), 'true');
    }
    const italy = banner.querySelectorAll('.upcoming-holiday')[1];
    assert.ok(italy.classList.contains('is-target'));
    assert.equal(italy.querySelector('.upcoming-holiday-target').getAttribute('title'), 'Counted in Working Hours & Targets');
    assert.equal(italy.getAttribute('aria-label'), 'Italy, Christmas Day, Dec 25, counted in Working Hours & Targets. Show its week');
    assert.equal(banner.querySelector('.upcoming-holiday').getAttribute('aria-label'), 'South Africa, Day of Reconciliation, Dec 16. Show its week');
    // No visible label: the text is as before.
    assert.deepEqual(rows(banner)[1], ['🇮🇹', 'Italy · Christmas Day 🎄 · Dec 25']);

    // Another country chosen: the check moves.
    render(banner, UPCOMING, { expanded: true, targetCountryCodes: ['GB'] });
    assert.deepEqual(checks(), [false, false, true]);
    // Every selected country's: every entry.
    render(banner, UPCOMING, { expanded: true, targetCountryCodes: ['ZA', 'IT', 'GB'] });
    assert.deepEqual(checks(), [true, true, true]);
    // None counted, or the counted country without a holiday listed: no check, and no column.
    for (const targetCountryCodes of [[], ['FR']]) {
      render(banner, UPCOMING, { expanded: true, targetCountryCodes });
      assert.deepEqual(checks(), [null, null, null]);
      assert.equal(banner.querySelector('.upcoming-holidays-list').classList.contains('has-target-column'), false);
    }
  });

  it('draws the check small, in the success green, in a fixed-width column', () => {
    const css = readFileSync(new URL('../options.css', import.meta.url), 'utf8');
    const rule = css.match(/\n\.upcoming-holiday-target \{([^}]*)\}/)[1];
    for (const declaration of ['flex-shrink: 0;', 'width: 12px;', 'color: var(--success);']) assert.ok(rule.includes(declaration), declaration);
    assert.doesNotMatch(css, /\.upcoming-holiday\.is-target[^{]*\{[^}]*background/, 'the entry itself isn\'t highlighted');
  });

  it('takes the counted countries from Working Hours & Targets\' public holidays choice, and follows it', () => {
    const options = readFileSync(new URL('../options.js', import.meta.url), 'utf8');
    assert.match(options, /targetCountryCodes: holidayTargetCountries\(\)/);
    const fn = options.slice(options.indexOf('function holidayTargetCountries()'));
    assert.match(fn, /return savedSettings\?\.workingHours\?\.enabled \? primaryHolidayCountries\(savedSettings\) : \[\];/);
    assert.match(fn, /effectiveHolidayDaysOff\(hours\.holidayDaysOff, countryCodes\)/);
    // A change of Working Hours & Targets, here or in another tab, of the primary country in
    // Public Holidays' Countries list, or of the connection in use, moves it.
    assert.equal(options.match(/showTargets\(\);\n\s*showUpcomingHolidays\(\);/g)?.length, 4);
  });

  it('has a header that expands and collapses it, with the count, and the next date while collapsed', () => {
    const banner = newBanner();
    render(banner);
    const toggle = banner.querySelector('.upcoming-holidays-toggle');
    assert.equal(toggle.querySelector('.upcoming-holidays-icon').textContent, '🎉');
    assert.equal(toggle.querySelector('.upcoming-holidays-heading').textContent, 'Upcoming public holidays (3) · Next: Dec 16');
    assert.equal(toggle.getAttribute('aria-controls'), 'upcomingHolidaysList');
    // The chevron first, then the icon and the heading.
    assert.deepEqual(toggle.children.map((el) => el.getAttribute('class')), ['upcoming-holidays-chevron', 'upcoming-holidays-icon', 'upcoming-holidays-heading']);

    // Collapsed: the default, with the holidays hidden and out of reach.
    assert.equal(banner.classList.contains('is-expanded'), false);
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.ok(banner.querySelector('.upcoming-holidays-body').hasAttribute('inert'));

    // Expanded in place: nothing is rebuilt.
    setUpcomingHolidaysExpanded(banner, true);
    assert.equal(banner.querySelector('.upcoming-holidays-toggle'), toggle);
    assert.ok(banner.classList.contains('is-expanded'));
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(banner.querySelector('.upcoming-holidays-body').hasAttribute('inert'), false);

    // Shown again (new data, another week): it stays as the user left it.
    render(banner, UPCOMING.slice(1), { expanded: true });
    assert.ok(banner.classList.contains('is-expanded'));
    assert.equal(banner.querySelector('.upcoming-holidays-heading').textContent, 'Upcoming public holidays (2) · Next: Dec 25');
  });

  it('centers the header as one group, and lists the holidays on the left with their flags lined up, wrapping', () => {
    const css = readFileSync(new URL('../options.css', import.meta.url), 'utf8');
    const block = (selector) => css.match(new RegExp(`\\n${selector.replace(/\./g, '\\.')} \\{([^}]*)\\}`))?.[1] ?? '';
    assert.match(block('.upcoming-holidays-toggle'), /display: flex;[^}]*justify-content: center;[^}]*width: 100%;/);
    // One column, as wide as the widest entry (never wider than the banner), on the left; each entry
    // fills it from its left edge, so the flags form a column.
    assert.match(block('.upcoming-holidays-list'), /display: grid;\s*grid-template-columns: minmax\(0, max-content\);\s*justify-content: start;/);
    assert.match(block('.upcoming-holidays-item'), /max-width: 100%;/);
    assert.match(block('.upcoming-holiday'), /width: 100%;/);
    assert.match(block('.upcoming-holiday'), /text-align: left;/);
    // Never cut off: it wraps instead.
    assert.doesNotMatch(block('.upcoming-holiday-text'), /nowrap|ellipsis/);
    // The week navigation bar isn't part of the banner.
    assert.doesNotMatch(css, /\.upcoming-holidays[^{]*\.week-nav/);
  });

  it('keeps the expand and collapse styles: chevron direction, the sliding list, and reduced motion', () => {
    const css = readFileSync(new URL('../options.css', import.meta.url), 'utf8');
    assert.match(css, /\.upcoming-holidays\.is-expanded \.upcoming-holidays-chevron \{\s*transform: rotate\(180deg\);/);
    // "· Next: …" shows expanded too: the header reads the same either way.
    assert.doesNotMatch(css, /\.upcoming-holidays-next \{[^}]*display: none/);
    assert.doesNotMatch(css, /\.is-expanded \.upcoming-holidays-next/);
    assert.match(css, /\.upcoming-holidays-body \{\s*display: grid;\s*grid-template-rows: 0fr;/);
    assert.match(css, /\.upcoming-holidays\.is-expanded \.upcoming-holidays-body \{\s*grid-template-rows: 1fr;/);
    assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.upcoming-holidays-body,\s*\.upcoming-holidays\.is-expanded \.upcoming-holidays-body \{\s*transition: none;/);
    // The chevron and title share My Work's rules, and its reduced motion (after the shared chevron rule).
    assert.match(css, /\.working-issues-chevron,\n\.day-panel-chevron,\n\.upcoming-holidays-chevron \{\s*flex-shrink: 0;\s*width: 16px;\s*height: 16px;/);
    assert.match(css, /\.working-issues-title,\n\.upcoming-holidays-title \{\s*font-size: 18px;\s*font-weight: 700;/);
    const shared = css.indexOf('.upcoming-holidays-chevron {\n  flex-shrink: 0;');
    const reduced = css.indexOf('  .day-panel-chevron,\n  .upcoming-holidays-chevron {\n    transition: none;');
    assert.ok(shared > 0 && reduced > shared, 'reduced motion comes after the shared rule');
  });

  it('hides, empty and taking no space, when there\'s no holiday to show', () => {
    const banner = newBanner();
    render(banner);
    render(banner, []);
    assert.equal(banner.classList.contains('hidden'), true);
    assert.equal(banner.textContent, '');
    render(banner);
    render(banner, null);
    assert.equal(banner.classList.contains('hidden'), true);
  });

  it('goes to the holiday\'s week, starting on Monday', () => {
    const weekOf = (dateKey) => getLocalDateKey(getMondayOfWeek(dateFromKey(dateKey)));
    assert.equal(weekOf('2026-12-25'), '2026-12-21');
    assert.equal(weekOf('2027-01-01'), '2026-12-28', 'a week across the new year');
    assert.equal(weekOf('2026-11-01'), '2026-10-26', 'a Sunday');
    assert.equal(weekOf('2028-02-29'), '2028-02-28', 'a leap day');
  });

  it('goes to the holiday\'s week, starting on Sunday when weeks start on Sunday', () => {
    const weekOf = (dateKey) => getLocalDateKey(getWeekStart(dateFromKey(dateKey), 'sunday'));
    assert.equal(weekOf('2026-12-25'), '2026-12-20');
    assert.equal(weekOf('2027-01-01'), '2026-12-27', 'a week across the new year');
    assert.equal(weekOf('2026-11-01'), '2026-11-01', 'a Sunday starts its own week');
    assert.equal(weekOf('2028-02-29'), '2028-02-27', 'a leap day');
  });
});

describe('Upcoming public holidays - expanded or collapsed', () => {
  it('is collapsed unless expanded, and saved on its own, whatever the Public Holidays settings', async () => {
    const jira = { deploymentType: 'cloud', email: 'a@b.co', baseUrlsByType: { cloud: 'https://acme.atlassian.net', server: '' }, tokensByType: { cloud: 't', server: '' } };
    const storage = createMemoryStorageArea();
    const store = createSettingsStore(storage);
    assert.equal((await store.load()).upcomingHolidaysExpanded, false);
    assert.equal(normalizeSettings({ upcomingHolidaysExpanded: 'yes' }).upcomingHolidaysExpanded, false);

    await store.save({ ...jira, publicHolidays: { enabled: true, countryCodes: ['IT'], showNext: true } });
    const before = await store.load();
    await store.saveUpcomingHolidaysExpanded(true);
    const after = await store.load();
    assert.equal(after.upcomingHolidaysExpanded, true);
    assert.deepEqual({ ...after, upcomingHolidaysExpanded: false }, before, 'nothing else changes');

    // Turning the feature or the banner off and on, or saving the settings, keeps it.
    await store.savePublicHolidays({ enabled: false, countryCodes: ['IT'], showNext: false });
    await store.saveShowNextHoliday(true);
    await store.savePublicHolidays({ enabled: true, countryCodes: ['IT', 'ZA'], showNext: true });
    await store.save({ ...jira, publicHolidays: { enabled: true, countryCodes: ['IT'], showNext: true } });
    assert.equal((await store.load()).upcomingHolidaysExpanded, true);
    assert.deepEqual(await storage.get(['upcomingHolidaysExpanded']), { upcomingHolidaysExpanded: true });

    await store.saveUpcomingHolidaysExpanded(false);
    assert.equal((await store.load()).upcomingHolidaysExpanded, false);
  });
});

describe('Next public holiday - settings', () => {
  const jira = { deploymentType: 'cloud', email: 'a@b.co', baseUrlsByType: { cloud: 'https://acme.atlassian.net', server: '' }, tokensByType: { cloud: 't', server: '' } };

  it('is on for existing users who never set it, keeping their other choices', () => {
    assert.deepEqual(normalizeSettings({ publicHolidaysEnabled: true, publicHolidaysCountry: 'IT' }).publicHolidays,
      { enabled: true, countryCodes: ['IT'], showNext: true });
    assert.equal(normalizeSettings({}).publicHolidays.showNext, true);
  });

  it('is saved and restored, and kept while the feature is off and when it\'s turned on again', async () => {
    const store = createSettingsStore(createMemoryStorageArea());
    await store.save({ ...jira, publicHolidays: { enabled: true, countryCodes: ['IT'], showNext: false } });
    assert.deepEqual((await store.load()).publicHolidays, { enabled: true, countryCodes: ['IT'], showNext: false });
    await store.save({ ...jira, publicHolidays: { enabled: false, countryCodes: ['IT'], showNext: false } });
    assert.deepEqual((await store.load()).publicHolidays, { enabled: false, countryCodes: ['IT'], showNext: false });
    await store.save({ ...jira, publicHolidays: { enabled: true, countryCodes: ['IT'], showNext: false } });
    assert.equal((await store.load()).publicHolidays.showNext, false, 'still off');
    // Saved without it (or without the section), it stays as it was.
    await store.save({ ...jira, publicHolidays: { enabled: true, countryCodes: ['IT'] } });
    await store.save(jira);
    assert.equal((await store.load()).publicHolidays.showNext, false);
  });

  it('saves the Public Holidays settings on their own, keeping everything else', async () => {
    const store = createSettingsStore(createMemoryStorageArea());
    await store.save({ ...jira, publicHolidays: { enabled: true, countryCodes: ['IT'], showNext: true } });
    const before = await store.load();
    await store.savePublicHolidays({ enabled: false, countryCodes: ['IT'], showNext: true });
    const after = await store.load();
    assert.deepEqual(after.publicHolidays, { enabled: false, countryCodes: ['IT'], showNext: true });
    assert.deepEqual({ ...after, publicHolidays: null }, { ...before, publicHolidays: null });
    await store.savePublicHolidays({ enabled: true, countryCodes: ['FR'], showNext: false });
    assert.deepEqual((await store.load()).publicHolidays, { enabled: true, countryCodes: ['FR'], showNext: false });
  });

  it('can be saved on its own, keeping everything else', async () => {
    const store = createSettingsStore(createMemoryStorageArea());
    await store.save({ ...jira, publicHolidays: { enabled: true, countryCodes: ['IT'], showNext: true } });
    const before = await store.load();
    await store.saveShowNextHoliday(false);
    const after = await store.load();
    assert.deepEqual(after.publicHolidays, { enabled: true, countryCodes: ['IT'], showNext: false });
    assert.deepEqual({ ...after, publicHolidays: null }, { ...before, publicHolidays: null });
    await store.saveShowNextHoliday(true);
    assert.equal((await store.load()).publicHolidays.showNext, true);
  });

  it('is independent of the weekday card indicators', async () => {
    const { holidays } = await loaded({ enabled: true, countryCodes: ['IT'] });
    const settings = normalizeSettings({ publicHolidaysEnabled: true, publicHolidaysCountry: 'IT', publicHolidaysShowNext: false });
    assert.equal(settings.publicHolidays.enabled, true, 'indicators still on');
    assert.equal(holidays.indicatorsFor(['2026-12-25']).size, 1);
    assert.equal(settings.publicHolidays.showNext, false, 'banner off');
  });

  it('means no banner without a country', () => {
    const settings = normalizeSettings({ publicHolidaysEnabled: true, publicHolidaysShowNext: true });
    assert.deepEqual(settings.publicHolidays, { enabled: false, countryCodes: [], showNext: true });
  });

  describe('switch', () => {
    let restoreDocument;
    beforeEach(() => { restoreDocument = installFakeDocument(); });
    afterEach(() => restoreDocument());

    function setupSection() {
      const changes = [];
      const applied = [];
      const elements = {
        toggle: h('input', { type: 'checkbox', role: 'switch' }),
        select: h('select'),
        list: h('ul', { class: 'hidden' }),
        status: h('div', { class: 'field-hint hidden' }),
        error: h('div', { class: 'field-error' }),
        showNext: h('input', { type: 'checkbox', role: 'switch' })
      };
      const cache = { async getCountries() { return { countries: [{ countryCode: 'IT', name: 'Italy' }] }; }, async peekCountries() { return [{ countryCode: 'IT', name: 'Italy' }]; } };
      const section = createPublicHolidaysSettings(elements, cache, {
        onChange: (value) => applied.push(value),
        onShowNextChange: (value) => changes.push(value)
      });
      const turn = (on) => {
        elements.toggle.checked = on;
        elements.toggle.dispatchEvent({ type: 'change' });
      };
      const flip = (on) => {
        elements.showNext.checked = on;
        elements.showNext.dispatchEvent({ type: 'change' });
      };
      const choose = (code) => {
        elements.select.value = code;
        elements.select.dispatchEvent({ type: 'change' });
      };
      return { ...elements, section, turn, flip, choose, changes, applied };
    }

    it('applies turning the feature off and on at once, without Save Settings', async () => {
      const page = setupSection();
      await page.section.fill({ enabled: true, countryCodes: ['IT'], showNext: false });
      page.turn(false);
      assert.deepEqual(page.applied, [{ enabled: false, countryCodes: ['IT'], showNext: false }]);
      page.turn(true);
      assert.deepEqual(page.applied[1], { enabled: true, countryCodes: ['IT'], showNext: false }, 'with the saved country');
      assert.equal(page.error.textContent, '');
    });

    it('waits for a country before applying the feature turned on, without showing an error', async () => {
      const page = setupSection();
      await page.section.fill({ enabled: false, countryCodes: [], showNext: true });
      page.turn(true);
      await flush();
      assert.deepEqual(page.applied, [], 'nothing saved without a country');
      assert.equal(page.error.textContent, '', 'the error waits for Save Settings');
      page.choose('IT');
      assert.deepEqual(page.applied, [{ enabled: true, countryCodes: ['IT'], showNext: true }]);
      // Save Settings still checks the section, and saves the same.
      assert.deepEqual(page.section.validate(), { isValid: true, value: { enabled: true, countryCodes: ['IT'], showNext: true } });
    });

    it('applies a change of country at once', async () => {
      const page = setupSection();
      await page.section.fill({ enabled: true, countryCodes: [], showNext: true });
      await flush();
      page.choose('IT');
      page.choose('');
      assert.deepEqual(page.applied, [{ enabled: true, countryCodes: ['IT'], showNext: true }], 'no country while on isn\'t applied');
    });

    it('applies as soon as it changes, without Save Settings', async () => {
      const page = setupSection();
      await page.section.fill({ enabled: true, countryCodes: ['IT'], showNext: true });
      page.flip(false);
      page.flip(true);
      page.flip(false);
      assert.deepEqual(page.changes, [false, true, false]);
      // Filling the form (opening Settings) or turning the feature off doesn't count as a change.
      await page.section.fill({ enabled: true, countryCodes: ['IT'], showNext: true });
      page.turn(false);
      assert.deepEqual(page.changes, [false, true, false]);
    });

    it('shows the saved value, and can only be changed while the feature is on', async () => {
      const page = setupSection();
      await page.section.fill({ enabled: false, countryCodes: ['IT'], showNext: false });
      assert.equal(page.showNext.checked, false);
      assert.equal(page.showNext.disabled, true);
      page.turn(true);
      assert.equal(page.showNext.disabled, false);
      assert.equal(page.showNext.checked, false, 'the saved choice comes back');
      page.showNext.checked = true;
      page.turn(false);
      assert.equal(page.showNext.disabled, true);
      assert.equal(page.showNext.checked, true, 'kept while the feature is off');
    });

    it('saves its value with the section, apart from the feature switch', async () => {
      const page = setupSection();
      await page.section.fill({ enabled: true, countryCodes: ['IT'], showNext: true });
      page.showNext.checked = false;
      page.select.value = 'IT';
      assert.deepEqual(page.section.validate(), { isValid: true, value: { enabled: true, countryCodes: ['IT'], showNext: false } });
      page.turn(false);
      assert.deepEqual(page.section.validate(), { isValid: true, value: { enabled: false, countryCodes: ['IT'], showNext: false } });
    });

    it('defaults to on when nothing is saved', async () => {
      const page = setupSection();
      await page.section.fill(normalizeSettings({}).publicHolidays);
      assert.equal(page.showNext.checked, true);
    });
  });
});

describe('Next public holiday - page', () => {
  const html = readFileSync(new URL('../options.html', import.meta.url), 'utf8');
  const options = readFileSync(new URL('../options.js', import.meta.url), 'utf8');
  const fn = (name) => {
    const start = options.indexOf(`function ${name}(`);
    assert.ok(start >= 0, name);
    return options.slice(start, options.indexOf('\n}\n', start));
  };

  it('puts the banner between the stat cards and the week navigation bar, right above it', () => {
    const order = ['class="stats-grid"', 'id="upcomingHolidaysBanner"', 'class="week-nav-bar"', 'id="daysContainer"'].map((m) => html.indexOf(m));
    assert.ok(order.every((i) => i > 0));
    assert.deepEqual([...order].sort((a, b) => a - b), order);
    assert.match(html, /<section id="upcomingHolidaysBanner" class="upcoming-holidays hidden" aria-label="Upcoming public holidays"><\/section>\s*<!-- Week Navigation Controls Bar -->\s*<div class="week-nav-bar">/);
  });

  it('puts the banner and the week navigation bar in one calendar context card, the timesheet outside it', () => {
    const start = html.indexOf('<div class="calendar-context">');
    assert.ok(start > html.indexOf('class="stats-grid"'));
    assert.equal(html.split('class="calendar-context"').length, 2, 'one card');
    // Its contents: up to its closing tag, the first </div> at its indentation.
    const end = html.indexOf('\n      </div>', start);
    const card = html.slice(start, end);
    assert.match(card, /^<div class="calendar-context">\s*<!--[^>]*-->\s*<section id="upcomingHolidaysBanner"/);
    assert.ok(card.includes('<div class="week-nav-bar">') && card.includes('id="refreshWorklogsBtn"'));
    assert.equal(html.split('<div class="week-nav-bar">').length, 2, 'one week navigation bar');
    assert.equal(html.split('id="upcomingHolidaysBanner"').length, 2, 'one banner');
    assert.ok(html.indexOf('id="daysContainer"') > end, 'the timesheet stays in its own container');
  });

  it('adds the switch to Public Holidays, before the Nager.Date credit, with About still last', () => {
    const fieldset = html.slice(html.indexOf('<fieldset class="holidays-group">'), html.indexOf('</fieldset>', html.indexOf('holidays-group')));
    const at = (m) => fieldset.indexOf(m);
    assert.ok(at('id="publicHolidaysEnabled"') < at('id="publicHolidaysCountry"'));
    assert.ok(at('id="publicHolidaysCountry"') < at('id="publicHolidaysShowNext"'));
    assert.ok(at('id="publicHolidaysShowNext"') < at('id="publicHolidaysHint"'));
    assert.match(fieldset, /<span>Show Upcoming Public Holidays<\/span>/);
    assert.match(fieldset, /Display upcoming public holidays from your selected countries on the timesheet\./);
    assert.doesNotMatch(fieldset, /Show Next Public Holiday/);
    assert.match(fieldset, /id="publicHolidaysShowNext" class="switch-input" role="switch"\s+aria-describedby="publicHolidaysShowNextHint"/);
    assert.match(fieldset, /Official public holidays provided by <a href="https:\/\/nagerholidays\.com\/api"/);
    const about = html.indexOf('id="aboutSection"');
    assert.ok(about > html.indexOf('</form>'));
    assert.match(html.slice(about), /^id="aboutSection"[^>]*><\/section>\s*<\/div>\s*<\/div>\s*<\/aside>/);
  });

  it('shows the upcoming holidays from today, only with both switches on, as the user left the banner', () => {
    const show = fn('showUpcomingHolidays');
    assert.match(show, /const todayKey = getLocalDateKey\(new Date\(\)\);/);
    assert.match(show, /savedSettings\?\.publicHolidays\.showNext \? publicHolidays\.upcomingHolidays\(todayKey\) : null/);
    assert.match(show, /expanded: Boolean\(savedSettings\?\.upcomingHolidaysExpanded\)/);
    assert.doesNotMatch(show, /currentWeekStart|selectedDateKey/);
    // Whenever the holidays or their settings change (configure() calls onChange too).
    const onChange = options.slice(options.indexOf('const publicHolidays = createPublicHolidays({'), options.indexOf('const publicHolidaysSettings'));
    assert.match(onChange, /showUpcomingHolidays\(\);/);
    assert.doesNotMatch(options, /showNextHoliday\(|getElementById\('nextHolidayBanner'\)|nextHoliday\(/);
  });

  it('expands and collapses from the header, saving the choice, and follows other tabs', () => {
    const set = fn('setUpcomingHolidaysBannerExpanded');
    assert.match(set, /setUpcomingHolidaysExpanded\(upcomingHolidaysBanner, expanded\);/);
    assert.match(set, /await settingsStore\.saveUpcomingHolidaysExpanded\(expanded\);/);
    const start = options.indexOf("upcomingHolidaysBanner.addEventListener('click'");
    const click = options.slice(start, options.indexOf('\n});', start));
    assert.match(click, /toggle-upcoming-holidays[\s\S]*setUpcomingHolidaysBannerExpanded\(!upcomingHolidaysBanner\.classList\.contains\('is-expanded'\)\);\s*return;/);
    const watch = options.slice(options.indexOf("if (!('upcomingHolidaysExpanded' in changes)) return;"));
    assert.match(watch.slice(0, 400), /setUpcomingHolidaysExpanded\(upcomingHolidaysBanner, expanded\);/);
  });

  it('saves the Public Holidays section as it changes, then updates the weekday cards and the banner', () => {
    const start = options.indexOf('async onChange(values) {');
    assert.ok(start > 0);
    const handler = options.slice(start, options.indexOf('\n  },\n', start));
    assert.match(handler, /await settingsStore\.savePublicHolidays\(values, connectionSiteShown\(\)\);\s*savedSettings = await settingsStore\.load\(\);/);
    assert.match(handler, /publicHolidays\.configure\(savedSettings\.publicHolidays\);/);
  });

  it('saves the switch as it changes, then updates the banner', () => {
    const start = options.indexOf('async onShowNextChange(showNext) {');
    assert.ok(start > 0);
    const handler = options.slice(start, options.indexOf('\n  }\n', start));
    assert.match(handler, /await settingsStore\.saveShowNextHoliday\(showNext, connectionSiteShown\(\)\);\s*savedSettings = await settingsStore\.load\(\);/);
    assert.ok(handler.indexOf('showUpcomingHolidays();') > handler.indexOf('savedSettings = await settingsStore.load();'));
  });

  it('goes to the holiday\'s week, with the holiday selected, closing the week picker', () => {
    const start = options.indexOf("upcomingHolidaysBanner.addEventListener('click'");
    const click = options.slice(start, options.indexOf('\n});', start));
    assert.match(click, /\[data-action="show-holiday-week"\]'\)\?\.dataset\.date;\s*if \(!date \|\| isBusyFetching\) return;/);
    assert.match(click, /weekPicker\.close\(\);\s*currentWeekStart = weekStartOf\(dateFromKey\(date\)\);\s*selectedDateKey = date;\s*loadAndRenderWorklogs\(\);/);
    assert.doesNotMatch(click, /closeSettings|timer|force/);
    assert.match(fn('setWorklogBusy'), /upcomingHolidaysBanner\.classList\.toggle\('is-busy', isBusy\);/);
  });
});

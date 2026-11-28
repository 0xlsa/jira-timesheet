import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDocument } from './support/fakeDom.js';
import { h } from '../src/ui/dom.js';
import {
  PRIMARY_COUNTRY_INDICATORS, DEFAULT_PRIMARY_COUNTRY_INDICATOR, normalizePrimaryCountryIndicator
} from '../src/holidays/holidayIcons.js';
import { createSettingsStore, normalizeSettings } from '../src/settings/settingsStore.js';
import { createMemoryStorageArea } from '../src/compat/browser-api.js';
import { renderUpcomingHolidaysBanner } from '../src/ui/nextHolidayBanner.js';
import { createCalendarPreferences } from '../src/ui/calendarPreferences.js';

const UPCOMING = [
  { dateKey: '2026-12-16', countryCode: 'ZA', name: 'Day of Reconciliation', icon: '🎉' },
  { dateKey: '2026-12-25', countryCode: 'IT', name: 'Christmas Day', icon: '🎄' },
  { dateKey: '2026-12-26', countryCode: 'GB', name: 'Boxing Day', icon: '🎁' }
];

describe('Primary country indicator - the setting', () => {
  it('offers a green checkmark, a green circle, and a favorite star, the green circle by default', () => {
    assert.deepEqual(PRIMARY_COUNTRY_INDICATORS.map(({ id, name, symbol }) => [id, name, symbol]), [
      ['check', 'Green checkmark', '✅'],
      ['circle', 'Green circle', '\u{1F7E2}'],
      ['star', 'Favorite star', '⭐']
    ]);
    assert.equal(DEFAULT_PRIMARY_COUNTRY_INDICATOR, 'circle');
    for (const id of ['check', 'circle', 'star']) assert.equal(normalizePrimaryCountryIndicator(id), id);
    for (const value of [undefined, null, '', 'Check', 'heart', 1, {}]) assert.equal(normalizePrimaryCountryIndicator(value), 'circle', String(value));
  });

  it('reads as the green circle for users who never chose one, and is saved on its own, keeping the other settings', async () => {
    assert.equal(normalizeSettings({}).primaryCountryIndicator, 'circle');
    assert.equal(normalizeSettings({ publicHolidaysEnabled: true, publicHolidaysCountries: ['GB'] }).primaryCountryIndicator, 'circle');
    assert.equal(normalizeSettings({ primaryCountryIndicator: 'star' }).primaryCountryIndicator, 'star');

    const storage = createMemoryStorageArea();
    const store = createSettingsStore(storage);
    await store.saveTimeFormat('12h');
    await store.savePrimaryCountryIndicator('check');
    assert.deepEqual(await storage.get(['primaryCountryIndicator']), { primaryCountryIndicator: 'check' });
    const settings = await store.load();
    assert.equal(settings.primaryCountryIndicator, 'check');
    assert.equal(settings.timeFormat, '12h', 'the other settings are kept');
    await store.savePublicHolidays({ enabled: true, countryCodes: ['GB', 'IT'], showNext: true });
    assert.equal((await store.load()).primaryCountryIndicator, 'check', 'and kept when they change');
    await store.savePrimaryCountryIndicator('rocket');
    assert.equal((await store.load()).primaryCountryIndicator, 'circle', 'anything else is saved as the green circle');
  });
});

describe('Primary country indicator - Upcoming Public Holidays', () => {
  let restoreDocument;
  before(() => { restoreDocument = installFakeDocument(); });
  after(() => restoreDocument());

  const render = (options) => {
    const banner = h('section', { class: 'upcoming-holidays hidden' });
    renderUpcomingHolidaysBanner(banner, UPCOMING, '2026-12-01', { expanded: true, countryName: (code) => ({ ZA: 'South Africa', IT: 'Italy', GB: 'United Kingdom' })[code], ...options });
    return banner;
  };
  const rows = (banner) => banner.querySelectorAll('.upcoming-holiday');
  const marks = (banner) => rows(banner).map((row) => {
    const column = row.querySelector('.upcoming-holiday-target');
    if (!column) return null;
    return column.querySelector('svg') ? 'svg' : column.textContent;
  });

  it('marks the primary country with the green circle by default', () => {
    for (const indicator of [undefined, 'circle', 'unknown']) {
      assert.deepEqual(marks(render({ targetCountryCodes: ['GB'], indicator })), ['', '', '\u{1F7E2}'], String(indicator));
    }
  });

  it('marks it with the drawn green check, as before the choice existed, or a star instead, and only it', () => {
    const check = render({ targetCountryCodes: ['GB'], indicator: 'check' });
    assert.deepEqual(marks(check), ['', '', 'svg']);
    assert.equal(rows(check)[2].querySelector('.upcoming-holiday-target').querySelector('polyline').getAttribute('points'), '20 6 9 17 4 12');
    assert.deepEqual(marks(render({ targetCountryCodes: ['GB'], indicator: 'star' })), ['', '', '⭐']);
    assert.deepEqual(marks(render({ targetCountryCodes: ['IT'], indicator: 'star' })), ['', '⭐', ''], 'the primary country, whichever it is');
    assert.deepEqual(marks(render({ targetCountryCodes: ['ZA', 'IT', 'GB'], indicator: 'circle' })), ['\u{1F7E2}', '\u{1F7E2}', '\u{1F7E2}'], 'every country counted');
    assert.deepEqual(marks(render({ targetCountryCodes: [], indicator: 'star' })), [null, null, null], 'none counted: no column');
  });

  it('keeps the same column before the flag, and the same entries, whichever mark it is', () => {
    const shape = (indicator) => {
      const banner = render({ targetCountryCodes: ['IT'], indicator });
      return rows(banner).map((row) => ({
        children: row.children.map((el) => el.getAttribute('class').replace(/ is-(check|circle|star)$/, '')),
        flag: row.querySelector('.upcoming-holiday-flag').textContent,
        text: row.querySelector('.upcoming-holiday-text').textContent,
        label: row.getAttribute('aria-label'),
        date: row.dataset.date,
        hidden: row.querySelector('.upcoming-holiday-target').getAttribute('aria-hidden'),
        title: row.querySelector('.upcoming-holiday-target').getAttribute('title')
      }));
    };
    const check = shape('check');
    assert.deepEqual(check[0].children, ['upcoming-holiday-target', 'upcoming-holiday-flag', 'upcoming-holiday-text']);
    assert.deepEqual(shape('circle'), check);
    assert.deepEqual(shape('star'), check);
    assert.equal(check[1].label, 'Italy, Christmas Day, Dec 25, counted in Working Hours & Targets. Show its week');
    assert.equal(check[1].title, 'Counted in Working Hours & Targets');
    assert.equal(check[1].hidden, 'true', 'the mark itself is decoration: the label says it');
    const column = render({ targetCountryCodes: ['IT'], indicator: 'star' }).querySelectorAll('.upcoming-holiday-target');
    assert.deepEqual(column.map((el) => el.getAttribute('class')), Array(3).fill('upcoming-holiday-target is-star'));
  });

  it('draws the column at one fixed size, the emoji small inside it, so the flags stay lined up', () => {
    const css = readFileSync(new URL('../options.css', import.meta.url), 'utf8');
    const rule = css.match(/\n\.upcoming-holiday-target \{([^}]*)\}/)[1];
    for (const declaration of ['flex-shrink: 0;', 'width: 12px;', 'height: 12px;', 'margin-right: -4px;', 'overflow: visible;', 'font-size: 10px;', 'line-height: 1;']) {
      assert.ok(rule.includes(declaration), declaration);
    }
    assert.doesNotMatch(css, /\.upcoming-holiday-target\.is-(check|circle|star)/, 'the same size for every mark');
  });
});

describe('Primary country indicator - Calendar Preferences', () => {
  let restoreDocument;
  before(() => { restoreDocument = installFakeDocument(); });
  after(() => restoreDocument());

  function createSection() {
    const radio = (name, value) => h('input', { type: 'radio', name, value });
    const select = h('select', {});
    const changes = [];
    const section = createCalendarPreferences({
      weekStartRadios: [radio('firstDayOfWeek', 'monday'), radio('firstDayOfWeek', 'sunday')],
      timeFormatRadios: [radio('timeFormat', '24h'), radio('timeFormat', '12h')],
      primaryCountryIndicatorSelect: select,
      summary: h('span', {})
    }, { onPrimaryCountryIndicatorChange: (value) => changes.push(value) });
    const choose = (value) => {
      select.value = value;
      select.dispatchEvent({ type: 'change' });
    };
    return { select, section, changes, choose };
  }

  it('lists each mark with its name, the green circle chosen by default', () => {
    const { select, section } = createSection();
    assert.deepEqual(select.querySelectorAll('option').map((option) => [option.getAttribute('value'), option.textContent]), [
      ['check', '✅ Green checkmark'],
      ['circle', '\u{1F7E2} Green circle'],
      ['star', '⭐ Favorite star']
    ]);
    assert.equal(select.value, 'circle');
    assert.equal(section.primaryCountryIndicator, 'circle');
  });

  it('shows the saved choice without reporting a change, and reports each new one', () => {
    const { select, section, changes, choose } = createSection();
    section.fill({ primaryCountryIndicator: 'star' });
    assert.equal(select.value, 'star');
    section.fill({ primaryCountryIndicator: undefined });
    assert.equal(select.value, 'circle', 'missing reads as the green circle');
    section.fill({ timeFormat: '12h' });
    assert.equal(select.value, 'circle', 'kept when left out');
    assert.deepEqual(changes, []);
    choose('check');
    choose('check');
    choose('star');
    assert.deepEqual(changes, ['check', 'star']);
    assert.equal(section.primaryCountryIndicator, 'star');
  });

  it('is a labeled list below Time format, with its hint', () => {
    const html = readFileSync(new URL('../options.html', import.meta.url), 'utf8');
    const section = html.slice(html.indexOf('<section id="calendarPreferencesSection"'), html.indexOf('</section>', html.indexOf('<section id="calendarPreferencesSection"')));
    assert.ok(section.indexOf('id="timeFormatHint"') < section.indexOf('id="primaryCountryIndicator"'), 'below Time format');
    assert.match(section, /<label for="primaryCountryIndicator" class="calendar-preferences-label">Primary country indicator<\/label>/);
    assert.match(section, /<select id="primaryCountryIndicator" class="calendar-preferences-select"\s+aria-describedby="primaryCountryIndicatorHint"><\/select>/);
    assert.match(section, /<p id="primaryCountryIndicatorHint" class="field-hint calendar-preferences-hint">\s*Marks the country counted in Working Hours &amp; Targets in Upcoming Public Holidays\.\s*<\/p>/);
  });

  it('saves a new choice and marks the banner with it at once, here and from other tabs', () => {
    const options = readFileSync(new URL('../options.js', import.meta.url), 'utf8');
    assert.match(options, /async onPrimaryCountryIndicatorChange\(indicator\) \{\s*try \{\s*await settingsStore\.savePrimaryCountryIndicator\(indicator\);[\s\S]*?showUpcomingHolidays\(\);\s*\}/);
    assert.match(options, /if \(!\('primaryCountryIndicator' in changes\)\) return;[\s\S]{0,300}showUpcomingHolidays\(\);/);
    const show = options.slice(options.indexOf('function showUpcomingHolidays('), options.indexOf('\n}\n', options.indexOf('function showUpcomingHolidays(')));
    assert.match(show, /targetCountryCodes: holidayTargetCountries\(\),\s*indicator: savedSettings\?\.primaryCountryIndicator/);
    assert.match(options, /calendarPreferences\.fill\(\{ firstDayOfWeek: settings\.firstDayOfWeek, timeFormat: settings\.timeFormat, primaryCountryIndicator: settings\.primaryCountryIndicator \}\);/);
  });
});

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
import { createPublicHolidaysSettings } from '../src/ui/publicHolidaysSettings.js';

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

describe('Primary country indicator - Public Holidays settings', () => {
  let restoreDocument;
  before(() => { restoreDocument = installFakeDocument(); });
  after(() => restoreDocument());

  const COUNTRIES = [{ countryCode: 'IT', name: 'Italy' }, { countryCode: 'GB', name: 'United Kingdom' }];
  const cache = { async getCountries() { return { countries: COUNTRIES }; }, async peekCountries() { return COUNTRIES; } };

  async function createSection({ enabled = true } = {}) {
    const indicator = h('div', { role: 'radiogroup' });
    const list = h('ul', { class: 'holidays-country-list hidden' });
    const changes = [];
    const section = createPublicHolidaysSettings({
      toggle: h('input', { type: 'checkbox', role: 'switch' }), select: h('select'), list,
      status: h('div', { class: 'field-hint hidden' }), error: h('div', { class: 'field-error' }), indicator
    }, cache, { onIndicatorChange: (value) => changes.push(value) });
    section.setPrimary({ countryCodes: ['GB'] });
    await section.fill({ enabled, countryCodes: ['IT', 'GB'], showNext: true });
    const inputs = () => indicator.querySelectorAll('.holidays-indicator-input');
    const checked = () => inputs().filter((input) => input.checked).map((input) => input.value);
    // As a click or an arrow key does: the radio button checked, then its change.
    const choose = (value) => {
      for (const input of inputs()) input.checked = input.value === value;
      inputs().find((input) => input.value === value).dispatchEvent({ type: 'change' });
    };
    const markOf = (el) => (el.querySelector('svg') ? 'svg' : el.textContent);
    return { indicator, section, changes, inputs, checked, choose, markOf };
  }

  it('shows the three marks side by side, each alone and drawn as everywhere else, named in a tooltip and for assistive technology, the green circle chosen by default', async () => {
    const { indicator, inputs, checked, markOf } = await createSection();
    const options = indicator.querySelectorAll('.holidays-indicator-option');
    assert.deepEqual(options.map((option) => [
      option.querySelector('.holidays-indicator-input').value,
      option.getAttribute('title'),
      option.querySelector('.holidays-indicator-input').getAttribute('aria-label'),
      markOf(option.querySelector('.holidays-indicator-mark'))
    ]), [
      ['check', 'Green checkmark', 'Green checkmark', 'svg'],
      ['circle', 'Green circle', 'Green circle', '\u{1F7E2}'],
      ['star', 'Favorite star', 'Favorite star', '\u2B50']
    ]);
    // The very mark the banner and the list draw: the drawn check, not an emoji approximation.
    assert.equal(options[0].querySelector('polyline').getAttribute('points'), '20 6 9 17 4 12');
    for (const option of options) {
      assert.deepEqual(option.querySelector('.holidays-indicator-card').children.map((el) => el.getAttribute('class')), ['holidays-indicator-mark'], 'the mark alone, no text label');
      assert.equal(option.querySelector('.holidays-indicator-mark').getAttribute('aria-hidden'), 'true');
      assert.equal(option.localName, 'label', 'the whole button selects it');
    }
    assert.equal(indicator.textContent.replace(/[\u2705\u{1F7E2}\u2B50]/gu, '').trim(), '', 'no visible text');
    assert.ok(inputs().every((input) => input.getAttribute('type') === 'radio' && input.getAttribute('name') === 'primaryCountryIndicator'), 'radio buttons: the arrow keys move between them');
    assert.deepEqual(checked(), ['circle']);
  });

  it('shows the saved choice without reporting a change, and reports each new one at once', async () => {
    const { section, changes, checked, choose } = await createSection();
    section.setPrimary({ countryCodes: ['GB'], indicator: 'check' });
    assert.deepEqual(checked(), ['check'], 'an existing user\'s choice');
    section.setPrimary({ countryCodes: ['GB'], indicator: undefined });
    assert.deepEqual(checked(), ['circle'], 'missing reads as the green circle');
    assert.deepEqual(changes, []);
    choose('star');
    assert.deepEqual(checked(), ['star'], 'chosen at once');
    choose('star');
    choose('check');
    assert.deepEqual(changes, ['star', 'check']);
    assert.deepEqual(checked(), ['check']);
  });

  it('can only be changed while Public Holidays is on, like the rest of the section', async () => {
    const { inputs } = await createSection({ enabled: false });
    assert.ok(inputs().every((input) => input.disabled));
  });

  it('is a labeled group of three cards below the countries in Public Holidays, with its hint, and no dropdown', () => {
    const html = readFileSync(new URL('../options.html', import.meta.url), 'utf8');
    const sectionOf = (id) => html.slice(html.indexOf(`<section id="${id}"`), html.indexOf('</section>', html.indexOf(`<section id="${id}"`)));
    const holidays = sectionOf('publicHolidaysSection');
    assert.doesNotMatch(sectionOf('calendarPreferencesSection'), /primaryCountryIndicator|Primary country indicator/);
    assert.ok(holidays.indexOf('id="publicHolidaysCountry"') < holidays.indexOf('id="primaryCountryIndicator"'), 'below the countries');
    assert.ok(holidays.indexOf('id="primaryCountryIndicator"') < holidays.indexOf('id="publicHolidaysShowNext"'), 'before Show Upcoming Public Holidays');
    // The label and the options on one line.
    assert.match(holidays, /<div class="holidays-indicator-row">\s*<span id="primaryCountryIndicatorLabel" class="holidays-indicator-label">Primary country indicator<\/span>\s*<div id="primaryCountryIndicator"[^>]*><\/div>\s*<\/div>/);
    assert.match(holidays, /<div id="primaryCountryIndicator" class="holidays-indicator-options" role="radiogroup"\s+aria-labelledby="primaryCountryIndicatorLabel" aria-describedby="primaryCountryIndicatorHint"><\/div>/);
    assert.doesNotMatch(holidays, /<select id="primaryCountryIndicator"/);
    assert.match(holidays, /<p id="primaryCountryIndicatorHint" class="field-hint holidays-indicator-hint">\s*Marks your primary holiday country, here and in Upcoming Public Holidays\.\s*<\/p>/);
  });

  it('draws three same-sized buttons on the same line as the label, the mark centred, the chosen one selected by more than its color', () => {
    const css = readFileSync(new URL('../options.css', import.meta.url), 'utf8');
    const rule = (selector) => css.match(new RegExp(`\\n${selector.replace(/[.+:]/g, (c) => `\\${c}`)} \\{([^}]*)\\}`))[1];
    assert.match(rule('.holidays-indicator-options'), /display: flex;/);
    const row = rule('.holidays-indicator-row');
    for (const declaration of ['display: flex;', 'flex-wrap: wrap;', 'align-items: center;', 'justify-content: space-between;']) assert.ok(row.includes(declaration), `row: ${declaration}`);
    const card = rule('.holidays-indicator-card');
    for (const declaration of ['align-items: center;', 'justify-content: center;', 'width: 48px;', 'height: 34px;']) assert.ok(card.includes(declaration), declaration);
    const selected = css.match(/\n\.holidays-indicator-input:checked \+ \.holidays-indicator-card \{([^}]*)\}/)[1];
    assert.match(selected, /border-color: var\(--primary\);/);
    assert.match(selected, /box-shadow: inset 0 0 0 1px var\(--primary\);/, 'a thicker border');
    assert.match(selected, /background-color: rgba\(47, 129, 247, 0\.08\);/);
    assert.match(css, /\.holidays-indicator-input:focus-visible \+ \.holidays-indicator-card \{\s*outline: 2px solid var\(--border-focus\);/);
    assert.doesNotMatch(css, /holidays-indicator-name/);
  });

  it('saves a new choice and marks the banner with it at once, here and from other tabs', () => {
    const options = readFileSync(new URL('../options.js', import.meta.url), 'utf8');
    const wiring = options.slice(options.indexOf('const publicHolidaysSettings = createPublicHolidaysSettings({'));
    assert.match(wiring, /indicator: primaryCountryIndicatorOptions,\s*primarySelect: primaryHolidayCountrySelect\n\}, holidayCache, \{/);
    assert.match(wiring, /async onIndicatorChange\(indicator\) \{\s*try \{\s*await settingsStore\.savePrimaryCountryIndicator\(indicator, connectionSiteShown\(\)\);[\s\S]*?showUpcomingHolidays\(\);\s*\}/);
    assert.match(options, /if \(!\('primaryCountryIndicator' in changes\) && !\('publicHolidaysBySite' in changes\)\) return;[\s\S]{0,500}showUpcomingHolidays\(\);/);
    const show = options.slice(options.indexOf('function showUpcomingHolidays('), options.indexOf('\n}\n', options.indexOf('function showUpcomingHolidays(')));
    assert.match(show, /targetCountryCodes: holidayTargetCountries\(\),\s*indicator: savedSettings\?\.primaryCountryIndicator/);
    assert.match(show, /showPrimaryCountry\(\);/);
    assert.doesNotMatch(options, /onPrimaryCountryIndicatorChange|calendarPreferences\.fill\(\{[^}]*primaryCountryIndicator/);
  });
});

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDocument } from './support/fakeDom.js';
import { h } from '../src/ui/dom.js';
import { createPublicHolidaysSettings } from '../src/ui/publicHolidaysSettings.js';

const COUNTRIES = [
  { countryCode: 'AT', name: 'Austria' }, { countryCode: 'DE', name: 'Germany' }, { countryCode: 'IT', name: 'Italy' }, { countryCode: 'ZA', name: 'South Africa' }
];
const FLAGS = { AT: '\u{1F1E6}\u{1F1F9}', DE: '\u{1F1E9}\u{1F1EA}', IT: '\u{1F1EE}\u{1F1F9}', ZA: '\u{1F1FF}\u{1F1E6}' };
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

const fakeCache = () => ({
  async getCountries() { return { countries: COUNTRIES, cachedAt: 0, stale: false }; },
  async peekCountries() { return COUNTRIES; }
});

describe('Primary holiday country - the Countries list and Primary holiday country', () => {
  let restoreDocument;
  beforeEach(() => { restoreDocument = installFakeDocument(); });
  afterEach(() => restoreDocument());

  async function setup({ countryCodes = ['IT', 'AT', 'DE'], primary = ['IT'], indicator = 'circle', enabled = true } = {}) {
    const elements = {
      toggle: h('input', { type: 'checkbox', role: 'switch' }),
      select: h('select'),
      list: h('ul', { class: 'holidays-country-list hidden' }),
      status: h('div', { class: 'field-hint hidden' }),
      error: h('div', { class: 'field-error' }),
      primarySelect: h('select')
    };
    const applied = [];
    const chosen = [];
    const section = createPublicHolidaysSettings(elements, fakeCache(), {
      onChange: (value) => applied.push(value),
      onPrimaryChange: (code) => chosen.push(code)
    });
    section.setPrimary({ countryCodes: primary, indicator });
    await section.fill({ enabled, countryCodes, showNext: true });
    const rows = () => elements.list.querySelectorAll('.holidays-country');
    // Primary holiday country: each option's value and text, and the one chosen.
    const options = () => elements.primarySelect.querySelectorAll('option').map((option) => [option.getAttribute('value'), option.textContent]);
    const choose = (code) => {
      elements.primarySelect.value = code;
      elements.primarySelect.dispatchEvent({ type: 'change' });
    };
    const add = (code) => {
      elements.select.value = code;
      elements.select.dispatchEvent({ type: 'change' });
    };
    const remove = (code) => elements.list.querySelector(`[data-action="remove-country"][data-country-code="${code}"]`).click();
    return { ...elements, section, applied, chosen, rows, options, choose, add, remove };
  }

  it('draws each country\'s row with its flag, name, and remove button only: no mark, no other control', async () => {
    const page = await setup();
    for (const row of page.rows()) {
      const code = row.dataset.countryCode;
      assert.deepEqual(row.children.map((el) => el.getAttribute('class')), ['holidays-country-content', 'holidays-country-remove']);
      assert.deepEqual(row.querySelector('.holidays-country-content').children.map((el) => [el.getAttribute('class'), el.textContent]),
        [['holidays-country-flag', FLAGS[code]], ['holidays-country-name', { AT: 'Austria', DE: 'Germany', IT: 'Italy' }[code]]]);
      assert.equal(row.getAttribute('class'), 'holidays-country');
    }
    assert.equal(page.list.querySelector('[data-action="make-primary"]'), null);
    assert.equal(page.list.querySelector('.holidays-country-mark'), null);
    assert.equal(page.list.querySelector('svg'), null);
    assert.doesNotMatch(page.list.textContent, /[✅\u{1F7E2}⭐]/u, 'no mark');
  });

  it('lists the selected countries in Primary holiday country, with their flags, the primary one chosen', async () => {
    const page = await setup();
    assert.deepEqual(page.options(), [['AT', `${FLAGS.AT} Austria`], ['DE', `${FLAGS.DE} Germany`], ['IT', `${FLAGS.IT} Italy`]]);
    assert.equal(page.primarySelect.value, 'IT');
    assert.equal(page.primarySelect.disabled, false);
  });

  it('makes the country chosen the primary one, at once', async () => {
    const page = await setup();
    page.choose('AT');
    assert.deepEqual(page.chosen, ['AT']);
    assert.equal(page.primarySelect.value, 'AT');
    page.choose('DE');
    page.choose('DE');
    assert.deepEqual(page.chosen, ['AT', 'DE'], 'the same country again changes nothing');
    assert.deepEqual(page.applied, [], 'the countries themselves don\'t change');
  });

  it('shows a choice saved before the list existed, of every country or none, until a country is chosen', async () => {
    const all = await setup({ primary: ['IT', 'AT', 'DE'] });
    assert.deepEqual(all.options()[0], ['', 'Every selected country']);
    assert.equal(all.primarySelect.value, '');
    all.choose('IT');
    assert.deepEqual(all.chosen, ['IT']);
    assert.equal(all.options().length, 3, 'only the countries once one is chosen');
    assert.equal(all.primarySelect.value, 'IT');
    const none = await setup({ primary: [] });
    assert.deepEqual(none.options()[0], ['', 'None']);
    assert.equal(none.primarySelect.value, '');
  });

  it('leaves the primary country as it is when a country is added, and lists the new one', async () => {
    const page = await setup();
    page.add('ZA');
    assert.deepEqual(page.applied.at(-1).countryCodes, ['IT', 'AT', 'DE', 'ZA']);
    assert.deepEqual(page.chosen, []);
    assert.deepEqual(page.options().map(([code]) => code), ['AT', 'DE', 'IT', 'ZA']);
    assert.equal(page.primarySelect.value, 'IT');
  });

  it('makes the country added the primary one when there was none', async () => {
    const none = await setup({ primary: [] });
    none.add('ZA');
    assert.deepEqual(none.chosen, ['ZA']);
    assert.equal(none.primarySelect.value, 'ZA');
    const first = await setup({ countryCodes: [], primary: [] });
    assert.deepEqual(first.options(), [], 'no country, no option');
    assert.equal(first.primarySelect.disabled, true);
    first.add('AT');
    assert.deepEqual(first.chosen, ['AT']);
    assert.deepEqual(first.options(), [['AT', `${FLAGS.AT} Austria`]]);
  });

  it('passes the primary country to the first one left when it\'s removed, and to none when no country is left', async () => {
    const page = await setup();
    page.remove('DE');
    assert.deepEqual(page.chosen, [], 'removing another country only removes it');
    page.remove('IT');
    assert.deepEqual(page.chosen, ['AT'], 'the first country left in the list');
    assert.equal(page.primarySelect.value, 'AT');
    page.remove('AT');
    assert.deepEqual(page.chosen, ['AT', null]);
    assert.deepEqual(page.options(), [], 'no option left');
    assert.equal(page.primarySelect.disabled, true);
  });

  it('keeps every selected country counted when one of them is removed', async () => {
    const page = await setup({ primary: ['IT', 'AT', 'DE'] });
    page.remove('IT');
    assert.deepEqual(page.chosen, []);
  });

  it('can only be changed while Public Holidays is on, like the rest of the section', async () => {
    const page = await setup({ enabled: false });
    assert.equal(page.primarySelect.disabled, true);
    page.toggle.checked = true;
    page.toggle.dispatchEvent({ type: 'change' });
    assert.equal(page.primarySelect.disabled, false);
  });

  it('follows the saved choice from the page', async () => {
    const page = await setup();
    page.section.setPrimary({ countryCodes: ['DE'], indicator: 'circle' });
    assert.equal(page.primarySelect.value, 'DE');
    assert.deepEqual(page.chosen, [], 'shown, not reported back');
  });
});

describe('Primary holiday country - Settings and page wiring', () => {
  const html = read('../options.html');
  const options = read('../options.js');
  const css = read('../options.css');

  it('is a labeled list right below Primary country indicator and its hint, and nowhere else', () => {
    const holidays = html.slice(html.indexOf('<section id="publicHolidaysSection"'), html.indexOf('</section>', html.indexOf('<section id="publicHolidaysSection"')));
    assert.match(holidays, /id="primaryCountryIndicatorHint"[\s\S]*?<\/p>\s*<!--[\s\S]*?-->\s*<label for="primaryHolidayCountry" id="primaryHolidayCountryLabel" class="holidays-country-label">Primary holiday country<\/label>\s*<select id="primaryHolidayCountry" class="holidays-primary-select" disabled><\/select>/);
    assert.ok(holidays.indexOf('id="primaryHolidayCountry"') < holidays.indexOf('id="publicHolidaysShowNext"'));
    assert.doesNotMatch(html, /workingHoursHolidays|Public holidays are days off|publicHolidaysPrimaryHint/);
    assert.doesNotMatch(read('../src/ui/workingHoursSettings.js'), /holidaysRow|setPublicHolidays|holidayDaysOff: holidays\.value/);
    assert.doesNotMatch(css, /holidays-country-primary|holidays-country-mark|\}\n+\.holidays-country \{/, 'the rows as before: no indicator, no padding of their own');
    assert.match(css, /\n\.holidays-primary-select \{\s*margin-bottom: 10px;\s*\}/);
  });

  it('saves the country chosen as Working Hours & Targets\' public holidays choice, and shows it everywhere at once', () => {
    assert.match(options, /indicator: primaryCountryIndicatorOptions,\s*primarySelect: primaryHolidayCountrySelect\n\}, holidayCache, \{/);
    const handler = options.slice(options.indexOf('async onPrimaryChange(countryCode) {'), options.indexOf('async onIndicatorChange('));
    assert.match(handler, /const hours = \{ \.\.\.workingHoursSettings\.value, holidayDaysOff: countryCode \?\? HOLIDAYS_ALL \};/);
    assert.match(handler, /await settingsStore\.saveWorkingHours\(hours, connectionSiteShown\(\)\);/);
    assert.match(handler, /workingHoursSettings\.fill\(savedSettings\.workingHours\);\s*showTargets\(\);\s*showUpcomingHolidays\(\);/);
  });

  it('shows the same primary countries as the banner, with the same logic, whether or not Working Hours & Targets is on', () => {
    const fn = (name) => options.slice(options.indexOf(`function ${name}(`), options.indexOf('\n}\n', options.indexOf(`function ${name}(`)));
    assert.match(fn('showPrimaryCountry'), /publicHolidaysSettings\.setPrimary\(\{ countryCodes: primaryHolidayCountries\(settings\), indicator: settings\?\.primaryCountryIndicator \}\);/);
    assert.match(fn('holidayTargetCountries'), /savedSettings\?\.workingHours\?\.enabled \? primaryHolidayCountries\(savedSettings\) : \[\]/);
    assert.match(fn('primaryHolidayCountries'), /effectiveHolidayDaysOff\(hours\.holidayDaysOff, countryCodes\)/);
    assert.match(fn('showUpcomingHolidays'), /showPrimaryCountry\(\);/);
  });
});

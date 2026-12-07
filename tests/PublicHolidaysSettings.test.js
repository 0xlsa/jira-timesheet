import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDocument } from './support/fakeDom.js';
import { h } from '../src/ui/dom.js';
import {
  createPublicHolidaysSettings, validatePublicHolidays,
  SELECT_COUNTRY_LABEL, ADD_COUNTRY_LABEL, COUNTRY_REQUIRED_MESSAGE, UNKNOWN_COUNTRY_MESSAGE, COUNTRIES_UNAVAILABLE_MESSAGE
} from '../src/ui/publicHolidaysSettings.js';
import { createSettingsStore, normalizeSettings } from '../src/settings/settingsStore.js';
import { createMemoryStorageArea } from '../src/compat/browser-api.js';

const COUNTRIES = [
  { countryCode: 'AT', name: 'Austria' }, { countryCode: 'DE', name: 'Germany' }, { countryCode: 'IT', name: 'Italy' }, { countryCode: 'ZA', name: 'South Africa' }
];
const LIST = [['', SELECT_COUNTRY_LABEL], ['AT', 'Austria'], ['DE', 'Germany'], ['IT', 'Italy'], ['ZA', 'South Africa']];
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

/** The cache as the section uses it: the list (download or cache) and a peek at what's cached. */
function fakeCache({ cached = null, countries = COUNTRIES, fail = false } = {}) {
  const cache = {
    calls: [],
    holidayCalls: [],
    fail,
    async getCountries() {
      cache.calls.push('getCountries');
      if (cache.fail) throw new Error('offline');
      return { countries, cachedAt: 0, stale: false };
    },
    async peekCountries() { return cached; },
    async getHolidays(...args) { cache.holidayCalls.push(args); return { holidays: [] }; }
  };
  return cache;
}

describe('Public Holidays settings', () => {
  let restoreDocument;
  beforeEach(() => { restoreDocument = installFakeDocument(); });
  afterEach(() => restoreDocument());

  function setup(cache = fakeCache()) {
    const elements = {
      toggle: h('input', { type: 'checkbox', role: 'switch' }),
      select: h('select'),
      list: h('ul', { class: 'holidays-country-list hidden' }),
      status: h('div', { class: 'field-hint hidden' }),
      error: h('div', { class: 'field-error' })
    };
    elements.toggle.checked = false;
    const applied = [];
    const section = createPublicHolidaysSettings(elements, cache, { onChange: (value) => applied.push(value) });
    const turn = (on) => {
      elements.toggle.checked = on;
      elements.toggle.dispatchEvent({ type: 'change' });
    };
    const choose = (code) => {
      elements.select.value = code;
      elements.select.dispatchEvent({ type: 'change' });
    };
    const options = () => elements.select.querySelectorAll('option').map((o) => [o.getAttribute('value'), o.textContent]);
    // The selected countries, as listed: code and name.
    const selected = () => elements.list.querySelectorAll('.holidays-country').map((li) => [li.dataset.countryCode, li.querySelector('.holidays-country-name').textContent]);
    const remove = (code) => elements.list.querySelector(`[data-action="remove-country"][data-country-code="${code}"]`).click();
    return { ...elements, section, cache, turn, choose, options, selected, remove, applied };
  }

  it('selects no country on a new installation, and starts with "Select a country…"', async () => {
    const page = setup();
    await page.section.fill(normalizeSettings({}).publicHolidays);
    assert.equal(page.toggle.checked, false);
    assert.equal(page.select.value, '');
    assert.deepEqual(page.options()[0], ['', SELECT_COUNTRY_LABEL]);
    assert.equal(SELECT_COUNTRY_LABEL, 'Select a country…');
    assert.equal(page.select.disabled, true);
    assert.deepEqual(page.cache.calls, [], 'nothing is downloaded while the feature is off');
  });

  it('never infers a country from the browser or system locale', async (t) => {
    // An Italian browser and system: Italy is in the list, and still not selected.
    t.mock.method(Intl.DateTimeFormat.prototype, 'resolvedOptions', () => ({ locale: 'it-IT', timeZone: 'Europe/Rome' }));
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { language: 'it-IT', languages: ['it-IT', 'it'] } });
    t.after(() => (descriptor ? Object.defineProperty(globalThis, 'navigator', descriptor) : delete globalThis.navigator));

    const page = setup();
    await page.section.fill({ enabled: false, countryCodes: [] });
    page.turn(true);
    await flush();
    assert.deepEqual(page.options(), LIST);
    assert.equal(page.select.value, '');
    assert.deepEqual(page.selected(), []);

    for (const file of ['../src/ui/publicHolidaysSettings.js', '../src/holidays/publicHolidays.js', '../src/holidays/holidayCache.js', '../src/holidays/nagerDateClient.js', '../src/settings/settingsStore.js']) {
      assert.doesNotMatch(read(file), /navigator\.(language|languages|geolocation)|resolvedOptions|timeZone|geoip|ipapi/i, file);
    }
  });

  it('downloads the country list when the feature is turned on, and enables the list', async () => {
    const page = setup();
    await page.section.fill({ enabled: false, countryCodes: [] });
    page.turn(true);
    assert.equal(page.status.textContent, 'Loading countries…');
    await flush();
    assert.deepEqual(page.cache.calls, ['getCountries']);
    assert.equal(page.select.disabled, false);
    assert.ok(page.status.classList.contains('hidden'));
  });

  it('refuses to turn the feature on without a country, with a clear message', async () => {
    const page = setup();
    await page.section.fill({ enabled: false, countryCodes: [] });
    page.turn(true);
    await flush();

    const result = page.section.validate();
    assert.equal(result.isValid, false);
    assert.equal(page.error.textContent, COUNTRY_REQUIRED_MESSAGE);
    assert.match(COUNTRY_REQUIRED_MESSAGE, /select a country before turning on Public Holidays/i);
    assert.ok(page.error.classList.contains('visible'));
    assert.ok(page.select.classList.contains('is-invalid'));
    assert.deepEqual(page.cache.holidayCalls, [], 'no holidays are downloaded');

    // Choosing a country clears the error, and the settings can be saved.
    page.choose('IT');
    assert.equal(page.error.textContent, '');
    assert.deepEqual(page.section.validate(), { isValid: true, value: { enabled: true, countryCodes: ['IT'], showNext: true } });
    assert.ok(!page.select.classList.contains('is-invalid'));
  });

  it('does not require a country while the feature is off', async () => {
    const page = setup();
    await page.section.fill({ enabled: false, countryCodes: [] });
    assert.deepEqual(page.section.validate(), { isValid: true, value: { enabled: false, countryCodes: [], showNext: true } });
  });

  it('restores the saved country, and keeps it when the feature is off', async () => {
    const page = setup(fakeCache({ cached: COUNTRIES }));
    await page.section.fill({ enabled: true, countryCodes: ['IT'] });
    assert.equal(page.toggle.checked, true);
    assert.deepEqual(page.selected(), [['IT', 'Italy']]);
    assert.equal(page.select.value, '');

    const off = setup(fakeCache({ cached: COUNTRIES }));
    await off.section.fill({ enabled: false, countryCodes: ['IT'] });
    assert.deepEqual(off.selected(), [['IT', 'Italy']]);
    assert.equal(off.list.querySelector('[data-action="remove-country"]').disabled, true, 'not removable while off');
    assert.deepEqual(off.section.validate(), { isValid: true, value: { enabled: false, countryCodes: ['IT'], showNext: true } });
    assert.deepEqual(off.cache.calls, []);
  });

  it('only accepts a country from the supported list', async () => {
    const page = setup();
    await page.section.fill({ enabled: false, countryCodes: [] });
    page.turn(true);
    await flush();
    page.choose('ZZ');
    assert.deepEqual(page.selected(), [['ZZ', 'ZZ']]);
    assert.deepEqual(page.section.validate(), { isValid: false, error: UNKNOWN_COUNTRY_MESSAGE });
    assert.deepEqual(page.applied, [], 'never applied');
    assert.deepEqual(validatePublicHolidays({ enabled: true, countryCodes: ['ZZ'] }, { countries: COUNTRIES }), { isValid: false, error: UNKNOWN_COUNTRY_MESSAGE });
    assert.deepEqual(validatePublicHolidays({ enabled: true, countryCodes: ['IT', 'ZZ'] }, { countries: COUNTRIES }), { isValid: false, error: UNKNOWN_COUNTRY_MESSAGE });
  });

  it('shows an error with a retry when no country list is available, and selects nothing', async (t) => {
    t.mock.method(console, 'warn', () => {});
    const cache = fakeCache({ fail: true });
    const page = setup(cache);
    await page.section.fill({ enabled: false, countryCodes: [] });
    page.turn(true);
    await flush();

    assert.match(page.status.textContent, new RegExp(COUNTRIES_UNAVAILABLE_MESSAGE.slice(0, 30)));
    assert.deepEqual(page.options(), [['', SELECT_COUNTRY_LABEL]]);
    assert.equal(page.select.value, '');
    assert.equal(page.section.validate().isValid, false);

    cache.fail = false;
    page.status.querySelector('[data-action="retry-countries"]').click();
    await flush();
    assert.deepEqual(cache.calls, ['getCountries', 'getCountries']);
    assert.deepEqual(page.options(), LIST);
    assert.equal(page.select.value, '');
  });

  it('keeps the saved country selectable while the list is unavailable', async (t) => {
    t.mock.method(console, 'warn', () => {});
    const page = setup(fakeCache({ fail: true }));
    await page.section.fill({ enabled: true, countryCodes: ['IT', 'ZA'] });
    assert.deepEqual(page.selected(), [['IT', 'IT'], ['ZA', 'ZA']], 'by code, without the list');
    assert.deepEqual(page.section.validate(), { isValid: true, value: { enabled: true, countryCodes: ['IT', 'ZA'], showNext: true } });
  });

  it('adds any number of countries, in the order chosen, each leaving the list', async () => {
    const page = setup();
    await page.section.fill({ enabled: false, countryCodes: [] });
    page.turn(true);
    await flush();

    page.choose('IT');
    assert.deepEqual(page.selected(), [['IT', 'Italy']]);
    assert.deepEqual(page.options(), [['', ADD_COUNTRY_LABEL], ['AT', 'Austria'], ['DE', 'Germany'], ['ZA', 'South Africa']]);
    assert.equal(page.select.value, '', 'the list is ready to add another');
    assert.equal(ADD_COUNTRY_LABEL, 'Add another country…');

    page.choose('ZA');
    page.choose('DE');
    page.choose('AT');
    assert.deepEqual(page.selected().map(([code]) => code), ['AT', 'DE', 'IT', 'ZA'], 'listed by name');
    assert.deepEqual(page.options(), [['', ADD_COUNTRY_LABEL]]);
    assert.ok(!page.list.classList.contains('hidden'));
    assert.deepEqual(page.applied.map((value) => value.countryCodes), [['IT'], ['IT', 'ZA'], ['IT', 'ZA', 'DE'], ['IT', 'ZA', 'DE', 'AT']]);
    assert.deepEqual(page.section.validate(), { isValid: true, value: { enabled: true, countryCodes: ['IT', 'ZA', 'DE', 'AT'], showNext: true } });
  });

  it('removes a country, applying it at once and returning it to the list', async () => {
    const page = setup(fakeCache({ cached: COUNTRIES }));
    await page.section.fill({ enabled: true, countryCodes: ['IT', 'ZA', 'DE'] });
    await flush();
    assert.deepEqual(page.options(), [['', ADD_COUNTRY_LABEL], ['AT', 'Austria']]);
    const remove = page.list.querySelector('[data-action="remove-country"][data-country-code="ZA"]');
    assert.equal(remove.getAttribute('aria-label'), 'Remove South Africa');
    assert.equal(remove.disabled, false);

    // Listed Germany, Italy, South Africa: removing Italy moves the focus to South Africa.
    page.remove('IT');
    assert.deepEqual(page.selected().map(([code]) => code), ['DE', 'ZA']);
    assert.deepEqual(page.applied.at(-1), { enabled: true, countryCodes: ['ZA', 'DE'], showNext: true });
    assert.deepEqual(page.options(), [['', ADD_COUNTRY_LABEL], ['AT', 'Austria'], ['IT', 'Italy']]);
    assert.ok(document.activeElement === page.list.querySelector('[data-action="remove-country"][data-country-code="ZA"]'), 'focus moves to the next country listed');
    // The last one listed: focus moves to the one before it.
    page.remove('ZA');
    assert.ok(document.activeElement === page.list.querySelector('[data-action="remove-country"][data-country-code="DE"]'), 'focus moves to the previous country listed');
  });

  it('lists the selected countries and the countries to add alphabetically by name, whatever order they came in', async () => {
    // As a country list might come: not in name order, with an accented name.
    const countries = [
      { countryCode: 'GB', name: 'United Kingdom' }, { countryCode: 'ZA', name: 'South Africa' }, { countryCode: 'IT', name: 'Italy' },
      { countryCode: 'AT', name: 'Austria' }, { countryCode: 'BR', name: 'Brazil' }, { countryCode: 'AX', name: 'Åland Islands' }
    ];
    const page = setup(fakeCache({ cached: countries, countries }));
    await page.section.fill({ enabled: true, countryCodes: ['GB', 'IT', 'ZA'] });
    await flush();
    assert.deepEqual(page.selected(), [['IT', 'Italy'], ['ZA', 'South Africa'], ['GB', 'United Kingdom']]);
    assert.deepEqual(page.options(), [['', ADD_COUNTRY_LABEL], ['AX', 'Åland Islands'], ['AT', 'Austria'], ['BR', 'Brazil']]);

    page.choose('BR');
    assert.deepEqual(page.selected(), [['BR', 'Brazil'], ['IT', 'Italy'], ['ZA', 'South Africa'], ['GB', 'United Kingdom']]);
    assert.deepEqual(page.options(), [['', ADD_COUNTRY_LABEL], ['AX', 'Åland Islands'], ['AT', 'Austria']]);
    // Saved as before: in the order they were added.
    assert.deepEqual(page.applied.at(-1).countryCodes, ['GB', 'IT', 'ZA', 'BR']);

    page.remove('IT');
    assert.deepEqual(page.selected().map(([code]) => code), ['BR', 'ZA', 'GB']);
    assert.deepEqual(page.options(), [['', ADD_COUNTRY_LABEL], ['AX', 'Åland Islands'], ['AT', 'Austria'], ['IT', 'Italy']]);
    assert.deepEqual(page.applied.at(-1).countryCodes, ['GB', 'ZA', 'BR']);
  });

  it('applies removing the last country, so its holidays stop showing, and asks for one at Save Settings', async () => {
    const page = setup(fakeCache({ cached: COUNTRIES }));
    await page.section.fill({ enabled: true, countryCodes: ['IT'] });
    await flush();
    page.remove('IT');
    assert.deepEqual(page.selected(), []);
    assert.ok(page.list.classList.contains('hidden'));
    assert.deepEqual(page.applied, [{ enabled: true, countryCodes: [], showNext: true }]);
    assert.deepEqual(normalizeSettings({ publicHolidaysEnabled: true, publicHolidaysCountries: [] }).publicHolidays.enabled, false, 'which reads as off');
    assert.deepEqual(page.options()[0], ['', SELECT_COUNTRY_LABEL]);
    assert.ok(document.activeElement === page.select, 'focus moves to the list');
    assert.deepEqual(page.section.validate(), { isValid: false, error: COUNTRY_REQUIRED_MESSAGE });

    page.choose('ZA');
    assert.deepEqual(page.applied.at(-1), { enabled: true, countryCodes: ['ZA'], showNext: true });
  });

  it('shows each selected country\'s flag before its name, and no flags in the country list to add one', async () => {
    const page = setup(fakeCache({ cached: COUNTRIES }));
    await page.section.fill({ enabled: true, countryCodes: ['IT', 'ZA'] });
    await flush();
    // Regional indicator symbols (U+1F1E6 to U+1F1FF) make up every flag emoji.
    const flags = /[\u{1F1E6}-\u{1F1FF}]/u;
    assert.doesNotMatch(page.select.textContent, flags);
    assert.deepEqual(page.list.querySelectorAll('.holidays-country').map((row) => [row.querySelector('.holidays-country-flag').textContent, row.querySelector('.holidays-country-name').textContent]),
      [['\u{1F1EE}\u{1F1F9}', 'Italy'], ['\u{1F1FF}\u{1F1E6}', 'South Africa']]);
    assert.equal(page.list.querySelector('.holidays-country-flag').getAttribute('aria-hidden'), 'true', 'the name says it');
  });
});

describe('Public Holidays settings - storage', () => {
  it('stores the switch and the selected country with the other settings', async () => {
    const storage = createMemoryStorageArea();
    const store = createSettingsStore(storage);
    const jira = { deploymentType: 'cloud', email: 'a@b.co', baseUrlsByType: { cloud: 'https://acme.atlassian.net', server: '' }, tokensByType: { cloud: 't', server: '' } };

    assert.deepEqual((await store.load()).publicHolidays, { enabled: false, countryCodes: [], showNext: true });

    await store.save({ ...jira, publicHolidays: { enabled: true, countryCodes: ['IT'] } });
    assert.deepEqual((await store.load()).publicHolidays, { enabled: true, countryCodes: ['IT'], showNext: true });

    // A new country replaces the old one; turning the feature off keeps it.
    await store.save({ ...jira, publicHolidays: { enabled: true, countryCodes: ['AT'] } });
    await store.save({ ...jira, publicHolidays: { enabled: false, countryCodes: ['AT'] } });
    assert.deepEqual((await store.load()).publicHolidays, { enabled: false, countryCodes: ['AT'], showNext: true });

    // Saving without them leaves them as they are.
    await store.save(jira);
    assert.deepEqual((await store.load()).publicHolidays, { enabled: false, countryCodes: ['AT'], showNext: true });
  });

  it('stores several countries in their order, and the first for earlier versions', async () => {
    const storage = createMemoryStorageArea();
    const store = createSettingsStore(storage);
    await store.savePublicHolidays({ enabled: true, countryCodes: ['IT', 'ZA', 'DE'], showNext: true });
    assert.deepEqual((await store.load()).publicHolidays, { enabled: true, countryCodes: ['IT', 'ZA', 'DE'], showNext: true });
    const raw = await storage.get(['publicHolidaysCountries', 'publicHolidaysCountry']);
    assert.deepEqual(raw, { publicHolidaysCountries: ['IT', 'ZA', 'DE'], publicHolidaysCountry: 'IT' });

    // Removing a country, then every country.
    await store.savePublicHolidays({ enabled: true, countryCodes: ['ZA', 'DE'], showNext: true });
    assert.deepEqual((await store.load()).publicHolidays.countryCodes, ['ZA', 'DE']);
    await store.savePublicHolidays({ enabled: true, countryCodes: [], showNext: true });
    assert.deepEqual((await store.load()).publicHolidays, { enabled: false, countryCodes: [], showNext: true });
    assert.deepEqual(await storage.get(['publicHolidaysCountries', 'publicHolidaysCountry']), { publicHolidaysCountries: [], publicHolidaysCountry: '' });
  });

  it('moves the single country saved by an earlier version into the list, losing nothing', async () => {
    // As 1.2.2 saved it.
    const storage = createMemoryStorageArea({ publicHolidaysEnabled: true, publicHolidaysCountry: 'IT', publicHolidaysShowNext: false });
    const store = createSettingsStore(storage);
    assert.deepEqual((await store.load()).publicHolidays, { enabled: true, countryCodes: ['IT'], showNext: false });
    // Off, with a country: still kept.
    assert.deepEqual(normalizeSettings({ publicHolidaysEnabled: false, publicHolidaysCountry: 'ZA' }).publicHolidays, { enabled: false, countryCodes: ['ZA'], showNext: true });

    // Once saved, the list is what counts, even when the old key says otherwise.
    await store.savePublicHolidays({ enabled: true, countryCodes: ['IT', 'ZA'], showNext: false });
    await storage.set({ publicHolidaysCountry: 'AT' });
    assert.deepEqual((await store.load()).publicHolidays.countryCodes, ['IT', 'ZA']);
  });

  it('checks the stored list: valid codes only, each once', () => {
    assert.deepEqual(normalizeSettings({ publicHolidaysEnabled: true, publicHolidaysCountries: ['it', 'IT', 'Italy', 7, null, 'za'] }).publicHolidays,
      { enabled: true, countryCodes: ['IT', 'ZA'], showNext: true });
    assert.deepEqual(normalizeSettings({ publicHolidaysEnabled: true, publicHolidaysCountries: 'IT', publicHolidaysCountry: 'DE' }).publicHolidays.countryCodes, ['DE'],
      'not a list: the earlier key is used');
  });

  it('reads the feature as off when no valid country is stored', () => {
    assert.deepEqual(normalizeSettings({ publicHolidaysEnabled: true }).publicHolidays, { enabled: false, countryCodes: [], showNext: true });
    assert.deepEqual(normalizeSettings({ publicHolidaysEnabled: true, publicHolidaysCountry: 'Italy' }).publicHolidays, { enabled: false, countryCodes: [], showNext: true });
    assert.deepEqual(normalizeSettings({ publicHolidaysEnabled: 'yes', publicHolidaysCountry: 'it' }).publicHolidays, { enabled: false, countryCodes: ['IT'], showNext: true });
  });

  it('saves nothing and loads no holidays when the section is invalid (options.js)', () => {
    const source = read('../options.js');
    const save = source.slice(source.indexOf('async function onSaveSettings'), source.indexOf('function setBusy'));
    const check = save.indexOf('!holidaysValidation.isValid');
    assert.ok(check > 0, 'the save checks the section');
    assert.ok(check < save.indexOf('requestSiteAccess(') && check < save.indexOf('connectionsStore.save('), 'before asking for access or saving');
    assert.ok(save.indexOf('settingsStore.savePublicHolidays(') < save.indexOf('publicHolidays.configure('), 'holidays load only after a successful save');
    assert.match(save, /await settingsStore\.savePublicHolidays\(publicHolidaysValues, publicHolidaysSite\);/);
  });
});

describe('Settings page structure', () => {
  const html = read('../options.html');
  const drawer = html.slice(html.indexOf('<aside id="settingsDrawer"'), html.indexOf('</aside>', html.indexOf('<aside id="settingsDrawer"')));

  it('puts Public Holidays in the settings form, after Jira Connection (and its actions) and before About', () => {
    const holidays = drawer.indexOf('id="publicHolidaysEnabled"');
    assert.ok(holidays > drawer.indexOf('<form id="settingsForm"'));
    assert.ok(holidays < drawer.indexOf('</form>'), 'in the form, so Save Settings saves it');
    assert.ok(holidays > drawer.indexOf('id="saveSettingsBtn"'));
    assert.ok(holidays < drawer.indexOf('id="aboutSection"'));
    assert.match(drawer, /<select id="publicHolidaysCountry"[^>]*>\s*<option value="">Select a country…<\/option>\s*<\/select>/);
    assert.doesNotMatch(drawer, /<option value="[A-Z]{2}"[^>]*selected/i, 'no country is preselected');
  });

  it('keeps About as the last section of Settings, once', () => {
    assert.equal(html.match(/id="aboutSection"/g).length, 1);
    // Nothing but the closing tags of the scroll area and the drawer after it.
    const afterAbout = drawer.slice(drawer.indexOf('<section id="aboutSection"'));
    assert.match(afterAbout, /^<section id="aboutSection" class="settings-about hidden" aria-labelledby="aboutTitle"><\/section>\s*<\/div>\s*<\/div>\s*$/);
    // Validation messages live inside their fields, before About.
    for (const id of ['urlError', 'emailError', 'tokenError', 'publicHolidaysError', 'publicHolidaysStatus', 'statusArea']) {
      assert.ok(drawer.indexOf(`id="${id}"`) < drawer.indexOf('id="aboutSection"'), id);
    }
  });

  it('keeps the About content: attribution, links, and the version from the manifest', () => {
    const js = read('../options.js');
    assert.match(js, /renderAboutSection\(document\.getElementById\('aboutSection'\), \{ manifest: platform\.getManifest\(\), info \}\)/);
    const about = read('../src/ui/aboutSection.js');
    assert.match(about, /View source on GitHub/);
    assert.match(about, /Developed by /);
  });
});

describe('Public Holidays settings - collapsible section', () => {
  let restoreDocument;
  beforeEach(() => { restoreDocument = installFakeDocument(); });
  afterEach(() => restoreDocument());

  const html = read('../options.html');
  const css = read('../options.css');
  const sectionStart = html.indexOf('<section id="publicHolidaysSection"');
  const markup = html.slice(sectionStart, html.indexOf('</section>', sectionStart));

  function setup() {
    const elements = {
      toggle: h('input', { type: 'checkbox', role: 'switch' }),
      select: h('select'),
      list: h('ul', { class: 'holidays-country-list hidden' }),
      status: h('div', { class: 'field-hint hidden' }),
      error: h('div', { class: 'field-error' }),
      showNext: h('input', { type: 'checkbox', role: 'switch' }),
      summary: h('span', { class: 'settings-section-summary' })
    };
    elements.toggle.checked = false;
    const applied = [];
    const section = createPublicHolidaysSettings(elements, fakeCache(), { onChange: (value) => applied.push(value) });
    const turn = (on) => {
      elements.toggle.checked = on;
      elements.toggle.dispatchEvent({ type: 'change' });
    };
    const choose = (code) => {
      elements.select.value = code;
      elements.select.dispatchEvent({ type: 'change' });
    };
    const remove = (code) => elements.list.querySelector(`[data-action="remove-country"][data-country-code="${code}"]`).click();
    return { ...elements, section, applied, turn, choose, remove };
  }

  it('is drawn like Working Hours & Targets: a header button with a calendar icon, the title, the summary, and the chevron', () => {
    assert.ok(sectionStart >= 0);
    assert.match(markup, /class="connection-section holidays-section is-collapsed" aria-labelledby="publicHolidaysToggle"/);
    assert.match(markup, /<h3 class="connection-heading">\s*<button type="button" id="publicHolidaysToggle" class="connection-toggle" aria-expanded="false"\s+aria-controls="publicHolidaysBody">/);
    const button = markup.slice(markup.indexOf('<button'), markup.indexOf('</button>'));
    const order = ['class="connection-icon"', '<rect x="3" y="4" width="18" height="18" rx="2" />', 'class="connection-title">Public Holidays<',
      'id="publicHolidaysSummary" class="settings-section-summary"', 'class="connection-chevron"'].map((marker) => button.indexOf(marker));
    assert.ok(order.every((index, i) => index >= 0 && (i === 0 || index > order[i - 1])), 'icon, title, summary, chevron');
  });

  it('keeps every existing control, unchanged, in the collapsible body, the switch first', () => {
    const body = markup.slice(markup.indexOf('<div id="publicHolidaysBody" class="connection-body hidden">'));
    assert.ok(body.indexOf('<input') === body.indexOf('<input type="checkbox" id="publicHolidaysEnabled"'), 'the switch is the first control');
    assert.ok(markup.indexOf('</h3>') < markup.indexOf('id="publicHolidaysBody"'));
    for (const marker of ['id="publicHolidaysEnabled"', 'Show public holidays on the timesheet', 'id="publicHolidaysCountries"', 'id="publicHolidaysCountry"',
      'id="publicHolidaysShowNext"', 'Show Upcoming Public Holidays', 'id="publicHolidaysHint"', 'nagerholidays.com']) {
      assert.ok(body.includes(marker), marker);
    }
    // No longer the form's last section (Working Hours & Targets is): the usual space below it, before the divider.
    assert.doesNotMatch(css, /\.holidays-section \{\s*margin-bottom: 0;/);
    assert.match(css, /\.working-hours-section \{\s*margin-bottom: 0;/);
    assert.match(css, /\.connection-section\.is-collapsed \.settings-section-summary \{\s*display: inline;/);
  });

  it('summarizes the countries while it\'s on, following the switch and the countries as they change', async () => {
    const page = setup();
    const shown = () => page.summary.textContent;
    await page.section.fill(normalizeSettings({}).publicHolidays);
    assert.equal(shown(), 'Disabled', 'off');
    assert.ok(page.summary.classList.contains('is-disabled'));
    page.turn(true);
    await flush();
    assert.equal(shown(), 'Disabled', 'on, but no country yet: still off');
    page.choose('IT');
    assert.equal(shown(), '1 country');
    assert.ok(!page.summary.classList.contains('is-disabled'));
    page.choose('DE');
    page.choose('ZA');
    assert.equal(shown(), '3 countries');
    page.remove('DE');
    assert.equal(shown(), '2 countries');
  });

  it('turning it off says Disabled and keeps the countries, counted again once it\'s on', async () => {
    const page = setup();
    const shown = () => page.summary.textContent;
    await page.section.fill({ enabled: true, countryCodes: ['IT', 'ZA'], showNext: true });
    assert.equal(shown(), '2 countries');
    page.turn(false);
    assert.equal(shown(), 'Disabled');
    assert.deepEqual(page.applied.at(-1), { enabled: false, countryCodes: ['IT', 'ZA'], showNext: true });
    assert.equal(page.list.querySelectorAll('.holidays-country').length, 2, 'still listed');
    page.turn(true);
    assert.equal(shown(), '2 countries');
    // Saved as off (reopening Settings, or another tab): Disabled; as on: the count.
    await page.section.fill({ enabled: false, countryCodes: ['IT', 'ZA', 'DE'], showNext: true });
    assert.equal(shown(), 'Disabled');
    await page.section.fill({ enabled: true, countryCodes: ['IT', 'ZA', 'DE'], showNext: true });
    assert.equal(shown(), '3 countries');
  });

  it('expands and collapses on its own: Jira Connection and Working Hours & Targets stay as they are', async () => {
    const { createCollapsibleSection, createConnectionSection } = await import('../src/ui/connectionSection.js');
    const parts = () => {
      const section = h('section', {});
      const toggle = h('button', { type: 'button' });
      const body = h('div', {});
      section.append(toggle, body);
      return { section, toggle, body };
    };
    const [jiraParts, hoursParts, holidaysParts] = [parts(), parts(), parts()];
    const jira = createConnectionSection({ ...jiraParts, title: h('span', {}), setupHint: h('span', {}) });
    const hours = createCollapsibleSection(hoursParts, { expanded: false });
    const holidays = createCollapsibleSection(holidaysParts, { expanded: false });
    const states = () => [jira.isExpanded(), hours.isExpanded(), holidays.isExpanded()];
    assert.deepEqual(states(), [true, false, false]);
    holidaysParts.toggle.click();
    assert.deepEqual(states(), [true, false, true]);
    assert.ok(!holidaysParts.section.classList.contains('is-collapsed') && !holidaysParts.body.classList.contains('hidden'));
    hoursParts.toggle.click();
    jiraParts.toggle.click();
    assert.deepEqual(states(), [false, true, true]);
    holidaysParts.toggle.click();
    assert.deepEqual(states(), [false, true, false]);
    assert.ok(holidaysParts.section.classList.contains('is-collapsed') && holidaysParts.body.classList.contains('hidden'));
  });
});

/**
 * The Public Holidays section of the Connection Settings form: an on/off switch, the selected
 * countries, a country list to add another, and the Show Upcoming Public Holidays switch (the
 * dashboard banner). The countries and the banner switch can only be changed while the feature is on, and
 * keep their values while it's off.
 *
 * Any number of countries can be selected. Each is listed with a remove (✕) button; choosing a
 * country in the list adds it, and it then leaves the list. Both are in alphabetical order by
 * country name, whatever order the countries were added in (that order is only how they're
 * displayed: they're saved in the order they were added, as before). The selected countries show
 * their flag before their name, as Upcoming Public Holidays does; the country list to add one
 * shows names only.
 *
 * Below the countries, two settings of the primary holiday country: the country whose public
 * holidays Working Hours & Targets counts as days off (that setting's public holidays choice, which
 * is all the primary country is), and its mark in Upcoming Public Holidays.
 *
 * - Primary country indicator: which mark it is (a green circle, a green checkmark, or a favorite
 *   star), the three side by side, each a small button of the same size showing only the mark
 *   itself, drawn as in the banner, named in a tooltip and for assistive technology (radio
 *   buttons, so the arrow keys move between them; through `onIndicatorChange`). Only the mark:
 *   never which country is primary.
 * - Primary holiday country: a list of the selected countries (flag and name, in the countries'
 *   order) to choose the one (through `onPrimaryChange`). The page says which it is (setPrimary()).
 *   A choice saved before the list existed, of every selected country or of none, shows as such
 *   until a country is chosen. Adding a country leaves the choice as it is, unless there's no
 *   primary country, when the country added becomes it. Removing the chosen country passes it to
 *   the first country left, or to none when no country is left (the list is then empty).
 *
 * The country rows themselves have no mark: their flag, name, and remove button only. Like the
 * rest of the section, both settings can only be changed while the feature is on.
 *
 * Everything applies as soon as it changes, without Save Settings (which saves it too): the
 * feature switch and the countries through `onChange`, once they're valid, and the banner switch
 * on its own through `onShowNextChange`. Turning the feature on before a country is chosen saves
 * nothing until one is. Removing the last country applies at once, so no holidays show for a
 * country that's no longer selected (the feature then reads as off until a country is added).
 *
 * The countries are only ever the ones the user picks: nothing is preselected or guessed (no
 * browser or system locale, no location). The list comes from Nager.Date through the holiday
 * cache, and is downloaded only once the switch is on; until then the section shows the saved
 * countries, if any, named from what's cached. Saving with the switch on and no country fails
 * validation, so nothing is saved and no holidays are downloaded.
 *
 * The section's header summary (shown while it's collapsed) follows the switch and the countries
 * as they change: "1 country", "3 countries". It says Disabled while the feature is off: the switch
 * off, or no country selected (the feature is only on with a country). The countries are kept, and
 * counted again once it's on.
 */

import { h } from './dom.js';
import { normalizeCountryCode } from '../holidays/nagerDateClient.js';
import { countryFlag, normalizePrimaryCountryIndicator, PRIMARY_COUNTRY_INDICATORS } from '../holidays/holidayIcons.js';
import { renderPrimaryCountryMark } from './nextHolidayBanner.js';

export const SELECT_COUNTRY_LABEL = 'Select a country…';
export const ADD_COUNTRY_LABEL = 'Add another country…';
export const COUNTRY_REQUIRED_MESSAGE = 'Select a country before turning on Public Holidays. Your settings were not saved.';
export const UNKNOWN_COUNTRY_MESSAGE = 'Select a country from the list.';
export const COUNTRIES_UNAVAILABLE_MESSAGE = "Couldn't load the list of countries from Nager.Date. Check your connection and try again.";

// Alphabetical order by country name (as Settings shows them: in English), accents and case aside.
const COLLATOR = new Intl.Collator('en', { sensitivity: 'base' });

/**
 * Checks the section's values before saving.
 *
 * @param {{ enabled: boolean, countryCodes: string[], showNext?: boolean }} values
 * @param {object} context
 * @param {Array<{ countryCode: string }> | null} context.countries - The supported countries, when known
 * @param {string[]} [context.savedCountryCodes] - Accepted while the list is unavailable: they were
 *   checked against the list when they were saved
 * @returns {{ isValid: true, value: { enabled: boolean, countryCodes: string[], showNext: boolean } } | { isValid: false, error: string }}
 */
export function validatePublicHolidays({ enabled, countryCodes = [], showNext = true }, { countries, savedCountryCodes = [] }) {
  const codes = [];
  for (const value of countryCodes) {
    const code = normalizeCountryCode(value);
    if (!code || (!savedCountryCodes.includes(code) && !countries?.some((country) => country.countryCode === code))) {
      return { isValid: false, error: UNKNOWN_COUNTRY_MESSAGE };
    }
    if (!codes.includes(code)) codes.push(code);
  }
  if (enabled && codes.length === 0) return { isValid: false, error: COUNTRY_REQUIRED_MESSAGE };
  return { isValid: true, value: { enabled: Boolean(enabled), countryCodes: codes, showNext: Boolean(showNext) } };
}

/**
 * @param {object} elements
 * @param {HTMLInputElement} elements.toggle - Checkbox (role="switch")
 * @param {HTMLSelectElement} elements.select - The countries to add
 * @param {HTMLElement} elements.list - The selected countries (`ul`)
 * @param {HTMLElement} elements.status - Loading and download errors, with a Retry button
 * @param {HTMLElement} elements.error - Validation errors (`.field-error`)
 * @param {HTMLInputElement} [elements.showNext] - Show Upcoming Public Holidays checkbox (role="switch")
 * @param {HTMLElement} [elements.summary] - The section header's summary
 * @param {HTMLElement} [elements.indicator] - Primary country indicator: its radio group, filled here
 * @param {HTMLSelectElement} [elements.primarySelect] - Primary holiday country: the selected
 *   countries, filled here
 * @param {{ getCountries: Function, peekCountries: Function }} cache - From createHolidayCache()
 * @param {object} [options]
 * @param {(value: { enabled: boolean, countryCodes: string[], showNext: boolean }) => void} [options.onChange] -
 *   Called when the feature switch or the countries change to a valid value
 * @param {(showNext: boolean) => void} [options.onShowNextChange] - Called when the banner switch changes
 * @param {(countryCode: string | null) => void} [options.onPrimaryChange] - Called with the country
 *   to make the primary holiday country (Working Hours & Targets' public holidays choice): one
 *   chosen in Primary holiday country, the one added when there was none, the next one when the
 *   chosen country is removed, or null when no country is left. Shown as chosen at once.
 * @param {(indicator: 'check' | 'circle' | 'star') => void} [options.onIndicatorChange] - Called when
 *   another primary country indicator is chosen
 */
export function createPublicHolidaysSettings({ toggle, select, list, status, error, showNext, summary, indicator, primarySelect }, cache, { onChange = () => {}, onShowNextChange = () => {}, onPrimaryChange = () => {}, onIndicatorChange = () => {} } = {}) {
  let countries = null;
  // Known while the list is unavailable: the cached names, if any.
  let cachedCountries = null;
  let saved = { enabled: false, countryCodes: [], showNext: true };
  // The countries shown as selected (saved, or changed since and not valid yet).
  let selected = [];
  // Bumped by fill(), so a list arriving for an earlier visit doesn't change this one.
  let visit = 0;
  // The primary countries (Working Hours & Targets' public holidays choice), and their mark.
  let primary = { countryCodes: [], indicator: undefined };

  const known = () => countries ?? cachedCountries;
  const nameOf = (code) => known()?.find((country) => country.countryCode === code)?.name ?? code;
  const byName = (a, b) => COLLATOR.compare(a.name, b.name);
  /** The selected countries' codes, as listed: alphabetically by name. */
  const listedCodes = () => selected.map((code) => ({ code, name: nameOf(code) })).sort(byName).map(({ code }) => code);
  // Each mark alone, as it's drawn everywhere else; the radio button itself is hidden, its card
  // showing it, and the mark is named in a tooltip and for assistive technology ("Green circle").
  indicator?.replaceChildren(...PRIMARY_COUNTRY_INDICATORS.map(({ id, name }) => h('label', { class: 'holidays-indicator-option', title: name },
    h('input', { type: 'radio', name: 'primaryCountryIndicator', value: id, class: 'holidays-indicator-input', 'aria-label': name }),
    h('span', { class: 'holidays-indicator-card' },
      h('span', { class: 'holidays-indicator-mark', 'aria-hidden': 'true' }, renderPrimaryCountryMark(id))))));
  const indicatorInputs = () => indicator?.querySelectorAll('.holidays-indicator-input') ?? [];

  /** The selected countries that are primary: the one chosen, every one, or none. */
  const primaryCodes = () => selected.filter((code) => primary.countryCodes.includes(code));

  // A choice saved before Primary holiday country existed, of more than one country (every
  // selected country) or none: shown as such, first in the list, until a country is chosen.
  const EVERY_COUNTRY = 'Every selected country';
  const NO_COUNTRY = 'None';

  /** Primary holiday country: the selected countries, in their order, the primary one chosen. */
  function renderPrimarySelect() {
    if (!primarySelect) return;
    const chosen = primaryCodes();
    const legacy = selected.length === 0 ? null : chosen.length > 1 ? EVERY_COUNTRY : chosen.length === 0 ? NO_COUNTRY : null;
    primarySelect.replaceChildren(
      ...(legacy ? [h('option', { value: '' }, legacy)] : []),
      ...listedCodes().map((code) => h('option', { value: code }, `${countryFlag(code)} ${nameOf(code)}`)));
    primarySelect.value = chosen.length === 1 ? chosen[0] : '';
  }

  /** Makes a selected country the primary one, at once, unless it's already the only one. */
  function choosePrimary(code) {
    if (!selected.includes(code) || (primaryCodes().length === 1 && primaryCodes()[0] === code)) return;
    primary = { ...primary, countryCodes: [code] };
    render();
    updateEnabled();
    onPrimaryChange(code);
  }

  function render() {
    // Selected countries leave the list; a saved country stays listed while the list is unavailable.
    const options = (known() ?? []).filter((country) => !selected.includes(country.countryCode)).sort(byName);
    select.replaceChildren(
      h('option', { value: '' }, selected.length ? ADD_COUNTRY_LABEL : SELECT_COUNTRY_LABEL),
      ...options.map(({ countryCode, name }) => h('option', { value: countryCode }, name))
    );
    select.value = '';

    list.replaceChildren(...listedCodes().map((code) => {
      const name = nameOf(code);
      return h('li', { class: 'holidays-country', 'data-country-code': code },
        // The country: its flag and name.
        h('span', { class: 'holidays-country-content' },
          h('span', { class: 'holidays-country-flag', 'aria-hidden': 'true' }, countryFlag(code)),
          h('span', { class: 'holidays-country-name' }, name)),
        h('button', {
          type: 'button', class: 'holidays-country-remove', 'data-action': 'remove-country', 'data-country-code': code,
          'aria-label': `Remove ${name}`, title: 'Remove', disabled: !toggle.checked
        }, '✕'));
    }));
    list.classList.toggle('hidden', selected.length === 0);
    renderPrimarySelect();
    for (const input of indicatorInputs()) input.checked = input.value === normalizePrimaryCountryIndicator(primary.indicator);
  }

  function updateEnabled() {
    select.disabled = !toggle.checked;
    for (const button of list.querySelectorAll('[data-action="remove-country"]')) button.disabled = !toggle.checked;
    if (primarySelect) primarySelect.disabled = !toggle.checked || selected.length === 0;
    if (showNext) showNext.disabled = !toggle.checked;
    for (const input of indicatorInputs()) input.disabled = !toggle.checked;
    renderSummary();
  }

  /** The header's summary: how many countries are selected; Disabled while the feature is off. */
  function renderSummary() {
    if (!summary) return;
    const on = toggle.checked && selected.length > 0;
    summary.textContent = on ? `${selected.length} ${selected.length === 1 ? 'country' : 'countries'}` : 'Disabled';
    summary.classList.toggle('is-disabled', !on);
  }

  function showStatus(message, { retry = false } = {}) {
    status.replaceChildren(...[
      message,
      retry && ' ',
      retry && h('button', { type: 'button', class: 'holidays-retry-btn', 'data-action': 'retry-countries' }, 'Try again')
    ].filter(Boolean));
    status.classList.toggle('hidden', !message);
  }

  function clearError() {
    error.textContent = '';
    error.classList.remove('visible');
    select.classList.remove('is-invalid');
  }

  async function loadCountries() {
    const thisVisit = visit;
    if (countries) return;
    showStatus('Loading countries…');
    try {
      const result = await cache.getCountries();
      if (thisVisit !== visit) return;
      countries = result.countries;
      render();
      updateEnabled();
      showStatus('');
    } catch (err) {
      if (thisVisit !== visit) return;
      console.warn('Could not load the public holiday countries:', err);
      showStatus(COUNTRIES_UNAVAILABLE_MESSAGE, { retry: true });
    }
  }

  const currentValues = () => ({ enabled: toggle.checked, countryCodes: selected, showNext: showNext ? showNext.checked : saved.showNext });

  /** Applies the feature switch and the countries once they're valid (on needs a country), quietly. */
  function applyChange() {
    const result = validatePublicHolidays(currentValues(), { countries, savedCountryCodes: saved.countryCodes });
    if (result.isValid) {
      saved = { ...result.value };
      onChange(result.value);
    } else if (selected.length === 0 && saved.countryCodes.length > 0) {
      // The last country was removed: its holidays mustn't stay on the timesheet.
      saved = { ...saved, enabled: toggle.checked, countryCodes: [] };
      onChange({ ...saved });
    }
  }

  toggle.addEventListener('change', () => {
    clearError();
    updateEnabled();
    if (toggle.checked) loadCountries();
    applyChange();
  });
  select.addEventListener('change', () => {
    const code = select.value;
    if (!code) return;
    clearError();
    // No primary country yet: the one added becomes it.
    const hadPrimary = primaryCodes().length > 0;
    if (!selected.includes(code)) selected = [...selected, code];
    render();
    updateEnabled();
    applyChange();
    if (!hadPrimary) choosePrimary(code);
  });
  primarySelect?.addEventListener('change', () => {
    if (primarySelect.value) choosePrimary(primarySelect.value);
  });
  list.addEventListener('click', (event) => {
    const button = event.target?.closest?.('[data-action="remove-country"]');
    if (!button || button.disabled) return;
    const code = button.dataset.countryCode;
    if (!selected.includes(code)) return;
    // Its place in the list as displayed, for the focus afterwards.
    const index = listedCodes().indexOf(code);
    selected = selected.filter((selectedCode) => selectedCode !== code);
    clearError();
    render();
    updateEnabled();
    // Focus moves to the next country's remove button, or the previous one, or the country list.
    const listed = listedCodes();
    const nextCode = listed[index] ?? listed[index - 1];
    (nextCode ? list.querySelector(`[data-action="remove-country"][data-country-code="${nextCode}"]`) : select)?.focus();
    applyChange();
    // The chosen country removed: the first country left takes its place, or none is chosen.
    if (primary.countryCodes.length === 1 && primary.countryCodes[0] === code) {
      const next = listed[0] ?? null;
      primary = { ...primary, countryCodes: next ? [next] : [] };
      render();
      updateEnabled();
      onPrimaryChange(next);
    }
  });
  indicator?.addEventListener('change', (event) => {
    const input = event.target;
    if (!input?.classList?.contains('holidays-indicator-input') || !input.checked) return;
    const next = normalizePrimaryCountryIndicator(input.value);
    if (next === normalizePrimaryCountryIndicator(primary.indicator)) return;
    primary = { ...primary, indicator: next };
    render();
    updateEnabled();
    onIndicatorChange(next);
  });
  showNext?.addEventListener('change', () => {
    saved = { ...saved, showNext: showNext.checked };
    onShowNextChange(showNext.checked);
  });
  status.addEventListener('click', (event) => {
    if (event.target?.closest?.('[data-action="retry-countries"]')) loadCountries();
  });

  return {
    /**
     * Shows the saved settings, discarding unsaved changes. Downloads the country list only when
     * the feature is on (and the list isn't cached).
     *
     * @param {{ enabled: boolean, countryCodes: string[], showNext?: boolean }} settings
     */
    async fill(settings) {
      visit++;
      saved = { enabled: settings.enabled, countryCodes: [...(settings.countryCodes ?? [])], showNext: settings.showNext !== false };
      selected = [...saved.countryCodes];
      toggle.checked = saved.enabled;
      if (showNext) showNext.checked = saved.showNext;
      clearError();
      showStatus('');
      render();
      updateEnabled();
      const thisVisit = visit;
      const cached = countries ? null : await cache.peekCountries().catch(() => null);
      if (thisVisit !== visit) return;
      if (cached) cachedCountries = cached;
      render();
      updateEnabled();
      if (saved.enabled) await loadCountries();
    },

    /**
     * Shows which countries are primary (Working Hours & Targets' public holidays choice), in
     * Primary holiday country, and their mark, in Primary country indicator.
     * @param {{ countryCodes?: string[], indicator?: string }} options - The primary countries: the
     *   one chosen, every selected one, or none
     */
    setPrimary({ countryCodes = [], indicator } = {}) {
      if (countryCodes.join() === primary.countryCodes.join() && indicator === primary.indicator) return;
      primary = { countryCodes: [...countryCodes], indicator };
      render();
      updateEnabled();
    },

    /**
     * Validates the section, showing the error when it fails.
     * @returns {ReturnType<typeof validatePublicHolidays>}
     */
    validate() {
      clearError();
      const result = validatePublicHolidays(currentValues(), { countries, savedCountryCodes: saved.countryCodes });
      if (!result.isValid) {
        error.textContent = result.error;
        error.classList.add('visible');
        select.classList.add('is-invalid');
      }
      return result;
    }
  };
}

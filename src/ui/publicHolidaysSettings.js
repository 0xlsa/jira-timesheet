/**
 * The Public Holidays section of the Connection Settings form: an on/off switch, the selected
 * countries, a country list to add another, and the Show Upcoming Public Holidays switch (the
 * dashboard banner). The countries and the banner switch can only be changed while the feature is on, and
 * keep their values while it's off.
 *
 * Any number of countries can be selected. Each is listed with a remove (✕) button; choosing a
 * country in the list adds it, and it then leaves the list. Both are in alphabetical order by
 * country name, whatever order the countries were added in (that order is only how they're
 * displayed: they're saved in the order they were added, as before). Countries are shown by name
 * only: no flags here (flags mark holidays, on the timesheet and the banner).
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
 * @param {{ getCountries: Function, peekCountries: Function }} cache - From createHolidayCache()
 * @param {object} [options]
 * @param {(value: { enabled: boolean, countryCodes: string[], showNext: boolean }) => void} [options.onChange] -
 *   Called when the feature switch or the countries change to a valid value
 * @param {(showNext: boolean) => void} [options.onShowNextChange] - Called when the banner switch changes
 */
export function createPublicHolidaysSettings({ toggle, select, list, status, error, showNext, summary }, cache, { onChange = () => {}, onShowNextChange = () => {} } = {}) {
  let countries = null;
  // Known while the list is unavailable: the cached names, if any.
  let cachedCountries = null;
  let saved = { enabled: false, countryCodes: [], showNext: true };
  // The countries shown as selected (saved, or changed since and not valid yet).
  let selected = [];
  // Bumped by fill(), so a list arriving for an earlier visit doesn't change this one.
  let visit = 0;

  const known = () => countries ?? cachedCountries;
  const nameOf = (code) => known()?.find((country) => country.countryCode === code)?.name ?? code;
  const byName = (a, b) => COLLATOR.compare(a.name, b.name);
  /** The selected countries' codes, as listed: alphabetically by name. */
  const listedCodes = () => selected.map((code) => ({ code, name: nameOf(code) })).sort(byName).map(({ code }) => code);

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
        h('span', { class: 'holidays-country-name' }, name),
        h('button', {
          type: 'button', class: 'holidays-country-remove', 'data-action': 'remove-country', 'data-country-code': code,
          'aria-label': `Remove ${name}`, title: 'Remove', disabled: !toggle.checked
        }, '✕'));
    }));
    list.classList.toggle('hidden', selected.length === 0);
  }

  function updateEnabled() {
    select.disabled = !toggle.checked;
    for (const button of list.querySelectorAll('[data-action="remove-country"]')) button.disabled = !toggle.checked;
    if (showNext) showNext.disabled = !toggle.checked;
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
    if (!selected.includes(code)) selected = [...selected, code];
    render();
    updateEnabled();
    applyChange();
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

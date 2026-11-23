/**
 * Public holidays for the weekly timesheet: which datasets to load, and the indicators to show.
 *
 * Any number of countries can be selected; each country's holidays are loaded and cached on their
 * own (one dataset per country and year, as before), then merged by date. A holiday keeps its
 * country: indicators list each name with the countries it's a holiday in, so the same holiday in
 * two countries shows once, with both flags.
 *
 * Nothing is requested while the feature is off or no country is selected. Turning it on (or
 * changing the countries) loads the current calendar year for each; after that, only the years of
 * the weeks displayed are loaded, when they're displayed. Data is kept by country, and indicators
 * are only ever built from the selected countries' data, so a download that finishes after its
 * country was removed or the feature was turned off never shows. It still fills the cache.
 *
 * The next holiday (for the dashboard banner) comes from the same data, counted from today, not
 * the week displayed: the earliest date, across the selected countries, with a holiday on or after
 * today, with every selected country's holidays that day. For each country, today's year is loaded
 * anyway, and the next year only once today's has no holiday left.
 *
 * A dataset that couldn't be loaded (or only as an expired copy) is tried again at the next
 * display after RETRY_AFTER_MS, or when the settings are next applied; never in a loop.
 * No DOM; the cache and the clock are injected.
 */

import { buildHolidayIndicators } from './holidayIcons.js';

export const RETRY_AFTER_MS = 5 * 60 * 1000;

// Country names for the banner when the cached country list doesn't have one: built into the browser.
const REGION_NAMES = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['en'], { type: 'region', fallback: 'code' }) : null;

/**
 * The selected countries, checked: uppercase two-letter codes, each once, in the order given.
 * @param {unknown} codes
 * @returns {string[]}
 */
function selectedCountries(codes) {
  if (!Array.isArray(codes)) return [];
  return codes.filter((code, index) => typeof code === 'string' && /^[A-Z]{2}$/.test(code) && codes.indexOf(code) === index);
}

/**
 * @param {object} options
 * @param {{ getHolidays: Function, peekCountries?: Function }} options.cache - From createHolidayCache()
 * @param {() => number} [options.now=Date.now] - Epoch milliseconds
 * @param {() => number} [options.currentYear] - The calendar year today (system date)
 * @param {() => void} [options.onChange] - Called when the selected countries' indicators change
 */
export function createPublicHolidays({ cache, now = Date.now, currentYear = () => new Date(now()).getFullYear(), onChange = () => {} }) {
  let config = { enabled: false, countryCodes: [] };
  // By `${countryCode}:${year}`: { loading, holidays (array or null), retryAt }
  const datasets = new Map();
  // Country names from the cached country list (the names Settings shows), by code.
  let countryNames = new Map();

  const isActive = () => config.enabled && config.countryCodes.length > 0;

  function request(countryCode, year) {
    const key = `${countryCode}:${year}`;
    const entry = datasets.get(key);
    if (entry && (entry.loading || now() < entry.retryAt)) return;

    // What's already shown stays shown while it's refreshed.
    datasets.set(key, { loading: true, holidays: entry?.holidays ?? null, retryAt: Infinity });
    cache.getHolidays(countryCode, year).then(
      ({ holidays, stale }) => {
        datasets.set(key, { loading: false, holidays, retryAt: stale ? now() + RETRY_AFTER_MS : Infinity });
      },
      (err) => {
        console.warn(`Public holidays for ${countryCode} ${year} are unavailable:`, err);
        datasets.set(key, { loading: false, holidays: entry?.holidays ?? null, retryAt: now() + RETRY_AFTER_MS });
      }
    ).then(() => {
      if (isActive() && config.countryCodes.includes(countryCode)) onChange();
    });
  }

  /** Reads the country names from the cached list once (nothing is downloaded for them). */
  function loadCountryNames() {
    if (countryNames.size || typeof cache.peekCountries !== 'function') return;
    Promise.resolve(cache.peekCountries()).then((countries) => {
      if (!Array.isArray(countries) || countries.length === 0 || countryNames.size) return;
      countryNames = new Map(countries.map((country) => [country.countryCode, country.name]));
      if (isActive()) onChange();
    }, () => {});
  }

  /** A selected country's holidays on the given dates, tagged with it. */
  const holidaysOn = (countryCode, holidays, dates) =>
    holidays.filter((holiday) => dates.has(holiday.date)).map((holiday) => ({ ...holiday, countryCode }));

  return {
    /**
     * Applies saved settings. When the feature is on, loads the current year's holidays at once
     * for every selected country, whatever week is displayed.
     *
     * @param {{ enabled: boolean, countryCodes: string[] }} settings
     */
    configure({ enabled, countryCodes }) {
      config = { enabled: Boolean(enabled), countryCodes: selectedCountries(countryCodes) };
      if (isActive()) {
        // Saving the settings is the next chance to retry what failed.
        for (const [key, entry] of datasets) {
          if (config.countryCodes.includes(key.slice(0, 2)) && !entry.loading && entry.retryAt !== Infinity) entry.retryAt = 0;
        }
        for (const countryCode of config.countryCodes) request(countryCode, currentYear());
        loadCountryNames();
      }
      onChange();
    },

    /**
     * A selected country's name, as the country list in Settings has it (when it's cached), else
     * as the browser names it.
     *
     * @param {string} countryCode
     * @returns {string}
     */
    countryName(countryCode) {
      return countryNames.get(countryCode) ?? REGION_NAMES?.of(countryCode) ?? countryCode;
    },

    /**
     * Indicators for the given dates, from what's loaded now, merged across the selected
     * countries; loads the years they fall in when needed (a week can span two years). Empty while
     * the feature is off.
     *
     * @param {string[]} dateKeys - YYYY-MM-DD
     * @returns {Map<string, { icon: string, label: string, holidays: Array<{ name: string, countryCodes: string[] }> }>}
     */
    indicatorsFor(dateKeys) {
      if (!isActive()) return new Map();
      const dates = new Set(dateKeys);
      const years = [...new Set(dateKeys.map((key) => Number(key.slice(0, 4))).filter(Number.isInteger))];
      const found = [];
      for (const countryCode of config.countryCodes) {
        for (const year of years) {
          request(countryCode, year);
          const holidays = datasets.get(`${countryCode}:${year}`)?.holidays;
          if (holidays) found.push(...holidaysOn(countryCode, holidays, dates));
        }
      }
      // In the order of the dates asked for.
      const indicators = buildHolidayIndicators(found);
      return new Map(dateKeys.filter((key) => indicators.has(key)).map((key) => [key, indicators.get(key)]));
    },

    /**
     * The first date on or after `todayKey` with a holiday in any selected country, from what's
     * loaded now: one indicator for that date, with the same icon, names, and countries as its
     * weekday card. Null while the feature is off, while any selected country's data it needs is
     * loading, and when there's none. A country whose data is unavailable is left out. For each
     * country, loads today's year when needed, and the next year only when today's has no holiday
     * left.
     *
     * @param {string} todayKey - YYYY-MM-DD, today's local date
     * @returns {{ dateKey: string, icon: string, label: string, holidays: Array<{ name: string, countryCodes: string[] }> } | null}
     */
    nextHoliday(todayKey) {
      if (!isActive()) return null;
      const year = Number(todayKey.slice(0, 4));
      // Each country's next holiday date and its holidays then.
      const next = [];
      // Every country's data is requested at once, even while another's is loading.
      let loading = false;
      for (const countryCode of config.countryCodes) {
        for (const candidate of [year, year + 1]) {
          request(countryCode, candidate);
          const entry = datasets.get(`${countryCode}:${candidate}`);
          if (!entry?.holidays) {
            // Still loading: the earliest holiday may be in it.
            if (entry?.loading) loading = true;
            break;
          }
          const dateKey = entry.holidays.map((holiday) => holiday.date).filter((key) => key >= todayKey).sort()[0];
          if (dateKey) {
            next.push({ dateKey, holidays: holidaysOn(countryCode, entry.holidays, new Set([dateKey])) });
            break;
          }
        }
      }
      const earliest = next.map((entry) => entry.dateKey).sort()[0];
      if (loading || !earliest) return null;
      const holidays = next.filter((entry) => entry.dateKey === earliest).flatMap((entry) => entry.holidays);
      return { dateKey: earliest, ...buildHolidayIndicators(holidays).get(earliest) };
    }
  };
}

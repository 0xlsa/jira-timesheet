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
 * The upcoming holidays (for the dashboard banner) come from the same data, counted from today, not
 * the week displayed: every selected country's holidays from today through UPCOMING_DAYS days
 * later, one entry per country and holiday, in date order. Today's year is loaded anyway, and the
 * next year only when that period reaches into it.
 *
 * A dataset that couldn't be loaded (or only as an expired copy) is tried again at the next
 * display after RETRY_AFTER_MS, or when the settings are next applied; never in a loop.
 * No DOM; the cache and the clock are injected.
 */

import { buildHolidayIndicators, classifyHoliday, HOLIDAY_ICONS } from './holidayIcons.js';

export const RETRY_AFTER_MS = 5 * 60 * 1000;

/** How far ahead the Upcoming Public Holidays banner looks: today and the next 30 days. */
export const UPCOMING_DAYS = 30;

/**
 * The date `days` days after a YYYY-MM-DD date (calendar days, whatever the time zone).
 * @param {string} dateKey
 * @param {number} days
 * @returns {string} YYYY-MM-DD
 */
export function addDaysToKey(dateKey, days) {
  const [year, month, day] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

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
     * Every selected country's holidays from `todayKey` through `days` days later, from what's
     * loaded now: one entry per country and holiday (the same holiday in two countries is two
     * entries; one listed twice for a country is one), by date, then in the order the countries
     * were selected. Each has the holiday's festive icon. Null while the feature is off, or while
     * any selected country's data it needs is loading; a country whose data is unavailable is left
     * out. Loads today's year when needed, and the next year only when the period reaches into it.
     *
     * @param {string} todayKey - YYYY-MM-DD, today's local date
     * @param {number} [days=UPCOMING_DAYS]
     * @returns {Array<{ dateKey: string, countryCode: string, name: string, icon: string }> | null}
     */
    upcomingHolidays(todayKey, days = UPCOMING_DAYS) {
      if (!isActive()) return null;
      const lastKey = addDaysToKey(todayKey, days);
      const years = [...new Set([Number(todayKey.slice(0, 4)), Number(lastKey.slice(0, 4))])];
      const upcoming = [];
      const seen = new Set();
      // Every country's data is requested at once, even while another's is loading.
      let loading = false;
      for (const countryCode of config.countryCodes) {
        for (const year of years) {
          request(countryCode, year);
          const entry = datasets.get(`${countryCode}:${year}`);
          if (!entry?.holidays) {
            if (entry?.loading) loading = true;
            continue;
          }
          for (const holiday of entry.holidays) {
            const key = `${holiday.date}|${countryCode}|${holiday.name}`;
            if (holiday.date < todayKey || holiday.date > lastKey || seen.has(key)) continue;
            seen.add(key);
            upcoming.push({ dateKey: holiday.date, countryCode, name: holiday.name, icon: HOLIDAY_ICONS[classifyHoliday(holiday)] });
          }
        }
      }
      if (loading) return null;
      // Stable: within a date, the countries' order, then each country's own order.
      return upcoming.sort((a, b) => a.dateKey.localeCompare(b.dateKey));
    }
  };
}

/**
 * The Next Public Holiday banner, between the week navigation bar and the weekday cards: the next
 * holiday from today (whatever week is displayed), across the selected countries, with the icon
 * and name its weekday card shows, and the flag and name of its country: "🇮🇹 Italy · Immaculate
 * Conception · Tue, Dec 8". When several countries have a holiday that day, each one shows, and
 * the same holiday in several countries shows once, after all of them. The whole banner is a
 * button that goes to the holiday's week. Hidden, taking no space, when there's nothing to show.
 */

import { h } from './dom.js';
import { countryFlag } from '../holidays/holidayIcons.js';

const DAY_MS = 24 * 60 * 60 * 1000;

// "Fri, Dec 25", as the week's date range writes months; the year is added when it isn't this one.
const SHORT_DATE = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const SHORT_DATE_WITH_YEAR = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });

/** The local date of a YYYY-MM-DD key. */
export function dateFromKey(dateKey) {
  const [year, month, day] = dateKey.split('-').map(Number);
  return new Date(year, month - 1, day);
}

/**
 * When the holiday is, from today: "Today", "Tomorrow", or its date ("Fri, Dec 25", or
 * "Fri, Jan 1, 2027" in another year).
 *
 * @param {string} dateKey - YYYY-MM-DD
 * @param {string} todayKey - YYYY-MM-DD
 */
export function formatHolidayWhen(dateKey, todayKey) {
  const date = dateFromKey(dateKey);
  // Whole calendar days apart (in UTC, so a daylight-saving change in between doesn't matter).
  const utc = (d) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const days = Math.round((utc(date) - utc(dateFromKey(todayKey))) / DAY_MS);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return (dateKey.slice(0, 4) === todayKey.slice(0, 4) ? SHORT_DATE : SHORT_DATE_WITH_YEAR).format(date);
}

/**
 * Shows the next holiday, or hides the banner.
 *
 * @param {HTMLButtonElement} banner
 * @param {{ dateKey: string, icon: string, label: string, holidays?: Array<{ name: string, countryCodes: string[] }> } | null} holiday -
 *   From publicHolidays.nextHoliday()
 * @param {string} todayKey - YYYY-MM-DD
 * @param {object} [options]
 * @param {(countryCode: string) => string} [options.countryName] - A country's name (publicHolidays.countryName())
 */
export function renderNextHolidayBanner(banner, holiday, todayKey, { countryName = (code) => code } = {}) {
  if (!holiday) {
    banner.classList.add('hidden');
    banner.replaceChildren();
    banner.removeAttribute('data-date');
    banner.removeAttribute('aria-label');
    banner.removeAttribute('title');
    return;
  }
  const when = formatHolidayWhen(holiday.dateKey, todayKey);
  const holidays = holiday.holidays?.length ? holiday.holidays : [{ name: holiday.label, countryCodes: [] }];
  const countries = (codes) => codes.map((code) => ({ code, flag: countryFlag(code), name: countryName(code) }));

  // Spoken: "Italy, Immaculate Conception; South Africa, Day of Reconciliation".
  const spoken = holidays.map(({ name, countryCodes }) =>
    [...countries(countryCodes).map((country) => country.name), name].join(', ')).join('; ');
  // Shown: each holiday after its countries, "🇮🇹 Italy, 🇿🇦 South Africa · Christmas Day".
  const parts = holidays.flatMap(({ name, countryCodes }, index) => [
    index > 0 && ' / ',
    ...countries(countryCodes).flatMap((country, i) => [
      i > 0 && ', ',
      h('span', { class: 'next-holiday-country', 'data-country-code': country.code },
        country.flag && h('span', { class: 'next-holiday-flag' }, country.flag), country.flag && ' ', country.name)
    ]),
    countryCodes.length > 0 && ' · ',
    h('span', { class: 'next-holiday-name' }, name)
  ]);

  banner.dataset.date = holiday.dateKey;
  banner.setAttribute('aria-label', `Next public holiday: ${spoken}, ${when}. Show its week`);
  banner.replaceChildren(
    h('span', { class: 'next-holiday-icon', 'aria-hidden': 'true' }, holiday.icon),
    h('span', { class: 'next-holiday-text' },
      'Next public holiday: ',
      ...parts,
      h('span', { class: 'next-holiday-when' }, ` · ${when}`)));
  // The whole line, for when it's too long for the banner and ends in an ellipsis.
  banner.setAttribute('title', banner.querySelector('.next-holiday-text').textContent);
  banner.classList.remove('hidden');
}

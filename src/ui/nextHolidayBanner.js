/**
 * The Upcoming Public Holidays banner, the top of the calendar context card, above the week
 * navigation bar: each selected country's next public holiday from today, however far away
 * (whatever week is displayed), in date order, one entry per country:
 * "🇿🇦 South Africa · Day of Reconciliation 🎉 · Dec 16". Each entry has its country's flag and
 * name, the holiday's name and festive icon, and its date, and is a button that goes to the
 * holiday's week.
 *
 * A small mark before the flag marks the primary holiday countries: those whose public holidays
 * Working Hours & Targets counts as days off (its public holidays choice), one country's, or every
 * selected country's; none while it's off or counts none. The mark is Public Holidays'
 * Primary country indicator: a green circle (the default), a small green check (as it was before
 * the choice existed), or a star. Its column, before the flags, is the same fixed width whichever mark it is, and kept
 * on every entry while any entry has the mark, so the flags, names, and dates stay lined up.
 *
 * The header is the expand/collapse control: a chevron first (down while collapsed, up while
 * expanded), then "🎉 Upcoming public holidays (3)", and, while collapsed, "· Next: Dec 16". Collapsed,
 * the entries are hidden (and inert); the state is the user's, saved by the page, and rendering
 * never changes it. Hidden, taking no space, when there's nothing to show.
 *
 * (The file keeps its earlier name: it once showed only the next holiday.)
 */

import { h, svg } from './dom.js';
import { countryFlag, normalizePrimaryCountryIndicator, PRIMARY_COUNTRY_INDICATORS } from '../holidays/holidayIcons.js';

export const BANNER_ICON = '🎉';
export const BANNER_TITLE = 'Upcoming public holidays';

// "Dec 16", as the week's date range writes months; the year is added when it isn't this one.
const SHORT_DATE = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const SHORT_DATE_WITH_YEAR = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

/** The local date of a YYYY-MM-DD key. */
export function dateFromKey(dateKey) {
  const [year, month, day] = dateKey.split('-').map(Number);
  return new Date(year, month - 1, day);
}

/**
 * A holiday's date: "Dec 16", or "Jan 1, 2027" in another year than today's.
 *
 * @param {string} dateKey - YYYY-MM-DD
 * @param {string} todayKey - YYYY-MM-DD
 */
export function formatHolidayDate(dateKey, todayKey) {
  return (dateKey.slice(0, 4) === todayKey.slice(0, 4) ? SHORT_DATE : SHORT_DATE_WITH_YEAR).format(dateFromKey(dateKey));
}

/**
 * Expands or collapses the banner in place (the entries slide open or closed, unless reduced
 * motion is preferred), without rebuilding it.
 *
 * @param {HTMLElement} banner
 * @param {boolean} expanded
 */
export function setUpcomingHolidaysExpanded(banner, expanded) {
  banner.classList.toggle('is-expanded', expanded);
  banner.querySelector('.upcoming-holidays-toggle')?.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  // Collapsed entries can't be focused or clicked while they slide shut.
  const body = banner.querySelector('.upcoming-holidays-body');
  if (expanded) body?.removeAttribute('inert');
  else body?.setAttribute('inert', '');
}

/**
 * The mark of a primary holiday country, for the Primary country indicator: the green checkmark as
 * it was before the choice existed (a small drawn check in the success green), or the green circle
 * (the default) or star as their emoji. The same mark everywhere it's shown: before the flag here,
 * and before the country's name in Public Holidays' Countries list in Settings.
 * @param {unknown} indicator
 * @returns {Node | string} A new mark each time
 */
export function renderPrimaryCountryMark(indicator) {
  const id = normalizePrimaryCountryIndicator(indicator);
  if (id === 'check') {
    return svg('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '3', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
      svg('polyline', { points: '20 6 9 17 4 12' }));
  }
  return PRIMARY_COUNTRY_INDICATORS.find((option) => option.id === id).symbol;
}

/**
 * Shows the upcoming holidays, or hides the banner.
 *
 * @param {HTMLElement} banner
 * @param {Array<{ dateKey: string, countryCode: string, name: string, icon: string }> | null} holidays -
 *   From publicHolidays.upcomingHolidays()
 * @param {string} todayKey - YYYY-MM-DD
 * @param {object} [options]
 * @param {(countryCode: string) => string} [options.countryName] - A country's name (publicHolidays.countryName())
 * @param {boolean} [options.expanded=false]
 * @param {Array<string>} [options.targetCountryCodes=[]] - The countries whose holidays Working Hours &
 *   Targets counts as days off (the primary holiday countries), which get the mark
 * @param {'check' | 'circle' | 'star'} [options.indicator='circle'] - Their mark (Primary country indicator)
 */
export function renderUpcomingHolidaysBanner(banner, holidays, todayKey, { countryName = (code) => code, expanded = false, targetCountryCodes = [], indicator } = {}) {
  if (!holidays?.length) {
    banner.classList.add('hidden');
    banner.replaceChildren();
    return;
  }
  const count = holidays.length;
  const next = formatHolidayDate(holidays[0].dateKey, todayKey);
  const counts = (countryCode) => targetCountryCodes.includes(countryCode);
  const checkColumn = holidays.some(({ countryCode }) => counts(countryCode));

  banner.replaceChildren(
    h('button', {
      type: 'button', id: 'upcomingHolidaysToggle', class: 'upcoming-holidays-toggle', 'data-action': 'toggle-upcoming-holidays',
      'aria-controls': 'upcomingHolidaysList', 'aria-label': `${BANNER_TITLE}: ${count}. Next: ${next}`
    },
      svg('svg', { class: 'upcoming-holidays-chevron', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
        svg('polyline', { points: '6 9 12 15 18 9' })),
      h('span', { class: 'upcoming-holidays-icon', 'aria-hidden': 'true' }, BANNER_ICON),
      h('span', { class: 'upcoming-holidays-heading' },
        h('span', { class: 'upcoming-holidays-title' }, BANNER_TITLE),
        h('span', { class: 'upcoming-holidays-count' }, ` (${count})`),
        h('span', { class: 'upcoming-holidays-next' }, ` · Next: ${next}`))),
    // The entries' height animates through the grid row (0fr to 1fr) around this wrapper.
    h('div', { id: 'upcomingHolidaysList', class: 'upcoming-holidays-body' },
      h('ul', { class: `upcoming-holidays-list${checkColumn ? ' has-target-column' : ''}`, 'aria-label': BANNER_TITLE },
        ...holidays.map(({ dateKey, countryCode, name, icon }) => {
          const country = countryName(countryCode);
          const date = formatHolidayDate(dateKey, todayKey);
          const target = counts(countryCode);
          return h('li', { class: 'upcoming-holidays-item' },
            h('button', {
              type: 'button', class: `upcoming-holiday${target ? ' is-target' : ''}`, 'data-action': 'show-holiday-week', 'data-date': dateKey, 'data-country-code': countryCode,
              'aria-label': `${country}, ${name}, ${date}${target ? ', counted in Working Hours & Targets' : ''}. Show its week`
            },
              checkColumn && h('span', {
                class: `upcoming-holiday-target is-${normalizePrimaryCountryIndicator(indicator)}`, 'aria-hidden': 'true',
                title: target ? 'Counted in Working Hours & Targets' : null
              }, target && renderPrimaryCountryMark(indicator)),
              h('span', { class: 'upcoming-holiday-flag', 'aria-hidden': 'true' }, countryFlag(countryCode)),
              h('span', { class: 'upcoming-holiday-text' },
                h('span', { class: 'upcoming-holiday-country' }, country),
                ' · ',
                h('span', { class: 'upcoming-holiday-name' }, name),
                icon && h('span', { class: 'upcoming-holiday-icon', 'aria-hidden': 'true' }, ` ${icon}`),
                h('span', { class: 'upcoming-holiday-date' }, ` · ${date}`))));
        })))
  );
  setUpcomingHolidaysExpanded(banner, expanded);
  banner.classList.remove('hidden');
}

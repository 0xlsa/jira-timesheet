/**
 * The Calendar Preferences section of Settings, each as a compact segmented control (radio
 * buttons, so the arrow keys move between them):
 *
 * - Week starts on, Monday or Sunday (Monday unless the user chose Sunday): the first day of every
 *   week the timesheet shows, navigates, and totals (getWeekStart() in src/worklog/worklogUtils.js).
 *   Weeks run Monday to Sunday, or Sunday to Saturday. ISO 8601 week numbers don't change with it.
 * - Time format, 24-hour or 12-hour (24-hour unless the user chose 12-hour): how every clock time
 *   is shown (formatClockTime() in src/worklog/worklogUtils.js), "13:45" or "1:45 PM". Only how
 *   they're shown: times are stored, calculated, and sent to Jira the same either way, and
 *   durations never change.
 * - Primary country indicator, a list (Green circle unless the user chose another): the mark
 *   before the primary holiday country's flag in Upcoming Public Holidays (PRIMARY_COUNTRY_INDICATORS
 *   in src/holidays/holidayIcons.js), each option showing its mark and name. Only the mark: which
 *   country is primary doesn't change.
 *
 * Each applies as soon as it changes, without Save Settings, through its own callback. Collapsed,
 * the section's header summary says both ("Mon–Sun · 24-hour").
 */

import { h } from './dom.js';
import { normalizeFirstDayOfWeek, normalizeTimeFormat } from '../worklog/worklogUtils.js';
import { PRIMARY_COUNTRY_INDICATORS, normalizePrimaryCountryIndicator } from '../holidays/holidayIcons.js';

// The header's summary for each choice.
const WEEK_SUMMARIES = Object.freeze({ monday: 'Mon–Sun', sunday: 'Sun–Sat' });
const TIME_FORMAT_SUMMARIES = Object.freeze({ '24h': '24-hour', '12h': '12-hour' });

/**
 * @param {object} elements
 * @param {HTMLInputElement[]} elements.weekStartRadios - Week starts on, valued 'monday' and 'sunday'
 * @param {HTMLInputElement[]} elements.timeFormatRadios - Time format, valued '24h' and '12h'
 * @param {HTMLSelectElement} elements.primaryCountryIndicatorSelect - Primary country indicator, filled here
 * @param {HTMLElement} elements.summary - The header's summary
 * @param {object} [options]
 * @param {(firstDayOfWeek: 'monday' | 'sunday') => void} [options.onFirstDayOfWeekChange] - Called
 *   when the user chooses another first day of the week
 * @param {(timeFormat: '24h' | '12h') => void} [options.onTimeFormatChange] - Called when the user
 *   chooses another time format
 * @param {(indicator: 'check' | 'circle' | 'star') => void} [options.onPrimaryCountryIndicatorChange] -
 *   Called when the user chooses another primary country indicator
 * @returns {{
 *   fill: (settings: { firstDayOfWeek?: unknown, timeFormat?: unknown, primaryCountryIndicator?: unknown }) => void,
 *   readonly firstDayOfWeek: 'monday' | 'sunday',
 *   readonly timeFormat: '24h' | '12h',
 *   readonly primaryCountryIndicator: 'check' | 'circle' | 'star'
 * }}
 */
export function createCalendarPreferences(
  { weekStartRadios, timeFormatRadios, primaryCountryIndicatorSelect, summary },
  { onFirstDayOfWeekChange = () => {}, onTimeFormatChange = () => {}, onPrimaryCountryIndicatorChange = () => {} } = {}
) {
  let firstDayOfWeek = normalizeFirstDayOfWeek();
  let timeFormat = normalizeTimeFormat();
  let primaryCountryIndicator = normalizePrimaryCountryIndicator();

  // Each mark with its name, so the list shows the one chosen ("✅ Green checkmark").
  primaryCountryIndicatorSelect.replaceChildren(...PRIMARY_COUNTRY_INDICATORS.map(({ id, name, symbol }) =>
    h('option', { value: id }, `${symbol} ${name}`)));

  function render() {
    for (const radio of weekStartRadios) radio.checked = radio.value === firstDayOfWeek;
    for (const radio of timeFormatRadios) radio.checked = radio.value === timeFormat;
    primaryCountryIndicatorSelect.value = primaryCountryIndicator;
    summary.textContent = `${WEEK_SUMMARIES[firstDayOfWeek]} · ${TIME_FORMAT_SUMMARIES[timeFormat]}`;
  }

  for (const radio of weekStartRadios) {
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      const next = normalizeFirstDayOfWeek(radio.value);
      if (next === firstDayOfWeek) return;
      firstDayOfWeek = next;
      render();
      onFirstDayOfWeekChange(firstDayOfWeek);
    });
  }

  for (const radio of timeFormatRadios) {
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      const next = normalizeTimeFormat(radio.value);
      if (next === timeFormat) return;
      timeFormat = next;
      render();
      onTimeFormatChange(timeFormat);
    });
  }

  primaryCountryIndicatorSelect.addEventListener('change', () => {
    const next = normalizePrimaryCountryIndicator(primaryCountryIndicatorSelect.value);
    if (next === primaryCountryIndicator) return;
    primaryCountryIndicator = next;
    render();
    onPrimaryCountryIndicatorChange(primaryCountryIndicator);
  });

  render();

  return {
    /**
     * Shows the saved choices; one left out is kept as shown.
     * @param {{ firstDayOfWeek?: unknown, timeFormat?: unknown, primaryCountryIndicator?: unknown }} settings -
     *   Anything but 'sunday' shows Monday, anything but '12h' shows 24-hour, and anything but a
     *   known indicator shows the green circle
     */
    fill(settings) {
      if ('firstDayOfWeek' in settings) firstDayOfWeek = normalizeFirstDayOfWeek(settings.firstDayOfWeek);
      if ('timeFormat' in settings) timeFormat = normalizeTimeFormat(settings.timeFormat);
      if ('primaryCountryIndicator' in settings) primaryCountryIndicator = normalizePrimaryCountryIndicator(settings.primaryCountryIndicator);
      render();
    },

    /** The first day of the week shown. */
    get firstDayOfWeek() {
      return firstDayOfWeek;
    },

    /** The time format shown. */
    get timeFormat() {
      return timeFormat;
    },

    /** The primary country indicator shown. */
    get primaryCountryIndicator() {
      return primaryCountryIndicator;
    }
  };
}

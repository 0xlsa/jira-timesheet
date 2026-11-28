/**
 * The Calendar Preferences section of Settings: Week starts on, Monday or Sunday, as a compact
 * segmented control (two radio buttons, so the arrow keys move between them). Monday unless the
 * user chose Sunday.
 *
 * The choice is the first day of every week the timesheet shows, navigates, and totals
 * (getWeekStart() in src/worklog/worklogUtils.js): weeks run Monday to Sunday, or Sunday to
 * Saturday. ISO 8601 week numbers don't change with it.
 *
 * It applies as soon as it changes, without Save Settings, through `onChange`. Collapsed, the
 * section's header summary says the week ("Mon–Sun" or "Sun–Sat").
 */

import { normalizeFirstDayOfWeek } from '../worklog/worklogUtils.js';

// The header's summary for each first day of the week.
const WEEK_SUMMARIES = Object.freeze({ monday: 'Mon–Sun', sunday: 'Sun–Sat' });

/**
 * @param {object} elements
 * @param {HTMLInputElement[]} elements.radios - The Week starts on radio buttons, valued 'monday' and 'sunday'
 * @param {HTMLElement} elements.summary - The header's summary
 * @param {object} [options]
 * @param {(firstDayOfWeek: 'monday' | 'sunday') => void} [options.onChange] - Called when the user
 *   chooses another first day of the week
 * @returns {{ fill: (firstDayOfWeek: unknown) => void, readonly value: 'monday' | 'sunday' }}
 */
export function createCalendarPreferences({ radios, summary }, { onChange = () => {} } = {}) {
  let current = normalizeFirstDayOfWeek();

  function render() {
    for (const radio of radios) radio.checked = radio.value === current;
    summary.textContent = WEEK_SUMMARIES[current];
  }

  for (const radio of radios) {
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      const next = normalizeFirstDayOfWeek(radio.value);
      if (next === current) return;
      current = next;
      render();
      onChange(current);
    });
  }

  render();

  return {
    /**
     * Shows the saved first day of the week.
     * @param {unknown} firstDayOfWeek - Anything but 'sunday' shows Monday
     */
    fill(firstDayOfWeek) {
      current = normalizeFirstDayOfWeek(firstDayOfWeek);
      render();
    },

    /** The first day of the week shown. */
    get value() {
      return current;
    }
  };
}

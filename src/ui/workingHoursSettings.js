/**
 * The Working Hours & Targets section of Settings: the expected hours for each weekday, their
 * weekly total, how far over a day's target counts as overtime, and whose public holidays are days
 * off. The calculations are in src/worklog/workingHours.js.
 *
 * Each weekday is a column: its name, a button that turns it on or off as a working day, above its
 * hours, from the first day of the week (Monday or Sunday, as Calendar Preferences has it;
 * setFirstDayOfWeek()). A day turned off keeps its hours for when it's turned on again (one that
 * never had any starts with the first working day's, else 8). Hours can be typed as "8", "7.5", "7:30", or
 * "7h 30m"; 0 turns the day off.
 *
 * The weekly total is always the sum of the days, updated as they're typed. Typing a total
 * instead spreads it evenly over the working days (Monday to Friday when there are none), so a
 * common schedule (40, 35, or 20 hours) is one field.
 *
 * Turning a day on or off depends on the days already on. When they all have the same hours (as
 * after typing a total), the total stays and is spread again over every day on: 32 hours over
 * Monday to Friday is 6:24 a day, Monday to Thursday 8 hours once Friday is off, and 6:24 a day
 * again once Friday is back, whatever hours Friday last had. When they differ (hours set day by
 * day), only that day is added or removed, with its own hours, and the total follows. Either way,
 * the total shown is the days' sum.
 *
 * Below, the overtime threshold (its label names no color, whichever overtime is shown in), in two
 * linked fields: a percentage of each day's own target, which is what's saved and what each day is
 * compared with, and the same threshold as the time it adds to the first working day, in the
 * days' order (the reference, named beside it), in hours and minutes. Typing in either updates the other at once
 * (only the other, so nothing typed is lost), rounded to the minute or the hundredth of a
 * percent; leaving it (or Enter) saves the percentage, from which both are shown again. A change of
 * the reference day shows a new time for the same percentage. Under them, one compact line for
 * each daily target, with the working days that have it and when overtime starts ("Mon–Thu ·
 * Daily target: 8h 00m · Overtime after: 10h 24m"), worked out as the days or the threshold are
 * typed or changed. Then Status Colors: for each of below target, target reached,
 * and overtime, a preview (its color and name only) and the colors to choose from (STATUS_COLORS,
 * as radio buttons, so the arrow keys move between them). Choosing one applies it at once; Reset to
 * defaults brings back amber, blue, and green, and nothing else. The colors themselves are set
 * on the page by applyStatusColors(). The public holidays choice shows only while Public
 * Holidays is on.
 *
 * The Enable Working Hours & Targets switch turns the whole feature on or off. Off, the settings
 * are kept as they are but can't be changed (`controls`, a fieldset, is disabled), and turning it
 * on again brings them back. The section's header summary says the weekly target ("40h/week"),
 * or Disabled while the feature is off (the schedule is kept, and shows again when it's on).
 *
 * Everything applies as soon as it changes, without Save Settings, through `onChange`, once
 * valid: a day or the total when its field is left (or Enter), the threshold likewise, the rest
 * at once. Something not valid shows an error and isn't saved; the saved values stay in effect.
 */

import { h } from './dom.js';
import { formatDuration } from '../worklog/worklogUtils.js';
import {
  WEEKDAYS, STATUS_COLORS, COLORED_STATUSES, DEFAULT_STATUS_COLORS, DEFAULT_DAY_MINUTES, MAX_DAY_MINUTES, MAX_OVERTIME_PERCENT, HOLIDAYS_ALL, HOLIDAYS_NONE,
  defaultWorkingHours, normalizeWorkingHours, isWorkingDay, weekdayOrder, weeklyMinutes, spreadWeeklyMinutes, formatHoursInput,
  parseHoursInput, effectiveHolidayDaysOff, overtimeLimitSeconds, isOvertimePercent, overtimeMinutesFor, percentForMinutes
} from '../worklog/workingHours.js';

export const DAY_HOURS_MESSAGE = 'Enter up to 24 hours for a day, such as 8, 7.5, or 7:30.';
export const WEEKLY_HOURS_MESSAGE = 'Enter the weekly total in hours, such as 40 or 37.5, up to 24 hours for each working day.';
export const THRESHOLD_MESSAGE = `Enter a percentage more than 0 and up to ${MAX_OVERTIME_PERCENT}, such as 30 or 23.44.`;
export const OVERTIME_TIME_MESSAGE = `Enter the additional time in whole hours and minutes (0 to 59), more than 0 and up to ${MAX_OVERTIME_PERCENT}% of the first working day's target.`;

const formatTotal = (seconds) => formatDuration(seconds, { padZeroMinutes: true, alwaysShowHours: true });

/**
 * Weekdays as a short list, in the days' order: consecutive days as a range ("Mon–Thu", or
 * "Sun–Thu" when weeks start on Sunday), others by name ("Mon, Wed").
 * @param {number[]} indexes - Weekday positions (Monday 0)
 * @param {number[]} order - Every weekday position, in the order shown (weekdayOrder())
 */
function weekdayList(indexes, order) {
  const runs = [];
  let previous = -2;
  order.forEach((index, position) => {
    if (!indexes.includes(index)) return;
    if (position === previous + 1) runs[runs.length - 1].push(index);
    else runs.push([index]);
    previous = position;
  });
  return runs.map((run) => (run.length > 2
    ? `${WEEKDAYS[run[0]].short}\u2013${WEEKDAYS[run[run.length - 1]].short}`
    : run.map((index) => WEEKDAYS[index].short).join(', '))).join(', ');
}

/** Whole number in a field, or null. */
const wholeNumber = (text) => (/^\d+$/.test(String(text).trim()) ? Number(String(text).trim()) : null);

/** A percentage as typed ("30", "23.44", "23,44"), when it's a valid threshold, else null. */
function parsePercent(text) {
  const match = String(text).trim().match(/^(\d+)(?:[.,](\d{1,2}))?$/);
  const percent = match ? Number(`${match[1]}.${match[2] ?? 0}`) : null;
  return percent !== null && isOvertimePercent(percent) ? percent : null;
}

/** A percentage as shown: up to two decimals, without trailing zeros ("30", "23.44", "23.5"). */
const formatPercent = (percent) => String(Number(percent.toFixed(2)));


/**
 * Shows the status colors on the page: each status's CSS variable (--status-below, --status-met,
 * --status-overtime) points at its color's palette variable, so it follows the theme. Everything
 * colored by status (the weekday cards, the selected day's totals, the weekly balance, and the
 * Settings preview) changes at once.
 *
 * @param {{ style: { setProperty: Function } }} root - The page's root element
 * @param {{ below: string, met: string, overtime: string }} colors - From normalizeWorkingHours()
 */
export function applyStatusColors(root, colors) {
  for (const { status } of COLORED_STATUSES) root.style.setProperty(`--status-${status}`, `var(--palette-${colors[status]})`);
}

/**
 * @param {object} elements
 * @param {HTMLInputElement} elements.enabled - The Enable Working Hours & Targets checkbox (role="switch")
 * @param {HTMLFieldSetElement} elements.controls - Every setting below the switch, disabled while it's off
 * @param {HTMLElement} elements.summary - The header's summary: the weekly target, or Disabled
 * @param {HTMLElement} elements.days - Where the weekdays go
 * @param {HTMLInputElement} elements.weekly - The weekly total, in hours
 * @param {HTMLInputElement} elements.threshold - The overtime threshold, in percent (what's saved)
 * @param {HTMLInputElement} elements.overtimeHours - The same threshold's hours, on the reference day
 * @param {HTMLInputElement} elements.overtimeMinutes - Its minutes
 * @param {HTMLElement} elements.timeReference - The reference day and its target, beside the time's label
 * @param {HTMLElement} elements.overtimePreview - When overtime starts, one line for each daily target (`ul`)
 * @param {HTMLElement} elements.legend - Status Colors: each status's preview and colors (`ul`)
 * @param {HTMLButtonElement} elements.colorsReset - Reset to defaults (the status colors only)
 * @param {HTMLElement} elements.holidaysRow - The public holidays choice's row, shown while Public Holidays is on
 * @param {HTMLSelectElement} elements.holidays - Whose public holidays are days off
 * @param {HTMLElement} elements.error - Validation errors (`.field-error`)
 * @param {object} [options]
 * @param {(hours: ReturnType<typeof defaultWorkingHours>) => void} [options.onChange] - Called with
 *   the whole schedule when it changes to a valid value
 */
export function createWorkingHoursSettings({ enabled, controls, summary, days, weekly, threshold, overtimeHours, overtimeMinutes, timeReference, overtimePreview, legend, colorsReset, holidaysRow, holidays, error }, { onChange = () => {} } = {}) {
  // The schedule shown: the saved one, and any valid change since (saved through onChange).
  let current = defaultWorkingHours();
  let holidayContext = { enabled: false, countryCodes: [], countryName: (code) => code };
  // The weekdays' order, from the first day of the week (Monday until told otherwise).
  let order = weekdayOrder();

  const dayInputs = [];
  const dayToggles = [];
  // Each weekday's column, by its position in the schedule (Monday 0), added in the days' order.
  const dayColumns = WEEKDAYS.map((weekday, index) => {
    const toggle = h('button', {
      type: 'button', class: 'working-hours-day-toggle', 'data-day': String(index), 'aria-pressed': 'false',
      'aria-label': `${weekday.name}, working day`, title: `${weekday.name}: working day`
    }, weekday.short);
    const input = h('input', {
      type: 'text', inputmode: 'decimal', autocomplete: 'off', class: 'working-hours-day-input', 'data-day': String(index),
      'aria-label': `${weekday.name} target, in hours`, placeholder: 'Off'
    });
    dayToggles.push(toggle);
    dayInputs.push(input);
    return h('div', { class: 'working-hours-day' }, toggle, input);
  });
  days.replaceChildren(...order.map((index) => dayColumns[index]));

  function showError(message, field) {
    const fields = Array.isArray(field) ? field : [field];
    for (const input of [...dayInputs, weekly, threshold, overtimeHours, overtimeMinutes]) input.classList.toggle('is-invalid', fields.includes(input));
    error.textContent = message;
    error.classList.toggle('visible', Boolean(message));
  }

  /** The days' hours as typed, where valid; null for a working day's that isn't. */
  function typedMinutes(index) {
    const day = current.days[index];
    if (!day.enabled) return 0;
    const minutes = parseHoursInput(dayInputs[index].value);
    return minutes === null || minutes > MAX_DAY_MINUTES ? null : minutes;
  }

  /**
   * The weekly total, from the days as typed (those not valid yet count as saved): always the sum
   * of the working days, whenever a day changes, even while the total's own field has focus (Enter
   * there keeps it, and on macOS, Firefox and Safari don't move focus to a clicked button). It's
   * never a value of its own: typing a total only spreads it over the days (apply()), and what's
   * shown afterwards is their sum again.
   */
  function showWeeklyTotal() {
    const total = shownDayMinutes().reduce((sum, minutes) => sum + minutes, 0);
    weekly.value = formatHoursInput(total);
    // The reference day may have changed: the same percentage, as a new time.
    showTimeFor(shownPercent());
    showOvertimePreview();
  }

  /** Each day's hours as shown: as typed where valid, else as saved; 0 for a day off. */
  function shownDayMinutes() {
    return current.days.map((day, index) => typedMinutes(index) ?? (isWorkingDay(day) ? day.minutes : 0));
  }

  /** The percentage as shown (typed, or worked out from the time typed), where valid, else as saved. */
  function shownPercent() {
    return parsePercent(threshold.value) ?? current.overtimePercent;
  }

  /** The reference day: the first working day as shown, in the days' order, with its target in minutes; null without one. */
  function referenceDay() {
    const minutes = shownDayMinutes();
    const index = order.find((i) => minutes[i] > 0);
    return index === undefined ? null : { index, minutes: minutes[index] };
  }

  /** The time typed, in whole minutes, when it's more than 0; null otherwise. */
  function typedTime() {
    const hours = wholeNumber(overtimeHours.value);
    const minutes = wholeNumber(overtimeMinutes.value);
    return hours !== null && minutes !== null && minutes <= 59 && hours * 60 + minutes > 0 ? hours * 60 + minutes : null;
  }

  /**
   * Shows a percentage as the time it adds to the reference day's target, rounded to the minute,
   * with that day beside the label. Without a working day there's no reference: the time is empty,
   * and can't be typed.
   */
  function showTimeFor(percent) {
    const reference = referenceDay();
    overtimeHours.disabled = !reference;
    overtimeMinutes.disabled = !reference;
    if (!reference) {
      overtimeHours.value = '';
      overtimeMinutes.value = '';
      timeReference.textContent = '';
      return;
    }
    const minutes = overtimeMinutesFor(percent, reference.minutes);
    overtimeHours.value = String(Math.floor(minutes / 60));
    overtimeMinutes.value = String(minutes % 60).padStart(2, '0');
    timeReference.textContent = `on ${WEEKDAYS[reference.index].short} (${formatTotal(reference.minutes * 60)})`;
  }

  /**
   * When overtime starts, one line for each daily target: the working days with that target, the
   * target, and the most they may log before it's overtime ("Mon–Fri · Daily target: 6h 24m ·
   * Overtime after: 7h 24m"). Nothing without working days.
   */
  function showOvertimePreview() {
    const byTarget = new Map();
    const dayMinutes = shownDayMinutes();
    for (const index of order) {
      const minutes = dayMinutes[index];
      if (minutes > 0) byTarget.set(minutes, [...(byTarget.get(minutes) ?? []), index]);
    }
    const percent = shownPercent();
    overtimePreview.classList.toggle('hidden', byTarget.size === 0);
    const separator = () => h('span', { class: 'working-hours-overtime-summary-separator', 'aria-hidden': 'true' }, ' \u00b7 ');
    overtimePreview.replaceChildren(...[...byTarget].map(([minutes, indexes]) => h('li', { class: 'working-hours-overtime-summary-item' },
      h('span', { class: 'working-hours-overtime-summary-days' }, weekdayList(indexes, order)),
      separator(),
      'Daily target: ',
      h('span', { class: 'working-hours-overtime-summary-target' }, formatTotal(minutes * 60)),
      separator(),
      'Overtime after: ',
      h('span', { class: 'working-hours-overtime-summary-limit' }, formatTotal(overtimeLimitSeconds(minutes * 60, percent))))));
  }

  // Status Colors, built once (so a focused color keeps its focus): each status's row, its preview
  // (its color and name) and its colors, then updated in place by renderColors().
  const colorInputs = {};
  legend.replaceChildren(...COLORED_STATUSES.map(({ status, label }) => {
    colorInputs[status] = STATUS_COLORS.map(({ id, name }) => h('input', {
      type: 'radio', class: 'status-color-input', name: `workingHoursColor-${status}`, value: id, 'data-status': status
    }));
    return h('li', { class: `working-hours-legend-item target-${status}`, 'data-status': status },
      h('span', { class: 'working-hours-legend-preview' },
        h('span', { class: 'working-hours-legend-swatch', 'aria-hidden': 'true' }),
        h('span', { class: 'working-hours-legend-label' }, label)),
      h('span', { class: 'status-color-choices', role: 'radiogroup', 'aria-label': `${label} color` },
        STATUS_COLORS.map(({ id, name }, index) => h('label', { class: 'status-color', title: name },
          colorInputs[status][index],
          h('span', { class: 'status-color-dot', style: `background-color: var(--palette-${id})`, 'aria-hidden': 'true' }),
          h('span', { class: 'sr-only' }, name)))));
  }));

  /** The colors chosen. */
  function renderColors() {
    for (const { status } of COLORED_STATUSES) {
      for (const input of colorInputs[status]) input.checked = input.value === current.colors[status];
    }
  }

  function renderHolidays() {
    const { enabled, countryCodes, countryName } = holidayContext;
    holidaysRow.classList.toggle('hidden', !enabled || countryCodes.length === 0);
    const choice = effectiveHolidayDaysOff(current.holidayDaysOff, countryCodes);
    holidays.replaceChildren(
      h('option', { value: HOLIDAYS_ALL }, countryCodes.length > 1 ? 'Every selected country' : 'Yes'),
      ...(countryCodes.length > 1 ? countryCodes.map((code) => h('option', { value: code }, `${countryName(code)} only`)) : []),
      h('option', { value: HOLIDAYS_NONE }, countryCodes.length > 1 ? 'None' : 'No'));
    holidays.value = choice;
  }

  /** The header's summary: "40h/week" or "37h 30m/week"; Disabled while the feature is off. */
  function renderSummary() {
    summary.textContent = current.enabled ? `${formatDuration(weeklyMinutes(current) * 60, { zeroLabel: '0h' })}/week` : 'Disabled';
    summary.classList.toggle('is-disabled', !current.enabled);
  }

  function render() {
    enabled.checked = current.enabled;
    controls.disabled = !current.enabled;
    renderSummary();
    current.days.forEach((day, index) => {
      dayToggles[index].setAttribute('aria-pressed', String(day.enabled));
      dayInputs[index].disabled = !day.enabled;
      dayInputs[index].value = day.enabled ? formatHoursInput(day.minutes) : '';
    });
    threshold.value = formatPercent(current.overtimePercent);
    showWeeklyTotal();
    renderColors();
    renderHolidays();
  }

  function apply(next) {
    current = normalizeWorkingHours(next);
    showError('');
    render();
    onChange(current);
  }

  days.addEventListener('click', (event) => {
    const toggle = event.target.closest('.working-hours-day-toggle');
    if (!toggle) return;
    const index = Number(toggle.dataset.day);
    const day = current.days[index];
    const firstWorking = order.find((i) => isWorkingDay(current.days[i]));
    const minutes = day.minutes || current.days[firstWorking]?.minutes || DEFAULT_DAY_MINUTES;
    const toggled = { ...current, days: current.days.map((d, i) => (i === index ? { enabled: !day.enabled, minutes } : d)) };
    const total = weeklyMinutes(current);
    if (day.enabled) {
      // Off: an even schedule keeps its total over the other days, and the day remembers the even
      // share, so turning it on again spreads the total back. An uneven one just loses the day.
      const next = isEvenSchedule(current) ? keepWeeklyTotal(toggled, total) : toggled;
      const share = next !== toggled ? Math.min(...next.days.filter(isWorkingDay).map((d) => d.minutes)) : minutes;
      apply({ ...next, days: next.days.map((d, i) => (i === index ? { enabled: false, minutes: share } : d)) });
    } else {
      // On: when the days already on are even, the total is spread over all of them, this one
      // included, whatever hours it last had. When they're uneven (hours set day by day), the day
      // is added with its own hours, and the total follows.
      apply(isEvenSchedule(current) ? keepWeeklyTotal(toggled, total) : toggled);
    }
    if (!dayInputs[index].disabled) dayInputs[index].focus();
  });

  /**
   * Whether the working days all have the same hours (to the minute a spread leaves over), as
   * after entering a weekly total: then turning a day on or off keeps that total.
   */
  function isEvenSchedule(hours) {
    const working = hours.days.filter(isWorkingDay).map((d) => d.minutes);
    return working.length > 0 && Math.max(...working) - Math.min(...working) <= 1;
  }

  /**
   * A schedule with a day just turned on or off, its weekly total spread again over its working
   * days, so the total stays as it was. As it is (the total following the days) when no working
   * day is left, or when a day would need more than 24 hours.
   */
  function keepWeeklyTotal(toggled, totalMinutes) {
    const workingDays = toggled.days.filter(isWorkingDay).length;
    if (workingDays === 0 || Math.ceil(totalMinutes / workingDays) > MAX_DAY_MINUTES) return toggled;
    return spreadWeeklyMinutes(toggled, totalMinutes);
  }

  days.addEventListener('input', (event) => {
    if (event.target.classList.contains('working-hours-day-input')) showWeeklyTotal();
  });

  days.addEventListener('change', (event) => {
    const input = event.target.closest('.working-hours-day-input');
    if (!input) return;
    const index = Number(input.dataset.day);
    const minutes = typedMinutes(index);
    if (minutes === null) {
      showError(DAY_HOURS_MESSAGE, input);
      return;
    }
    // 0 turns the day off, keeping its hours.
    const day = minutes === 0 ? { ...current.days[index], enabled: false } : { enabled: true, minutes };
    apply({ ...current, days: current.days.map((d, i) => (i === index ? day : d)) });
  });

  weekly.addEventListener('change', () => {
    const minutes = parseHoursInput(weekly.value);
    const workingDays = current.days.filter(isWorkingDay).length || 5;
    if (minutes === null || minutes <= 0 || minutes > workingDays * MAX_DAY_MINUTES) {
      showError(WEEKLY_HOURS_MESSAGE, weekly);
      return;
    }
    // Days off that will come back with hours remember the new share, so turning one on again
    // spreads this total over it too (the schedule is even now).
    const spread = spreadWeeklyMinutes(current, minutes);
    const share = Math.min(...spread.days.filter(isWorkingDay).map((d) => d.minutes));
    apply({ ...spread, days: spread.days.map((d) => (!d.enabled && d.minutes > 0 ? { ...d, minutes: share } : d)) });
  });
  // Left without a change: back to the days' sum.
  weekly.addEventListener('blur', () => {
    if (!weekly.classList.contains('is-invalid')) showWeeklyTotal();
  });

  // The two fields are one threshold. Typing in one updates only the other (never itself, so
  // nothing typed is lost, and nothing loops); leaving it saves the percentage.
  threshold.addEventListener('input', () => {
    const percent = parsePercent(threshold.value);
    if (percent !== null) showTimeFor(percent);
    showOvertimePreview();
  });

  /** The percentage for the time typed, on the reference day, when both are valid; else null. */
  function percentForTypedTime() {
    const reference = referenceDay();
    const minutes = typedTime();
    if (!reference || minutes === null) return null;
    const percent = percentForMinutes(minutes, reference.minutes);
    return isOvertimePercent(percent) ? percent : null;
  }

  for (const field of [overtimeHours, overtimeMinutes]) {
    field.addEventListener('input', () => {
      const percent = percentForTypedTime();
      if (percent !== null) threshold.value = formatPercent(percent);
      showOvertimePreview();
    });
    field.addEventListener('change', () => {
      const percent = percentForTypedTime();
      if (percent === null) {
        showError(OVERTIME_TIME_MESSAGE, [overtimeHours, overtimeMinutes]);
        return;
      }
      apply({ ...current, overtimePercent: percent });
    });
  }

  threshold.addEventListener('change', () => {
    const percent = parsePercent(threshold.value);
    if (percent === null) {
      showError(THRESHOLD_MESSAGE, threshold);
      return;
    }
    apply({ ...current, overtimePercent: percent });
  });

  holidays.addEventListener('change', () => apply({ ...current, holidayDaysOff: holidays.value }));

  legend.addEventListener('change', (event) => {
    const input = event.target.closest('.status-color-input');
    if (input) apply({ ...current, colors: { ...current.colors, [input.dataset.status]: input.value } });
  });
  // The three status colors only: the schedule, threshold, and the rest stay as they are.
  colorsReset.addEventListener('click', () => apply({ ...current, colors: { ...DEFAULT_STATUS_COLORS } }));

  // On or off, keeping the schedule as saved (anything typed that wasn't valid is dropped).
  enabled.addEventListener('change', () => apply({ ...current, enabled: enabled.checked }));

  render();

  return {
    /**
     * Shows saved values, discarding anything not valid that was typed.
     * @param {ReturnType<typeof normalizeWorkingHours>} hours
     */
    fill(hours) {
      current = normalizeWorkingHours(hours);
      showError('');
      render();
    },

    /**
     * Shows the weekdays from the first day of the week (Calendar Preferences): Monday to Sunday, or
     * Sunday to Saturday. Only their order changes, with the reference day and the overtime
     * preview's order; the schedule and anything typed are kept.
     * @param {'monday' | 'sunday'} firstDayOfWeek
     */
    setFirstDayOfWeek(firstDayOfWeek) {
      const next = weekdayOrder(firstDayOfWeek);
      if (next.join() === order.join()) return;
      order = next;
      days.replaceChildren(...order.map((index) => dayColumns[index]));
      showTimeFor(shownPercent());
      showOvertimePreview();
    },

    /**
     * Follows the Public Holidays settings: the choice shows while they're on, and lists the
     * selected countries.
     * @param {{ enabled: boolean, countryCodes: string[], countryName?: (code: string) => string }} context
     */
    setPublicHolidays({ enabled, countryCodes, countryName = holidayContext.countryName }) {
      holidayContext = { enabled: Boolean(enabled), countryCodes: [...countryCodes], countryName };
      renderHolidays();
    },

    /** The schedule shown. */
    get value() {
      return current;
    }
  };
}

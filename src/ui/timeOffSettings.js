/**
 * The Time Off section of the Settings form: the periods the user won't be working
 * (src/worklog/timeOff.js), each with Edit and Delete buttons, and Add time off, which opens a form
 * below the list (Edit opens the same form, filled in): first and last day, reason, which
 * connection it's for (every connection, or one of the saved ones), and an optional description.
 *
 * Changes are saved as they're made, through `onSave` and `onRemove`, not with Save Settings. The
 * form is inside the Settings form, so Enter in it saves the period, never the Jira connection.
 *
 * Each period says how long it is in calendar days and in working days ("8 calendar days · 5 working
 * days"): its connection's working days (every connection's: the connection in use's) less the
 * public holidays that count, as `workingDays` gives them; calendar days alone until it can.
 *
 * The section's header summary (shown while it's collapsed) says how many periods there are: "1
 * period", "3 periods", or "None".
 */

import { h, svg } from './dom.js';
import {
  TIME_OFF_ALL_CONNECTIONS, TIME_OFF_REASONS, MAX_DESCRIPTION_LENGTH, periodDays, reasonLabel, validateTimeOff
} from '../worklog/timeOff.js';

export const SAVE_FAILED_MESSAGE = "Couldn't save the time off. Try again.";
export const REMOVE_FAILED_MESSAGE = "Couldn't delete the time off. Try again.";

const ICON_STROKE = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' };
// The dates are formatted in UTC from their own numbers (utcDate()), so the time zone never changes
// the day shown.
const DAY_FORMAT = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const DAY_WITH_YEAR_FORMAT = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** A date key's day, as a timestamp at its midnight UTC. */
const utcDate = (dateKey) => {
  const [year, month, day] = dateKey.split('-').map(Number);
  return Date.UTC(year, month - 1, day);
};

/**
 * A period's dates: "Mon, Dec 22, 2026", or "Mon, Dec 22 – Fri, Dec 26, 2026" (the first day's
 * year only when it's not the last day's).
 * @param {{ startDate: string, endDate: string }} period
 */
export function formatPeriodDates({ startDate, endDate }) {
  const end = DAY_WITH_YEAR_FORMAT.format(utcDate(endDate));
  if (startDate === endDate) return end;
  const sameYear = startDate.slice(0, 4) === endDate.slice(0, 4);
  return `${(sameYear ? DAY_FORMAT : DAY_WITH_YEAR_FORMAT).format(utcDate(startDate))} – ${end}`;
}

const plural = (count, one, many) => (count === 1 ? `1 ${one}` : `${count} ${many}`);

/**
 * @param {object} elements
 * @param {HTMLElement} elements.list - The periods (`ul`)
 * @param {HTMLButtonElement} elements.addButton - Add time off
 * @param {HTMLElement} elements.form - Where the form opens (a `div`)
 * @param {HTMLElement} elements.status - A failed save or delete (role="status")
 * @param {HTMLElement} [elements.summary] - The section header's summary
 * @param {object} handlers
 * @param {(period: object) => Promise<void>} handlers.onSave - Saves a new or changed period; rejects when it couldn't
 * @param {(id: string) => Promise<void>} handlers.onRemove - Deletes a period; rejects when it couldn't
 * @param {() => string} handlers.newId - An ID for a new period
 * @param {(period: object) => number | null} [handlers.workingDays] - How many of a period's days are
 *   working days for its connection; null while that isn't known yet
 */
export function createTimeOffSettings({ list, addButton, form, status, summary }, { onSave, onRemove, newId, workingDays = () => null }) {
  let periods = [];
  // The saved connections the form offers, as { site, name }.
  let connections = [];
  // The period the form edits: its ID, 'new' while adding one, or null while the form is closed.
  let editing = null;
  let fields = null;

  function showStatus(message) {
    status.textContent = message;
    status.classList.toggle('hidden', !message);
  }

  /** "acme.atlassian.net · Cloud", or the site's host for a connection that's no longer saved. */
  function scopeLabel(scope) {
    if (scope === TIME_OFF_ALL_CONNECTIONS) return 'All connections';
    const connection = connections.find((item) => item.site === scope);
    if (connection) return connection.name;
    return `${scope.slice(scope.indexOf('|') + 1).replace(/^https?:\/\//, '')} (removed connection)`;
  }

  function renderList() {
    list.replaceChildren(...periods.map((period) => {
      const dates = formatPeriodDates(period);
      const working = workingDays(period);
      const days = [
        plural(periodDays(period).length, 'calendar day', 'calendar days'),
        working !== null && plural(working, 'working day', 'working days')
      ].filter(Boolean).join(' · ');
      return h('li', { class: `time-off-item ${period.id === editing ? 'is-editing' : ''}`, 'data-period-id': period.id },
        h('div', { class: 'time-off-item-text' },
          h('span', { class: 'time-off-item-dates' }, dates),
          h('span', { class: 'time-off-item-meta' }, [reasonLabel(period.reason), days, scopeLabel(period.scope)].join(' · ')),
          period.description && h('span', { class: 'time-off-item-description' }, period.description)),
        h('div', { class: 'time-off-item-actions' },
          h('button', { type: 'button', class: 'time-off-action-btn', 'data-action': 'edit-time-off', title: 'Edit', 'aria-label': `Edit time off: ${dates}` },
            svg('svg', ICON_STROKE,
              svg('path', { d: 'M12 20h9' }),
              svg('path', { d: 'M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z' }))),
          h('button', { type: 'button', class: 'time-off-action-btn time-off-delete-btn', 'data-action': 'delete-time-off', title: 'Delete', 'aria-label': `Delete time off: ${dates}` },
            svg('svg', ICON_STROKE,
              svg('polyline', { points: '3 6 5 6 21 6' }),
              svg('path', { d: 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' }),
              svg('path', { d: 'M10 11v6' }),
              svg('path', { d: 'M14 11v6' })))));
    }));
    list.classList.toggle('hidden', periods.length === 0);
    if (summary) summary.textContent = periods.length ? plural(periods.length, 'period', 'periods') : 'None';
  }

  function scopeOptions(selected) {
    const options = [{ value: TIME_OFF_ALL_CONNECTIONS, label: 'All connections' },
      ...connections.map((connection) => ({ value: connection.site, label: connection.name }))];
    // A period for a connection that's no longer saved keeps its scope until it's changed.
    if (!options.some((option) => option.value === selected)) options.push({ value: selected, label: scopeLabel(selected) });
    return options.map((option) => h('option', { value: option.value, selected: option.value === selected }, option.label));
  }

  function openForm(period) {
    editing = period ? period.id : 'new';
    const values = period ?? { startDate: '', endDate: '', reason: TIME_OFF_REASONS[0].id, description: '', scope: TIME_OFF_ALL_CONNECTIONS };
    const field = (id, label, control, error) => h('div', { class: 'form-group time-off-field' },
      h('label', { for: id }, label), control, error && h('div', { id: `${id}Error`, class: 'field-error', role: 'alert' }));
    fields = {
      startDate: h('input', { type: 'date', id: 'timeOffStart', value: values.startDate, required: true, 'aria-describedby': 'timeOffStartError' }),
      endDate: h('input', { type: 'date', id: 'timeOffEnd', value: values.endDate, required: true, 'aria-describedby': 'timeOffEndError' }),
      reason: h('select', { id: 'timeOffReason' },
        ...TIME_OFF_REASONS.map((reason) => h('option', { value: reason.id, selected: reason.id === values.reason }, reason.label))),
      scope: h('select', { id: 'timeOffScope' }, ...scopeOptions(values.scope)),
      description: h('input', { type: 'text', id: 'timeOffDescription', value: values.description, maxlength: String(MAX_DESCRIPTION_LENGTH), placeholder: 'Optional', autocomplete: 'off' })
    };
    fields.reason.value = values.reason;
    fields.scope.value = values.scope;
    // A first day picked after the last moves the last day with it.
    fields.startDate.addEventListener('change', () => {
      if (fields.startDate.value && (!fields.endDate.value || fields.endDate.value < fields.startDate.value)) fields.endDate.value = fields.startDate.value;
    });
    form.replaceChildren(
      h('div', { class: 'time-off-form-title' }, period ? 'Edit time off' : 'New time off'),
      h('div', { class: 'time-off-dates' },
        field('timeOffStart', 'First day', fields.startDate, true),
        field('timeOffEnd', 'Last day', fields.endDate, true)),
      field('timeOffReason', 'Reason', fields.reason),
      field('timeOffScope', 'Applies to', fields.scope),
      field('timeOffDescription', 'Description', fields.description),
      h('div', { class: 'time-off-form-actions' },
        h('button', { type: 'button', class: 'btn btn-secondary btn-sm', 'data-action': 'cancel-time-off' }, 'Cancel'),
        h('button', { type: 'button', class: 'btn btn-primary btn-sm', 'data-action': 'save-time-off' }, period ? 'Save changes' : 'Add time off')));
    form.classList.remove('hidden');
    addButton.classList.add('hidden');
    showStatus('');
    renderList();
    fields.startDate.focus();
  }

  function closeForm({ focusAdd = false } = {}) {
    editing = null;
    fields = null;
    form.replaceChildren();
    form.classList.add('hidden');
    addButton.classList.remove('hidden');
    renderList();
    if (focusAdd) addButton.focus();
  }

  function showErrors(errors) {
    for (const key of ['startDate', 'endDate']) {
      const input = fields[key];
      const message = errors[key] ?? '';
      input.classList.toggle('is-invalid', Boolean(message));
      if (message) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
      const error = form.querySelector(`#${input.id}Error`);
      error.textContent = message;
      error.classList.toggle('visible', Boolean(message));
    }
  }

  async function save() {
    const period = {
      id: editing,
      startDate: fields.startDate.value,
      endDate: fields.endDate.value,
      reason: fields.reason.value,
      description: fields.description.value.trim(),
      scope: fields.scope.value
    };
    const errors = validateTimeOff(period);
    showErrors(errors);
    if (errors.startDate || errors.endDate) {
      fields[errors.startDate ? 'startDate' : 'endDate'].focus();
      return;
    }
    if (period.id === 'new') period.id = newId();
    try {
      await onSave(period);
    } catch (err) {
      console.warn('Could not save the time off:', err);
      showStatus(SAVE_FAILED_MESSAGE);
      return;
    }
    closeForm({ focusAdd: true });
  }

  async function remove(id) {
    try {
      await onRemove(id);
    } catch (err) {
      console.warn('Could not delete the time off:', err);
      showStatus(REMOVE_FAILED_MESSAGE);
      return;
    }
    showStatus('');
    if (editing === id) closeForm();
    addButton.focus();
  }

  addButton.addEventListener('click', () => openForm(null));
  list.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action]');
    const id = button?.closest('[data-period-id]')?.dataset.periodId;
    if (!id) return;
    if (button.dataset.action === 'edit-time-off') {
      const period = periods.find((item) => item.id === id);
      if (period) openForm(period);
    } else if (button.dataset.action === 'delete-time-off') {
      remove(id);
    }
  });
  form.addEventListener('click', (event) => {
    const action = event.target.closest('button[data-action]')?.dataset.action;
    if (action === 'save-time-off') save();
    else if (action === 'cancel-time-off') closeForm({ focusAdd: true });
  });
  // Enter saves the period (the Settings form around it would otherwise save the Jira
  // connection); Escape cancels it, leaving the drawer open.
  form.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target.matches('input')) {
      event.preventDefault();
      save();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeForm({ focusAdd: true });
    }
  });

  return {
    /**
     * Shows the saved periods (every connection's). An open form stays as it is, unless the
     * period it edits is gone.
     * @param {Array<object>} next - From normalizeTimeOff()
     */
    fill(next) {
      periods = next ?? [];
      if (editing && editing !== 'new' && !periods.some((period) => period.id === editing)) closeForm();
      else renderList();
    },
    /** Counts the periods' working days again: their connection's schedule or holidays changed. */
    refresh() {
      renderList();
    },
    /**
     * The saved connections, for Applies to and the list's scope names.
     * @param {Array<{ site: string, name: string }>} next
     */
    setConnections(next) {
      connections = next ?? [];
      renderList();
      if (fields) {
        const selected = fields.scope.value;
        fields.scope.replaceChildren(...scopeOptions(selected));
        fields.scope.value = selected;
      }
    }
  };
}

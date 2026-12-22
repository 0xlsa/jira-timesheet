/**
 * The time off panel: records a time off entry from the calendar (Time Off, beside Sync in the
 * calendar navigation), or edits or deletes one (its row in the day's list). It opens in the
 * worklog panel's place, with the same layout and actions: first and last day, reason, which
 * connection it's for (every connection, or one of the saved ones), and an optional description;
 * then Cancel and Save, and Delete for an entry already recorded, which asks first. Closing with
 * unsaved changes asks to discard them, as the worklog panel does.
 *
 * An entry is a full-day absence (src/worklog/timeOff.js). It's kept in this browser, never sent to
 * Jira; saving and deleting are the caller's (`onSave`, `onDelete`).
 *
 * openTimeOffEditor() returns the same handle as openWorklogEditor() (worklogId, mode, isDirty,
 * requestClose(), focus(), and the no-ops a worklog panel has), so the page treats it as the panel
 * that's open, whichever it is.
 */

import { h, svg } from './dom.js';
import { showPanel, hidePanel } from './panel.js';
import {
  TIME_OFF_ALL_CONNECTIONS, TIME_OFF_REASONS, MAX_DESCRIPTION_LENGTH, MAX_PERIOD_DAYS, periodDays, validateTimeOff, isDateKey
} from '../worklog/timeOff.js';

export const SAVE_FAILED_MESSAGE = "Couldn't save the time off. Try again.";
export const DELETE_FAILED_MESSAGE = "Couldn't delete the time off. Try again.";

const FIELDS = ['startDate', 'endDate', 'reason', 'scope', 'description'];
const plural = (count, one, many) => (count === 1 ? `1 ${one}` : `${count} ${many}`);

/**
 * A scope's name: "All connections", a saved connection's name, or the host of one that's no
 * longer saved.
 * @param {string} scope
 * @param {Array<{ site: string, name: string }>} connections
 */
export function scopeName(scope, connections) {
  if (scope === TIME_OFF_ALL_CONNECTIONS) return 'All connections';
  const connection = connections.find((item) => item.site === scope);
  if (connection) return connection.name;
  return `${scope.slice(scope.indexOf('|') + 1).replace(/^https?:\/\//, '')} (removed connection)`;
}

/**
 * The panel's contents.
 * @param {object} values - The form's starting values: { startDate, endDate, reason, scope, description }
 * @param {object} options
 * @param {boolean} options.isNew - Recording an entry (no Delete), rather than editing one
 * @param {Array<{ site: string, name: string }>} options.connections - The saved connections, for Applies to
 * @returns {HTMLElement}
 */
export function renderTimeOffEditor(values, { isNew, connections }) {
  const icon = (attributes, ...shapes) => svg('svg', {
    ...attributes, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'aria-hidden': 'true'
  }, ...shapes);
  const scopes = [{ value: TIME_OFF_ALL_CONNECTIONS, label: 'All connections' },
    ...connections.map((connection) => ({ value: connection.site, label: connection.name }))];
  // An entry for a connection that's no longer saved keeps its scope until it's changed.
  if (!scopes.some((option) => option.value === values.scope)) scopes.push({ value: values.scope, label: scopeName(values.scope, connections) });
  const saveLabel = isNew ? 'Record time off' : 'Save changes';

  return h('form', { class: 'editor-form time-off-editor', novalidate: true },
    h('div', { class: 'editor-header' },
      h('h2', { class: 'editor-title', id: 'timeOffEditorTitle' }, isNew ? 'Record time off' : 'Edit time off'),
      h('button', { type: 'button', class: 'editor-icon-btn', 'data-action': 'close', 'aria-label': 'Close editor', title: 'Close' },
        icon({ class: 'icon' },
          svg('line', { x1: '18', y1: '6', x2: '6', y2: '18' }),
          svg('line', { x1: '6', y1: '6', x2: '18', y2: '18' })))),

    h('div', { class: 'editor-body' },
      h('div', { class: 'editor-note' },
        icon({ class: 'editor-note-icon' },
          svg('circle', { cx: '12', cy: '12', r: '10' }),
          svg('line', { x1: '12', y1: '16', x2: '12', y2: '12' }),
          svg('line', { x1: '12', y1: '8', x2: '12.01', y2: '8' })),
        h('span', {}, 'Full days away from work. Their working days have no target; worklogs on them stay as they are. Kept in this browser, never sent to Jira.')),

      h('fieldset', { class: 'editor-fields' },
        h('div', { class: 'time-off-editor-dates' },
          h('div', { class: 'form-group' },
            h('label', { for: 'timeOffStart', class: 'form-label' }, 'First day'),
            h('input', { type: 'date', id: 'timeOffStart', name: 'startDate', value: values.startDate, required: true, 'aria-describedby': 'timeOffStartError' }),
            h('div', { id: 'timeOffStartError', class: 'field-error', 'data-error-for': 'startDate' })),
          h('div', { class: 'form-group' },
            h('label', { for: 'timeOffEnd', class: 'form-label' }, 'Last day'),
            h('input', { type: 'date', id: 'timeOffEnd', name: 'endDate', value: values.endDate, required: true, 'aria-describedby': 'timeOffEndError' }),
            h('div', { id: 'timeOffEndError', class: 'field-error', 'data-error-for': 'endDate' }))),
        // How long it is: "3 calendar days · 2 working days" (filled by the panel).
        h('div', { class: 'field-hint time-off-editor-days', 'data-days': true, 'aria-live': 'polite' }),

        h('div', { class: 'form-group' },
          h('label', { for: 'timeOffReason', class: 'form-label' }, 'Reason'),
          h('select', { id: 'timeOffReason', name: 'reason' },
            TIME_OFF_REASONS.map((reason) => h('option', { value: reason.id, selected: reason.id === values.reason }, reason.label)))),

        h('div', { class: 'form-group' },
          h('label', { for: 'timeOffScope', class: 'form-label' }, 'Applies to'),
          h('select', { id: 'timeOffScope', name: 'scope' },
            scopes.map((option) => h('option', { value: option.value, selected: option.value === values.scope }, option.label)))),

        h('div', { class: 'form-group' },
          h('label', { for: 'timeOffDescription', class: 'form-label' }, 'Description'),
          h('input', {
            type: 'text', id: 'timeOffDescription', name: 'description', value: values.description,
            maxlength: String(MAX_DESCRIPTION_LENGTH), placeholder: 'Optional', autocomplete: 'off'
          })))),

    h('div', { class: 'editor-footer' },
      h('div', { class: 'panel-alert alert-danger editor-submit-error hidden', role: 'alert' },
        h('div', { class: 'alert-content' }, h('p', { 'data-submit-error': true }))),

      h('div', { class: 'editor-actions', 'data-actions': 'main' },
        !isNew && h('button', { type: 'button', class: 'btn btn-danger-outline btn-sm', 'data-action': 'delete' }, 'Delete time off'),
        h('span', { class: 'editor-actions-spacer' }),
        h('button', { type: 'button', class: 'btn btn-secondary btn-sm', 'data-action': 'cancel' }, 'Cancel'),
        h('button', { type: 'submit', class: 'btn btn-primary btn-sm', 'data-action': 'save' },
          h('span', { class: 'btn-spinner hidden', 'data-spinner': 'saving' }),
          h('span', { 'data-save-label': true }, saveLabel))),

      h('div', { class: 'editor-confirm hidden', 'data-confirm': 'discard', role: 'alertdialog', 'aria-labelledby': 'timeOffEditorDiscardText' },
        h('p', { id: 'timeOffEditorDiscardText' }, 'You have unsaved changes. Discard them?'),
        h('div', { class: 'editor-actions' },
          h('span', { class: 'editor-actions-spacer' }),
          h('button', { type: 'button', class: 'btn btn-secondary btn-sm', 'data-action': 'keep-editing' }, 'Keep editing'),
          h('button', { type: 'button', class: 'btn btn-danger-outline btn-sm', 'data-action': 'discard' }, 'Discard changes'))),

      !isNew && h('div', { class: 'editor-confirm hidden', 'data-confirm': 'delete', role: 'alertdialog', 'aria-labelledby': 'timeOffEditorDeleteText' },
        h('p', { id: 'timeOffEditorDeleteText' }, 'Delete this time off? Its working days get their targets back. Worklogs stay as they are.'),
        h('div', { class: 'editor-actions' },
          h('span', { class: 'editor-actions-spacer' }),
          h('button', { type: 'button', class: 'btn btn-secondary btn-sm', 'data-action': 'keep-entry' }, 'Keep time off'),
          h('button', { type: 'button', class: 'btn btn-danger btn-sm', 'data-action': 'confirm-delete' },
            h('span', { class: 'btn-spinner hidden', 'data-spinner': 'deleting' }),
            h('span', {}, 'Delete time off')))))
  );
}

/**
 * Opens the panel inside `root` (the worklog panel's element), to record time off or edit an entry.
 *
 * @param {HTMLElement} root
 * @param {object} options
 * @param {object | null} options.entry - The entry to edit; null to record one
 * @param {string} [options.dateKey] - Recording: its first and last day to start with (the selected day)
 * @param {string} [options.scope] - Recording: which connections it's for to start with (every connection by default)
 * @param {Array<{ site: string, name: string }>} [options.connections] - The saved connections, for Applies to
 * @param {(entry: object) => Promise<void>} options.onSave - Saves the entry (a new one with its new ID);
 *   rejects when it couldn't
 * @param {() => Promise<void>} [options.onDelete] - Deletes the entry being edited; rejects when it couldn't
 * @param {(reason: 'saved' | 'deleted' | 'closed') => void} options.onClose - Called once the panel closes
 * @param {() => string} options.newId - An ID for a new entry
 * @param {(entry: { startDate: string, endDate: string, scope: string }) => number | null} [options.workingDays] -
 *   How many of its days are working days, for the connection in use; null when that isn't known
 */
export function openTimeOffEditor(root, { entry, dateKey = '', scope = TIME_OFF_ALL_CONNECTIONS, connections = [], onSave, onDelete, onClose, newId, workingDays = () => null }) {
  const isNew = !entry;
  const initial = isNew
    ? { startDate: dateKey, endDate: dateKey, reason: TIME_OFF_REASONS[0].id, scope, description: '' }
    : { startDate: entry.startDate, endDate: entry.endDate, reason: entry.reason, scope: entry.scope, description: entry.description };

  showPanel(root, renderTimeOffEditor(initial, { isNew, connections }));
  root.setAttribute('aria-labelledby', 'timeOffEditorTitle');

  const form = root.querySelector('.editor-form');
  const fieldset = root.querySelector('.editor-fields');
  const inputs = Object.fromEntries(FIELDS.map((name) => [name, form.querySelector(`[name="${name}"]`)]));
  // A select shows its value as set (fakeDom, used in the tests, has no selected option).
  inputs.reason.value = initial.reason;
  inputs.scope.value = initial.scope;
  const button = (action) => root.querySelector(`[data-action="${action}"]`);
  const state = { busy: null, confirm: null, errors: {}, submitError: '' };
  let isOpen = true;

  const values = () => ({
    startDate: inputs.startDate.value,
    endDate: inputs.endDate.value,
    reason: inputs.reason.value,
    scope: inputs.scope.value,
    description: inputs.description.value.trim()
  });
  const isDirty = () => {
    const current = values();
    return FIELDS.some((name) => current[name] !== (name === 'description' ? initial.description.trim() : initial[name]));
  };

  /** "3 calendar days · 2 working days", or one of them; nothing while the dates aren't valid. */
  function daysText() {
    const current = values();
    if (Object.keys(validateTimeOff(current)).length) return '';
    const days = periodDays(current).length;
    if (days > MAX_PERIOD_DAYS) return '';
    const working = workingDays(current);
    return [plural(days, 'calendar day', 'calendar days'), working !== null && plural(working, 'working day', 'working days')].filter(Boolean).join(' \u00b7 ');
  }

  function sync() {
    for (const el of root.querySelectorAll('[data-error-for]')) {
      const message = state.errors[el.dataset.errorFor] || '';
      el.textContent = message;
      el.classList.toggle('visible', Boolean(message));
    }
    for (const name of ['startDate', 'endDate']) {
      const invalid = Boolean(state.errors[name]);
      inputs[name].classList.toggle('is-invalid', invalid);
      inputs[name].setAttribute('aria-invalid', invalid ? 'true' : 'false');
    }
    root.querySelector('[data-days]').textContent = daysText();
    root.querySelector('[data-submit-error]').textContent = state.submitError;
    root.querySelector('.editor-submit-error').classList.toggle('hidden', !state.submitError);

    fieldset.disabled = Boolean(state.busy);
    button('close').disabled = Boolean(state.busy);
    button('cancel').disabled = Boolean(state.busy);
    // A new entry can always be submitted (validation explains what's missing); edits need a change.
    button('save').disabled = Boolean(state.busy) || (!isNew && !isDirty());
    for (const action of ['delete', 'keep-entry', 'confirm-delete']) {
      if (button(action)) button(action).disabled = Boolean(state.busy);
    }
    root.querySelector('[data-spinner="saving"]').classList.toggle('hidden', state.busy !== 'saving');
    root.querySelector('[data-spinner="deleting"]')?.classList.toggle('hidden', state.busy !== 'deleting');
    root.querySelector('[data-save-label]').textContent = state.busy === 'saving' ? 'Saving…' : isNew ? 'Record time off' : 'Save changes';
    root.setAttribute('aria-busy', state.busy ? 'true' : 'false');
    root.querySelector('[data-actions="main"]').classList.toggle('hidden', Boolean(state.confirm));
    for (const el of root.querySelectorAll('[data-confirm]')) el.classList.toggle('hidden', el.dataset.confirm !== state.confirm);
  }

  function close(reason) {
    if (!isOpen) return;
    isOpen = false;
    hidePanel(root);
    root.removeAttribute('aria-busy');
    onClose(reason);
  }

  function attemptClose() {
    if (state.busy) return false;
    if (!isDirty()) {
      close('closed');
      return true;
    }
    state.confirm = 'discard';
    sync();
    button('keep-editing').focus();
    return false;
  }

  async function save() {
    if (!isOpen || state.busy) return;
    const current = values();
    state.errors = validateTimeOff(current);
    state.submitError = '';
    if (Object.keys(state.errors).length) {
      sync();
      inputs[state.errors.startDate ? 'startDate' : 'endDate'].focus();
      return;
    }
    if (!isNew && !isDirty()) {
      close('closed');
      return;
    }
    state.busy = 'saving';
    sync();
    try {
      await onSave({ id: isNew ? newId() : entry.id, ...current });
    } catch (err) {
      console.warn('Could not save the time off:', err);
      state.busy = null;
      state.submitError = SAVE_FAILED_MESSAGE;
      if (isOpen) {
        sync();
        button('save').focus();
      }
      return;
    }
    state.busy = null;
    close('saved');
  }

  async function confirmDelete() {
    if (!isOpen || state.busy || !onDelete) return;
    state.busy = 'deleting';
    state.submitError = '';
    sync();
    try {
      await onDelete();
    } catch (err) {
      console.warn('Could not delete the time off:', err);
      state.busy = null;
      state.confirm = null;
      state.submitError = DELETE_FAILED_MESSAGE;
      if (isOpen) {
        sync();
        button('delete').focus();
      }
      return;
    }
    state.busy = null;
    close('deleted');
  }

  // Listeners go on the form, which is replaced on every open, so a closed panel can never react
  // to events in the next one.
  for (const name of FIELDS) {
    inputs[name].addEventListener(name === 'reason' || name === 'scope' ? 'change' : 'input', () => {
      // A first day picked after the last moves the last day with it.
      if (name === 'startDate' && isDateKey(inputs.startDate.value) && !(inputs.endDate.value >= inputs.startDate.value)) {
        inputs.endDate.value = inputs.startDate.value;
      }
      if (name === 'startDate' || name === 'endDate') {
        // A fixed date clears its error, as the worklog panel does.
        const errors = validateTimeOff(values());
        for (const key of Object.keys(state.errors)) if (!errors[key]) delete state.errors[key];
      }
      sync();
    });
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    save();
  });

  form.addEventListener('click', (event) => {
    const action = event.target.closest('[data-action]')?.dataset.action;
    if (!isOpen || !action || action === 'save') return;
    if (action === 'close' || action === 'cancel') {
      attemptClose();
    } else if (action === 'keep-editing' || action === 'keep-entry') {
      state.confirm = null;
      sync();
      button(action === 'keep-entry' ? 'delete' : 'cancel').focus();
    } else if (action === 'discard') {
      close('closed');
    } else if (action === 'delete') {
      state.confirm = 'delete';
      state.submitError = '';
      sync();
      button('keep-entry').focus();
    } else if (action === 'confirm-delete') {
      confirmDelete();
    }
  });

  form.addEventListener('keydown', (event) => {
    if (!isOpen || event.key !== 'Escape') return;
    event.preventDefault();
    if (state.confirm) {
      if (state.busy) return;
      state.confirm = null;
      sync();
      button('cancel').focus();
    } else {
      attemptClose();
    }
  });

  sync();
  inputs.startDate.focus();

  return {
    // The page's handle for the panel on the right: never a worklog's.
    worklogId: null,
    timeOffId: isNew ? null : entry.id,
    mode: 'time-off',
    get isDirty() {
      return isOpen && isDirty();
    },
    requestClose: () => !isOpen || attemptClose(),
    focus: () => inputs.startDate.focus(),
    /** Counts the working days again: the connection's schedule or public holidays changed. */
    refresh() {
      if (isOpen) sync();
    },
    // What a worklog panel has, and this one doesn't need.
    setDefaultDate() {},
    refreshTimer() {},
    setTimeFormat() {}
  };
}

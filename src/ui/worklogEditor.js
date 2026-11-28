/**
 * Worklog panel, used to edit an existing worklog ('edit' mode) or log new work ('create'
 * mode), either on a given issue or on one the user picks in the panel. 'pending' mode edits a
 * pending worklog (a stopped timer session) kept in this browser: like 'edit', only changed fields
 * are saved, but through the caller's onSave alone, with no Delete, and Save sends nothing to Jira.
 * Its footer's Submit to Jira (paper plane) hands the form's values, saved or not, to the caller's
 * onSubmit instead. Log work's footer has Save beside Log work, given onQueue: it checks the form as
 * Log work does, then keeps the work as a pending worklog in the Worklog Queue, sending nothing to
 * Jira.
 *
 * - createWorklogEditorSession(): editing state (form values, validation, unsaved-changes and
 *   delete confirmations, busy state). No DOM; saving and deleting are injected callbacks.
 * - renderWorklogEditor(): the panel contents, built as DOM nodes.
 * - openWorklogEditor(): mounts the panel and keeps the DOM in sync with the session.
 */

import { h, svg } from './dom.js';
import { renderIssueStatusBadge, renderTimerIcon } from './weekView.js';
import { renderIssuePicker, attachIssuePicker } from './issuePicker.js';
import { renderSubmitIcon } from './pendingWorklogs.js';
import { showPanel, hidePanel } from './panel.js';
import {
  MAX_DURATION_HOURS,
  toEditForm,
  validateEditForm,
  isEditFormDirty,
  buildWorklogChanges,
  buildNewWorklog,
  validateTimerForm,
  buildTimerStart,
  isRichComment
} from '../worklog/worklogEdit.js';
import { formatTimeValue, normalizeTimeFormat, parseClockTime } from '../worklog/worklogUtils.js';

// Keys the panel handles itself (Escape below, Enter as the form's submit), for the
// keyboard shortcuts drawer (see src/ui/shortcuts.js).
export const WORKLOG_FORM_SHORTCUTS = [
  { id: 'worklog-form.save', description: 'Save the worklog (from a field other than the description)', category: 'Worklog form', keys: [['Enter']] },
  { id: 'worklog-form.close', description: 'Close the panel, or dismiss a confirmation', category: 'Worklog form', keys: [['Esc']] }
];

// Quick durations offered when logging new work.
const DURATION_PRESETS = [
  { label: '15m', hours: '0', minutes: '15' },
  { label: '30m', hours: '0', minutes: '30' },
  { label: '1h', hours: '1', minutes: '0' }
];

/**
 * Returns true when logging new work needs the user to pick the issue (none was given).
 * @param {object | null | undefined} worklog
 * @param {'edit' | 'create'} mode
 * @returns {boolean}
 */
function needsIssuePick(worklog, mode) {
  return mode === 'create' && !worklog?.issueKey;
}

/**
 * Creates the editing state for one worklog, or for new work on an issue.
 *
 * @param {object | null} worklog - Edit: source worklog (raw `started` and `comment` as Jira returned them).
 *   Create: the issue (`issueId`, `issueKey`, `issueSummary`, `issueStatus`), or null to pick one in the panel.
 * @param {object} options
 * @param {(values: object, issue: object) => Promise<void>} options.onSave - Edit: saves changed fields.
 *   Create: logs the new worklog from buildNewWorklog() on `issue`. Rejects with a user-facing Error.
 * @param {() => Promise<void>} [options.onDelete] - Deletes the worklog (edit only); rejects with a user-facing Error
 * @param {(changes: object) => Promise<void>} [options.onSubmit] - Pending only: submits the worklog to Jira
 *   with `changes` (the form's changed fields, as onSave gets them; none when nothing changed). Rejects with
 *   a user-facing Error; one with `stored: true` means the changes are stored even so (the submission
 *   stored them before it failed), so the form has no unsaved changes left.
 * @param {(worklog: object, issue: object) => Promise<void>} [options.onQueue] - Create only: keeps the new
 *   worklog (from buildNewWorklog()) on `issue` as a pending worklog, sending nothing to Jira. Rejects with a
 *   user-facing Error.
 * @param {'edit' | 'create' | 'pending'} [options.mode='edit'] - 'pending' edits like 'edit', without deleting
 * @param {object} [options.initialForm] - Create: starting values from toNewWorklogForm()
 */
export function createWorklogEditorSession(worklog, { onSave, onDelete, onSubmit, onQueue, mode = 'edit', initialForm: newForm }) {
  const isCreate = mode === 'create';
  const canDelete = mode === 'edit';
  const canSubmit = mode === 'pending' && typeof onSubmit === 'function';
  const canQueue = isCreate && typeof onQueue === 'function';
  const pickIssue = needsIssuePick(worklog, mode);
  const initialForm = isCreate ? { ...newForm } : toEditForm(worklog);
  const state = {
    form: { ...initialForm },
    errors: {},
    // The issue to log work on; chosen in the panel when none was given
    issue: pickIssue ? null : worklog,
    // 'saving' | 'queueing' | 'deleting' | 'submitting' while a request is in flight
    busy: null,
    // 'discard' (unsaved changes on close) | 'delete' (confirm deletion)
    confirm: null,
    submitError: ''
  };

  return {
    worklog,
    mode,
    pickIssue,
    canSubmit,
    canQueue,
    initialForm,
    state,

    get isDirty() {
      return isEditFormDirty(initialForm, state.form) || (pickIssue && Boolean(state.issue));
    },

    /**
     * Log work without a given issue only: sets (or clears, with null) the issue to log work on.
     * @param {object | null} issue - `issueId`, `issueKey`, `issueSummary`, `issueStatus`
     */
    setIssue(issue) {
      if (!pickIssue || state.busy) return;
      state.issue = issue || null;
      delete state.errors.issue;
      if (state.confirm === 'discard') state.confirm = null;
    },

    /**
     * @param {'date' | 'time' | 'hours' | 'minutes' | 'comment'} field
     * @param {string} value
     */
    setField(field, value) {
      if (state.busy) return;
      state.form[field] = value;
      delete state.errors[field === 'hours' || field === 'minutes' ? 'duration' : field];
      if (state.confirm === 'discard') state.confirm = null;
    },

    /**
     * Returns true when the editor can close now. With unsaved changes it asks for
     * confirmation instead (state.confirm = 'discard') and returns false.
     * @returns {boolean}
     */
    requestClose() {
      if (state.busy) return false;
      if (!this.isDirty) return true;
      state.confirm = 'discard';
      return false;
    },

    /**
     * Log work only: moves the default date to `dateKey` (the day selected in the calendar).
     * It's a new default, not an edit, so it doesn't count as an unsaved change.
     * @param {string} dateKey - YYYY-MM-DD
     */
    setDefaultDate(dateKey) {
      if (!isCreate || state.busy) return;
      initialForm.date = dateKey;
      state.form.date = dateKey;
      delete state.errors.date;
    },

    /** Dismisses the discard or delete confirmation. */
    keepEditing() {
      if (!state.busy) state.confirm = null;
    },

    /**
     * Confirms closing with unsaved changes.
     * @returns {boolean} True when the editor should close
     */
    discardChanges() {
      return state.confirm === 'discard' && !state.busy;
    },

    /**
     * Validates, then saves the changed fields (edit) or logs the new worklog (create).
     * @returns {Promise<{ status: 'saved' | 'unchanged' | 'invalid' | 'error' | 'busy' }>}
     */
    async save() {
      if (state.busy) return { status: 'busy' };

      state.confirm = null;
      const { errors } = validateEditForm(state.form);
      if (pickIssue && !state.issue) errors.issue = 'Choose the issue to log work on.';
      state.errors = errors;
      if (Object.keys(errors).length > 0) return { status: 'invalid' };

      const values = isCreate ? buildNewWorklog(state.form) : buildWorklogChanges(initialForm, state.form);
      if (!isCreate && Object.keys(values).length === 0) return { status: 'unchanged' };

      state.busy = 'saving';
      state.submitError = '';
      try {
        await onSave(values, state.issue);
        return { status: 'saved' };
      } catch (err) {
        state.submitError = err?.message || (isCreate ? 'The work could not be logged.' : 'The worklog could not be saved.');
        return { status: 'error' };
      } finally {
        state.busy = null;
      }
    },

    /**
     * Log work only: validates the form as Log work does, then keeps the new worklog as a pending
     * worklog (onQueue), in this browser: nothing goes to Jira. A second call while one runs is
     * ignored ('busy'), so it's kept once.
     * @returns {Promise<{ status: 'queued' | 'invalid' | 'error' | 'busy' | 'ignored' }>}
     */
    async saveToQueue() {
      if (!canQueue) return { status: 'ignored' };
      if (state.busy) return { status: 'busy' };

      state.confirm = null;
      const { errors } = validateEditForm(state.form);
      if (pickIssue && !state.issue) errors.issue = 'Choose the issue to log work on.';
      state.errors = errors;
      if (Object.keys(errors).length > 0) return { status: 'invalid' };

      state.busy = 'queueing';
      state.submitError = '';
      try {
        await onQueue(buildNewWorklog(state.form), state.issue);
        return { status: 'queued' };
      } catch (err) {
        state.submitError = err?.message || 'The worklog could not be saved to the Worklog Queue.';
        return { status: 'error' };
      } finally {
        state.busy = null;
      }
    },

    /**
     * Pending only: validates the form as Save does, then submits the worklog to Jira with the
     * form's values, saved or not: only the changed fields go to onSubmit, so unchanged values
     * (such as a duration's exact seconds) stay as stored. Unlike Save, it runs without changes too.
     * A second call while one runs is ignored ('busy'), so the worklog is sent once.
     * @returns {Promise<{ status: 'submitted' | 'invalid' | 'error' | 'busy' | 'ignored' }>}
     */
    async submit() {
      if (!canSubmit) return { status: 'ignored' };
      if (state.busy) return { status: 'busy' };

      state.confirm = null;
      const { errors } = validateEditForm(state.form);
      state.errors = errors;
      if (Object.keys(errors).length > 0) return { status: 'invalid' };

      const changes = buildWorklogChanges(initialForm, state.form);
      state.busy = 'submitting';
      state.submitError = '';
      try {
        await onSubmit(changes);
        return { status: 'submitted' };
      } catch (err) {
        state.submitError = err?.message || 'The worklog could not be submitted to Jira.';
        // The values sent are stored now: the form, kept as it is, has nothing unsaved.
        if (err?.stored) Object.assign(initialForm, state.form);
        return { status: 'error' };
      } finally {
        state.busy = null;
      }
    },

    /**
     * Log work only: what the timer button starts the timer from. With the form as it opened,
     * nothing (the timer starts now, from zero, as anywhere else). Once anything is entered, the
     * form's values (see buildTimerStart()), after checking them as validateTimerForm() does: the
     * duration may be blank (the timer then counts from the start time), and the start can't be
     * later than now. Invalid values are shown as errors, and nothing starts.
     *
     * @param {number} [now=Date.now()] - Epoch milliseconds
     * @returns {{ status: 'ready', from?: { startedAt: number, elapsedMs?: number, comment: string } } | { status: 'invalid' | 'busy' }}
     */
    prepareTimerStart(now = Date.now()) {
      if (!isCreate || state.busy) return { status: 'busy' };
      if (!isEditFormDirty(initialForm, state.form)) return { status: 'ready' };
      const { errors } = validateTimerForm(state.form, now);
      state.errors = errors;
      if (Object.keys(errors).length > 0) return { status: 'invalid' };
      return { status: 'ready', from: buildTimerStart(state.form) };
    },

    /** Asks for confirmation before deleting (edit only). */
    requestDelete() {
      if (canDelete && !state.busy) state.confirm = 'delete';
    },

    /**
     * Deletes the worklog. Only runs after requestDelete().
     * @returns {Promise<{ status: 'deleted' | 'error' | 'ignored' }>}
     */
    async confirmDelete() {
      if (state.busy || state.confirm !== 'delete') return { status: 'ignored' };

      state.busy = 'deleting';
      state.submitError = '';
      try {
        await onDelete();
        return { status: 'deleted' };
      } catch (err) {
        state.submitError = err?.message || 'The worklog could not be deleted.';
        return { status: 'error' };
      } finally {
        state.busy = null;
        state.confirm = null;
      }
    }
  };
}

/**
 * Sets the Log work panel's timer button (in its footer) to the timer's state for the panel's
 * issue: Stop while the timer runs on the issue, otherwise Start. With no state (no issue chosen
 * yet, or the timer's state unknown), the button is hidden.
 *
 * @param {HTMLButtonElement} button
 * @param {{ running: boolean } | null} timerState
 * @param {boolean} [busy=false] - A start or stop is in progress (aria-disabled, so it keeps focus)
 */
function setEditorTimerButton(button, timerState, busy = false) {
  const running = Boolean(timerState?.running);
  button.classList.toggle('hidden', !timerState);
  button.classList.toggle('is-running', running);
  button.dataset.timerAction = running ? 'stop' : 'start';
  button.setAttribute('aria-label', running ? 'Stop timer' : 'Start timer');
  button.setAttribute('title', running ? 'Stop timer' : 'Start timer');
  if (busy) button.setAttribute('aria-disabled', 'true');
  else button.removeAttribute('aria-disabled');
  button.replaceChildren(renderTimerIcon(running));
}

/**
 * Builds the read-only issue summary: key (linked to Jira), status, and summary.
 * @param {{ issueKey: string, issueSummary?: string, issueStatus?: object }} issue
 * @param {string} baseUrl - Jira instance URL for the issue link
 * @returns {HTMLElement}
 */
export function renderEditorIssue(issue, baseUrl) {
  const issueUrl = baseUrl ? `${baseUrl.replace(/\/+$/, '')}/browse/${encodeURIComponent(issue.issueKey)}` : '#';
  return h('div', { class: 'editor-issue' },
    h('div', { class: 'editor-issue-row' },
      h('a', { href: issueUrl, target: '_blank', rel: 'noopener noreferrer', class: 'issue-key-badge', title: `Open ${issue.issueKey || ''} in Jira` },
        issue.issueKey || 'ISSUE'),
      renderIssueStatusBadge(issue.issueStatus)),
    h('p', { class: 'editor-issue-summary' }, issue.issueSummary || 'No summary available'));
}

/** An example start time for the empty field, in the time format. */
const timePlaceholder = (timeFormat) => (normalizeTimeFormat(timeFormat) === '12h' ? '9:30 AM' : '09:30');

/**
 * The start time field's value for the form, from what's in the field: "HH:MM", 24-hour, for a
 * time typed in either format ("13:45", "1:45 PM"; parseClockTime()), so it's validated, saved,
 * and sent to Jira as it always was. Anything else is kept as typed, and fails validation.
 * @param {string} text
 * @returns {string}
 */
export function timeFieldValue(text) {
  return parseClockTime(text) ?? text;
}

/**
 * Builds the panel for a worklog, or for logging new work on an issue.
 *
 * @param {object | null} worklog - Source worklog (edit), or the issue (create; null to pick it in the panel)
 * @param {object} form - Initial form values
 * @param {string} baseUrl - Jira instance URL for the issue link
 * @param {object} [options]
 * @param {'edit' | 'create' | 'pending'} [options.mode='edit']
 * @param {boolean} [options.canQueue] - Create only: a Save button beside Log work, keeping the work as a
 *   pending worklog
 * @param {{ running: boolean } | null} [options.timerState] - Create only: the timer's state for the
 *   issue, for the Start or Stop button in the footer (null hides it until there's an issue);
 *   undefined for no button. Editing a worklog never has one.
 * @param {'24h' | '12h'} [options.timeFormat='24h'] - How the start time is shown in its field
 *   ("09:30" or "9:30 AM"); its value is always "HH:MM", 24-hour (timeFieldValue())
 * @returns {HTMLFormElement}
 */
export function renderWorklogEditor(worklog, form, baseUrl, { mode = 'edit', canQueue = false, timerState, timeFormat } = {}) {
  const isCreate = mode === 'create';
  const isPending = mode === 'pending';
  const canDelete = mode === 'edit';
  const pickIssue = needsIssuePick(worklog, mode);
  const icon = (attributes, ...shapes) => svg('svg', {
    ...attributes, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'aria-hidden': 'true'
  }, ...shapes);
  const durationField = (id, name, label, value, max, unit) => h('span', { class: 'editor-duration-field' },
    h('label', { for: id, class: 'sr-only' }, label),
    h('input', {
      type: 'number', id, name, value, min: '0', max: String(max), step: '1', inputmode: 'numeric',
      'aria-describedby': 'worklogEditDurationError'
    }),
    h('span', { class: 'editor-duration-unit', 'aria-hidden': 'true' }, unit));

  return h('form', { class: 'editor-form', novalidate: true },
    h('div', { class: 'editor-header' },
      h('h2', { class: 'editor-title', id: 'worklogEditorTitle' }, isCreate ? 'Log work' : isPending ? 'Edit pending worklog' : 'Edit worklog'),
      h('button', { type: 'button', class: 'editor-icon-btn', 'data-action': 'close', 'aria-label': 'Close editor', title: 'Close' },
        icon({ class: 'icon' },
          svg('line', { x1: '18', y1: '6', x2: '6', y2: '18' }),
          svg('line', { x1: '6', y1: '6', x2: '18', y2: '18' })))),

    h('div', { class: 'editor-body' },
      !pickIssue && renderEditorIssue(worklog, baseUrl),

      h('div', { class: 'editor-note' },
        icon({ class: 'editor-note-icon' },
          svg('circle', { cx: '12', cy: '12', r: '10' }),
          svg('line', { x1: '12', y1: '16', x2: '12', y2: '12' }),
          svg('line', { x1: '12', y1: '8', x2: '12.01', y2: '8' })),
        h('span', {}, pickIssue
          ? 'Find the issue by its key, then enter the date, start time, duration, and work description.'
          : isCreate ? 'Enter the date, start time, duration, and work description.'
            : isPending ? 'Changes are saved in this browser only. Nothing is sent to Jira until you submit this worklog.'
              : 'Edit the date, time, duration, and work description.')),

      h('fieldset', { class: 'editor-fields' },
        pickIssue && renderIssuePicker(),

        h('div', { class: 'form-group' },
          h('label', { for: 'worklogEditDate', class: 'form-label' }, 'Date'),
          h('input', { type: 'date', id: 'worklogEditDate', name: 'date', value: form.date, required: true, 'aria-describedby': 'worklogEditDateError' }),
          h('div', { id: 'worklogEditDateError', class: 'field-error', 'data-error-for': 'date' })),

        h('div', { class: 'form-group' },
          h('label', { for: 'worklogEditTime', class: 'form-label' }, 'Start time'),
          // A text field, not type="time", which shows the browser's own format whatever the setting.
          h('input', {
            type: 'text', id: 'worklogEditTime', name: 'time', value: formatTimeValue(form.time, timeFormat), required: true,
            inputmode: 'text', autocomplete: 'off', spellcheck: 'false', placeholder: timePlaceholder(timeFormat),
            'aria-describedby': 'worklogEditTimeError'
          }),
          h('div', { id: 'worklogEditTimeError', class: 'field-error', 'data-error-for': 'time' })),

        h('fieldset', { class: 'form-group editor-duration' },
          h('legend', { class: 'form-label' }, 'Duration'),
          isCreate && h('div', { class: 'editor-duration-presets', role: 'group', 'aria-label': 'Quick durations' },
            DURATION_PRESETS.map((p) => h('button', {
              type: 'button', class: 'duration-preset', 'data-preset-hours': p.hours, 'data-preset-minutes': p.minutes, 'aria-pressed': 'false'
            }, p.label)),
            h('button', { type: 'button', class: 'duration-preset', 'data-action': 'custom-duration', 'aria-pressed': 'false' }, 'Custom')),
          h('div', { class: 'editor-duration-inputs' },
            durationField('worklogEditHours', 'hours', 'Hours', form.hours, MAX_DURATION_HOURS, 'h'),
            durationField('worklogEditMinutes', 'minutes', 'Minutes', form.minutes, 59, 'm')),
          h('div', { id: 'worklogEditDurationError', class: 'field-error', 'data-error-for': 'duration' }),
          isPending && worklog.timeSpentSeconds < 60 && h('div', { class: 'field-hint editor-short-note' },
            'This session is under a minute. Jira needs at least 1 minute, so set the duration before submitting it.')),

        h('div', { class: 'form-group' },
          h('label', { for: 'worklogEditComment', class: 'form-label' }, 'Work description (comment)'),
          // A textarea's text is its initial value, like the text between <textarea> tags.
          h('textarea', { id: 'worklogEditComment', name: 'comment', rows: '5' }, form.comment),
          isRichComment(worklog?.comment) && h('div', { class: 'field-hint editor-rich-note' },
            "This comment has formatting from Jira. If you edit it here, it's saved as plain text.")))),

    h('div', { class: 'editor-footer' },
      h('div', { class: 'panel-alert alert-danger editor-submit-error hidden', role: 'alert' },
        h('div', { class: 'alert-content' }, h('p', { 'data-submit-error': true }))),

      h('div', { class: 'editor-actions', 'data-actions': 'main' },
        canDelete && h('button', { type: 'button', class: 'btn btn-danger-outline btn-sm', 'data-action': 'delete' }, 'Delete worklog'),
        h('span', { class: 'editor-actions-spacer' }),
        h('button', { type: 'button', class: 'btn btn-secondary btn-sm', 'data-action': 'cancel' }, 'Cancel'),
        // Log work only: Save keeps the work in the Worklog Queue, sending nothing to Jira.
        isCreate && canQueue && h('button', {
          type: 'button', class: 'btn btn-secondary btn-sm', 'data-action': 'queue',
          'aria-label': 'Save to Worklog Queue', title: 'Save to the Worklog Queue, without sending it to Jira'
        },
          h('span', { class: 'btn-spinner hidden', 'data-spinner': 'queueing' }),
          h('span', { 'data-queue-label': true }, 'Save')),
        h('button', { type: 'submit', class: 'btn btn-primary btn-sm', 'data-action': 'save' },
          h('span', { class: 'btn-spinner hidden', 'data-spinner': 'saving' }),
          h('span', { 'data-save-label': true }, isCreate ? 'Log work' : isPending ? 'Save' : 'Save changes')),
        // Log work only: the timer's Start or Stop, right of Log work.
        isCreate && timerState !== undefined && renderEditorTimerButton(timerState),
        // Pending only: Submit to Jira, right of Save.
        isPending && h('button', {
          type: 'button', class: 'editor-submit-btn', 'data-action': 'submit', 'aria-label': 'Submit to Jira', title: 'Submit to Jira'
        },
          h('span', { class: 'btn-spinner hidden', 'data-spinner': 'submitting', 'aria-hidden': 'true' }),
          renderSubmitIcon())),

      h('div', { class: 'editor-confirm hidden', 'data-confirm': 'discard', role: 'alertdialog', 'aria-labelledby': 'worklogEditorDiscardText' },
        h('p', { id: 'worklogEditorDiscardText' }, 'You have unsaved changes. Discard them?'),
        h('div', { class: 'editor-actions' },
          h('span', { class: 'editor-actions-spacer' }),
          h('button', { type: 'button', class: 'btn btn-secondary btn-sm', 'data-action': 'keep-editing' }, 'Keep editing'),
          h('button', { type: 'button', class: 'btn btn-danger-outline btn-sm', 'data-action': 'discard' }, 'Discard changes'))),

      canDelete && h('div', { class: 'editor-confirm hidden', 'data-confirm': 'delete', role: 'alertdialog', 'aria-labelledby': 'worklogEditorDeleteText' },
        h('p', { id: 'worklogEditorDeleteText' }, "Delete this worklog from Jira? This can't be undone."),
        h('div', { class: 'editor-actions' },
          h('span', { class: 'editor-actions-spacer' }),
          h('button', { type: 'button', class: 'btn btn-secondary btn-sm', 'data-action': 'keep-worklog' }, 'Keep worklog'),
          h('button', { type: 'button', class: 'btn btn-danger btn-sm', 'data-action': 'confirm-delete' },
            h('span', { class: 'btn-spinner hidden', 'data-spinner': 'deleting' }),
            h('span', {}, 'Delete worklog')))))
  );
}

/**
 * Builds the Log work panel's timer button (see setEditorTimerButton()).
 * @param {{ running: boolean } | null} timerState
 * @returns {HTMLButtonElement}
 */
function renderEditorTimerButton(timerState) {
  const button = h('button', { type: 'button', class: 'working-issue-timer-btn editor-timer-btn', 'data-action': 'timer' });
  setEditorTimerButton(button, timerState);
  return button;
}

/**
 * Opens the panel inside `root` (an initially hidden panel element), to edit a worklog
 * or to log new work on an issue.
 *
 * @param {HTMLElement} root
 * @param {object} options
 * @param {object | null} options.worklog - Source worklog (edit), or the issue (create; null to pick it in the panel)
 * @param {string} options.baseUrl
 * @param {(values: object, issue: object) => Promise<void>} options.onSave
 * @param {() => Promise<void>} [options.onDelete] - Edit only
 * @param {(changes: object) => Promise<void>} [options.onSubmit] - Pending only: submits the worklog to Jira with
 *   the form's changed fields (see createWorklogEditorSession()); the panel closes once it resolves, and stays
 *   open, showing why, when it rejects
 * @param {(worklog: object, issue: object) => Promise<void>} [options.onQueue] - Create only: Save beside Log
 *   work keeps the new worklog as a pending worklog (see createWorklogEditorSession()); no Save without it.
 *   The panel closes once it resolves, and stays open, showing why, when it rejects
 * @param {(reason: 'saved' | 'queued' | 'deleted' | 'submitted' | 'closed') => void} options.onClose - Called as soon as the panel closes
 *   (it's inert at once and finishes sliding out afterwards)
 * @param {'edit' | 'create' | 'pending'} [options.mode='edit'] - 'pending': a pending worklog kept in this
 *   browser, saved through onSave only (no Delete)
 * @param {object} [options.initialForm] - Create: starting values from toNewWorklogForm()
 * @param {object} [options.timer] - Create: the timer, for a Start or Stop button in the footer once there's an
 *   issue (choosing an issue alone never starts a timer). Neither submits the form: Start carries what's
 *   entered (date, start time, duration, comment) over to the timer instead. Ignored when editing.
 * @param {(issue: object) => ({ running: boolean } | null)} options.timer.stateOf - The timer's state
 *   for an issue; null hides the button
 * @param {(issue: object, from?: { startedAt: number, elapsedMs?: number, comment: string }) => Promise<boolean>} options.timer.onStart
 *   Resolves true once the timer runs on the issue; `from` (the form's values, see buildTimerStart()) once anything is entered:
 *   without a duration, the timer counts from the start time
 * @param {() => Promise<boolean>} options.timer.onStop - Resolves true once the timer is stopped
 * @param {(dateKey: string) => void} [options.onDateChange] - Create: called when the user enters a complete date
 * @param {(query: string, options: { maxResults: number, signal: AbortSignal }) => Promise<Array<object>>} [options.searchIssues]
 *   Create without an issue: finds issues for the issue field (see createIssueSuggester())
 * @param {'24h' | '12h'} [options.timeFormat='24h'] - How the start time is shown; typed in either
 *   format, it's always saved as "HH:MM", 24-hour
 * @returns {{ worklogId: string | null, mode: 'edit' | 'create', readonly isDirty: boolean, requestClose: () => boolean,
 *   focus: () => void, setDefaultDate: (dateKey: string) => void, refreshTimer: () => void,
 *   setTimeFormat: (timeFormat: '24h' | '12h') => void }}
 *   `worklogId` is null when logging new work. `setDefaultDate` only applies when logging new work.
 *   `refreshTimer` shows the timer's current state on the issue's timer button (after a change in any tab).
 *   `setTimeFormat` shows the start time in another time format.
 */
export function openWorklogEditor(root, { worklog, baseUrl, onSave, onDelete, onSubmit, onQueue, onClose, mode = 'edit', initialForm, timer, onDateChange, searchIssues, timeFormat }) {
  const session = createWorklogEditorSession(worklog, { onSave, onDelete, onSubmit, onQueue, mode, initialForm });
  const isCreate = mode === 'create';
  const saveLabel = isCreate ? 'Log work' : mode === 'pending' ? 'Save' : 'Save changes';
  const firstField = session.pickIssue ? '#worklogIssueSearch' : isCreate ? '#worklogEditHours' : '#worklogEditDate';
  // The timer button: logging new work only, shown once there's an issue.
  const hasTimer = isCreate && Boolean(timer);
  const timerStateOf = (issue) => (issue?.issueKey ? timer.stateOf(issue) : null);
  // True while a start or stop from the timer button is in progress.
  let isTimerBusy = false;

  // How the start time is shown; setTimeFormat() changes it while the panel is open.
  let shownTimeFormat = normalizeTimeFormat(timeFormat);

  showPanel(root, renderWorklogEditor(worklog, session.initialForm, baseUrl, {
    mode, canQueue: session.canQueue, timerState: hasTimer ? timerStateOf(session.pickIssue ? null : worklog) : undefined,
    timeFormat: shownTimeFormat
  }));
  root.setAttribute('aria-labelledby', 'worklogEditorTitle');

  const form = root.querySelector('.editor-form');
  const fields = root.querySelector('.editor-fields');
  const inputs = [...root.querySelectorAll('input[name], textarea[name]')];
  const button = (action) => root.querySelector(`[data-action="${action}"]`);
  let isOpen = true;

  // null (not false) without a picker, so `issuePicker?.destroy()` is skipped on close.
  const issuePicker = !session.pickIssue ? null : attachIssuePicker(root.querySelector('[data-issue-picker]'), {
    search: searchIssues ?? (async () => []),
    renderSelected: (issue) => renderEditorIssue(issue, baseUrl),
    onSelect: (issue) => {
      session.setIssue(issue);
      sync();
    }
  });

  function sync() {
    const { state } = session;

    for (const el of root.querySelectorAll('[data-error-for]')) {
      const message = state.errors[el.dataset.errorFor] || '';
      el.textContent = message;
      el.classList.toggle('visible', Boolean(message));
    }
    for (const input of inputs) {
      const errorKey = input.name === 'hours' || input.name === 'minutes' ? 'duration' : input.name;
      const invalid = Boolean(state.errors[errorKey]);
      input.classList.toggle('is-invalid', invalid);
      input.setAttribute('aria-invalid', invalid ? 'true' : 'false');
    }
    if (issuePicker) {
      issuePicker.input.classList.toggle('is-invalid', Boolean(state.errors.issue));
      issuePicker.input.setAttribute('aria-invalid', state.errors.issue ? 'true' : 'false');
    }

    const submitError = root.querySelector('.editor-submit-error');
    root.querySelector('[data-submit-error]').textContent = state.submitError;
    submitError.classList.toggle('hidden', !state.submitError);

    // Keep the values while a request runs; just stop edits. While the timer starts from them, too.
    fields.disabled = Boolean(state.busy) || isTimerBusy;
    button('close').disabled = Boolean(state.busy);
    button('cancel').disabled = Boolean(state.busy);
    // New work can always be submitted (validation explains what's missing); edits need a change.
    button('save').disabled = Boolean(state.busy) || (!isCreate && !session.isDirty);
    for (const action of ['delete', 'keep-worklog', 'confirm-delete']) {
      if (button(action)) button(action).disabled = Boolean(state.busy);
    }
    syncSubmit();
    syncTimer();
    root.querySelector('[data-spinner="saving"]').classList.toggle('hidden', state.busy !== 'saving');
    root.querySelector('[data-spinner="deleting"]')?.classList.toggle('hidden', state.busy !== 'deleting');
    root.querySelector('[data-save-label]').textContent = state.busy === 'saving' ? 'Saving…' : saveLabel;
    const queueButton = button('queue');
    if (queueButton) {
      queueButton.disabled = Boolean(state.busy);
      queueButton.querySelector('[data-spinner="queueing"]').classList.toggle('hidden', state.busy !== 'queueing');
      queueButton.querySelector('[data-queue-label]').textContent = state.busy === 'queueing' ? 'Saving…' : 'Save';
    }

    // Quick durations show as pressed when the duration matches; Custom for any other duration.
    const presets = [...root.querySelectorAll('[data-preset-hours]')];
    const matching = presets.find((el) => Number(el.dataset.presetHours) === Number(state.form.hours || 0) &&
      Number(el.dataset.presetMinutes) === Number(state.form.minutes || 0));
    for (const el of presets) {
      el.setAttribute('aria-pressed', el === matching ? 'true' : 'false');
      el.disabled = Boolean(state.busy);
    }
    const custom = button('custom-duration');
    if (custom) {
      custom.setAttribute('aria-pressed', !matching && Boolean(state.form.hours || state.form.minutes) ? 'true' : 'false');
      custom.disabled = Boolean(state.busy);
    }
    root.setAttribute('aria-busy', state.busy ? 'true' : 'false');

    root.querySelector('[data-actions="main"]').classList.toggle('hidden', Boolean(state.confirm));
    for (const el of root.querySelectorAll('[data-confirm]')) {
      el.classList.toggle('hidden', el.dataset.confirm !== state.confirm);
    }
  }

  /**
   * Pending only: Submit to Jira waits while any request runs (aria-disabled, so it keeps focus), with
   * a spinner in place of its icon while it's the one running. Hidden without onSubmit.
   */
  function syncSubmit() {
    const submitButton = button('submit');
    if (!submitButton) return;
    const { busy } = session.state;
    submitButton.classList.toggle('hidden', !session.canSubmit);
    if (busy) submitButton.setAttribute('aria-disabled', 'true');
    else submitButton.removeAttribute('aria-disabled');
    submitButton.setAttribute('aria-label', busy === 'submitting' ? 'Submitting to Jira…' : 'Submit to Jira');
    submitButton.querySelector('[data-spinner="submitting"]').classList.toggle('hidden', busy !== 'submitting');
    submitButton.querySelector('svg').classList.toggle('hidden', busy === 'submitting');
  }

  /** Shows the timer's current state, and any start or stop in progress, on the footer's timer button. */
  function syncTimer() {
    const timerButton = root.querySelector('[data-action="timer"]');
    if (!hasTimer || !timerButton) return;
    setEditorTimerButton(timerButton, timerStateOf(session.state.issue), isTimerBusy || Boolean(session.state.busy));
  }

  function close(reason) {
    if (!isOpen) return;
    isOpen = false;
    issuePicker?.destroy();
    hidePanel(root);
    root.removeAttribute('aria-busy');
    onClose(reason);
  }

  function attemptClose() {
    if (session.requestClose()) {
      close('closed');
      return true;
    }
    sync();
    button('keep-editing')?.focus();
    return false;
  }

  // Listeners go on the form, which is replaced on every open, so a closed editor's
  // session can never react to events in the next one.
  for (const input of inputs) {
    input.addEventListener('input', () => {
      session.setField(input.name, input.name === 'time' ? timeFieldValue(input.value) : input.value);
      sync();
      // Log work: keep the calendar on the day being logged.
      if (isCreate && input.name === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(input.value)) {
        onDateChange?.(input.value);
      }
    });
  }

  // The start time, once left, shows as the time format has it ("9:30pm" becomes "9:30 PM", or
  // "21:30"); something that isn't a time stays as typed, for its error.
  const timeInput = root.querySelector('#worklogEditTime');
  timeInput.addEventListener('change', () => {
    const value = parseClockTime(timeInput.value);
    if (value) timeInput.value = formatTimeValue(value, shownTimeFormat);
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!isOpen) return;
    const pending = session.save();
    sync();
    const { status } = await pending;
    if (status === 'saved' || status === 'unchanged') {
      close(status === 'saved' ? 'saved' : 'closed');
      return;
    }
    sync();
    if (status === 'invalid') {
      root.querySelector('input.is-invalid')?.focus();
    } else if (status === 'error') {
      button('save').focus();
    }
  });

  form.addEventListener('click', async (event) => {
    const preset = event.target.closest('[data-preset-hours]');
    if (isOpen && preset) {
      // Fills the duration only; never submits.
      for (const [field, value] of [['hours', preset.dataset.presetHours], ['minutes', preset.dataset.presetMinutes]]) {
        session.setField(field, value);
        form.querySelector(`[name="${field}"]`).value = value;
      }
      sync();
      return;
    }

    const action = event.target.closest('[data-action]')?.dataset.action;
    if (!isOpen || !action || action === 'save') return;

    if (action === 'custom-duration') {
      root.querySelector('#worklogEditHours').focus();
      root.querySelector('#worklogEditHours').select();
      return;
    }

    if (action === 'close' || action === 'cancel') {
      attemptClose();
    } else if (action === 'keep-editing' || action === 'keep-worklog') {
      session.keepEditing();
      sync();
      button(action === 'keep-worklog' ? 'delete' : 'cancel').focus();
    } else if (action === 'discard') {
      if (session.discardChanges()) close('closed');
    } else if (action === 'delete') {
      session.requestDelete();
      sync();
      button('keep-worklog').focus();
    } else if (action === 'queue') {
      // Keeps the work in the Worklog Queue; nothing goes to Jira.
      const pending = session.saveToQueue();
      sync();
      const { status } = await pending;
      if (!isOpen) return;
      if (status === 'queued') {
        close('queued');
        return;
      }
      sync();
      if (status === 'invalid') (root.querySelector('input.is-invalid') ?? issuePicker?.input)?.focus();
      else if (status === 'error') button('queue').focus();
    } else if (action === 'submit') {
      // Submits the form's values, saved or not; Save is never involved.
      const pending = session.submit();
      sync();
      const { status } = await pending;
      if (!isOpen) return;
      if (status === 'submitted') {
        close('submitted');
        return;
      }
      sync();
      if (status === 'invalid') root.querySelector('input.is-invalid')?.focus();
      else if (status === 'error') button('submit').focus();
    } else if (action === 'timer') {
      // Starts or stops the timer on the issue; the form is never submitted from here.
      const issue = session.state.issue;
      const timerState = timerStateOf(issue);
      if (!hasTimer || !timerState || isTimerBusy || session.state.busy) return;
      // Starting carries what's entered over to the timer, once it's checked.
      let from;
      if (!timerState.running) {
        const prepared = session.prepareTimerStart();
        if (prepared.status !== 'ready') {
          sync();
          root.querySelector('input.is-invalid')?.focus();
          return;
        }
        from = prepared.from;
      }
      isTimerBusy = true;
      sync();
      let done = false;
      try {
        done = timerState.running ? await timer.onStop() : await timer.onStart(issue, from);
      } finally {
        isTimerBusy = false;
      }
      if (!isOpen) return;
      sync();
      // Failed (the page has said why): the panel stays open, as it was.
      if (!done) return;
      // Started: what was entered is now the timer's, so nothing is lost by closing. Stopped: with
      // nothing entered but the issue, nothing is lost either; anything typed is never logged by
      // stopping the timer, so closing then asks to discard it, as Cancel does.
      if (!timerState.running || !isEditFormDirty(session.initialForm, session.state.form)) close('closed');
      else attemptClose();
    } else if (action === 'confirm-delete') {
      const pending = session.confirmDelete();
      sync();
      const { status } = await pending;
      if (status === 'deleted') {
        close('deleted');
        return;
      }
      sync();
      button('delete').focus();
    }
  });

  form.addEventListener('keydown', (event) => {
    if (!isOpen || event.key !== 'Escape') return;
    event.preventDefault();
    if (session.state.confirm) {
      session.keepEditing();
      sync();
      button('cancel').focus();
    } else {
      attemptClose();
    }
  });

  sync();
  root.querySelector(firstField).focus();

  return {
    worklogId: isCreate ? null : String(worklog.id),
    mode,
    get isDirty() {
      return isOpen && session.isDirty;
    },
    requestClose: () => !isOpen || attemptClose(),
    focus: () => root.querySelector(firstField)?.focus(),
    setDefaultDate(dateKey) {
      if (!isOpen || !isCreate || session.state.busy) return;
      session.setDefaultDate(dateKey);
      root.querySelector('#worklogEditDate').value = dateKey;
      sync();
    },
    refreshTimer() {
      if (isOpen) syncTimer();
    },
    /**
     * Shows the start time in another time format; the time itself (what's saved) doesn't change.
     * Something typed that isn't a time stays as it is.
     * @param {'24h' | '12h'} format
     */
    setTimeFormat(format) {
      shownTimeFormat = normalizeTimeFormat(format);
      if (!isOpen) return;
      const value = parseClockTime(timeInput.value);
      if (value) timeInput.value = formatTimeValue(value, shownTimeFormat);
      timeInput.setAttribute('placeholder', timePlaceholder(shownTimeFormat));
    }
  };
}

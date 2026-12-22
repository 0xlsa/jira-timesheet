process.env.TZ = 'Europe/London';

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDocument } from './support/fakeDom.js';
import { h } from '../src/ui/dom.js';
import { renderWeek } from '../src/ui/weekView.js';
import { renderPendingWorklogs } from '../src/ui/pendingWorklogs.js';
import {
  createSavedHighlight, savedRowAttributes, renderSavedIndicator, clearSavedRows, SAVED_HIGHLIGHT_MS, SAVED_FADE_MS
} from '../src/ui/savedHighlight.js';
import { getWeekDays, aggregateWorklogsByWeek } from '../src/worklog/worklogUtils.js';
import { siteId } from '../src/timer/timeTrackingStore.js';

/** A clock and timers the test moves by hand. */
function fakeClock(start = 1_000_000) {
  let time = start;
  let nextHandle = 1;
  const timers = new Map();
  return {
    now: () => time,
    setTimer: (fn, ms) => {
      const handle = nextHandle++;
      timers.set(handle, { fn, at: time + ms });
      return handle;
    },
    clearTimer: (handle) => timers.delete(handle),
    advance(ms) {
      time += ms;
      for (const [handle, timer] of [...timers]) {
        if (timer.at <= time) {
          timers.delete(handle);
          timer.fn();
        }
      }
    },
    get pending() {
      return timers.size;
    }
  };
}

describe('Saved highlight - which worklog, and for how long', () => {
  it('lasts 3 seconds: 1 brightening, then 2 fading away', () => {
    assert.equal(SAVED_HIGHLIGHT_MS, 1000);
    assert.equal(SAVED_FADE_MS, 2000);
    assert.equal(SAVED_HIGHLIGHT_MS + SAVED_FADE_MS, 3000);
  });

  it('highlights the saved worklog by ID, for its own kind only, and says how long it has shown', () => {
    const clock = fakeClock();
    const highlight = createSavedHighlight(clock);
    assert.equal(highlight.get('worklog'), null);

    highlight.show('worklog', 10234);
    assert.deepEqual(highlight.get('worklog'), { id: '10234', elapsedMs: 0 });
    assert.equal(highlight.get('pending'), null, 'a Jira worklog never highlights a pending one');

    clock.advance(1200);
    assert.deepEqual(highlight.get('worklog'), { id: '10234', elapsedMs: 1200 });
  });

  it('ends once the fade is over, and takes it off the rows already drawn', () => {
    const clock = fakeClock();
    const cleared = [];
    const highlight = createSavedHighlight({ ...clock, onClear: (previous) => cleared.push(previous) });

    highlight.show('pending', 'p1');
    clock.advance(SAVED_HIGHLIGHT_MS);
    assert.ok(highlight.get('pending'), 'still there while it fades');
    clock.advance(SAVED_FADE_MS);
    assert.equal(highlight.get('pending'), null);
    assert.deepEqual(cleared, [{ kind: 'pending', id: 'p1' }]);
    assert.equal(clock.pending, 0);
  });

  it('a later save replaces the highlight at once, and restarts the 3 seconds', () => {
    const clock = fakeClock();
    const cleared = [];
    const highlight = createSavedHighlight({ ...clock, onClear: (previous) => cleared.push(previous.id) });

    highlight.show('worklog', '11');
    clock.advance(4000);
    highlight.show('pending', 'p2');
    assert.deepEqual(cleared, ['11'], 'the first row loses it before the second gets it');
    assert.equal(highlight.get('worklog'), null);
    assert.deepEqual(highlight.get('pending'), { id: 'p2', elapsedMs: 0 });

    // The first save's timer is gone: it can't end the second highlight early.
    clock.advance(SAVED_HIGHLIGHT_MS);
    assert.deepEqual(highlight.get('pending'), { id: 'p2', elapsedMs: SAVED_HIGHLIGHT_MS });
    clock.advance(SAVED_FADE_MS);
    assert.equal(highlight.get('pending'), null);
    assert.deepEqual(cleared, ['11', 'p2']);
    assert.equal(clock.pending, 0);
  });

  it('a row is highlighted only when it is the saved worklog, with the time already shown as a negative delay', () => {
    assert.deepEqual(savedRowAttributes('11', null), { highlighted: false });
    assert.deepEqual(savedRowAttributes('12', { id: '11', elapsedMs: 0 }), { highlighted: false });
    assert.deepEqual(savedRowAttributes(11, { id: '11', elapsedMs: 2500.4 }), { highlighted: true, style: '--saved-delay: -2500ms' });
  });
});

describe('Saved highlight - the selected day\'s worklogs', () => {
  let restoreDocument;
  before(() => { restoreDocument = installFakeDocument(); });
  after(() => restoreDocument());

  const monday = new Date(2026, 10, 2);
  const IN_PROGRESS = { name: 'In Progress', categoryKey: 'indeterminate' };
  const RAW = [
    { id: '11', issueId: '1', issueKey: 'EKB-1', issueSummary: 'Stand-up', issueStatus: IN_PROGRESS, started: '2026-11-04T09:00:00.000+0000', timeSpentSeconds: 900, author: { displayName: 'Dev' } },
    { id: '12', issueId: '2', issueKey: 'EKB-2', issueSummary: 'Code review', issueStatus: IN_PROGRESS, started: '2026-11-04T10:00:00.000+0000', timeSpentSeconds: 2700, author: { displayName: 'Dev' } },
    { id: '13', issueId: '3', issueKey: 'KAN-3', issueSummary: 'Release notes', issueStatus: null, started: '2026-11-04T14:30:00.000+0000', timeSpentSeconds: 1800, author: { displayName: 'Dev' } }
  ];
  const weekOf = (raw) => ({ user: { displayName: 'Dev' }, sourceWorklogs: raw, ...aggregateWorklogsByWeek(raw, getWeekDays(monday)) });

  function show(raw, justSaved, options = {}) {
    const container = h('div', {});
    const edited = [];
    renderWeek(container, weekOf(raw), {
      selectedDateKey: '2026-11-04', dayExpanded: true, onSelectDay: () => {},
      onEditWorklog: (id) => edited.push(id), onLogWork: () => {}, onDeleteWorklog: () => {},
      justSaved, ...options
    });
    const items = container.querySelectorAll('.worklog-item');
    const keyOf = (item) => item.querySelector('.issue-key-badge').textContent;
    return { container, items, edited, highlighted: items.filter((i) => i.classList.contains('is-just-saved')).map(keyOf) };
  }

  it('highlights the saved worklog\'s whole row, with a check before its summary', () => {
    const { items, highlighted } = show(RAW, { id: '12', elapsedMs: 800 });
    assert.deepEqual(highlighted, ['EKB-2']);
    const row = items[1];
    assert.equal(row.getAttribute('style'), '--saved-delay: -800ms');
    const summary = row.querySelector('.issue-summary');
    assert.equal(summary.childNodes[0].className, 'saved-indicator', 'the check comes first in the summary\'s line');
    assert.equal(summary.querySelector('.saved-indicator').getAttribute('aria-hidden'), 'true');
    assert.equal(summary.textContent, 'Code review', 'the summary reads the same');

    for (const other of [items[0], items[2]]) {
      assert.equal(other.querySelector('.saved-indicator'), null);
      assert.equal(other.getAttribute('style'), null);
    }
  });

  it('follows the worklog\'s ID when the list changes order or gets a new worklog', () => {
    // Edited to start first, and another worklog logged meanwhile.
    const moved = [
      { ...RAW[0] },
      { ...RAW[1], started: '2026-11-04T07:00:00.000+0000' },
      RAW[2],
      { id: '14', issueId: '4', issueKey: 'EKB-4', issueSummary: 'Planning', issueStatus: IN_PROGRESS, started: '2026-11-04T08:00:00.000+0000', timeSpentSeconds: 600, author: { displayName: 'Dev' } }
    ];
    const { items, highlighted } = show(moved, { id: '12', elapsedMs: 3000 });
    assert.deepEqual(items.map((i) => i.querySelector('.issue-key-badge').textContent), ['EKB-2', 'EKB-4', 'EKB-1', 'KAN-3']);
    assert.deepEqual(highlighted, ['EKB-2']);
    assert.equal(items[0].getAttribute('style'), '--saved-delay: -3000ms', 'drawn again, it carries on where it was');
  });

  it('highlights a newly logged worklog by the ID Jira gave it', () => {
    const logged = [...RAW, { id: '99', issueId: '9', issueKey: 'NEW-9', issueSummary: 'Just logged', issueStatus: null, started: '2026-11-04T16:00:00.000+0000', timeSpentSeconds: 600, author: { displayName: 'Dev' } }];
    assert.deepEqual(show(logged, { id: '99', elapsedMs: 0 }).highlighted, ['NEW-9']);
  });

  it('highlights nothing without a saved worklog, or when it isn\'t on the selected day', () => {
    assert.deepEqual(show(RAW, null).highlighted, []);
    assert.deepEqual(show(RAW, undefined).highlighted, []);
    assert.deepEqual(show(RAW, { id: '777', elapsedMs: 0 }).highlighted, []);
  });

  it('keeps the row\'s actions working, and the editing band separate', () => {
    const { items, edited } = show(RAW, { id: '12', elapsedMs: 0 }, { editingWorklogId: '11' });
    items[1].querySelector('.worklog-edit-btn').click();
    assert.deepEqual(edited, ['12']);
    assert.ok(items[0].classList.contains('is-editing') && !items[0].classList.contains('is-just-saved'));
    for (const button of ['.worklog-log-btn', '.worklog-edit-btn', '.worklog-delete-btn']) {
      assert.ok(items[1].querySelector(button), `${button} stays`);
    }
  });
});

describe('Saved highlight - the Worklog Queue', () => {
  let restoreDocument;
  before(() => { restoreDocument = installFakeDocument(); });
  after(() => restoreDocument());

  const SITE = siteId('cloud', 'https://acme.atlassian.net');
  const T0 = new Date(2026, 9, 26, 9, 15).getTime();
  const entry = (id, overrides = {}) => ({
    id, site: SITE, issueId: '10020', issueKey: `KAN-${id}`, issueSummary: `Task ${id}`,
    startedAt: T0, stoppedAt: T0 + 1_530_000, timeSpentSeconds: 1530, comment: '', ...overrides
  });

  function show(entries, justSaved, selection) {
    const edited = [];
    const list = renderPendingWorklogs({ entries, site: SITE, now: T0, onEdit: (id) => edited.push(id), onDiscard: () => {}, justSaved, selection });
    const rows = list.querySelectorAll('.pending-worklog');
    return { list, rows, edited, highlighted: rows.filter((r) => r.classList.contains('is-just-saved')).map((r) => r.dataset.pendingId) };
  }

  it('highlights the saved pending worklog\'s row by its ID, with the check before its summary', () => {
    const { rows, highlighted, edited } = show([entry('p1'), entry('p2'), entry('p3')], { id: 'p2', elapsedMs: 1500 });
    assert.deepEqual(highlighted, ['p2']);
    const row = rows.find((r) => r.dataset.pendingId === 'p2');
    assert.equal(row.getAttribute('style'), '--saved-delay: -1500ms');
    assert.equal(row.querySelector('.pending-worklog-summary').childNodes[0].className, 'saved-indicator');
    assert.equal(row.querySelector('.pending-worklog-summary').textContent, 'Task p2');
    row.querySelector('.pending-edit-btn').click();
    assert.deepEqual(edited, ['p2'], 'its buttons still work');
  });

  it('stays on the same worklog when the stored order changes', () => {
    const { highlighted } = show([entry('p3'), entry('p2'), entry('p1')], { id: 'p2', elapsedMs: 0 });
    assert.deepEqual(highlighted, ['p2']);
  });

  it('goes with selection mode: a selected row keeps its checkbox and selection', () => {
    const selection = {
      active: true, ids: ['p2'], onToggleMode() {}, onToggle() {}, onSelectAll() {}, onDeselectAll() {}, onClassify() {}
    };
    const { rows, highlighted } = show([entry('p1'), entry('p2')], { id: 'p2', elapsedMs: 0 }, selection);
    assert.deepEqual(highlighted, ['p2']);
    const row = rows.find((r) => r.dataset.pendingId === 'p2');
    assert.ok(row.classList.contains('is-selected'));
    assert.equal(row.querySelector('.pending-select-checkbox').hasAttribute('checked'), true);
  });

  it('highlights no row once the saved worklog has left the list (submitted)', () => {
    assert.deepEqual(show([entry('p1')], { id: 'p2', elapsedMs: 0 }).highlighted, []);
  });
});

describe('Saved highlight - taking it off the rows drawn', () => {
  let restoreDocument;
  before(() => { restoreDocument = installFakeDocument(); });
  after(() => restoreDocument());

  it('removes the class, the delay, and the check, and leaves other rows alone', () => {
    const saved = h('div', { class: 'worklog-item is-just-saved is-editing', style: '--saved-delay: -10ms' },
      h('span', { class: 'issue-summary' }, renderSavedIndicator(), 'Code review'));
    const other = h('li', { class: 'pending-worklog is-selected' }, h('span', { class: 'pending-worklog-summary' }, 'Task'));
    const root = h('div', {}, saved, other);

    clearSavedRows(root);
    assert.equal(saved.className, 'worklog-item is-editing');
    assert.equal(saved.getAttribute('style'), null);
    assert.equal(saved.querySelector('.saved-indicator'), null);
    assert.equal(saved.textContent, 'Code review');
    assert.equal(other.className, 'pending-worklog is-selected');
  });
});

describe('Saved highlight - styles', () => {
  const css = readFileSync(new URL('../options.css', import.meta.url), 'utf8');
  const rule = (selector) => {
    const start = css.indexOf(`${selector} {`);
    assert.ok(start >= 0, `${selector} has a rule`);
    return css.slice(start, css.indexOf('}', start));
  };

  it('is a soft green band behind the whole row, below its contents and never taking clicks', () => {
    const band = rule('.pending-worklog.is-just-saved::after');
    assert.ok(css.includes('.worklog-item.is-just-saved::after,\n.pending-worklog.is-just-saved::after {'));
    for (const declaration of ['background-color: var(--success-bg)', 'box-shadow: inset 0 0 0 1px var(--success-border)', 'z-index: -1', 'pointer-events: none', 'position: absolute']) {
      assert.ok(band.includes(declaration), declaration);
    }
    assert.match(rule('.pending-worklog.is-just-saved'), /isolation: isolate/);
  });

  it('lasts 3 seconds, carrying on from --saved-delay', () => {
    assert.match(rule('.pending-worklog.is-just-saved::after'), /animation: saved-highlight 3s linear var\(--saved-delay, 0ms\) both/);
    assert.match(rule('.saved-indicator'), /animation: saved-indicator 3s linear var\(--saved-delay, 0ms\) both/);
  });

  it('blinks once, slowly, then fades away in the same motion: the band\'s background and opacity only', () => {
    const start = css.indexOf('@keyframes saved-highlight {');
    const keyframes = css.slice(start, css.indexOf('\n}\n', start));
    const peak = (SAVED_HIGHLIGHT_MS / (SAVED_HIGHLIGHT_MS + SAVED_FADE_MS)) * 100;
    assert.equal(peak.toFixed(4), '33.3333');
    // Eased from the start up to the deepest green at 1s (halfway to the border's green), at full strength.
    assert.match(keyframes, /0% \{\n {4}opacity: 1;\n {4}animation-timing-function: ease-in-out;/);
    assert.match(keyframes, /33\.3333% \{\n {4}opacity: 1;\n {4}background-color: color-mix\(in srgb, var\(--success-bg\), var\(--success-border\)\);\n {4}animation-timing-function: ease-in-out;/);
    // From the peak straight to gone: no static phase and no second blink.
    assert.match(keyframes, /100% \{\n {4}opacity: 0;\n {4}background-color: var\(--success-bg\);\n {2}\}$/);
    assert.equal(keyframes.match(/^ {2}[\d.%, ]+\{/gm).length, 3, 'three keyframes: start, peak, end');
    assert.equal(keyframes.split('color-mix(').length - 1, 1);
  });

  it('the check fades with the band, and narrows away only at the very end', () => {
    const start = css.indexOf('@keyframes saved-indicator {');
    const keyframes = css.slice(start, css.indexOf('\n}\n', start));
    assert.match(keyframes, /0%, 33\.3333% \{\n {4}width: 14px;\n {4}margin-right: 6px;\n {4}opacity: 1;/);
    assert.match(keyframes, /83\.3333% \{\n {4}width: 14px;\n {4}margin-right: 6px;/);
    assert.ok(!/83\.3333% \{[^}]*opacity/.test(keyframes), 'its opacity keeps fading through 2.5s');
    assert.match(keyframes, /100% \{\n {4}width: 0;\n {4}margin-right: 0;\n {4}opacity: 0;/);
  });

  it('animates nothing else', () => {
    const start = css.indexOf('@keyframes saved-highlight {');
    const keyframes = css.slice(start, css.indexOf('\n}\n', start));
    // Only the background: no scale, movement, border, or other change, and played once.
    for (const property of ['transform', 'scale', 'translate', 'box-shadow', 'border', 'width', 'height', 'margin']) {
      assert.ok(!keyframes.includes(`${property}:`), `no ${property} in the band's keyframes`);
    }
    assert.ok(!/infinite|alternate/.test(rule('.pending-worklog.is-just-saved::after')));
    // The check isn't pulsed.
    const indicatorStart = css.indexOf('@keyframes saved-indicator {');
    assert.ok(!css.slice(indicatorStart, css.indexOf('\n}\n', indicatorStart)).includes('background-color'));
  });

  it('with reduced motion, shows for the same 3 seconds and disappears without a pulse, fade, or slide', () => {
    const start = css.indexOf('@media (prefers-reduced-motion: reduce) {\n  .worklog-item.is-just-saved::after');
    assert.ok(start >= 0);
    const block = css.slice(start, css.indexOf('@keyframes saved-highlight-instant', start));
    assert.match(block, /animation-duration: 3s/);
    assert.match(block, /animation-timing-function: step-end/);
    assert.match(block, /animation-name: saved-indicator-instant/);
    // No pulse: the band holds its static green until it's gone.
    assert.match(block, /animation-name: saved-highlight-instant/);
    const instant = css.slice(css.indexOf('@keyframes saved-highlight-instant {'), css.indexOf('@keyframes saved-indicator-instant {'));
    assert.ok(!instant.includes('background-color'), 'the reduced-motion band has no pulse');
  });
});

describe('Saved highlight - the page highlights a worklog only once its save is confirmed', () => {
  const options = readFileSync(new URL('../options.js', import.meta.url), 'utf8');
  const after = (awaited, highlight) => {
    const awaitAt = options.indexOf(awaited);
    const showAt = options.indexOf(highlight, awaitAt);
    assert.ok(awaitAt >= 0, awaited);
    assert.ok(showAt > awaitAt, `${highlight} follows ${awaited}`);
    // Nothing in between ends the function: it's the same save.
    assert.ok(!options.slice(awaitAt, showAt).includes('\n  });\n'), `${highlight} is in the same callback`);
  };

  it('Log work: after Jira creates the worklog, by its new ID', () => {
    after('await logWork(client, loggedIssue', "savedHighlight.show('worklog', created.id)");
  });

  it('Edit worklog: after Jira saves the changes', () => {
    after('await saveWorklogChanges(client, worklog, changes)', "savedHighlight.show('worklog', updated.id ?? worklogId)");
  });

  it('Edit pending worklog: after the pending worklog is saved in this browser', () => {
    after('await timer.updatePending(id, toPendingChanges(changes), expected)', "savedHighlight.show('pending', id)");
  });

  it('Log work\'s Save: after the new pending worklog is stored in this browser, by its new ID', () => {
    after('const added = await timer.addPending(timedIssue(queuedIssue, client)', "savedHighlight.show('pending', added.id)");
  });

  it('Submit to Jira: the new worklog in the displayed week, never the pending row that\'s gone', () => {
    after('result = await submitPendingWorklog(', "savedHighlight.show('worklog', result.worklog.id)");
    assert.equal(options.split("savedHighlight.show('pending'").length - 1, 3, 'only the two Saves and a stopped timer highlight a pending worklog');
  });

  it('a stopped timer: its pending worklog in the Worklog Queue, reported by the timer once stored', () => {
    after('const timer = createTimerController({', "onStopped: (entry) => {\n    savedHighlight.show('pending', entry.id);");
  });

  it('passes the highlight to both lists on every render', () => {
    assert.ok(options.includes("justSaved: savedHighlight.get('worklog')"));
    assert.ok(options.includes("justSaved: savedHighlight.get('pending')"));
    assert.ok(options.includes('createSavedHighlight({ onClear: () => clearSavedRows(daysContainer) })'));
  });
});

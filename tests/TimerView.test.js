import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDocument, toHtml } from './support/fakeDom.js';
import { renderWeek, renderWorkingIssues, renderActiveTimer, updateWorkingIssuesTimer, formatElapsed } from '../src/ui/weekView.js';
import { h } from '../src/ui/dom.js';
import { siteId } from '../src/timer/timeTrackingStore.js';
import { createMemoryStorageArea, createPlatform } from '../src/compat/browser-api.js';
import { buildEmptyWeek } from '../src/worklog/worklogUtils.js';

const SITE = siteId('cloud', 'https://acme.atlassian.net');
const NOW = Date.UTC(2026, 9, 26, 10, 0, 0);

const ISSUES = [
  { issueId: '10012', issueKey: 'KAN-12', issueSummary: 'Fix the login page', issueStatus: { name: 'In Progress', categoryKey: 'indeterminate' } },
  { issueId: '10013', issueKey: 'KAN-13', issueSummary: 'Write the release notes', issueStatus: { name: 'In Review', categoryKey: 'indeterminate' } }
];
const READY = { status: 'ready', issues: ISSUES };

/** A timer running on KAN-12 since 1 hour, 2 minutes, and 3 seconds before NOW. */
const RUNNING_KAN_12 = {
  id: 'r1', site: SITE, issueId: '10012', issueKey: 'KAN-12', issueSummary: 'Fix the login page',
  startedAt: NOW - (3600 + 120 + 3) * 1000
};

function timerOptions(overrides = {}) {
  const calls = { started: [], stopped: 0 };
  return {
    calls,
    timer: {
      site: SITE,
      running: null,
      now: NOW,
      onStart: (issue) => calls.started.push(issue.issueKey),
      onStop: () => calls.stopped++,
      ...overrides
    }
  };
}

// The list, below the header.
const bodyOf = (section) => section.querySelector('.working-issues-body');
// The row's first timer button: Start, Pause, or Resume.
const timerButton = (section, issueKey) =>
  bodyOf(section).querySelectorAll('.working-issue-timer-btn').find((btn) => btn.dataset.issueKey === issueKey);
// The running issue's Stop button.
const stopButton = (section, issueKey) =>
  bodyOf(section).querySelectorAll('.working-issue-timer-btn').find((btn) => btn.dataset.issueKey === issueKey && btn.dataset.timerAction === 'stop');
// The Active timer's controls, and their buttons.
const headerTimerOf = (container) => container.querySelector('.active-timer-controls');
const headerButtons = (section) => headerTimerOf(section).querySelectorAll('.working-issue-timer-btn');

describe('Timer - elapsed time format', () => {
  it('shows hours, minutes, and seconds, two digits each', () => {
    assert.equal(formatElapsed(0), '00:00:00');
    assert.equal(formatElapsed(59), '00:00:59');
    assert.equal(formatElapsed(3723), '01:02:03');
    assert.equal(formatElapsed(36000), '10:00:00');
  });

  it('keeps counting hours past 99, and never shows negative time', () => {
    assert.equal(formatElapsed(100 * 3600 + 5), '100:00:05');
    assert.equal(formatElapsed(-10), '00:00:00');
  });
});

describe('Timer - My Work controls', () => {
  let restoreDocument;
  before(() => { restoreDocument = installFakeDocument(); });
  after(() => restoreDocument());

  const renderSection = (state, options = {}) => {
    const section = document.createElement('section');
    renderWorkingIssues(section, { state, expanded: true, baseUrl: 'https://acme.atlassian.net', ...options });
    return section;
  };

  it('shows Start on every issue when no timer runs', () => {
    const { timer } = timerOptions();
    const section = renderSection(READY, { timer });

    for (const { issueKey } of ISSUES) {
      const button = timerButton(section, issueKey);
      assert.equal(button.dataset.timerAction, 'start');
      assert.equal(button.getAttribute('aria-label'), `Start a timer on ${issueKey}`);
      assert.equal(button.getAttribute('title'), 'Start timer');
      assert.equal(button.getAttribute('aria-disabled'), null);
    }
    assert.equal(section.querySelector('.working-issue-elapsed'), null);
  });

  it('shows Stop and the elapsed time only on the running issue', () => {
    const { timer } = timerOptions({ running: RUNNING_KAN_12 });
    const section = renderSection(READY, { timer });

    const stop = stopButton(section, 'KAN-12');
    assert.equal(timerButton(section, 'KAN-12').dataset.timerAction, 'pause');
    assert.ok(stop.classList.contains('is-running'));
    assert.equal(stop.getAttribute('aria-label'), 'Stop the timer on KAN-12');
    assert.equal(timerButton(section, 'KAN-13').dataset.timerAction, 'start');

    const elapsed = bodyOf(section).querySelectorAll('.working-issue-elapsed');
    assert.equal(elapsed.length, 1);
    assert.equal(elapsed[0].textContent, '01:02:03');
    assert.ok(stop.parentNode.childNodes.includes(elapsed[0]), 'in the running row');
  });

  it('puts the timer controls before the log work button', () => {
    const { timer } = timerOptions();
    const section = renderSection(READY, { timer, onLogWork: () => {} });
    const row = section.querySelector('.working-issue');
    assert.ok(row.classList.contains('has-timer'));
    assert.deepEqual(row.childNodes.map((n) => n.className),
      ['issue-key-badge', 'working-issue-summary', 'working-issue-status', 'working-issue-timer', 'working-issue-log-btn']);
  });

  it('matches the running issue by site and issue ID, not by key alone', () => {
    const otherSite = { ...RUNNING_KAN_12, site: siteId('server', 'https://jira.example.com') };
    const { timer } = timerOptions({ running: otherSite });
    const section = renderSection(READY, { timer });
    // The connected site's KAN-12 isn't the running issue; the other site's is listed on its own.
    const jiraRow = section.querySelectorAll('.working-issue').find((row) => !row.classList.contains('is-timer-only') && row.querySelector('.issue-key-badge').textContent === 'KAN-12');
    assert.equal(jiraRow.querySelector('.working-issue-timer-btn').dataset.timerAction, 'start');

    // Same site and ID under a new key (the issue moved project): still the running issue.
    const moved = { ...RUNNING_KAN_12, issueKey: 'OLD-7' };
    const section2 = renderSection(READY, timerOptions({ running: moved }));
    assert.ok(stopButton(section2, 'KAN-12'));
  });

  it('calls back with the row issue on Start, and once on Stop, without toggling the section', () => {
    const { timer, calls } = timerOptions({ running: RUNNING_KAN_12 });
    const toggles = [];
    const section = renderSection(READY, { timer, onToggle: (expanded) => toggles.push(expanded) });

    timerButton(section, 'KAN-13').click();
    stopButton(section, 'KAN-12').click();

    assert.deepEqual(calls.started, ['KAN-13']);
    assert.equal(calls.stopped, 1);
    assert.deepEqual(toggles, []);
  });

  it('marks the buttons disabled and ignores clicks while a start or stop is in progress', () => {
    const { timer, calls } = timerOptions({ busy: true });
    const section = renderSection(READY, { timer });

    const button = timerButton(section, 'KAN-12');
    assert.equal(button.getAttribute('aria-disabled'), 'true');
    // aria-disabled, not disabled: the button keeps focus.
    assert.equal(button.getAttribute('disabled'), null);
    button.click();
    assert.deepEqual(calls.started, []);
  });

  it('explains an unavailable timer on the buttons, and still passes the click on for the page to explain', () => {
    const { timer, calls } = timerOptions({ unavailable: 'The timer is turned off.' });
    const section = renderSection(READY, { timer });

    const button = timerButton(section, 'KAN-12');
    assert.equal(button.getAttribute('aria-disabled'), 'true');
    assert.equal(button.getAttribute('title'), 'The timer is turned off.');
    button.click();
    assert.deepEqual(calls.started, ['KAN-12']);
  });

  it('has no timer controls without timer options', () => {
    const section = renderSection(READY, { onLogWork: () => {} });
    assert.equal(section.querySelector('.working-issue-timer-btn'), null);
    assert.equal(section.querySelector('.working-issue.has-timer'), null);
  });

  it('gives focus back to the same issue\'s timer button when the list is rebuilt', () => {
    const section = renderSection(READY, timerOptions());
    timerButton(section, 'KAN-12').focus();

    // The start went through: the row now shows Stop.
    renderWorkingIssues(section, { state: READY, expanded: true, ...timerOptions({ running: RUNNING_KAN_12 }) });

    // The same place now holds Pause, and keeps focus.
    const pause = timerButton(section, 'KAN-12');
    assert.equal(pause.dataset.timerAction, 'pause');
    assert.equal(document.activeElement, pause);
  });
});

describe('Timer - elapsed time updates', () => {
  let restoreDocument;
  before(() => { restoreDocument = installFakeDocument(); });
  after(() => restoreDocument());

  it('updates the row times in place, from the stored start, without rebuilding the list', () => {
    const section = document.createElement('section');
    renderWorkingIssues(section, { state: READY, expanded: true, ...timerOptions({ running: RUNNING_KAN_12 }) });
    const list = section.querySelector('.working-issues-list');
    const rows = section.querySelectorAll('.working-issue');
    const stop = timerButton(section, 'KAN-12');

    updateWorkingIssuesTimer(section, NOW + 57_000);

    assert.equal(bodyOf(section).querySelector('.working-issue-elapsed').textContent, '01:03:00');
    assert.equal(section.querySelector('.working-issues-list'), list);
    assert.deepEqual(section.querySelectorAll('.working-issue'), rows);
    assert.equal(timerButton(section, 'KAN-12'), stop);
  });

  it('does nothing when no timer is shown', () => {
    const section = document.createElement('section');
    renderWorkingIssues(section, { state: READY, expanded: true, ...timerOptions() });
    updateWorkingIssuesTimer(section, NOW);
    assert.equal(section.querySelector('[data-timer-started-at]'), null);
  });
});

describe('Timer - Active timer', () => {
  let restoreDocument;
  before(() => { restoreDocument = installFakeDocument(); });
  after(() => restoreDocument());

  const summaryOf = (container) => container.querySelector('.active-timer-summary');
  // The timed issue's line as [key, summary] (null for a summary it doesn't show).
  const timedIssueOf = (container) => [
    summaryOf(container).querySelector('.issue-key-badge')?.textContent ?? null,
    summaryOf(container).querySelector('.active-timer-summary-text')?.textContent ?? null
  ];
  function render(running, { baseUrl, ...extra } = {}) {
    const calls = [];
    const container = document.createElement('div');
    const timer = (r = running, more = {}) =>
      timerOptions({ running: r, onPause: () => calls.push('pause'), onResume: () => calls.push('resume'), onStop: () => calls.push('stop'), ...extra, ...more }).timer;
    renderActiveTimer(container, timer(), baseUrl);
    return { container, calls, rerender: (r, more) => renderActiveTimer(container, timer(r, more), baseUrl) };
  }
  // The week as options.js renders it, with My Work (collapsed unless said otherwise) and the timer.
  function renderPage(running, { view, expanded = false, workingIssues = true } = {}) {
    const container = document.createElement('div');
    const selected = [];
    const { timer } = timerOptions({ running });
    renderWeek(container, buildEmptyWeek(new Date(2026, 9, 26)), {
      selectedDateKey: '2026-10-26', onSelectDay: () => {}, timer, view, onSelectView: (id) => selected.push(id),
      history: { element: h('div', { class: 'worklog-history' }) },
      workingIssues: workingIssues ? { state: READY, expanded, timer } : undefined
    });
    return { container, selected, activeTimer: container.querySelector('#activeTimer'), timer };
  }
  const classesOf = (element) => element.children.map((n) => n.className.split(' ')[0]);

  it('shows the elapsed time, Pause, and Stop while running', () => {
    const { container } = render(RUNNING_KAN_12);
    const controls = headerTimerOf(container);
    assert.ok(!controls.classList.contains('hidden'));
    assert.deepEqual(controls.childNodes.map((n) => n.className),
      ['sr-only', 'working-issue-elapsed', 'working-issue-timer-btn', 'working-issue-timer-btn is-running']);
    assert.equal(controls.textContent, 'Timer running on KAN-12: 01:02:03');
    assert.deepEqual(headerButtons(container).map((b) => [b.dataset.timerAction, b.getAttribute('aria-label')]),
      [['pause', 'Pause the timer on KAN-12'], ['stop', 'Stop the timer on KAN-12']]);
  });

  it('is a group of its own: its label, then the timed issue and controls', () => {
    const { container } = render(RUNNING_KAN_12);
    assert.ok(!container.classList.contains('hidden'));
    assert.deepEqual(container.children.map((n) => n.className), ['active-timer-label', 'active-timer-row']);
    assert.deepEqual(classesOf(container.children[1]), ['active-timer-summary', 'active-timer-controls']);
    assert.equal(container.querySelector('.active-timer-label').textContent, 'Active timer');
    const { activeTimer } = renderPage(RUNNING_KAN_12);
    assert.equal(activeTimer.getAttribute('role'), 'group');
    assert.equal(activeTimer.getAttribute('aria-label'), 'Active timer');
    assert.ok(activeTimer.classList.contains('active-timer'));
  });

  it('says when the timer is paused, and is hidden, empty, without a timer', () => {
    const { container, rerender } = render({ ...RUNNING_KAN_12, accumulatedMs: 300_000, resumedAt: null });
    assert.equal(container.querySelector('.active-timer-label').textContent, 'Timer paused');
    assert.ok(container.classList.contains('is-paused'));
    assert.ok(!container.classList.contains('hidden'), 'a paused timer stays shown');
    rerender(RUNNING_KAN_12);
    assert.ok(!container.classList.contains('is-paused'));
    rerender(null);
    assert.ok(container.classList.contains('hidden'));
    assert.equal(container.textContent, '');
    assert.ok(!container.classList.contains('is-paused'));
  });

  it('sits below the weekly progress and above the selected day in the Daily view, outside My Work', () => {
    const { container, activeTimer } = renderPage(RUNNING_KAN_12);
    const daily = container.querySelector('#dailyView');
    assert.equal(activeTimer.parentNode, daily);
    assert.deepEqual(classesOf(daily), ['week-strip', 'week-progress', 'active-timer', 'day-panel']);
    assert.equal(container.querySelectorAll('.active-timer').length, 1, 'one Active timer');
    const section = container.querySelector('#workingIssues');
    assert.equal(section.querySelector('.active-timer'), null);
    assert.equal(section.querySelector('.active-timer-controls'), null);
    // My Work: the header, the body (the groups), and the announcer; its header holds only the button.
    assert.deepEqual(classesOf(section), ['working-issues-header', 'working-issues-body', 'sr-only']);
    assert.deepEqual(classesOf(section.querySelector('.working-issues-header')), ['working-issues-heading']);
  });

  it('stays shown while My Work is collapsed, and without My Work', () => {
    for (const workingIssues of [true, false]) {
      const { container, activeTimer } = renderPage(RUNNING_KAN_12, { expanded: false, workingIssues });
      if (workingIssues) assert.ok(container.querySelector('#workingIssues').classList.contains('is-collapsed'));
      assert.ok(!activeTimer.classList.contains('hidden'));
      assert.deepEqual(headerButtons(activeTimer).map((b) => b.dataset.timerAction), ['pause', 'stop']);
    }
  });

  it('is hidden and empty while no timer is active, and before the timer has loaded', () => {
    const { activeTimer } = renderPage(null);
    assert.ok(activeTimer.classList.contains('hidden'));
    assert.equal(activeTimer.textContent, '');
    // Without the timer's options (it's still loading).
    const page = document.createElement('div');
    renderWeek(page, buildEmptyWeek(new Date(2026, 9, 26)), { selectedDateKey: '2026-10-26', onSelectDay: () => {} });
    const loading = page.querySelector('#activeTimer');
    assert.ok(loading.classList.contains('hidden'));
    assert.equal(loading.textContent, '');
  });

  it('follows the selected view: at the top of the Weekly Summary and Worklog History, back below the progress in Daily', () => {
    for (const view of ['weekly', 'history']) {
      const { container, activeTimer } = renderPage(RUNNING_KAN_12, { view });
      const panel = container.querySelector(view === 'weekly' ? '#weeklySummaryView' : '#worklogHistoryView');
      assert.equal(panel.children[0], activeTimer);
    }
    const { container, activeTimer, selected } = renderPage(RUNNING_KAN_12);
    container.querySelector('#viewTab-weekly').click();
    assert.equal(container.querySelector('#weeklySummaryView').children[0], activeTimer);
    container.querySelector('#viewTab-history').click();
    assert.equal(container.querySelector('#worklogHistoryView').children[0], activeTimer);
    container.querySelector('#viewTab-daily').click();
    assert.deepEqual(classesOf(container.querySelector('#dailyView')), ['week-strip', 'week-progress', 'active-timer', 'day-panel']);
    assert.deepEqual(selected, ['weekly', 'history', 'daily'], 'the page still hears of each view chosen');
    assert.equal(container.querySelectorAll('.active-timer').length, 1, 'still one Active timer');
  });

  it('shows Resume and Stop while paused, with the time standing still', () => {
    const { container } = render({ ...RUNNING_KAN_12, accumulatedMs: 300_000, resumedAt: null });
    assert.deepEqual(headerButtons(container).map((b) => b.dataset.timerAction), ['resume', 'stop']);
    const elapsed = headerTimerOf(container).querySelector('.working-issue-elapsed');
    assert.equal(elapsed.textContent, '00:05:00');
    assert.ok(elapsed.classList.contains('is-paused'));
    assert.equal(headerTimerOf(container).textContent, 'Timer paused on KAN-12: 00:05:00');
    updateWorkingIssuesTimer(container, NOW + 60_000);
    assert.equal(elapsed.textContent, '00:05:00');
  });

  it('keeps the running time current, with My Work\'s row, in one update of the page', () => {
    const { container, activeTimer } = renderPage(RUNNING_KAN_12, { expanded: true });
    updateWorkingIssuesTimer(container, NOW + 1000);
    assert.equal(headerTimerOf(activeTimer).querySelector('.working-issue-elapsed').textContent, '01:02:04');
    assert.equal(bodyOf(container.querySelector('#workingIssues')).querySelector('.working-issue-elapsed').textContent, '01:02:04');
  });

  it('shows the timed issue as its key badge (a link to Jira) and summary, and just the key without a summary', () => {
    const { container, rerender } = render(RUNNING_KAN_12, { baseUrl: 'https://acme.atlassian.net' });
    assert.ok(!summaryOf(container).classList.contains('hidden'));
    assert.deepEqual(summaryOf(container).childNodes.map((n) => n.className), ['issue-key-badge', 'active-timer-summary-text']);
    assert.deepEqual(timedIssueOf(container), ['KAN-12', 'Fix the login page']);
    const key = summaryOf(container).querySelector('.issue-key-badge');
    assert.equal(key.tagName, 'A');
    assert.equal(key.getAttribute('href'), 'https://acme.atlassian.net/browse/KAN-12');
    assert.equal(key.getAttribute('target'), '_blank');
    assert.equal(summaryOf(container).getAttribute('title'), 'KAN-12: Fix the login page', 'in full when truncated');
    rerender({ ...RUNNING_KAN_12, issueId: '20001', issueKey: 'OPS-4', issueSummary: '' });
    assert.deepEqual(timedIssueOf(container), ['OPS-4', null]);
    assert.equal(summaryOf(container).getAttribute('title'), 'OPS-4');
  });

  it('names and links a timed issue on another Jira site, which keeps its own timer controls', () => {
    const other = siteId('cloud', 'https://other.atlassian.net');
    const { container } = render({ ...RUNNING_KAN_12, site: other }, { baseUrl: 'https://acme.atlassian.net' });
    assert.equal(summaryOf(container).querySelector('.issue-key-badge').getAttribute('href'), 'https://other.atlassian.net/browse/KAN-12');
    assert.equal(summaryOf(container).querySelector('.active-timer-site').textContent, 'other.atlassian.net');
    assert.equal(summaryOf(container).getAttribute('title'), 'KAN-12: Fix the login page (on other.atlassian.net)');
    assert.deepEqual(headerButtons(container).map((b) => b.dataset.timerAction), ['pause', 'stop']);
  });

  it('follows the timer to another issue, and is hidden without one', () => {
    const { container, rerender } = render(RUNNING_KAN_12);
    rerender({ ...RUNNING_KAN_12, issueId: '10013', issueKey: 'KAN-13', issueSummary: 'Write the release notes' });
    assert.deepEqual(timedIssueOf(container), ['KAN-13', 'Write the release notes']);
    assert.deepEqual(headerButtons(container).map((b) => b.dataset.issueKey), ['KAN-13', 'KAN-13']);

    rerender(null);
    assert.ok(headerTimerOf(container).classList.contains('hidden'));
    assert.equal(headerTimerOf(container).childNodes.length, 0);
    assert.ok(summaryOf(container).classList.contains('hidden'));
    assert.equal(summaryOf(container).childNodes.length, 0);
    assert.equal(summaryOf(container).getAttribute('title'), null);
  });

  it('calls the page\'s Pause, Resume, and Stop, without expanding or collapsing My Work', () => {
    const running = render(RUNNING_KAN_12);
    headerButtons(running.container)[0].click();
    headerButtons(running.container)[1].click();
    const paused = render({ ...RUNNING_KAN_12, resumedAt: null, accumulatedMs: 1000 });
    headerButtons(paused.container)[0].click();
    assert.deepEqual(running.calls, ['pause', 'stop']);
    assert.deepEqual(paused.calls, ['resume']);

    const { container, activeTimer } = renderPage(RUNNING_KAN_12, { expanded: false });
    headerButtons(activeTimer)[0].click();
    assert.ok(container.querySelector('#workingIssues').classList.contains('is-collapsed'));
  });

  it('ignores clicks while busy, and passes them on when unavailable, as the rows do', () => {
    const busy = render(RUNNING_KAN_12, { busy: true });
    assert.deepEqual(headerButtons(busy.container).map((b) => b.getAttribute('aria-disabled')), ['true', 'true']);
    headerButtons(busy.container)[1].click();
    assert.deepEqual(busy.calls, []);

    const off = render(RUNNING_KAN_12, { unavailable: 'The timer is turned off.' });
    assert.equal(headerButtons(off.container)[0].getAttribute('title'), 'The timer is turned off.');
    headerButtons(off.container)[1].click();
    assert.deepEqual(off.calls, ['stop']);
  });

  it('keeps focus from Pause to Resume, and gives it to the selected view\'s tab when the timer stops', () => {
    const { container, activeTimer, timer } = renderPage(RUNNING_KAN_12);
    headerButtons(activeTimer)[0].focus();
    renderActiveTimer(activeTimer, { ...timer, running: { ...RUNNING_KAN_12, resumedAt: null, accumulatedMs: 1000 } });
    assert.equal(document.activeElement, headerButtons(activeTimer)[0]);
    assert.equal(document.activeElement.dataset.timerAction, 'resume');

    headerButtons(activeTimer)[1].focus();
    renderActiveTimer(activeTimer, { ...timer, running: null });
    assert.equal(document.activeElement, container.querySelector('#viewTab-daily'));
  });

  it('leaves focus elsewhere alone', () => {
    const { container, activeTimer, timer } = renderPage(RUNNING_KAN_12);
    const tab = container.querySelector('#viewTab-weekly');
    tab.focus();
    renderActiveTimer(activeTimer, { ...timer, running: null });
    assert.equal(document.activeElement, tab);
  });

  it('is laid out compactly: the label on one line, the timed issue (truncating) and controls on the next', () => {
    const css = readFileSync(new URL('../options.css', import.meta.url), 'utf8');
    const rule = (selector) => css.match(new RegExp(`\\n${selector.replace(/[.]/g, '\\.')} \\{([^}]*)\\}`))[1];
    assert.doesNotMatch(rule('.working-issues-header'), /grid/, 'the header: the button alone');
    const container = rule('.active-timer');
    for (const declaration of ['display: flex;', 'flex-direction: column;', 'border: 1px solid var(--success-border);', 'border-radius: var(--radius-md);']) {
      assert.ok(container.includes(declaration), declaration);
    }
    assert.doesNotMatch(container, /background|shadow/, 'no decoration beyond the border');
    assert.doesNotMatch(container, /margin/, 'spaced by its view\'s gap, as the progress and the day are');
    assert.match(rule('.active-timer.is-paused'), /border-color: var\(--border-color\);/);
    const row = rule('.active-timer-row');
    for (const declaration of ['display: flex;', 'align-items: center;']) {
      assert.ok(row.includes(declaration), declaration);
    }
    assert.doesNotMatch(row, /flex-wrap/, 'never wraps: the issue truncates instead');
    const controls = rule('.active-timer-controls');
    for (const declaration of ['display: inline-flex;', 'margin-left: auto;', 'white-space: nowrap;']) {
      assert.ok(controls.includes(declaration), declaration);
    }
    const summary = rule('.active-timer-summary');
    for (const declaration of ['display: flex;', 'flex: 1 1 auto;', 'min-width: 0;']) {
      assert.ok(summary.includes(declaration), declaration);
    }
    assert.match(css, /\n\.active-timer-controls,\n\.active-timer-summary \.issue-key-badge \{\n  flex-shrink: 0;/,
      'the controls and key never shrink');
    assert.doesNotMatch(summary, /justify-content/, 'the issue starts on the left');
    const text = rule('.active-timer-summary-text');
    for (const declaration of ['min-width: 0;', 'overflow: hidden;', 'text-overflow: ellipsis;', 'white-space: nowrap;']) {
      assert.ok(text.includes(declaration), declaration);
    }
    assert.doesNotMatch(css, /active-timer[^{]*\{[^}]*position: absolute/);
    assert.doesNotMatch(css, /working-issues-(active-)?timer/, 'nothing of the timer left in My Work');
  });

  it('colors the time green while running and muted while paused, Stop red, and Pause and Resume neutral', () => {
    const css = readFileSync(new URL('../options.css', import.meta.url), 'utf8');
    const rule = (selector) => css.match(new RegExp(`\\n${selector.replace(/[.[\]]/g, '\\$&')} \\{([^}]*)\\}`))[1];
    assert.ok(rule('.working-issue-elapsed').includes('color: var(--success);'));
    assert.ok(rule('.working-issue-elapsed.is-paused').includes('color: var(--text-subtle);'));
    assert.ok(rule('.working-issue-timer-btn.is-running').includes('color: var(--danger);'));
    assert.doesNotMatch(css, /data-timer-action="(pause|resume)"\]/, 'Pause and Resume keep the neutral button style');
  });
});

describe('browser-api - storage changes', () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('reports set and remove on the in-memory area, with old and new values, after the change', async () => {
    const area = createMemoryStorageArea({ a: 1 });
    const seen = [];
    const readsInListener = [];
    area.onChanged.addListener((changes) => {
      seen.push(changes);
      // The change is already in place when listeners hear of it.
      area.get('a').then((value) => readsInListener.push(value));
    });

    await area.set({ a: 2, b: 3 });
    await settle();
    await area.remove(['a', 'missing']);
    await settle();

    assert.deepEqual(seen, [
      { a: { oldValue: 1, newValue: 2 }, b: { newValue: 3 } },
      { a: { oldValue: 2 } }
    ]);
    assert.deepEqual(readsInListener, [{ a: 2 }, {}]);
  });

  it('stops reporting to a removed listener', async () => {
    const area = createMemoryStorageArea();
    let calls = 0;
    const listener = () => calls++;
    area.onChanged.addListener(listener);
    area.onChanged.removeListener(listener);
    await area.set({ a: 1 });
    await settle();
    assert.equal(calls, 0);
  });

  it('watches the browser\'s storage.onChanged for local changes only, and can stop', () => {
    const listeners = new Set();
    const api = {
      storage: {
        local: createMemoryStorageArea(),
        onChanged: { addListener: (fn) => listeners.add(fn), removeListener: (fn) => listeners.delete(fn) }
      }
    };
    const platform = createPlatform(api, {});
    const seen = [];

    const stop = platform.watchStorage((changes) => seen.push(changes));
    for (const fn of listeners) {
      fn({ timeTracking: { newValue: 1 } }, 'local');
      fn({ timeTracking: { newValue: 2 } }, 'sync');
      fn({ timeTracking: { newValue: 3 } }, 'session');
    }
    stop();

    assert.deepEqual(seen, [{ timeTracking: { newValue: 1 } }]);
    assert.equal(listeners.size, 0);
  });

  it('watches the in-memory area outside an extension', async () => {
    const platform = createPlatform(null, {});
    const seen = [];
    const stop = platform.watchStorage((changes) => seen.push(Object.keys(changes)));

    await platform.storage.set({ timeTracking: {} });
    await settle();
    stop();
    await platform.storage.set({ timeTracking: { version: 1 } });
    await settle();

    assert.deepEqual(seen, [['timeTracking']]);
  });
});

describe('Timer - running issue missing from the list', () => {
  let restoreDocument;
  before(() => { restoreDocument = installFakeDocument(); });
  after(() => restoreDocument());

  // Started from the Log work panel: not in progress, not logged this week, so Jira doesn't list it.
  const RUNNING_KAN_10 = { id: 'r2', site: SITE, issueId: '10010', issueKey: 'KAN-10', issueSummary: 'Update the onboarding guide', startedAt: NOW - 203_000 };
  const rowsOf = (section) => section.querySelectorAll('.working-issue');
  const keysOf = (section) => rowsOf(section).map((row) => row.querySelector('.issue-key-badge').textContent);

  it('lists the running issue first, from the timer\'s record, with Stop and its elapsed time', () => {
    const section = document.createElement('section');
    renderWorkingIssues(section, { state: READY, expanded: true, baseUrl: 'https://acme.atlassian.net', onLogWork: () => {}, ...timerOptions({ running: RUNNING_KAN_10 }) });

    assert.deepEqual(keysOf(section), ['KAN-10', 'KAN-12', 'KAN-13']);
    const row = rowsOf(section)[0];
    assert.ok(row.classList.contains('is-timer-only'));
    assert.equal(row.querySelector('.working-issue-summary').textContent, 'Update the onboarding guide');
    assert.equal(row.querySelector('.issue-key-badge').getAttribute('href'), 'https://acme.atlassian.net/browse/KAN-10');
    assert.ok(row.querySelector('.working-issue-timer-btn[data-timer-action="stop"]'));
    assert.equal(row.querySelector('.working-issue-elapsed').textContent, '00:03:23');
    assert.ok(row.querySelector('.working-issue-log-btn'), 'work can be logged on it, on the same site');

    updateWorkingIssuesTimer(section, NOW + 10_000);
    assert.equal(row.querySelector('.working-issue-elapsed').textContent, '00:03:33');
  });

  it('doesn\'t list the running issue twice when Jira lists it', () => {
    const section = document.createElement('section');
    renderWorkingIssues(section, { state: READY, expanded: true, ...timerOptions({ running: RUNNING_KAN_12 }) });
    assert.deepEqual(keysOf(section), ['KAN-12', 'KAN-13']);
    assert.equal(section.querySelector('.is-timer-only'), null);
  });

  it('matches by issue ID: a key change (moved issue) isn\'t a second row', () => {
    const section = document.createElement('section');
    renderWorkingIssues(section, { state: READY, expanded: true, ...timerOptions({ running: { ...RUNNING_KAN_12, issueKey: 'OLD-7' } }) });
    assert.deepEqual(keysOf(section), ['KAN-12', 'KAN-13']);
  });

  it('lists the same key from another Jira site separately, linked to that site, without Log work', () => {
    const otherSite = { ...RUNNING_KAN_12, site: siteId('server', 'https://jira.example.com') };
    const { timer, calls } = timerOptions({ running: otherSite });
    const section = document.createElement('section');
    renderWorkingIssues(section, { state: READY, expanded: true, onLogWork: () => {}, timer });

    assert.deepEqual(keysOf(section), ['KAN-12', 'KAN-12', 'KAN-13']);
    const [running, listed] = rowsOf(section);
    assert.equal(running.querySelector('.issue-key-badge').getAttribute('href'), 'https://jira.example.com/browse/KAN-12');
    assert.equal(running.querySelector('.working-issue-log-btn'), null);
    assert.ok(running.querySelector('.working-issue-timer-btn[data-timer-action="stop"]'));
    assert.equal(listed.querySelector('.working-issue-timer-btn').dataset.timerAction, 'start');

    // Each button acts on its own row, though the keys match.
    listed.querySelector('.working-issue-timer-btn').click();
    running.querySelector('.working-issue-timer-btn[data-timer-action="stop"]').click();
    assert.deepEqual(calls.started, ['KAN-12']);
    assert.equal(calls.stopped, 1);
  });

  it('shows what it has when the summary is missing (and never a status)', () => {
    const section = document.createElement('section');
    renderWorkingIssues(section, { state: READY, expanded: true, ...timerOptions({ running: { ...RUNNING_KAN_10, issueSummary: '' } }) });
    const row = rowsOf(section)[0];
    assert.equal(row.querySelector('.issue-key-badge').textContent, 'KAN-10');
    assert.equal(row.querySelector('.working-issue-summary').textContent, '');
    assert.equal(row.querySelector('.issue-status'), null);
  });

  it('lists it while Jira\'s issues load or fail, and not without a timer', () => {
    for (const state of [{ status: 'loading' }, { status: 'error', message: 'Server error' }]) {
      const section = document.createElement('section');
      renderWorkingIssues(section, { state, expanded: true, ...timerOptions({ running: RUNNING_KAN_10 }) });
      assert.deepEqual(keysOf(section), ['KAN-10']);
    }
    const plain = document.createElement('section');
    renderWorkingIssues(plain, { state: READY, expanded: true });
    assert.deepEqual(keysOf(plain), ['KAN-12', 'KAN-13']);
  });
});

describe('Timer - pause and resume controls', () => {
  let restoreDocument;
  before(() => { restoreDocument = installFakeDocument(); });
  after(() => restoreDocument());

  // Running for 5 minutes banked before a pause, and 2 more since resuming.
  const RUNNING = { ...RUNNING_KAN_12, accumulatedMs: 300_000, resumedAt: NOW - 120_000 };
  const PAUSED = { ...RUNNING_KAN_12, accumulatedMs: 300_000, resumedAt: null };
  const controls = (section, key) => bodyOf(section).querySelectorAll('.working-issue-timer-btn').filter((b) => b.dataset.issueKey === key);

  function render(running, extra = {}) {
    const calls = [];
    const section = document.createElement('section');
    renderWorkingIssues(section, {
      state: READY, expanded: true,
      ...timerOptions({ running, onPause: () => calls.push('pause'), onResume: () => calls.push('resume'), onStop: () => calls.push('stop'), ...extra })
    });
    return { section, calls };
  }

  it('shows Pause and Stop on the running issue, with labels and tooltips', () => {
    const { section } = render(RUNNING);
    const [pause, stop] = controls(section, 'KAN-12');
    assert.deepEqual([pause.dataset.timerAction, stop.dataset.timerAction], ['pause', 'stop']);
    assert.deepEqual([pause.getAttribute('aria-label'), pause.getAttribute('title')], ['Pause the timer on KAN-12', 'Pause timer']);
    assert.deepEqual([stop.getAttribute('aria-label'), stop.getAttribute('title')], ['Stop the timer on KAN-12', 'Stop timer']);
    assert.match(toHtml(pause), /<rect x="6" y="5" width="4" height="14" rx="1"><\/rect><rect x="14" y="5"/);
    assert.equal(bodyOf(section).querySelector('.working-issue-elapsed').textContent, '00:07:00');
    // Other issues: Start only.
    assert.deepEqual(controls(section, 'KAN-13').map((b) => b.dataset.timerAction), ['start']);
  });

  it('shows Resume and Stop while paused, with the time standing still', () => {
    const { section } = render(PAUSED);
    const [resume, stop] = controls(section, 'KAN-12');
    assert.deepEqual([resume.dataset.timerAction, stop.dataset.timerAction], ['resume', 'stop']);
    assert.deepEqual([resume.getAttribute('aria-label'), resume.getAttribute('title')], ['Resume the timer on KAN-12', 'Resume timer']);
    assert.match(toHtml(resume), /<polygon points="7 4 20 12 7 20 7 4">/);

    const elapsed = bodyOf(section).querySelector('.working-issue-elapsed');
    assert.equal(elapsed.textContent, '00:05:00');
    assert.ok(elapsed.classList.contains('is-paused'));
    updateWorkingIssuesTimer(section, NOW + 3_600_000);
    assert.equal(elapsed.textContent, '00:05:00', 'a paused time doesn\'t move');
  });

  it('keeps a running time current from what it banked and when it resumed', () => {
    const { section } = render(RUNNING);
    updateWorkingIssuesTimer(section, NOW + 30_000);
    assert.equal(bodyOf(section).querySelector('.working-issue-elapsed').textContent, '00:07:30');
  });

  it('calls Pause, Resume, and Stop', () => {
    const running = render(RUNNING);
    controls(running.section, 'KAN-12')[0].click();
    controls(running.section, 'KAN-12')[1].click();
    const paused = render(PAUSED);
    controls(paused.section, 'KAN-12')[0].click();
    assert.deepEqual(running.calls, ['pause', 'stop']);
    assert.deepEqual(paused.calls, ['resume']);
  });

  it('keeps focus in place from Pause to Resume, and moves it from Stop to Start', () => {
    const section = document.createElement('section');
    const opts = (running) => ({ state: READY, expanded: true, ...timerOptions({ running }) });
    renderWorkingIssues(section, opts(RUNNING));
    controls(section, 'KAN-12')[0].focus();
    renderWorkingIssues(section, opts(PAUSED));
    assert.equal(document.activeElement.dataset.timerAction, 'resume');

    controls(section, 'KAN-12')[1].focus();
    renderWorkingIssues(section, opts(null));
    assert.equal(document.activeElement.dataset.timerAction, 'start');
    assert.equal(document.activeElement.dataset.issueKey, 'KAN-12');
  });

  it('marks Start for the solid blue style, and Pause, Resume, and Stop not', () => {
    const running = render(RUNNING).section;
    const paused = render(PAUSED).section;
    const actions = (section) => bodyOf(section).querySelectorAll('.working-issue-timer-btn').map((b) => b.dataset.timerAction);
    assert.deepEqual(actions(running), ['pause', 'stop', 'start']);
    assert.deepEqual(actions(paused), ['resume', 'stop', 'start']);
    const css = readFileSync(new URL('../options.css', import.meta.url), 'utf8');
    assert.match(css, /\.working-issue-timer-btn\[data-timer-action="start"\] \{\s*color: #ffffff;\s*background-color: var\(--primary\);/);
    assert.doesNotMatch(css, /data-timer-action="(pause|resume|stop)"/);
  });

  it('lists a paused issue Jira doesn\'t list, with Resume and Stop', () => {
    const elsewhere = { ...PAUSED, issueId: '10099', issueKey: 'KAN-99' };
    const { section } = render(elsewhere);
    const row = section.querySelector('.is-timer-only');
    assert.equal(row.querySelector('.issue-key-badge').textContent, 'KAN-99');
    assert.deepEqual(row.querySelectorAll('.working-issue-timer-btn').map((b) => b.dataset.timerAction), ['resume', 'stop']);
  });
});

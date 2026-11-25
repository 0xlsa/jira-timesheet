import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDocument } from './support/fakeDom.js';
import { h } from '../src/ui/dom.js';
import { renderWorkingIssues } from '../src/ui/weekView.js';
import { renderPendingWorklogs, timerBlockedReason } from '../src/ui/pendingWorklogs.js';
import {
  createTimeTrackingStore, elapsedSeconds, normalizeTimeTracking, siteId, STALE_SUBMISSION_MS, TIME_TRACKING_KEY
} from '../src/timer/timeTrackingStore.js';
import { createTimerController } from '../src/timer/timerController.js';
import { createMemoryStorageArea } from '../src/compat/browser-api.js';
import { submitPendingWorklog } from '../src/worklog/pendingSubmission.js';

const SITE = siteId('cloud', 'https://acme.atlassian.net');
const OTHER_SITE = siteId('server', 'https://jira.example.com');
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
// The pending worklog was logged on Monday at 09:15 for 1h 30m; it's continued on Wednesday at 14:00.
const STARTED = new Date(2026, 9, 26, 9, 15).getTime();
const NOW = new Date(2026, 9, 28, 14, 0).getTime();

const KAN_1 = { site: SITE, issueId: '10001', issueKey: 'KAN-1', issueSummary: 'Fix the login page' };
const KAN_2 = { site: SITE, issueId: '10002', issueKey: 'KAN-2', issueSummary: 'Write the docs' };

const pendingEntry = (overrides = {}) => ({
  id: 'p1', ...KAN_1, startedAt: STARTED, stoppedAt: STARTED + 90 * MINUTE, timeSpentSeconds: 90 * 60,
  comment: 'Investigating the login timeout', ...overrides
});

function createSerialLock() {
  let tail = Promise.resolve();
  return { run(fn) { const r = tail.then(() => fn()); tail = r.catch(() => {}); return r; } };
}

/** A store over in-memory storage holding `state`, with a clock the test moves. */
async function setup(state = {}) {
  const storage = createMemoryStorageArea();
  await storage.set({ [TIME_TRACKING_KEY]: { version: 2, running: null, pending: [], ...state } });
  let clock = NOW;
  let n = 0;
  const store = createTimeTrackingStore(storage, { lock: createSerialLock(), now: () => clock, newId: () => `id-${++n}` });
  const stored = async () => normalizeTimeTracking((await storage.get(TIME_TRACKING_KEY))[TIME_TRACKING_KEY]);
  return { store, storage, stored, advance: (ms) => { clock += ms; } };
}

describe('timeTrackingStore - starting a timer from a Pending worklog', () => {
  it('turns the worklog into the running timer, keeping its issue, start, comment, and duration', async () => {
    const { store, stored } = await setup({ pending: [pendingEntry()] });
    const { running, stopped, resumed, state } = await store.startFromPending('p1', { site: SITE });
    assert.deepEqual(running, {
      id: 'id-1', ...KAN_1, startedAt: STARTED, accumulatedMs: 90 * MINUTE, resumedAt: NOW,
      comment: 'Investigating the login timeout'
    });
    assert.equal(stopped, null);
    assert.equal(resumed.id, 'p1');
    assert.deepEqual(state.pending, [], 'it leaves the Worklog Queue: never both a row and the timer');
    assert.deepEqual(await stored(), state);
    assert.equal(elapsedSeconds(running, NOW), 90 * 60, 'the timer shows 1h 30m at once');
  });

  it('stops back into one Pending worklog with the time added, its start and comment kept', async () => {
    const { store, advance } = await setup({ pending: [pendingEntry()] });
    await store.startFromPending('p1', { site: SITE });
    advance(20 * MINUTE);
    const { stopped, state } = await store.stop();
    assert.deepEqual({ ...stopped, id: undefined }, {
      id: undefined, ...KAN_1, startedAt: STARTED, stoppedAt: NOW + 20 * MINUTE, timeSpentSeconds: 110 * 60,
      comment: 'Investigating the login timeout'
    });
    assert.equal(stopped.classification, undefined, 'under Pending');
    assert.deepEqual(state.pending, [stopped], 'one worklog: no duplicate');
    assert.equal(state.running, null);
  });

  it('keeps the time through a pause and a resume', async () => {
    const { store, advance } = await setup({ pending: [pendingEntry()] });
    await store.startFromPending('p1', { site: SITE });
    advance(10 * MINUTE);
    await store.pause();
    advance(HOUR);
    await store.resume();
    advance(5 * MINUTE);
    const { stopped } = await store.stop();
    assert.equal(stopped.timeSpentSeconds, (90 + 15) * 60, 'paused time never counts');
  });

  it('stops a timer on another issue first, into a Pending worklog of its own, in the same write', async () => {
    const { store, storage, advance } = await setup({ pending: [pendingEntry({ id: 'p2', ...KAN_2 })] });
    await store.start(KAN_1);
    advance(25 * MINUTE);
    const writes = [];
    const set = storage.set.bind(storage);
    storage.set = async (items) => { writes.push(items); return set(items); };
    const { running, stopped, state } = await store.startFromPending('p2', { site: SITE });
    assert.equal(writes.length, 1);
    assert.equal(running.issueKey, 'KAN-2');
    assert.deepEqual([stopped.issueKey, stopped.timeSpentSeconds], ['KAN-1', 25 * 60]);
    assert.deepEqual(state.pending.map((p) => p.issueKey), ['KAN-1'], 'only the stopped timer is pending now');
  });

  it('stops a paused timer on the same issue first, as a start from the Log work form does', async () => {
    const { store, advance } = await setup({ pending: [pendingEntry()] });
    await store.start(KAN_1);
    advance(10 * MINUTE);
    await store.pause();
    const { running, stopped, state } = await store.startFromPending('p1', { site: SITE });
    assert.deepEqual([stopped.issueKey, stopped.timeSpentSeconds], ['KAN-1', 10 * 60]);
    assert.equal(running.accumulatedMs, 90 * MINUTE);
    assert.deepEqual(state.pending, [stopped]);
  });

  it('leaves out an empty comment', async () => {
    const { store } = await setup({ pending: [pendingEntry({ comment: '' })] });
    const { running } = await store.startFromPending('p1', { site: SITE });
    assert.equal('comment' in running, false);
  });

  it('forgets a failed submission (nothing reached Jira)', async () => {
    const { store, advance } = await setup({ pending: [pendingEntry({ submission: { state: 'failed', at: NOW - 1000, message: 'No' } })] });
    await store.startFromPending('p1', { site: SITE });
    advance(MINUTE);
    const { stopped } = await store.stop();
    assert.equal(stopped.submission, undefined);
  });

  it('refuses, changing nothing, a worklog that is gone, set aside, being submitted, maybe in Jira, on another site, or later than now', async () => {
    const cases = [
      ['missing', [], 'PENDING_NOT_FOUND'],
      ['on hold', [pendingEntry({ classification: 'on-hold' })], 'INVALID_CLASSIFICATION'],
      ['custom group', [pendingEntry({ classification: 'group-abc' })], 'INVALID_CLASSIFICATION'],
      ['submitting', [pendingEntry({ submission: { state: 'submitting', at: NOW - 1000 } })], 'SUBMISSION_IN_PROGRESS'],
      ['uncertain', [pendingEntry({ submission: { state: 'uncertain', at: NOW - 1000 } })], 'SUBMISSION_UNCERTAIN'],
      ['stale submission', [pendingEntry({ submission: { state: 'submitting', at: NOW - STALE_SUBMISSION_MS - 1 } })], 'SUBMISSION_UNCERTAIN'],
      ['other site', [pendingEntry({ site: OTHER_SITE })], 'OTHER_SITE'],
      ['future', [pendingEntry({ startedAt: NOW + HOUR, stoppedAt: NOW + 2 * HOUR, timeSpentSeconds: 3600 })], 'INVALID_TIMER_START']
    ];
    for (const [name, pending, code] of cases) {
      const { store, stored } = await setup({ pending });
      const before = await stored();
      await assert.rejects(store.startFromPending('p1', { site: SITE }), (err) => err.code === code, name);
      assert.deepEqual(await stored(), before, `${name}: nothing changed`);
    }
  });
});

describe('Timer controller - starting from a Pending worklog', () => {
  async function createPage(state) {
    const { store, stored, advance } = await setup(state);
    const errors = [];
    const controller = createTimerController({
      createStore: () => store, watchStorage: () => () => {}, onChange: () => {}, onTick: () => {},
      onError: (message) => errors.push(message), logError: () => {}, setInterval: () => 1, clearInterval: () => {}
    });
    await controller.init();
    return { controller, errors, stored, advance };
  }

  it('starts the timer and shows the new state', async () => {
    const page = await createPage({ pending: [pendingEntry()] });
    assert.equal(await page.controller.startFromPending('p1', SITE), true);
    const { running, pending } = page.controller.getState().tracking;
    assert.equal(running.issueKey, 'KAN-1');
    assert.deepEqual(pending, []);
    assert.deepEqual(page.errors, []);
  });

  it('shows why a refused start changed nothing', async () => {
    const page = await createPage({ pending: [pendingEntry({ classification: 'on-hold' })] });
    assert.equal(await page.controller.startFromPending('p1', SITE), false);
    assert.match(page.errors[0], /isn't under Pending/);
    assert.equal(page.controller.getState().tracking.running, null);
  });

  it('continues into the existing submission flow: stop, then submit once, to the original date', async () => {
    const page = await createPage({ pending: [pendingEntry()] });
    await page.controller.startFromPending('p1', SITE);
    page.advance(30 * MINUTE);
    await page.controller.stop();
    const [entry] = page.controller.getState().tracking.pending;
    assert.equal(entry.timeSpentSeconds, 120 * 60);

    const created = [];
    const client = {
      createWorklog: async (issue, worklog) => { created.push([issue, worklog]); return { id: '900', ...worklog }; }
    };
    const result = await submitPendingWorklog({
      timer: page.controller, client, id: entry.id, site: SITE,
      expected: { startedAt: entry.startedAt, timeSpentSeconds: entry.timeSpentSeconds, comment: entry.comment }
    });
    assert.equal(result.status, 'submitted');
    assert.equal(created.length, 1, 'one Jira worklog');
    assert.equal(created[0][0], '10001');
    assert.equal(created[0][1].started.getTime(), STARTED, 'the worklog keeps its original date and time');
    assert.equal(created[0][1].timeSpentSeconds, 120 * 60);
    assert.equal(created[0][1].comment, 'Investigating the login timeout');
    assert.deepEqual(page.controller.getState().tracking.pending, [], 'it leaves the Worklog Queue');
  });
});

describe('Worklog Queue - Start timer on Pending rows', () => {
  let restoreDocument;
  before(() => { restoreDocument = installFakeDocument(); });
  after(() => restoreDocument());

  const ENTRIES = [
    pendingEntry(),
    pendingEntry({ id: 'p2', ...KAN_2, classification: 'on-hold' }),
    pendingEntry({ id: 'p3', site: OTHER_SITE, issueKey: 'OPS-4' })
  ];

  function renderQueue({ tab, timer = {}, entries = ENTRIES } = {}) {
    const started = [];
    const fragment = renderPendingWorklogs({
      entries, site: SITE, now: NOW, tab, onEdit: () => {}, onDiscard: () => {},
      timer: { running: null, busy: false, unavailable: '', onStart: (id) => started.push(id), ...timer }
    });
    const root = h('div', {}, fragment);
    const button = (id) => root.querySelector(`.pending-timer-btn[data-pending-id="${id}"]`);
    return { root, started, button };
  }

  it('puts a play button first among a Pending row\'s actions, and calls back with its ID', () => {
    const { root, started, button } = renderQueue();
    assert.ok(button('p1').parentNode.children[0] === button('p1'), 'first among the actions');
    assert.ok(button('p1').parentNode.classList.contains('worklog-actions'));
    assert.equal(button('p1').title, 'Start timer');
    assert.equal(button('p1').getAttribute('aria-disabled'), null);
    assert.ok(button('p1').querySelector('polygon'), 'the Issues rows\' play icon');
    button('p1').click();
    assert.deepEqual(started, ['p1']);
  });

  it('offers it on Pending only: not On Hold, nor without the timer', () => {
    assert.equal(renderQueue({ tab: 'on-hold' }).root.querySelector('.pending-timer-btn'), null);
    const root = h('div', {}, renderPendingWorklogs({ entries: ENTRIES, site: SITE, now: NOW, onEdit: () => {}, onDiscard: () => {} }));
    assert.equal(root.querySelector('.pending-timer-btn'), null);
  });

  it('says it stops the timer running on another issue', () => {
    const { button } = renderQueue({ timer: { running: { ...KAN_2, id: 'r1', startedAt: NOW, accumulatedMs: 0, resumedAt: NOW } } });
    assert.equal(button('p1').title, 'Start timer (stops the timer on KAN-2)');
  });

  it('waits, marked disabled, while a timer change is in progress', () => {
    const { started, button } = renderQueue({ timer: { busy: true } });
    assert.equal(button('p1').getAttribute('aria-disabled'), 'true');
    button('p1').click();
    assert.deepEqual(started, []);
  });

  it('is marked disabled, saying why, for another site; a click still asks, for the page to say why', () => {
    const { started, button } = renderQueue();
    assert.equal(button('p3').getAttribute('aria-disabled'), 'true');
    assert.match(button('p3').title, /Connect to that Jira site/);
    button('p3').click();
    assert.deepEqual(started, ['p3']);
  });

  it('gives a reason for each state the timer can\'t start from', () => {
    const timer = { unavailable: '' };
    assert.equal(timerBlockedReason(pendingEntry(), SITE, null, NOW, timer), '');
    assert.equal(timerBlockedReason(pendingEntry(), SITE, 'failed', NOW, timer), '');
    assert.equal(timerBlockedReason(pendingEntry(), SITE, null, NOW, { unavailable: 'Off' }), 'Off');
    assert.match(timerBlockedReason(pendingEntry(), SITE, 'submitting', NOW, timer), /Being submitted/);
    assert.match(timerBlockedReason(pendingEntry(), SITE, 'uncertain', NOW, timer), /may already have it/);
    assert.match(timerBlockedReason(pendingEntry({ startedAt: NOW + 1 }), SITE, null, NOW, timer), /later than now/);
  });

  it('is passed through My Work, and focus goes to the Worklog Queue header once the row leaves', () => {
    const section = h('section', { id: 'workingIssues' });
    const options = (entries) => ({
      state: { status: 'ready', issues: [] }, expanded: true, baseUrl: 'https://acme.atlassian.net',
      timer: { site: SITE, running: null, now: NOW, onStart: () => {}, onStop: () => {} },
      pending: { entries, site: SITE, now: NOW, onEdit: () => {}, onDiscard: () => {}, timer: { running: null, onStart: () => {} } }
    });
    renderWorkingIssues(section, options([pendingEntry()]));
    const play = section.querySelector('.pending-timer-btn');
    assert.ok(play);
    play.focus();
    renderWorkingIssues(section, options([]));
    assert.ok(document.activeElement === section.querySelector('#workingIssuesGroupToggle-pending'), 'focus on the Worklog Queue header');
  });

  it('is styled as the row\'s other compact actions, in primary blue', () => {
    const css = readFileSync(new URL('../options.css', import.meta.url), 'utf8');
    assert.match(css, /\.pending-timer-btn,\n\.pending-submit-btn,/);
    assert.match(css, /\.pending-timer-btn \{\n {2}color: var\(--primary\);/);
    assert.match(css, /\.pending-timer-btn\[aria-disabled="true"\],/);
  });
});

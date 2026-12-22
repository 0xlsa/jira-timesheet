import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDocument } from './support/fakeDom.js';
import { createMutex, createTestArea } from './support/testStorage.js';
import { h } from '../src/ui/dom.js';
import { renderWorkingIssues } from '../src/ui/weekView.js';
import { createConnectionsStore, activeConnection, connectionSite, workspacePending } from '../src/settings/connections.js';
import { createTimeTrackingStore, siteId, TIME_TRACKING_KEY } from '../src/timer/timeTrackingStore.js';
import { createTimerController } from '../src/timer/timerController.js';

// The Worklog Queue is My Work's group beside Issues, on every connection: the active connection's
// pending worklogs, its empty state when it has none, and the other connections' worklogs kept in
// storage, out of sight. It's left out only while the timer's data can't be read.

const T0 = Date.UTC(2026, 11, 7, 9, 0, 0);
const MINUTE = 60_000;
const ACME = { deploymentType: 'cloud', baseUrl: 'https://acme.atlassian.net', email: 'dev@acme.example', token: 'acme-token' };
const DC = { deploymentType: 'server', baseUrl: 'https://jira.acme.example', token: 'dc-pat' };
const BETA = { deploymentType: 'cloud', baseUrl: 'https://beta.atlassian.net', email: 'dev@beta.example', token: 'beta-token' };
const SITE_ACME = siteId('cloud', ACME.baseUrl);
const SITE_DC = siteId('server', DC.baseUrl);

const worklog = (id, site, key, overrides = {}) => ({
  id, site, issueId: String(10000 + Number(id.replace(/\D/g, ''))), issueKey: key, issueSummary: `Work on ${key}`,
  startedAt: T0 - 120 * MINUTE, stoppedAt: T0 - 90 * MINUTE, timeSpentSeconds: 1800, comment: '', ...overrides
});
const PENDING = [
  worklog('p1', SITE_ACME, 'KAN-1'),
  worklog('p2', SITE_DC, 'OPS-2'),
  worklog('p3', SITE_ACME, 'KAN-3', { classification: 'on-hold' }),
  worklog('p4', SITE_DC, 'OPS-4', { classification: 'on-hold' })
];
const OPTIONS_JS = readFileSync(new URL('../options.js', import.meta.url), 'utf8');

/** One browser's storage: three connections (Beta with nothing queued), and the queue. */
async function setup() {
  const area = createTestArea();
  const lock = createMutex();
  let ids = 0;
  const connections = createConnectionsStore(area, { lock, newId: () => `c${++ids}` });
  for (const connection of [DC, BETA, ACME]) await connections.save(connection);
  await area.set({ [TIME_TRACKING_KEY]: { version: 2, running: null, pending: structuredClone(PENDING) } });
  const timer = createTimeTrackingStore(area, { lock, now: () => T0, newId: () => `t${++ids}` });
  const section = h('section', { id: 'workingIssues' });
  const calls = { edited: [], discarded: [], submitted: [], menus: [] };
  /** Draws My Work as the page does (pendingOptions()): the active connection's queue. */
  async function draw(tab = 'ready') {
    const registry = await connections.load();
    const site = connectionSite(activeConnection(registry));
    const tracking = await timer.load();
    renderWorkingIssues(section, {
      state: { status: 'ready', issues: [] },
      expanded: true,
      baseUrl: activeConnection(registry).baseUrl,
      pending: {
        entries: workspacePending(tracking, site), site, now: T0, tab, groups: [],
        onEdit: (id) => calls.edited.push(id),
        onDiscard: (id) => calls.discarded.push(id),
        onSubmit: (id) => calls.submitted.push(id),
        onSelectTab: () => {},
        onMenu: (id) => calls.menus.push(id)
      }
    });
    return site;
  }
  const idOf = async (baseUrl) => (await connections.load()).connections.find((c) => c.baseUrl === baseUrl).id;
  return { area, connections, timer, section, calls, draw, idOf };
}

const group = (section) => section.querySelector('#workingIssuesGroup-pending');
const rows = (section) => group(section).querySelectorAll('.pending-worklog').map((row) => row.dataset.pendingId);
const groupTitles = (section) => section.querySelectorAll('.working-issues-group-title').map((t) => t.textContent);

describe('Worklog Queue - one per Jira connection, in My Work', () => {
  let restoreDocument;
  before(() => { restoreDocument = installFakeDocument(); });
  after(() => restoreDocument());

  it('shows the Worklog Queue beside Issues even when the connection has nothing queued, with its empty state (1)', async () => {
    const { connections, draw, idOf, section } = await setup();
    await connections.activate(await idOf(BETA.baseUrl));
    await draw();
    assert.deepEqual(groupTitles(section).map((t) => t.replace(/ \(\d+\)$/, '')).sort(), ['Issues', 'Worklog Queue']);
    assert.ok(group(section), 'the Worklog Queue group');
    assert.deepEqual(rows(section), []);
    assert.match(group(section).querySelector('.working-issues-empty').textContent, /^No pending worklogs\./);
  });

  it('lists the active connection\'s worklogs, in its Pending and On Hold tabs, and none of another\'s (2, 3)', async () => {
    const { draw, section } = await setup();
    assert.equal(await draw(), SITE_ACME, 'the last saved connection is in use');
    assert.deepEqual(rows(section), ['p1']);
    assert.deepEqual(group(section).querySelectorAll('.pending-tab').map((t) => t.textContent), ['Pending (1)', 'On Hold (1)']);
    await draw('on-hold');
    assert.deepEqual(rows(section), ['p3']);
    assert.ok(!group(section).textContent.includes('OPS-'), 'nothing from Data Center');
  });

  it('switching connections shows the other queue at once, and switching back shows the first again, nothing lost (4)', async () => {
    const { connections, draw, idOf, section, area } = await setup();
    await draw();
    await connections.activate(await idOf(DC.baseUrl));
    assert.equal(await draw(), SITE_DC);
    assert.deepEqual(rows(section), ['p2']);
    await draw('on-hold');
    assert.deepEqual(rows(section), ['p4']);
    await connections.activate(await idOf(ACME.baseUrl));
    await draw();
    assert.deepEqual(rows(section), ['p1']);
    assert.deepEqual(area.snapshot()[TIME_TRACKING_KEY].pending, PENDING, 'every worklog still stored as it was');
  });

  it('keeps the queue\'s actions: each row\'s Submit, Edit, Discard, and ⋯, and the store\'s changes stay on that connection (5)', async () => {
    const { draw, section, calls, timer, area } = await setup();
    await draw();
    const row = group(section).querySelector('.pending-worklog');
    for (const selector of ['.pending-submit-btn', '.pending-edit-btn', '.pending-discard-btn', '.pending-menu-btn']) {
      const button = row.querySelector(selector);
      assert.ok(button, selector);
      button.click();
    }
    assert.deepEqual(calls, { edited: ['p1'], discarded: ['p1'], submitted: ['p1'], menus: ['p1'] });
    // What those actions do, on the stored queue: filing On Hold and discarding touch only this one.
    await timer.classifyPending(['p1'], 'on-hold');
    await timer.discardPending('p3');
    await draw('on-hold');
    assert.deepEqual(rows(section), ['p1']);
    const stored = area.snapshot()[TIME_TRACKING_KEY].pending;
    assert.deepEqual(stored.filter((p) => p.site === SITE_DC), PENDING.filter((p) => p.site === SITE_DC), 'Data Center\'s untouched');
    // A worklog of another connection is refused before anything is sent.
    await assert.rejects(timer.beginSubmission('p2', { site: SITE_ACME }), { code: 'OTHER_SITE' });
  });

  it('is left out only while the timer\'s data can\'t be read, as in 1.2.3: the page builds it from any readable timer', async () => {
    const pendingOptions = OPTIONS_JS.slice(OPTIONS_JS.indexOf('function pendingOptions('), OPTIONS_JS.indexOf('function pendingOptions(') + 300);
    assert.match(pendingOptions, /if \(!state\.tracking \|\| !currentClient\) return undefined;\s*const entries = pendingEntries\(\);/);
    assert.doesNotMatch(pendingOptions, /entries\.length|length === 0/, 'never hidden for being empty');
    assert.match(OPTIONS_JS, /function pendingEntries\(\) \{\s*return workspacePending\(timer\.getState\(\)\.tracking, currentClient && siteId\(currentClient\.deploymentType, currentClient\.baseUrl\)\);/);

    // The timer data an unreleased build left (the workspaces-v1 marker): unreadable, so no tracking.
    const area = createTestArea({ [TIME_TRACKING_KEY]: { version: 'workspaces-v1', migratedAt: 1796634000000 } });
    let state;
    const controller = createTimerController({
      createStore: () => createTimeTrackingStore(area, { lock: createMutex(), now: () => T0 }),
      watchStorage: () => () => {}, onChange: (next) => { state = next; }, onTick: () => {}, onError: () => {},
      setInterval: () => 1, clearInterval: () => {}, logError: () => {}
    });
    await controller.init();
    assert.equal(state?.status ?? controller.getState().status, 'unavailable');
    assert.equal(controller.getState().tracking, null);
  });
});

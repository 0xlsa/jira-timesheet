import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createConnectionsStore, CONNECTIONS_KEY } from '../src/settings/connections.js';
import { createTimeTrackingStore, elapsedSeconds, siteId, TIME_TRACKING_KEY } from '../src/timer/timeTrackingStore.js';
import { createMutex, createTestArea } from './support/testStorage.js';

// The connections (src/settings/connections.js) live beside the timer's storage, never in it: every
// connection change leaves `timeTracking` exactly as 1.2.3 wrote it, and the timer reads it as 1.2.3
// does. Timer data of any other version is still refused, unchanged.

const T0 = Date.UTC(2026, 11, 7, 9, 0, 0);
const MINUTE = 60_000;
const CLOUD = { deploymentType: 'cloud', baseUrl: 'https://acme.atlassian.net', email: 'dev@acme.example', token: 'acme-token' };
const DC = { deploymentType: 'server', baseUrl: 'https://jira.acme.example', token: 'dc-pat' };
const SITE_CLOUD = siteId('cloud', CLOUD.baseUrl);
const SITE_DC = siteId('server', DC.baseUrl);

// A 1.2.3 install's timer: running for 2 hours with 10 minutes banked before a pause, and two
// queued worklogs, one per edition (one filed On Hold).
const TIMER_1_2_3 = {
  version: 2,
  running: {
    id: 'run-1', site: SITE_CLOUD, issueId: '10001', issueKey: 'KAN-1', issueSummary: 'Write the docs',
    startedAt: T0 - 120 * MINUTE, accumulatedMs: 10 * MINUTE, resumedAt: T0 - 60 * MINUTE, comment: 'docs'
  },
  pending: [
    { id: 'p-1', site: SITE_CLOUD, issueId: '10002', issueKey: 'KAN-2', issueSummary: 'Review', startedAt: T0 - 300 * MINUTE,
      stoppedAt: T0 - 240 * MINUTE, timeSpentSeconds: 3600, comment: '', classification: 'on-hold' },
    { id: 'p-2', site: SITE_DC, issueId: '20001', issueKey: 'OPS-1', issueSummary: 'Patch', startedAt: T0 - 200 * MINUTE,
      stoppedAt: T0 - 170 * MINUTE, timeSpentSeconds: 1800, comment: 'patched' }
  ]
};
const LEGACY_1_2_3 = {
  jiraBaseUrl: CLOUD.baseUrl, deploymentType: 'cloud', email: CLOUD.email, token: CLOUD.token,
  cloudBaseUrl: CLOUD.baseUrl, cloudToken: CLOUD.token, serverBaseUrl: DC.baseUrl, serverToken: DC.token,
  [TIME_TRACKING_KEY]: TIMER_1_2_3
};
// Exactly what produced "The saved timer data comes from another version of Timesheet for Jira":
// the marker an earlier, unreleased build of this branch left in `timeTracking` when it moved the
// timer into workspaces. Like any other unknown version, it's refused and never overwritten.
const WORKSPACES_MARKER = { version: 'workspaces-v1', migratedAt: 1796634000000 };

function setup(initial) {
  const area = createTestArea(structuredClone(initial));
  const lock = createMutex();
  let ids = 0;
  let clock = T0;
  return {
    area,
    connections: createConnectionsStore(area, { lock, newId: () => `c${++ids}`, now: () => clock }),
    timer: createTimeTrackingStore(area, { lock, now: () => clock, newId: () => `t${++ids}` }),
    advance: (ms) => { clock += ms; }
  };
}

describe('Timer compatibility - 1.2.3 timer data with several connections', () => {
  it('reads the 1.2.3 timer as it is: the running timer\'s elapsed time and every queued worklog', async () => {
    const { timer, connections, area } = setup(LEGACY_1_2_3);
    await connections.reconcile();
    const state = await timer.load();
    assert.deepEqual(state.running, TIMER_1_2_3.running);
    assert.equal(elapsedSeconds(state.running, T0), 70 * 60, '10 minutes banked and an hour since resuming');
    assert.deepEqual(state.pending, TIMER_1_2_3.pending);
    assert.deepEqual(area.snapshot()[TIME_TRACKING_KEY], TIMER_1_2_3, 'stored exactly as before');
  });

  it('upgrading, adding, editing, switching, and removing connections never touch the timer\'s storage', async () => {
    const { connections, area } = setup(LEGACY_1_2_3);
    const writes = [];
    const set = area.set.bind(area);
    area.set = (items) => { writes.push(Object.keys(items)); return set(items); };

    let registry = await connections.reconcile();
    const dc = registry.connections.find((c) => c.deploymentType === 'server');
    const cloud = registry.connections.find((c) => c.deploymentType === 'cloud');
    await connections.activate(dc.id);
    const { connection: beta } = await connections.save({ ...CLOUD, baseUrl: 'https://beta.atlassian.net', token: 'b' });
    await connections.save({ ...CLOUD, token: 'rotated' }, { id: cloud.id });
    await connections.activate(cloud.id);
    registry = await connections.remove(beta.id);

    assert.ok(writes.length >= 6, 'each change wrote');
    assert.ok(writes.every((keys) => !keys.includes(TIME_TRACKING_KEY)), 'none of them wrote timeTracking');
    assert.deepEqual(area.snapshot()[TIME_TRACKING_KEY], TIMER_1_2_3, 'the timer is byte for byte what 1.2.3 stored');
    assert.equal(registry.activeId, cloud.id);
  });

  it('starts and stops as before, writing version 2: a timer on another connection stops the running one into its own queue', async () => {
    const { timer, advance, area } = setup(LEGACY_1_2_3);
    advance(5 * MINUTE);
    const { stopped } = await timer.start({ site: SITE_DC, issueId: '20002', issueKey: 'OPS-2', issueSummary: 'Deploy' });
    assert.equal(stopped.site, SITE_CLOUD, 'stopped into its own connection');
    assert.equal(stopped.timeSpentSeconds, 75 * 60);
    assert.equal(stopped.comment, 'docs');
    advance(15 * MINUTE);
    const { stopped: second } = await timer.stop();
    assert.equal(second.issueKey, 'OPS-2');
    assert.equal(second.timeSpentSeconds, 15 * 60);
    const stored = area.snapshot()[TIME_TRACKING_KEY];
    assert.equal(stored.version, 2);
    assert.equal(stored.running, null);
    assert.deepEqual(stored.pending.slice(0, 2), TIMER_1_2_3.pending, 'the queued worklogs kept, in order');
    assert.equal(stored.pending.length, 4);
  });
});

describe('Timer compatibility - timer data of another version', () => {
  for (const [name, value] of [
    ['the workspaces-v1 marker of an unreleased build', WORKSPACES_MARKER],
    ['a later version', { version: 3, running: null, pending: [] }]
  ]) {
    it(`refuses ${name}, and nothing overwrites it`, async () => {
      const { timer, connections, area } = setup({ ...LEGACY_1_2_3, [TIME_TRACKING_KEY]: value });
      await assert.rejects(timer.load(), { code: 'UNSUPPORTED_VERSION' });
      await assert.rejects(timer.start({ site: SITE_CLOUD, issueId: '1', issueKey: 'KAN-9', issueSummary: 'x' }), { code: 'UNSUPPORTED_VERSION' });
      await assert.rejects(timer.stop(), { code: 'UNSUPPORTED_VERSION' });
      // The connections still settle and switch, around it.
      const registry = await connections.reconcile();
      await connections.activate(registry.connections.find((c) => c.deploymentType === 'server').id);
      const stored = area.snapshot();
      assert.deepEqual(stored[TIME_TRACKING_KEY], value, 'left as it is');
      assert.equal(stored[CONNECTIONS_KEY].connections.length, 2);
    });
  }
});

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createConnectionsStore, reconcileConnections, activeConnection, connectionSite, workspacePending, pendingCountsBySite,
  CONNECTIONS_KEY
} from '../src/settings/connections.js';
import { createSettingsStore, isConfigured, worklogGroupsForSite, customViewsForSite } from '../src/settings/settingsStore.js';
import { createTimeTrackingStore, siteId, TIME_TRACKING_KEY } from '../src/timer/timeTrackingStore.js';
import { createJiraClient } from '../src/jira/createJiraClient.js';
import { submitPendingWorklog } from '../src/worklog/pendingSubmission.js';
import { createMutex, createTestArea } from './support/testStorage.js';

const T0 = Date.UTC(2026, 11, 7, 9, 0, 0);
const MINUTE = 60_000;

const ACME = { deploymentType: 'cloud', baseUrl: 'https://acme.atlassian.net', email: 'dev@acme.example', token: 'acme-token' };
const BETA = { deploymentType: 'cloud', baseUrl: 'https://beta.atlassian.net', email: 'dev@beta.example', token: 'beta-token' };
const DC = { deploymentType: 'server', baseUrl: 'https://jira.acme.example', token: 'dc-pat' };
const SITE_ACME = siteId('cloud', ACME.baseUrl);
const SITE_BETA = siteId('cloud', BETA.baseUrl);
const SITE_DC = siteId('server', DC.baseUrl);

const issue = (site, n) => ({ site, issueId: String(10000 + n), issueKey: `KAN-${n}`, issueSummary: `Issue ${n}` });

/**
 * One browser's storage, with the stores each tab of the extension uses over it: the connections,
 * the settings, and the timer, sharing one lock (the timer's Web Lock) and a clock the test moves.
 */
function setup(initial = {}, areaOptions = {}) {
  const area = createTestArea(initial, areaOptions);
  const lock = createMutex();
  let clock = T0;
  let ids = 0;
  const tab = () => ({
    connections: createConnectionsStore(area, { lock, newId: () => `c${++ids}`, now: () => clock }),
    settings: createSettingsStore(area),
    timer: createTimeTrackingStore(area, { lock, now: () => clock, newId: () => `t${++ids}` })
  });
  return { area, lock, tab, ...tab(), advance: (ms) => { clock += ms; }, now: () => clock };
}

/** The active connection's keys, as every version reads them, match the list's active connection. */
async function assertActiveKeysMatch(area) {
  const stored = area.snapshot();
  const active = activeConnection(stored[CONNECTIONS_KEY]);
  assert.ok(active, 'a connection is active');
  assert.equal(stored.jiraBaseUrl, active.baseUrl);
  assert.equal(stored.deploymentType, active.deploymentType);
  assert.equal(stored.token, active.token);
  if (active.deploymentType === 'cloud') assert.equal(stored.email, active.email);
}

describe('Workspaces - connections', () => {
  it('keeps Cloud, Data Center, and another Cloud connection side by side, each with its own credentials (1, 2)', async () => {
    const { connections, area } = setup();
    await connections.save(ACME);
    await connections.save(DC);
    const { registry } = await connections.save(BETA);
    assert.deepEqual(registry.connections.map(({ id, ...rest }) => rest), [
      { ...ACME },
      { ...DC, email: '' },
      { ...BETA }
    ]);
    assert.equal(new Set(registry.connections.map((c) => c.id)).size, 3, 'each has its own stable ID');
    assert.equal(registry.activeId, registry.connections[2].id, 'a new connection is the one in use');
    await assertActiveKeysMatch(area);
  });

  it('refuses a second connection to the same site and edition, leaving everything as it was (2)', async () => {
    const { connections, area } = setup();
    await connections.save(ACME);
    const before = area.snapshot();
    await assert.rejects(connections.save({ ...ACME, token: 'other' }), { code: 'DUPLICATE' });
    assert.deepEqual(area.snapshot(), before);
    // The same host as Data Center is another site.
    await connections.save({ deploymentType: 'server', baseUrl: ACME.baseUrl, token: 'pat' });
  });

  it('switching changes the Jira connection every reader uses, and switching back restores it (3)', async () => {
    const { connections, settings } = setup();
    const acme = (await connections.save(ACME)).connection;
    const dc = (await connections.save(DC)).connection;

    let saved = await settings.load();
    assert.equal(saved.jiraBaseUrl, DC.baseUrl);
    assert.equal(saved.deploymentType, 'server');
    assert.equal(createJiraClient({ baseUrl: saved.jiraBaseUrl, deploymentType: saved.deploymentType, email: saved.email, token: saved.token }).client.baseUrl, DC.baseUrl);

    await connections.activate(acme.id);
    saved = await settings.load();
    assert.deepEqual([saved.jiraBaseUrl, saved.deploymentType, saved.email, saved.token], [ACME.baseUrl, 'cloud', ACME.email, ACME.token]);
    assert.ok(isConfigured(saved));

    await connections.activate(dc.id);
    saved = await settings.load();
    assert.deepEqual([saved.jiraBaseUrl, saved.deploymentType, saved.token], [DC.baseUrl, 'server', DC.token]);
    assert.equal(saved.email, ACME.email, "Data Center has no email: the Cloud account's is kept, as 1.2.x did");
  });

  it("editing one connection never changes another's, nor which is in use (10)", async () => {
    const { connections, area } = setup();
    const acme = (await connections.save(ACME)).connection;
    const beta = (await connections.save(BETA)).connection;
    const before = area.snapshot();

    const { registry, activated } = await connections.save({ ...ACME, token: 'acme-new-token', email: 'new@acme.example' }, { id: acme.id });
    assert.equal(activated, false);
    assert.equal(registry.activeId, beta.id);
    assert.deepEqual(registry.connections.find((c) => c.id === beta.id), before[CONNECTIONS_KEY].connections.find((c) => c.id === beta.id));
    assert.equal(registry.connections.find((c) => c.id === acme.id).token, 'acme-new-token');
    const after = area.snapshot();
    for (const key of ['jiraBaseUrl', 'deploymentType', 'email', 'token']) assert.deepEqual(after[key], before[key], key);
  });

  it('moves a connection to another site with its settings, but not while worklogs or a timer belong to it (10)', async () => {
    const { connections, settings, timer, area } = setup();
    const acme = (await connections.save(ACME)).connection;
    await settings.saveWorklogGroups(SITE_ACME, [{ id: 'group-1', name: 'Billing' }]);
    await timer.addPending(issue(SITE_ACME, 1), { startedAt: T0, timeSpentSeconds: 1800 });

    const moved = { ...ACME, baseUrl: 'https://acme-new.atlassian.net' };
    const before = area.snapshot();
    await assert.rejects(connections.save(moved, { id: acme.id }), { code: 'IN_USE' });
    assert.deepEqual(area.snapshot(), before, 'nothing changes');

    const [entry] = (await timer.load()).pending;
    await timer.discardPending(entry.id);
    await connections.save(moved, { id: acme.id });
    const loaded = await settings.load();
    assert.deepEqual(worklogGroupsForSite(loaded, siteId('cloud', moved.baseUrl)).groups, [{ id: 'group-1', name: 'Billing' }]);
    assert.deepEqual(worklogGroupsForSite(loaded, SITE_ACME).groups, []);
    assert.equal(loaded.jiraBaseUrl, moved.baseUrl);
  });

  it('removes a connection only when it is not in use and its Worklog Queue is empty; its site settings stay', async () => {
    const { connections, settings, timer } = setup();
    const acme = (await connections.save(ACME)).connection;
    const dc = (await connections.save(DC)).connection;
    await assert.rejects(connections.remove(dc.id), { code: 'ACTIVE' });
    await timer.addPending(issue(SITE_ACME, 1), { startedAt: T0, timeSpentSeconds: 1800 });
    await settings.saveCustomViews(SITE_ACME, []);
    await assert.rejects(connections.remove(acme.id), { code: 'IN_USE' });
    await timer.discardPending((await timer.load()).pending[0].id);
    const registry = await connections.remove(acme.id);
    assert.deepEqual(registry.connections.map((c) => c.id), [dc.id]);
  });

  it('leaves a list saved by a later version as it is', async () => {
    const later = { version: 2, activeId: 'x', connections: [] };
    const { connections, area } = setup({ [CONNECTIONS_KEY]: later, jiraBaseUrl: ACME.baseUrl, deploymentType: 'cloud', email: ACME.email, token: ACME.token });
    assert.equal(activeConnection(await connections.reconcile()).baseUrl, ACME.baseUrl, 'the active connection still works');
    await assert.rejects(connections.save(BETA), { code: 'UNSUPPORTED_VERSION' });
    assert.deepEqual(area.snapshot()[CONNECTIONS_KEY], later);
  });
});

describe('Workspaces - Worklog Queue and timer', () => {
  it("each workspace's queue holds only its own worklogs, and switching away and back keeps both (4, 5)", async () => {
    const { connections, timer, area } = setup();
    const acme = (await connections.save(ACME)).connection;
    const dc = (await connections.save(DC)).connection;
    await timer.addPending(issue(SITE_ACME, 1), { startedAt: T0, timeSpentSeconds: 1800 });
    await timer.addPending(issue(SITE_DC, 2), { startedAt: T0, timeSpentSeconds: 900 });
    await timer.addPending(issue(SITE_ACME, 3), { startedAt: T0, timeSpentSeconds: 600 });
    const tracking = await timer.load();

    assert.deepEqual(workspacePending(tracking, connectionSite(acme)).map((e) => e.issueKey), ['KAN-1', 'KAN-3']);
    assert.deepEqual(workspacePending(tracking, connectionSite(dc)).map((e) => e.issueKey), ['KAN-2']);
    assert.deepEqual(workspacePending(tracking, null), []);
    assert.deepEqual(Object.fromEntries(pendingCountsBySite(tracking)), { [SITE_ACME]: 2, [SITE_DC]: 1 });

    const queue = area.snapshot()[TIME_TRACKING_KEY];
    await connections.activate(acme.id);
    await connections.activate(dc.id);
    await connections.activate(acme.id);
    assert.deepEqual(area.snapshot()[TIME_TRACKING_KEY], queue, 'switching never touches the queue');
  });

  it('custom queue groups belong to their workspace (6)', async () => {
    const { connections, settings } = setup();
    const acme = (await connections.save(ACME)).connection;
    await connections.save(DC);
    await settings.saveWorklogGroups(SITE_ACME, [{ id: 'group-1', name: 'Billing' }]);
    await settings.saveWorklogGroups(SITE_DC, [{ id: 'group-2', name: 'Ops' }]);
    await connections.activate(acme.id);
    const loaded = await settings.load();
    assert.deepEqual(worklogGroupsForSite(loaded, SITE_ACME).groups.map((g) => g.name), ['Billing']);
    assert.deepEqual(worklogGroupsForSite(loaded, SITE_DC).groups.map((g) => g.name), ['Ops']);
    assert.deepEqual(worklogGroupsForSite(loaded, SITE_BETA).groups, []);
  });

  it('a running timer keeps its workspace across a switch, and stops into that workspace\'s queue (7)', async () => {
    const { connections, timer, advance } = setup();
    const acme = (await connections.save(ACME)).connection;
    const dc = (await connections.save(DC)).connection;
    await connections.activate(acme.id);
    await timer.start(issue(SITE_ACME, 1));
    advance(25 * MINUTE);
    await connections.activate(dc.id);

    const { running } = await timer.load();
    assert.equal(running.site, SITE_ACME, 'still the Cloud workspace\'s');
    assert.equal(running.startedAt, T0);
    const { stopped } = await timer.stop();
    assert.equal(stopped.site, SITE_ACME);
    assert.equal(stopped.timeSpentSeconds, 25 * 60);
  });

  it('starting a timer in another workspace stops the running one into its own queue, with its time (8)', async () => {
    const { connections, timer, advance } = setup();
    await connections.save(ACME);
    await connections.save(DC);
    await timer.start(issue(SITE_ACME, 1), { startedAt: T0, comment: 'Login bug' });
    advance(40 * MINUTE);
    const { running, stopped, state } = await timer.start(issue(SITE_DC, 7));

    assert.equal(running.site, SITE_DC);
    assert.equal(stopped.site, SITE_ACME);
    assert.equal(stopped.issueKey, 'KAN-1');
    assert.equal(stopped.timeSpentSeconds, 40 * 60);
    assert.equal(stopped.comment, 'Login bug');
    assert.deepEqual(workspacePending(state, SITE_ACME).map((e) => e.id), [stopped.id]);
    assert.deepEqual(workspacePending(state, SITE_DC), [], 'never in the other queue');
    assert.ok(state.running && !Array.isArray(state.running), 'one running timer');
  });

  it("refuses to submit a worklog to another workspace's Jira, sending nothing (9)", async () => {
    const { connections, timer } = setup();
    await connections.save(ACME);
    await connections.save(DC);
    await timer.addPending(issue(SITE_ACME, 1), { startedAt: T0, timeSpentSeconds: 1800 });
    const [entry] = (await timer.load()).pending;

    await assert.rejects(timer.beginSubmission(entry.id, { site: SITE_DC }), { code: 'OTHER_SITE' });
    await assert.rejects(timer.beginSubmission(entry.id, { site: SITE_BETA }), { code: 'OTHER_SITE' });

    const requests = [];
    const dcClient = { baseUrl: DC.baseUrl, deploymentType: 'server', request: async (...args) => { requests.push(args); return {}; } };
    await assert.rejects(submitPendingWorklog({
      timer: {
        beginSubmission: (id, options) => timer.beginSubmission(id, options),
        completeSubmission: (id) => timer.completeSubmission(id),
        failSubmission: (id, outcome) => timer.failSubmission(id, outcome)
      },
      client: dcClient, id: entry.id, site: SITE_DC
    }), /tracked on acme\.atlassian\.net/);
    assert.deepEqual(requests, [], 'nothing reached Jira');
    assert.equal((await timer.load()).pending[0].submission, undefined, 'and the worklog is as it was');
  });

  it('global preferences stay shared by every workspace (14)', async () => {
    const { connections, settings, area } = setup();
    const acme = (await connections.save(ACME)).connection;
    await connections.save(DC);
    await settings.saveFirstDayOfWeek('sunday');
    await settings.saveTimeFormat('12h');
    await settings.savePublicHolidays({ enabled: true, countryCodes: ['PT'], showNext: false });
    const writes = area.writes;
    await connections.activate(acme.id);
    assert.equal(area.writes, writes + 1, 'one write');
    const loaded = await settings.load();
    assert.equal(loaded.firstDayOfWeek, 'sunday');
    assert.equal(loaded.timeFormat, '12h');
    assert.deepEqual(loaded.publicHolidays, { enabled: true, countryCodes: ['PT'], showNext: false });
  });
});

describe('Workspaces - from 1.2.3, fresh installs, and tabs', () => {
  const RUNNING = { id: 'r1', site: SITE_DC, issueId: '20001', issueKey: 'OPS-1', issueSummary: 'Deploy', startedAt: T0 - 90 * MINUTE, accumulatedMs: 30 * MINUTE, resumedAt: T0 - 20 * MINUTE };
  const PENDING = [
    { id: 'p1', site: SITE_ACME, issueId: '10001', issueKey: 'KAN-1', issueSummary: 'Login', startedAt: T0 - 5 * 60 * MINUTE, stoppedAt: T0 - 4 * 60 * MINUTE, timeSpentSeconds: 3600, comment: 'a', classification: 'group-1' },
    { id: 'p2', site: SITE_DC, issueId: '20002', issueKey: 'OPS-2', issueSummary: 'Patch', startedAt: T0 - 3 * 60 * MINUTE, stoppedAt: T0 - 2 * 60 * MINUTE, timeSpentSeconds: 1800, comment: '', classification: 'on-hold' },
    { id: 'p3', site: 'cloud|https://acme-old.atlassian.net', issueId: '', issueKey: 'OLD-3', issueSummary: '', startedAt: T0 - 9 * 60 * MINUTE, stoppedAt: T0 - 8 * 60 * MINUTE, timeSpentSeconds: 600, comment: '' }
  ];
  /** storage.local as 1.2.3 leaves it: both editions saved, Data Center selected, a timer running. */
  const LEGACY = Object.freeze({
    jiraBaseUrl: DC.baseUrl, deploymentType: 'server', email: ACME.email, token: DC.token,
    cloudBaseUrl: ACME.baseUrl, serverBaseUrl: DC.baseUrl, cloudToken: ACME.token, serverToken: DC.token,
    savedAt: '2026-11-01T08:00:00.000Z',
    lastTestResult: { success: true, user: { displayName: 'Dev' }, testedAt: '2026-11-01T08:00:05.000Z' },
    [TIME_TRACKING_KEY]: { version: 2, running: RUNNING, pending: PENDING },
    worklogGroupsBySite: { [SITE_ACME]: { version: 1, groups: [{ id: 'group-1', name: 'Billing' }] } },
    customViewsBySite: { [SITE_DC]: { version: 1, views: [] } },
    firstDayOfWeek: 'sunday', timeFormat: '12h', publicHolidaysEnabled: true, publicHolidaysCountries: ['PT'],
    workingHours: { enabled: true, days: [], overtimePercent: 30, holidayDaysOff: 'all', colors: {} }
  });

  it('a 1.2.3 install keeps every connection, timer, worklog, group, and preference, in one write (11)', async () => {
    const { connections, settings, area } = setup(LEGACY);
    const registry = await connections.reconcile();
    const after = area.snapshot();

    assert.equal(area.writes, 1, 'one set()');
    assert.deepEqual(registry.connections.map(({ deploymentType, baseUrl, email, token }) => [deploymentType, baseUrl, email, token]), [
      ['server', DC.baseUrl, '', DC.token],
      ['cloud', ACME.baseUrl, ACME.email, ACME.token],
      ['cloud', 'https://acme-old.atlassian.net', '', '']
    ], 'both editions, and the old site its worklog came from (without a token until one is added)');
    assert.equal(activeConnection(registry).baseUrl, DC.baseUrl, 'the edition in use stays in use');
    const { [CONNECTIONS_KEY]: added, ...rest } = after;
    assert.ok(added);
    assert.deepEqual(rest, LEGACY, 'nothing else changes: the timer runs on, to the millisecond');
    const loaded = await settings.load();
    assert.equal(loaded.jiraBaseUrl, DC.baseUrl);
    assert.deepEqual(customViewsForSite(loaded, SITE_DC), { version: 1, views: [] });
    for (const entry of PENDING) {
      assert.ok(registry.connections.some((c) => connectionSite(c) === entry.site), `${entry.id} has its workspace`);
    }
  });

  it('settling again changes nothing (11)', async () => {
    const { connections, tab, area } = setup(LEGACY);
    const first = await connections.reconcile();
    const writes = area.writes;
    assert.deepEqual(await tab().connections.reconcile(), first);
    assert.equal(area.writes, writes);
  });

  it('adopts what an earlier version changed meanwhile: new credentials, or the other edition selected (11)', async () => {
    const { connections, area } = setup(LEGACY);
    const first = await connections.reconcile();
    // 1.2.3 opened again: the user selects Cloud with a new token.
    await area.set({ jiraBaseUrl: ACME.baseUrl, deploymentType: 'cloud', token: 'rotated', cloudToken: 'rotated' });
    const registry = await connections.reconcile();
    const cloud = registry.connections.find((c) => c.baseUrl === ACME.baseUrl);
    assert.equal(registry.activeId, cloud.id);
    assert.equal(cloud.token, 'rotated');
    assert.deepEqual(registry.connections.map((c) => c.id), first.connections.map((c) => c.id), 'the same workspaces');
  });

  it('a migration cut short by a failed, lost, or crashed write completes on the next load (12)', async () => {
    for (const fault of ['reject', 'partial', 'crash', 'lost-ack']) {
      const { tab, area } = setup(LEGACY, { faults: { 1: fault } });
      const failed = await tab().connections.reconcile().then(() => null, (err) => err);
      if (fault === 'reject' || fault === 'crash') assert.equal(area.snapshot()[CONNECTIONS_KEY], undefined, `${fault}: nothing written`);
      assert.ok(failed, `${fault}: reported`);
      area.restart();
      const registry = await tab().connections.reconcile();
      assert.equal(registry.connections.length, 3, fault);
      assert.deepEqual(area.snapshot()[TIME_TRACKING_KEY], LEGACY[TIME_TRACKING_KEY], `${fault}: the timer and queue untouched`);
      await assertActiveKeysMatch(area);
      const writes = area.writes;
      await tab().connections.reconcile();
      assert.equal(area.writes, writes, `${fault}: then settled`);
    }
  });

  it('after a failed migration write, the connections the page shows can still be switched to, which saves them (12)', async () => {
    const { tab, area } = setup(LEGACY, { faults: { 1: 'reject' } });
    const page = tab().connections;
    await assert.rejects(page.reconcile());
    const shown = await page.load();
    const cloud = shown.connections.find((c) => c.deploymentType === 'cloud' && c.token);
    await page.activate(cloud.id);
    const stored = area.snapshot()[CONNECTIONS_KEY];
    assert.deepEqual(stored.connections.map((c) => c.id), shown.connections.map((c) => c.id));
    assert.equal(stored.activeId, cloud.id);
    await assertActiveKeysMatch(area);
  });

  it('a fresh install writes nothing until its first save, which creates its first workspace in place (13)', async () => {
    const { connections, settings, area } = setup();
    assert.deepEqual(await connections.reconcile(), { version: 1, activeId: null, connections: [] });
    assert.equal(area.writes, 0, 'no migration, no write');
    assert.equal(isConfigured(await settings.load()), false);

    const { registry, activated } = await connections.save(ACME);
    assert.equal(activated, true);
    assert.equal(area.writes, 1, 'one write');
    assert.equal(registry.connections.length, 1);
    assert.ok(isConfigured(await settings.load()));
    await assertActiveKeysMatch(area);
  });

  it('two tabs changing connections at once end in one consistent state (15)', async () => {
    const { tab, area } = setup();
    const one = tab();
    const two = tab();
    const acme = (await one.connections.save(ACME)).connection;
    const dc = (await one.connections.save(DC)).connection;
    await Promise.all([
      one.connections.activate(acme.id),
      two.connections.save(BETA),
      one.connections.activate(dc.id),
      two.connections.reconcile(),
      one.connections.save({ ...DC, token: 'dc-pat-2' }, { id: dc.id })
    ]);
    const stored = area.snapshot()[CONNECTIONS_KEY];
    assert.deepEqual(stored.connections.map((c) => c.baseUrl).sort(), [ACME.baseUrl, BETA.baseUrl, DC.baseUrl].sort(), 'no change lost');
    assert.equal(stored.activeId, dc.id);
    assert.equal(stored.connections.find((c) => c.id === dc.id).token, 'dc-pat-2');
    await assertActiveKeysMatch(area);
    assert.deepEqual(await one.connections.load(), await two.connections.load(), 'both tabs read the same');
  });

  it('every tab follows a switch made in another (15)', () => {
    const js = readFileSync(new URL('../options.js', import.meta.url), 'utf8');
    const watcher = js.slice(js.indexOf('platform.watchStorage((changes) => {\n  if (!(CONNECTIONS_KEY in changes)) return;'));
    assert.match(watcher.slice(0, 400), /connections = next;\s*applyActiveConnection\(\);/);
    const apply = js.slice(js.indexOf('function applyActiveConnection('), js.indexOf('\n}\n', js.indexOf('function applyActiveConnection(')));
    assert.match(apply, /loadAndRenderWorklogs\(\{ force: true, afterBusy: true \}\);/);
    assert.match(apply, /pendingSelection\.setSelecting\(false\);/);
    // The queue shown is the active workspace's only.
    assert.match(js, /function pendingEntries\(\) \{\s*return workspacePending\(timer\.getState\(\)\.tracking, currentClient && siteId\(currentClient\.deploymentType, currentClient\.baseUrl\)\);/);
    assert.match(js.slice(js.indexOf('function pendingOptions('), js.indexOf('function pendingOptions(') + 400), /const entries = pendingEntries\(\);/);
  });

  it('reconcileConnections() is pure: the same storage gives the same result', () => {
    let n = 0;
    const newId = () => `id-${++n}`;
    const first = reconcileConnections(structuredClone(LEGACY), { newId });
    n = 0;
    assert.deepEqual(reconcileConnections(structuredClone(LEGACY), { newId }), first);
    assert.equal(first.changed, true);
    assert.equal(reconcileConnections({ ...LEGACY, [CONNECTIONS_KEY]: first.registry }, { newId }).changed, false);
  });
});

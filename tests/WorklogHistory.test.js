process.env.TZ = 'Europe/London';

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDocument } from './support/fakeDom.js';
import { h } from '../src/ui/dom.js';
import { JiraClient } from '../src/jira/JiraClient.js';
import { JiraCloudTokenProvider } from '../src/auth/JiraCloudTokenProvider.js';
import { JiraPatProvider } from '../src/auth/JiraPatProvider.js';
import {
  DEFAULT_HISTORY_DAYS, HISTORY_PERIODS, buildWorklogHistoryJql, historyPeriodLabel, historySince, normalizeHistoryDays
} from '../src/jira/worklogHistory.js';
import {
  HISTORY_TYPES, filterWorklogHistory, groupBySubmittedDay, hasHistoryFilters, historyTotals, isEditedWorklog, isTimeOffItem, normalizeHistorySort,
  normalizeHistoryType, sortWorklogHistory, submittedSince, timeOffHistoryItems, totalSeconds, worklogDayOffset
} from '../src/worklog/worklogHistory.js';
import { createWorklogHistoryLoader } from '../src/worklog/worklogHistoryLoader.js';
import {
  createWorklogHistoryPanel, dayOffsetLabel, historySummary, submittedDayLabel, HISTORY_LOADING, HISTORY_NO_MATCHES, HISTORY_PAGE_SIZE,
  HISTORY_TYPE_OPTIONS, HISTORY_UPDATING
} from '../src/ui/worklogHistory.js';
import { renderWeek, renderWorkingIssues } from '../src/ui/weekView.js';
import { buildEmptyWeek, formatShortDate } from '../src/worklog/worklogUtils.js';

const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const tick = () => new Promise((resolve) => setImmediate(resolve));
const local = (...parts) => new Date(...parts).toISOString();

// Monday 30 November 2026, 15:00 in London (GMT).
const NOW = new Date(2026, 10, 30, 15, 0);
const ME = { accountId: 'me', displayName: 'Me' };
const OTHER = { accountId: 'other', displayName: 'Someone else' };

/** A Jira worklog as the REST API returns it. */
const jiraWorklog = (id, { created, started = created, updated = created, author = ME, seconds = 3600, comment } = {}) =>
  ({ id, author, created, updated, started, timeSpentSeconds: seconds, timeSpent: '1h', ...(comment !== undefined && { comment }) });

// KAN-2's 125 worklogs in the order Jira Cloud returns them, by when they were created: the last
// two submitted in the period (from its first instant), one just before it, the rest long before.
const MEETINGS = [
  ...Array.from({ length: 122 }, (_, i) => jiraWorklog(String(5000 + i), { created: local(2026, 8, 1, 9, i) })),
  jiraWorklog('5122', { created: local(2026, 10, 23, 23, 59) }),
  jiraWorklog('5123', { created: local(2026, 10, 24, 0, 0) }),
  jiraWorklog('5124', { created: local(2026, 10, 29, 12, 0), updated: local(2026, 10, 29, 13, 0) })
];

describe('Timesheet History - period and query', () => {
  it('shows the last 7 days by default, and offers 7, 14, 30, 45, and 90 days', () => {
    assert.equal(DEFAULT_HISTORY_DAYS, 7);
    assert.deepEqual(HISTORY_PERIODS, [7, 14, 30, 45, 90]);
    assert.equal(historyPeriodLabel(7), 'Last 7 days');
    assert.equal(historyPeriodLabel(45), 'Last 45 days');
    for (const value of [undefined, null, 0, 8, '90x', 365]) assert.equal(normalizeHistoryDays(value), 7);
    assert.equal(normalizeHistoryDays('30'), 30);
  });

  it('starts a period at local midnight: today and the days before it, also across the end of summer time', () => {
    assert.equal(historySince(NOW, 7).getTime(), new Date(2026, 10, 24).getTime());
    assert.equal(historySince(NOW, 45).getTime(), new Date(2026, 9, 17).getTime());
    // 17 October is in British Summer Time: midnight there is 23:00 UTC the day before.
    assert.equal(historySince(NOW, 45).toISOString(), '2026-10-16T23:00:00.000Z');
    assert.equal(historySince(new Date(2026, 10, 30, 0, 0), 7).getTime(), new Date(2026, 10, 24).getTime());
  });

  it('searches the issues the user logged work on, updated (or with work logged) since a day', () => {
    assert.equal(buildWorklogHistoryJql('2026-11-23'),
      'worklogAuthor = currentUser() AND (updated >= "2026-11-23" OR worklogDate >= "2026-11-23") ORDER BY updated DESC');
    assert.throws(() => buildWorklogHistoryJql('23/11/2026" OR x'), /date/);
  });
});

describe('Timesheet History - JiraClient.getSubmittedWorklogs()', () => {
  /** A Jira Cloud client whose search and worklog requests `handler` answers. */
  function cloudClient(handler) {
    const requests = [];
    const fetchFn = async (url) => {
      const parsed = new URL(url);
      requests.push(parsed);
      if (parsed.pathname.endsWith('/myself')) return json(200, ME);
      return handler(parsed);
    };
    return { requests, client: new JiraClient('https://acme.atlassian.net', new JiraCloudTokenProvider('me@example.com', 'token'), { fetchFn }) };
  }

  it('finds the worklogs submitted in the period by their submission time, whatever day they were logged against (Jira Cloud)', async () => {
    const since = historySince(NOW, 7);
    const searches = [];
    const issueWorklogPages = [];
    const { client } = cloudClient((url) => {
      if (url.pathname === '/rest/api/3/search/jql') {
        searches.push(url.searchParams);
        if (url.searchParams.get('nextPageToken') === 'page-2') {
          return json(200, {
            isLast: true,
            issues: [
              // Returned again as the pages moved: read once.
              { id: '101', key: 'KAN-1', fields: { summary: 'Fix the login page', status: { name: 'Done', statusCategory: { key: 'done' } }, worklog: { total: 0, worklogs: [] } } },
              // More worklogs than the search embeds: read from the newest back.
              { id: '102', key: 'KAN-2', fields: { summary: 'Meetings', worklog: { total: 125, worklogs: [] } } }
            ]
          });
        }
        return json(200, {
          nextPageToken: 'page-2',
          issues: [{
            id: '101', key: 'KAN-1',
            fields: {
              summary: 'Fix the login page', status: { name: 'Done', statusCategory: { key: 'done' } },
              worklog: {
                total: 3,
                worklogs: [
                  // Submitted today against a day in June: worklogDate alone would miss it.
                  jiraWorklog('1', { created: local(2026, 10, 30, 9, 0), started: local(2026, 5, 2, 9, 0), seconds: 28800, comment: 'Oops' }),
                  // Submitted before the period.
                  jiraWorklog('2', { created: local(2026, 10, 23, 23, 59), started: local(2026, 10, 30, 8, 0) }),
                  // Someone else's.
                  jiraWorklog('3', { created: local(2026, 10, 30, 10, 0), author: OTHER })
                ]
              }
            }
          }]
        });
      }
      if (url.pathname === '/rest/api/3/issue/KAN-2/worklog') {
        const startAt = Number(url.searchParams.get('startAt'));
        const maxResults = Number(url.searchParams.get('maxResults'));
        issueWorklogPages.push([startAt, maxResults]);
        return json(200, { startAt, maxResults, total: MEETINGS.length, worklogs: MEETINGS.slice(startAt, startAt + maxResults) });
      }
      throw new Error(`Unexpected request: ${url}`);
    });

    const worklogs = await client.getSubmittedWorklogs(since);

    assert.equal(searches[0].get('jql'), buildWorklogHistoryJql('2026-11-23'), 'a day before the period, for Jira\'s time zone');
    assert.equal(searches[0].get('fields'), 'summary,status,worklog');
    assert.deepEqual(searches.map((params) => params.get('nextPageToken')), [null, 'page-2']);
    assert.deepEqual(issueWorklogPages, [[25, 100]], 'only the newest page: it reaches back before the period');
    // Newest submission first, each once; the user's only, from the period's first instant.
    assert.deepEqual(worklogs.map((wl) => wl.id), ['1', '5124', '5123']);
    assert.deepEqual(worklogs[0], {
      id: '1', issueId: '101', issueKey: 'KAN-1', issueSummary: 'Fix the login page', issueStatus: { name: 'Done', categoryKey: 'done' },
      started: local(2026, 5, 2, 9, 0), created: local(2026, 10, 30, 9, 0), updated: local(2026, 10, 30, 9, 0),
      timeSpentSeconds: 28800, timeSpent: '1h', comment: 'Oops', author: ME
    });
    assert.equal(worklogs[1].updated, local(2026, 10, 29, 13, 0));
  });

  it('reads a Cloud issue\'s worklogs further back only while a whole page is in the period', async () => {
    const pages = [];
    // 150 worklogs in the order Jira Cloud returns them, by when they were created: the first 10
    // before the period, the others in it.
    const all = Array.from({ length: 150 }, (_, i) => jiraWorklog(String(7000 + i), {
      created: i < 10 ? local(2026, 9, 1, 9, i) : local(2026, 10, 25, 8, 0, i)
    }));
    const { client } = cloudClient((url) => {
      if (url.pathname === '/rest/api/3/search/jql') {
        return json(200, { isLast: true, issues: [{ id: '300', key: 'OPS-9', fields: { summary: 'Support', worklog: { total: 150, worklogs: all.slice(0, 20) } } }] });
      }
      const startAt = Number(url.searchParams.get('startAt'));
      const maxResults = Number(url.searchParams.get('maxResults'));
      pages.push([startAt, maxResults]);
      return json(200, { startAt, maxResults, total: 150, worklogs: all.slice(startAt, startAt + maxResults) });
    });
    const worklogs = await client.getSubmittedWorklogs(historySince(NOW, 7));
    assert.deepEqual(pages, [[50, 100], [0, 50]]);
    assert.equal(worklogs.length, 140);
    assert.equal(new Set(worklogs.map((wl) => wl.id)).size, 140, 'each once');
    assert.equal(worklogs[0].id, '7149', 'newest first');
  });

  it('reads a Data Center issue\'s full worklog list, whose order Jira doesn\'t promise', async () => {
    const starts = [];
    const fetchFn = async (url) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/rest/api/2/myself') return json(200, { name: 'jdoe', displayName: 'J Doe' });
      if (parsed.pathname === '/rest/api/2/search') {
        return json(200, { startAt: 0, total: 1, issues: [{ id: '1', key: 'OPS-1', fields: { summary: 'Ops', worklog: { total: 25, worklogs: [] } } }] });
      }
      starts.push(Number(parsed.searchParams.get('startAt')));
      // Newest first, unlike Jira Cloud: still found.
      const worklogs = [jiraWorklog('2', { created: local(2026, 10, 29, 9, 0), author: { name: 'jdoe' } }),
        ...Array.from({ length: 24 }, (_, i) => jiraWorklog(String(100 + i), { created: local(2026, 8, 1, 9, i), author: { name: 'jdoe' } }))];
      return json(200, { startAt: 0, maxResults: 25, total: 25, worklogs });
    };
    const client = new JiraClient('https://jira.example.com', new JiraPatProvider('pat'), { fetchFn });
    const worklogs = await client.getSubmittedWorklogs(historySince(NOW, 7));
    assert.deepEqual(starts, [0]);
    assert.deepEqual(worklogs.map((wl) => wl.id), ['2']);
  });

  it('pages with startAt on Data Center / Server, and knows the user by username', async () => {
    const starts = [];
    const fetchFn = async (url) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/rest/api/2/myself') return json(200, { name: 'jdoe', key: 'JIRAUSER1', displayName: 'J Doe' });
      assert.equal(parsed.pathname, '/rest/api/2/search');
      const startAt = Number(parsed.searchParams.get('startAt'));
      starts.push(startAt);
      const issue = (id) => ({
        id, key: `OPS-${id}`,
        fields: { summary: `Ops ${id}`, worklog: { total: 2, worklogs: [
          jiraWorklog(`${id}0`, { created: local(2026, 10, 28, 10, 0), author: { name: 'JDOE', displayName: 'J Doe' }, comment: 'Plain text' }),
          jiraWorklog(`${id}1`, { created: local(2026, 10, 28, 11, 0), author: { name: 'asmith', displayName: 'A Smith' } })
        ] } }
      });
      return json(200, startAt === 0 ? { startAt: 0, total: 2, issues: [issue('1')] } : { startAt: 1, total: 2, issues: [issue('2')] });
    };
    const client = new JiraClient('https://jira.example.com', new JiraPatProvider('pat'), { fetchFn });

    const worklogs = await client.getSubmittedWorklogs(historySince(NOW, 7));

    assert.deepEqual(starts, [0, 1]);
    assert.deepEqual(worklogs.map((wl) => [wl.issueKey, wl.id, wl.comment]), [['OPS-2', '20', 'Plain text'], ['OPS-1', '10', 'Plain text']]);
  });

  it('rejects with Jira\'s status when Jira refuses the search, and needs a valid start', async () => {
    const { client } = cloudClient(() => json(401, { errorMessages: ['Unauthorized'] }));
    await assert.rejects(client.getSubmittedWorklogs(historySince(NOW, 7)), (err) => err.status === 401);
    await assert.rejects(client.getSubmittedWorklogs('not a date'), /valid start/);
  });
});

describe('Timesheet History - filters and groups', () => {
  const worklogs = [
    { id: '3', issueKey: 'KAN-12', issueSummary: 'Fix the login page', created: local(2026, 10, 30, 14, 5), started: local(2026, 10, 3, 9, 0), timeSpentSeconds: 5400 },
    { id: '2', issueKey: 'KAN-7', issueSummary: 'Write the release notes', created: local(2026, 10, 30, 9, 30), started: local(2026, 10, 30, 8, 0), timeSpentSeconds: 1800 },
    { id: '1', issueKey: 'OPS-3', issueSummary: 'Weekly sync', created: local(2026, 10, 29, 18, 0), started: local(2026, 11, 1, 10, 0), timeSpentSeconds: 3600 }
  ];
  const ids = (list) => list.map((wl) => wl.id);

  it('searches the issue key or summary, in any case, never the comment', () => {
    assert.deepEqual(ids(filterWorklogHistory(worklogs, { query: 'login' })), ['3']);
    assert.deepEqual(ids(filterWorklogHistory(worklogs, { query: '  ops-3 ' })), ['1']);
    assert.deepEqual(ids(filterWorklogHistory(worklogs, { query: 'kan' })), ['3', '2']);
    assert.deepEqual(ids(filterWorklogHistory([{ ...worklogs[0], comment: 'redirect' }], { query: 'redirect' })), []);
  });

  it('has the search as its only filter: no worklog date filter', () => {
    assert.deepEqual(ids(filterWorklogHistory(worklogs, {})), ['3', '2', '1']);
    assert.deepEqual(ids(filterWorklogHistory(worklogs, { query: '   ' })), ['3', '2', '1']);
    assert.deepEqual(ids(filterWorklogHistory(worklogs, { from: '2026-11-30', to: '2026-11-30' })), ['3', '2', '1'], 'date ends are ignored');
    assert.equal(hasHistoryFilters({}), false);
    assert.equal(hasHistoryFilters({ query: '  ' }), false);
    assert.equal(hasHistoryFilters({ query: 'kan' }), true);
    assert.equal(hasHistoryFilters({ to: '2026-11-30' }), false);
  });

  it('sorts by submission time, newest or oldest first, never by worklog date', () => {
    assert.deepEqual(ids(sortWorklogHistory(worklogs, 'newest')), ['3', '2', '1']);
    assert.deepEqual(ids(sortWorklogHistory(worklogs, 'oldest')), ['1', '2', '3'], 'the worklog dates would put 3 first');
    const sameInstant = [{ id: '20', created: local(2026, 10, 30, 9) }, { id: '21', created: local(2026, 10, 30, 9) }];
    assert.deepEqual(ids(sortWorklogHistory(sameInstant, 'newest')), ['21', '20']);
    assert.deepEqual(ids(sortWorklogHistory(sameInstant, 'oldest')), ['20', '21']);
    assert.deepEqual(ids(worklogs), ['3', '2', '1'], 'the list given is left as it was');
    assert.equal(normalizeHistorySort('oldest'), 'oldest');
    for (const value of [undefined, null, '', 'asc']) assert.equal(normalizeHistorySort(value), 'newest');
    // Oldest first, the days and each day's rows are oldest first too.
    assert.deepEqual(groupBySubmittedDay(sortWorklogHistory(worklogs, 'oldest')).map((day) => [day.dateKey, ids(day.entries)]),
      [['2026-11-29', ['1']], ['2026-11-30', ['2', '3']]]);
  });

  it('keeps the worklogs submitted since an instant, and groups them by submission day with their totals', () => {
    assert.deepEqual(ids(submittedSince(worklogs, new Date(2026, 10, 30))), ['3', '2']);
    assert.equal(totalSeconds(worklogs), 10800);
    assert.deepEqual(groupBySubmittedDay(worklogs).map((day) => [day.dateKey, ids(day.entries), day.seconds]),
      [['2026-11-30', ['3', '2'], 7200], ['2026-11-29', ['1'], 3600]]);
  });

  it('says how many calendar days the worklog date is from the submission day, and whether it was edited since', () => {
    assert.deepEqual(worklogs.map(worklogDayOffset), [-27, 0, 2]);
    // Across the end of summer time (25 October): still whole days.
    assert.equal(worklogDayOffset({ started: local(2026, 9, 20, 23, 30), created: local(2026, 9, 27, 0, 30) }), -7);
    assert.equal(worklogDayOffset({ started: '', created: local(2026, 9, 27) }), null);
    assert.equal(isEditedWorklog({ created: local(2026, 10, 30, 9, 0), updated: local(2026, 10, 30, 9, 0, 30) }), false, 'saved within a minute');
    assert.equal(isEditedWorklog({ created: local(2026, 10, 30, 9, 0), updated: local(2026, 10, 30, 10, 0) }), true);
    assert.equal(isEditedWorklog({ created: local(2026, 10, 30, 9, 0) }), false);
    assert.equal(dayOffsetLabel(-27), '27 days earlier');
    assert.equal(dayOffsetLabel(1), '1 day later');
    assert.equal(formatShortDate(new Date(2026, 8, 3)), '03 Sep 2026', 'the month names used everywhere else');
  });
});

describe('Timesheet History - loader', () => {
  /** A client whose getSubmittedWorklogs() calls are answered by the test. */
  function fakeClient(baseUrl = 'https://acme.atlassian.net') {
    const calls = [];
    return {
      deploymentType: 'cloud', baseUrl, calls,
      getSubmittedWorklogs(since, { signal }) {
        return new Promise((resolve, reject) => calls.push({ since, signal, resolve, reject }));
      }
    };
  }
  const since7 = historySince(NOW, 7);
  const since45 = historySince(NOW, 45);
  const since90 = historySince(NOW, 90);

  it('loads once, and not again for a period the loaded worklogs cover', async () => {
    let changes = 0;
    const loader = createWorklogHistoryLoader(() => changes++);
    const client = fakeClient();
    assert.equal(loader.getState(client), null);

    loader.load(client, since45);
    assert.equal(loader.getState(client).status, 'loading');
    loader.load(client, since7);
    await tick();
    assert.equal(client.calls.length, 1, 'a shorter period is a part of the one loading');
    assert.equal(client.calls[0].since.getTime(), since45.getTime());

    client.calls[0].resolve([{ id: '1' }]);
    await tick();
    assert.deepEqual(loader.getState(client), { site: 'cloud|https://acme.atlassian.net', status: 'ready', worklogs: [{ id: '1' }], since: since45.getTime(), message: '' });
    loader.load(client, since7);
    loader.load(client, since45);
    await tick();
    assert.equal(client.calls.length, 1);

    // A longer period loads, the loaded worklogs shown meanwhile.
    loader.load(client, since90);
    assert.deepEqual(loader.getState(client), { site: 'cloud|https://acme.atlassian.net', status: 'loading', worklogs: [{ id: '1' }], since: since45.getTime(), message: '' });
    await tick();
    assert.equal(client.calls.length, 2);
    assert.ok(changes >= 3);
  });

  it('asks Jira again once invalidated, and keeps the shown worklogs beside a failure', async () => {
    const loader = createWorklogHistoryLoader(() => {}, { logError: () => {} });
    const client = fakeClient();
    loader.load(client, since7);
    await tick();
    client.calls[0].resolve([{ id: '1' }]);
    await tick();

    loader.invalidate();
    loader.load(client, since7);
    await tick();
    assert.equal(client.calls.length, 2);
    client.calls[1].reject(new Error('Jira is down'));
    await tick();
    assert.deepEqual(loader.getState(client), { site: 'cloud|https://acme.atlassian.net', status: 'error', worklogs: [{ id: '1' }], since: since7.getTime(), message: 'Jira is down' });
  });

  it('reports an error without worklogs when the first load fails, and loads again when asked', async () => {
    const loader = createWorklogHistoryLoader(() => {}, { logError: () => {} });
    const client = fakeClient();
    loader.load(client, since7);
    await tick();
    client.calls[0].reject(Object.assign(new Error(''), { status: 500 }));
    await tick();
    assert.deepEqual(loader.getState(client), { site: 'cloud|https://acme.atlassian.net', status: 'error', worklogs: [], since: null, message: "Couldn't retrieve your worklogs from Jira." });
    loader.load(client, since7);
    await tick();
    assert.equal(client.calls.length, 2);
  });

  it('cancels an older load for a newer one, whose late answer is never shown', async () => {
    const loader = createWorklogHistoryLoader(() => {});
    const client = fakeClient();
    loader.load(client, since7);
    await tick();
    loader.invalidate();
    loader.load(client, since7);
    await tick();
    assert.equal(client.calls[0].signal.aborted, true);
    client.calls[0].resolve([{ id: 'late' }]);
    await tick();
    assert.equal(loader.getState(client).status, 'loading');
    client.calls[1].resolve([{ id: 'new' }]);
    await tick();
    assert.deepEqual(loader.getState(client).worklogs, [{ id: 'new' }]);
  });

  it('never shows another Jira site\'s worklogs, and forgets everything when cleared', async () => {
    const loader = createWorklogHistoryLoader(() => {});
    const cloud = fakeClient();
    const server = { ...fakeClient('https://jira.example.com'), deploymentType: 'server' };
    loader.load(cloud, since7);
    await tick();
    cloud.calls[0].resolve([{ id: 'cloud' }]);
    await tick();

    loader.load(server, since7);
    assert.equal(loader.getState(cloud), null);
    assert.deepEqual(loader.getState(server).worklogs, [], 'the other site\'s worklogs aren\'t kept');

    loader.clear();
    assert.equal(loader.getState(server), null);
    await tick();
    assert.equal(server.calls[0].signal.aborted, true);
  });
});

/** The rows the panel lists, by worklog ID. */
const rowIds = (panel) => panel.element.querySelectorAll('.worklog-history-item').map((row) => row.dataset.worklogId);
const row = (panel, id) => panel.element.querySelectorAll('.worklog-history-item').find((el) => el.dataset.worklogId === id);
const text = (el) => el?.textContent ?? null;

// Three worklogs submitted in the last 7 days (newest first, as Jira's answer is sorted), and one 45 days could show.
const HISTORY = [
  {
    id: '11', issueId: '1012', issueKey: 'KAN-12', issueSummary: 'Fix the login page',
    created: local(2026, 10, 30, 14, 5), updated: local(2026, 10, 30, 14, 5), started: local(2026, 10, 3, 9, 0), timeSpentSeconds: 5400,
    comment: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Investigated the redirect loop' }] }] }
  },
  {
    id: '10', issueId: '1007', issueKey: 'KAN-7', issueSummary: 'Write the release notes',
    created: local(2026, 10, 30, 9, 30), updated: local(2026, 10, 30, 9, 30), started: local(2026, 10, 30, 8, 0), timeSpentSeconds: 1800, comment: 'Draft'
  },
  {
    id: '9', issueId: '2003', issueKey: 'OPS-3', issueSummary: 'Weekly sync',
    created: local(2026, 10, 29, 18, 0), updated: local(2026, 10, 29, 19, 0), started: local(2026, 11, 1, 10, 0), timeSpentSeconds: 3600
  },
  {
    id: '8', issueId: '1012', issueKey: 'KAN-12', issueSummary: 'Fix the login page',
    created: local(2026, 10, 1, 10, 0), updated: local(2026, 10, 1, 10, 0), started: local(2026, 10, 1, 9, 0), timeSpentSeconds: 7200
  }
];
const ready = (since = historySince(NOW, 45), worklogs = HISTORY) => ({ site: 'cloud|https://acme.atlassian.net', status: 'ready', worklogs, since: since.getTime(), message: '' });

describe('Timesheet History - panel', () => {
  let restoreDocument;
  before(() => { restoreDocument = installFakeDocument(); });
  after(() => restoreDocument());

  function panelWith(state, { timeFormat = '24h', ...options } = {}) {
    const calls = { periods: [], retries: 0 };
    const panel = createWorklogHistoryPanel({ onPeriodChange: (days) => calls.periods.push(days), onRetry: () => calls.retries++, ...options });
    panel.update({ state, baseUrl: 'https://acme.atlassian.net', timeFormat, now: NOW });
    return { panel, calls };
  }
  const search = (panel) => panel.element.querySelector('.worklog-history-search');
  const type = (input, value, event = 'input') => {
    input.value = value;
    input.dispatchEvent({ type: event });
  };

  it('lists the period\'s worklogs by the day they were submitted, newest first, with the time, issue, worklog date, duration, and comment', () => {
    const { panel } = panelWith(ready());
    assert.deepEqual(rowIds(panel), ['11', '10', '9'], 'the last 7 days only');
    assert.deepEqual(panel.element.querySelectorAll('.worklog-history-day-heading').map(text),
      ['Submitted today · 30 Nov 20262h 00m', 'Submitted yesterday · 29 Nov 20261h 00m']);
    assert.equal(text(panel.element.querySelector('.worklog-history-summary')), '3 entries · 3h 00m worked', 'All types: the entries, and the time worked');

    const first = row(panel, '11');
    assert.equal(text(first.querySelector('.worklog-history-submitted')), 'Submitted at 14:05');
    assert.equal(first.querySelector('.worklog-history-submitted').title, 'Submitted 30 Nov 2026, Monday, 14:05');
    const link = first.querySelector('a');
    assert.equal(link.getAttribute('href'), 'https://acme.atlassian.net/browse/KAN-12');
    assert.equal(link.getAttribute('target'), '_blank');
    assert.equal(link.getAttribute('rel'), 'noopener noreferrer');
    assert.equal(text(link), 'KAN-12');
    const summaryLink = first.querySelector('.worklog-history-issue-summary');
    assert.equal(text(summaryLink), 'Fix the login page');
    assert.equal(summaryLink.localName, 'a', 'the summary opens the issue too');
    assert.equal(summaryLink.getAttribute('href'), 'https://acme.atlassian.net/browse/KAN-12');
    assert.equal(summaryLink.getAttribute('target'), '_blank');
    assert.equal(summaryLink.getAttribute('rel'), 'noopener noreferrer');
    assert.equal(summaryLink.getAttribute('tabindex'), '-1', 'one tab stop per row: the key');
    assert.equal(text(first.querySelector('.worklog-history-date')), 'Worklog date 03 Nov 2026, 09:00');
    assert.deepEqual(first.querySelectorAll('.worklog-history-flag').map(text), ['27 days earlier']);
    assert.equal(first.querySelector('.worklog-history-flag').className, 'worklog-history-flag');
    assert.equal(text(first.querySelector('.worklog-history-duration')), 'Time logged: 1h 30m');
    assert.equal(text(row(panel, '10').querySelector('.worklog-history-duration')), 'Time logged: 0h 30m');
    assert.equal(text(first.querySelector('.worklog-history-comment')), 'Investigated the redirect loop');

    assert.deepEqual(row(panel, '10').querySelectorAll('.worklog-history-flag'), [], 'logged against the day it was submitted');
    const later = row(panel, '9');
    assert.deepEqual(later.querySelectorAll('.worklog-history-flag').map(text), ['2 days later', 'Edited']);
    assert.ok(later.querySelector('.worklog-history-flag').classList.contains('is-warning'));
    assert.equal(later.querySelector('.worklog-history-comment'), null);
  });

  it('has no buttons on a worklog\'s row: worklogs can\'t be edited or deleted here', () => {
    const { panel } = panelWith(ready());
    for (const id of rowIds(panel)) assert.equal(row(panel, id).querySelectorAll('button').length, 0);
  });

  it('gives the group\'s header the period, and its count and total once the loaded worklogs cover it', () => {
    const { panel } = panelWith(ready());
    assert.deepEqual(panel.header(), { label: 'Last 7 days', count: 3, seconds: 10800 });
    panel.update({ state: ready(historySince(NOW, 7), HISTORY.slice(0, 3)), baseUrl: '', now: NOW });
    assert.deepEqual(panel.header(), { label: 'Last 7 days', count: 3, seconds: 10800 });
    panel.update({ state: null, now: NOW });
    assert.deepEqual(panel.header(), { label: 'Last 7 days', count: null, seconds: null });
  });

  it('searches by issue key or summary, saying how many of the period\'s worklogs match', () => {
    const { panel } = panelWith(ready());
    type(search(panel), 'login');
    assert.deepEqual(rowIds(panel), ['11']);
    assert.equal(text(panel.element.querySelector('.worklog-history-summary')), '1 of 3 entries · 1h 30m worked');
    assert.equal(panel.element.querySelector('.worklog-history-clear').classList.contains('hidden'), false);
    type(search(panel), 'OPS-3');
    assert.deepEqual(rowIds(panel), ['9']);
    type(search(panel), 'nothing like it');
    assert.deepEqual(rowIds(panel), []);
    assert.equal(text(panel.element.querySelector('.working-issues-empty')), 'Nothing matches these filters.');
    assert.deepEqual(panel.header(), { label: 'Last 7 days', count: 3, seconds: 10800 }, 'the header counts the period, whatever the filters');
  });

  it('has Search, Submitted, Type, and Sort as its filters, no worklog date filter, and Clear search brings every worklog back', () => {
    const { panel } = panelWith(ready());
    const toolbar = panel.element.querySelector('.worklog-history-toolbar');
    assert.deepEqual(toolbar.querySelectorAll('.worklog-history-field-label').map(text), ['Submitted', 'Type', 'Sort']);
    assert.deepEqual(toolbar.querySelectorAll('input').map((input) => input.getAttribute('type')), ['search']);
    assert.equal(panel.element.querySelectorAll('input[type="date"]').length, 0);
    // Each row still shows its worklog date.
    assert.equal(text(row(panel, '9').querySelector('.worklog-history-date')), 'Worklog date 01 Dec 2026, 10:00');

    type(search(panel), 'login');
    const clear = panel.element.querySelector('.worklog-history-clear');
    assert.equal(text(clear), 'Clear search');
    clear.click();
    assert.deepEqual(rowIds(panel), ['11', '10', '9']);
    assert.equal(search(panel).value, '');
    assert.ok(panel.element.ownerDocument.activeElement === search(panel), 'on to the search');
    assert.ok(clear.classList.contains('hidden'));
  });

  it('sorts Newest first by default, or Oldest first: the days and the rows in each, reporting the choice', () => {
    const sorts = [];
    const { panel } = panelWith(ready(), { onSortChange: (sort) => sorts.push(sort) });
    const select = panel.element.querySelector('.worklog-history-sort');
    assert.equal(select.value, 'newest');
    assert.equal(panel.sort, 'newest');
    assert.deepEqual(select.querySelectorAll('option').map((option) => [option.getAttribute('value'), text(option)]),
      [['newest', 'Newest first'], ['oldest', 'Oldest first']]);
    const headings = () => panel.element.querySelectorAll('.worklog-history-day-name').map(text);

    type(select, 'oldest', 'change');
    assert.deepEqual(rowIds(panel), ['9', '10', '11']);
    assert.deepEqual(headings(), ['Submitted yesterday · 29 Nov 2026', 'Submitted today · 30 Nov 2026']);
    assert.deepEqual(sorts, ['oldest']);
    assert.equal(panel.sort, 'oldest');

    // With the other filters, and kept as new states come in.
    type(search(panel), 'kan');
    assert.deepEqual(rowIds(panel), ['10', '11']);
    panel.update({ state: ready(), baseUrl: 'https://acme.atlassian.net', now: NOW });
    assert.deepEqual(rowIds(panel), ['10', '11']);
    type(panel.element.querySelector('.worklog-history-period'), '45', 'change');
    assert.deepEqual(rowIds(panel), ['8', '10', '11']);

    type(select, 'newest', 'change');
    assert.deepEqual(rowIds(panel), ['11', '10', '8']);
    type(select, 'newest', 'change');
    assert.deepEqual(sorts, ['oldest', 'newest'], 'the same order again changes nothing');
  });

  it('opens on the order it\'s given, and lists the oldest rows first with Show more', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      id: String(1000 - i), issueKey: `KAN-${i}`, issueSummary: `Issue ${i}`,
      created: local(2026, 10, 30, 14, 0, -i), started: local(2026, 10, 30, 9, 0), timeSpentSeconds: 60
    }));
    const { panel } = panelWith(ready(historySince(NOW, 7), many), { sort: 'oldest' });
    assert.equal(panel.element.querySelector('.worklog-history-sort').value, 'oldest');
    assert.equal(rowIds(panel).length, HISTORY_PAGE_SIZE);
    assert.equal(rowIds(panel)[0], '961', 'the earliest submitted');
    panel.element.querySelector('.worklog-history-more').click();
    assert.equal(rowIds(panel).at(-1), '1000');
  });

  it('combines the period and the search', () => {
    const { panel } = panelWith(ready());
    type(panel.element.querySelector('.worklog-history-period'), '45', 'change');
    type(search(panel), 'kan-12');
    assert.deepEqual(rowIds(panel), ['11', '8']);
    type(panel.element.querySelector('.worklog-history-period'), '7', 'change');
    assert.deepEqual(rowIds(panel), ['11']);
    assert.equal(text(panel.element.querySelector('.worklog-history-summary')), '1 of 3 entries · 1h 30m worked');
    type(search(panel), 'release');
    assert.deepEqual(rowIds(panel), ['10']);
  });

  it('totals each submission day in full, also when Show more hasn\'t listed all of its rows', () => {
    // 25 worklogs submitted today and 10 yesterday, a minute each: 30 rows show at first.
    const minute = (id, day, i) => ({
      id: String(id), issueKey: `KAN-${id}`, issueSummary: 'Work', created: local(2026, 10, day, 12, 0, 59 - i),
      started: local(2026, 10, day, 9, 0), timeSpentSeconds: 60
    });
    const worklogs = [...Array.from({ length: 25 }, (_, i) => minute(100 + i, 30, i)), ...Array.from({ length: 10 }, (_, i) => minute(200 + i, 29, i))];
    const { panel } = panelWith(ready(historySince(NOW, 7), worklogs));
    const days = () => panel.element.querySelectorAll('.worklog-history-day').map((day) =>
      [text(day.querySelector('.worklog-history-day-total')), day.querySelectorAll('.worklog-history-item').length]);
    assert.deepEqual(days(), [['0h 25m', 25], ['0h 10m', 5]]);
    panel.element.querySelector('.worklog-history-more').click();
    assert.deepEqual(days(), [['0h 25m', 25], ['0h 10m', 10]]);
  });

  it('changes the period from Submitted, reporting it, and shows what the loaded worklogs cover', () => {
    const { panel, calls } = panelWith(ready());
    const select = panel.element.querySelector('.worklog-history-period');
    assert.equal(select.value, '7');
    assert.deepEqual(select.querySelectorAll('option').map((option) => [option.getAttribute('value'), text(option)]),
      [['7', 'Last 7 days'], ['14', 'Last 14 days'], ['30', 'Last 30 days'], ['45', 'Last 45 days'], ['90', 'Last 90 days']]);

    type(select, '45', 'change');
    assert.deepEqual(calls.periods, [45]);
    assert.equal(panel.days, 45);
    assert.deepEqual(rowIds(panel), ['11', '10', '9', '8']);
    assert.deepEqual(panel.header(), { label: 'Last 45 days', count: 4, seconds: 18000 });

    type(select, '90', 'change');
    assert.deepEqual(panel.header(), { label: 'Last 90 days', count: null, seconds: null }, 'not loaded that far back yet');
    type(select, '90', 'change');
    assert.deepEqual(calls.periods, [45, 90], 'the same period again changes nothing');
  });

  it('says when it\'s loading, updating, empty, or failed, with Retry', () => {
    const { panel, calls } = panelWith(null);
    assert.equal(text(panel.element.querySelector('.working-issues-empty')), HISTORY_LOADING);
    assert.ok(panel.element.querySelector('.worklog-history-summary').classList.contains('hidden'));

    panel.update({ state: ready(historySince(NOW, 7), []), now: NOW });
    assert.equal(text(panel.element.querySelector('.working-issues-empty')), 'No worklogs or time off submitted in the last 7 days.');

    panel.update({ state: { ...ready(), status: 'loading' }, now: NOW });
    assert.equal(text(panel.element.querySelector('.working-issues-view-updating')), HISTORY_UPDATING);
    assert.deepEqual(rowIds(panel), ['11', '10', '9'], 'the last worklogs stay shown');

    panel.update({ state: { ...ready(), status: 'error', message: 'Jira is down' }, now: NOW });
    assert.equal(text(panel.element.querySelector('.working-issues-message').querySelector('p')), 'Jira is down');
    assert.deepEqual(rowIds(panel), ['11', '10', '9']);

    panel.update({ state: { site: 'x', status: 'error', worklogs: [], since: null, message: 'Unauthorized' }, now: NOW });
    assert.deepEqual(rowIds(panel), []);
    const retry = panel.element.querySelectorAll('button').find((button) => text(button) === 'Retry');
    retry.click();
    assert.equal(calls.retries, 1);
  });

  it('shows the first rows, and more on request, from the first filter again after a change', () => {
    const many = Array.from({ length: 65 }, (_, i) => ({
      id: String(1000 - i), issueKey: `KAN-${i}`, issueSummary: `Issue ${i}`,
      created: local(2026, 10, 30, 14, 0, -i), started: local(2026, 10, 30, 9, 0), timeSpentSeconds: 60
    }));
    const { panel } = panelWith(ready(historySince(NOW, 7), many));
    assert.equal(rowIds(panel).length, HISTORY_PAGE_SIZE);
    const more = () => panel.element.querySelector('.worklog-history-more');
    assert.equal(text(more()), 'Show 30 more');
    more().click();
    assert.equal(rowIds(panel).length, 60);
    assert.ok(panel.element.ownerDocument.activeElement === panel.element.querySelectorAll('.issue-key-badge')[30], 'on to the first row just shown');
    assert.equal(text(more()), 'Show 5 more');
    more().click();
    assert.equal(rowIds(panel).length, 65);
    assert.equal(more(), null);

    type(search(panel), 'KAN');
    assert.equal(rowIds(panel).length, HISTORY_PAGE_SIZE);
  });

  it('keeps its element, and what was typed, as new states come in; draws again only when something changed', () => {
    const { panel } = panelWith(ready());
    const element = panel.element;
    type(search(panel), 'login');
    const list = panel.element.querySelector('.worklog-history-days');
    panel.update({ state: panel.header() && ready(), baseUrl: 'https://acme.atlassian.net', now: NOW });
    assert.ok(panel.element === element);
    assert.equal(search(panel).value, 'login');
    assert.deepEqual(rowIds(panel), ['11']);
    assert.ok(panel.element.querySelector('.worklog-history-days') !== list, 'a new state draws the list again');

    const state = ready();
    panel.update({ state, baseUrl: 'https://acme.atlassian.net', now: NOW });
    const drawn = panel.element.querySelector('.worklog-history-days');
    panel.update({ state, baseUrl: 'https://acme.atlassian.net', now: new Date(NOW.getTime() + 60_000) });
    assert.ok(panel.element.querySelector('.worklog-history-days') === drawn, 'the same state, on the same day');
  });

  it('shows times in the 12-hour format when chosen', () => {
    const { panel } = panelWith(ready(), { timeFormat: '12h' });
    assert.ok(panel.element.classList.contains('is-12h'));
    assert.equal(text(row(panel, '11').querySelector('.worklog-history-submitted')), 'Submitted at 2:05 PM');
    assert.equal(text(row(panel, '11').querySelector('.worklog-history-date')), 'Worklog date 03 Nov 2026, 9:00 AM');
  });

  it('names a submission day today, yesterday, or by its weekday', () => {
    assert.equal(submittedDayLabel(new Date(2026, 10, 30), NOW), 'Submitted today · 30 Nov 2026');
    assert.equal(submittedDayLabel(new Date(2026, 10, 29), NOW), 'Submitted yesterday · 29 Nov 2026');
    assert.equal(submittedDayLabel(new Date(2026, 8, 25), NOW), 'Submitted Friday · 25 Sep 2026');
  });
});

describe('Timesheet History - in My Work', () => {
  let restoreDocument;
  before(() => { restoreDocument = installFakeDocument(); });
  after(() => restoreDocument());

  function render({ groupOrder, groupsExpanded = { history: false }, history } = {}) {
    const calls = { groups: [], moves: [] };
    const panel = history ?? createWorklogHistoryPanel();
    panel.update({ state: ready(), baseUrl: 'https://acme.atlassian.net', now: NOW });
    const section = h('section', { id: 'workingIssues' });
    const options = {
      state: { status: 'ready', issues: [{ issueId: '1', issueKey: 'KAN-1', issueSummary: 'One' }] },
      expanded: true,
      baseUrl: 'https://acme.atlassian.net',
      pending: { entries: [], site: 'cloud|https://acme.atlassian.net', onEdit() {}, onDiscard() {} },
      history: panel,
      groupsExpanded,
      onGroupToggle: (group, expanded) => calls.groups.push([group, expanded]),
      groupOrder,
      onGroupMove: (order) => calls.moves.push(order)
    };
    renderWorkingIssues(section, options);
    return { section, calls, panel, options };
  }
  const groupIds = (section) => section.querySelector('.working-issues-body').children.map((el) => el.dataset.group);
  const toggle = (section, id) => section.querySelector(`#workingIssuesGroupToggle-${id}`);
  const isOpen = (section, id) => toggle(section, id).getAttribute('aria-expanded') === 'true';

  it('is a third group below Issues and Worklog Queue, with its icon, period, count, and total', () => {
    const { section, panel } = render();
    assert.deepEqual(groupIds(section), ['active', 'pending', 'history']);
    assert.equal(toggle(section, 'history').textContent, 'Timesheet History · Last 7 days (3)');
    assert.ok(toggle(section, 'history').querySelector('.working-issues-group-icon').classList.contains('is-history'));
    const group = section.querySelector('.working-issues-body').children[2];
    assert.equal(group.querySelector('.working-issues-group-total').textContent, '3h 00m');
    assert.ok(section.querySelector('#workingIssuesGroup-history').childNodes[0] === panel.element);
  });

  it('expands and collapses on its own, never another group', () => {
    const { section, calls } = render();
    assert.equal(isOpen(section, 'history'), false);
    assert.ok(section.querySelector('#workingIssuesGroup-history').classList.contains('hidden'));
    toggle(section, 'history').click();
    assert.equal(isOpen(section, 'history'), true);
    assert.ok(isOpen(section, 'active') && isOpen(section, 'pending'));
    assert.deepEqual(calls.groups, [['history', true]]);
    toggle(section, 'active').click();
    assert.equal(isOpen(section, 'history'), true);
    assert.deepEqual(calls.groups, [['history', true], ['active', false]]);
  });

  it('isn\'t shown without its option, as before', () => {
    const { section, options } = render();
    renderWorkingIssues(section, { ...options, history: undefined });
    assert.deepEqual(groupIds(section), ['active', 'pending']);
  });

  it('keeps the same panel when My Work is drawn again, giving focus back to the search', () => {
    const { section, panel, options } = render({ groupsExpanded: { history: true } });
    const input = panel.element.querySelector('.worklog-history-search');
    input.focus();
    renderWorkingIssues(section, options);
    assert.ok(section.querySelector('#workingIssuesGroup-history').childNodes[0] === panel.element);
    assert.ok(section.ownerDocument.activeElement === input);
  });

  it('moves with the other groups, in the order saved', () => {
    const { section, calls } = render({ groupOrder: ['history', 'active', 'pending'] });
    assert.deepEqual(groupIds(section), ['history', 'active', 'pending']);
    toggle(section, 'history').dispatchEvent({ type: 'keydown', key: 'ArrowDown', altKey: true, shiftKey: true });
    assert.deepEqual(groupIds(section), ['active', 'history', 'pending']);
    assert.deepEqual(calls.moves, [['active', 'history', 'pending']]);
  });
});

describe('Timesheet History - the week\'s third view', () => {
  let restoreDocument;
  before(() => { restoreDocument = installFakeDocument(); });
  after(() => restoreDocument());

  /** A week with its views, as options.js renders it. */
  function renderViews({ history, view = 'daily' } = {}) {
    const container = h('div', {});
    const calls = { views: [] };
    const week = buildEmptyWeek(new Date(2026, 10, 30));
    const options = {
      selectedDateKey: '2026-11-30', baseUrl: 'https://acme.atlassian.net', onSelectDay() {}, dayExpanded: true, view,
      onSelectView: (next) => calls.views.push(next), history
    };
    renderWeek(container, week, options);
    return { container, calls, render: () => renderWeek(container, week, options) };
  }
  const tabs = (container) => container.querySelectorAll('.view-tab').map((tab) => [tab.textContent, tab.getAttribute('aria-selected'), tab.getAttribute('aria-controls')]);

  it('is a third tab beside Daily and Weekly Summary, showing the panel', () => {
    const panel = createWorklogHistoryPanel();
    panel.update({ state: ready(), now: NOW });
    const { container, calls } = renderViews({ history: panel });
    assert.deepEqual(tabs(container), [
      ['Daily', 'true', 'dailyView'], ['Weekly Summary', 'false', 'weeklySummaryView'], ['Timesheet History', 'false', 'worklogHistoryView']
    ]);
    const view = container.querySelector('#worklogHistoryView');
    assert.ok(view.childNodes[0] === panel.element);
    assert.ok(view.classList.contains('hidden'));

    container.querySelector('#viewTab-history').click();
    assert.deepEqual(calls.views, ['history']);
    assert.equal(view.classList.contains('hidden'), false);
    assert.ok(container.querySelector('#dailyView').classList.contains('hidden'));
  });

  it('stays selected, with the same panel, when the week is drawn again', () => {
    const panel = createWorklogHistoryPanel();
    const { container, render } = renderViews({ history: panel, view: 'history' });
    const search = panel.element.querySelector('.worklog-history-search');
    search.value = 'login';
    render();
    assert.equal(container.querySelector('#viewTab-history').getAttribute('aria-selected'), 'true');
    // Below the Active timer, which comes with the selected view (hidden without a timer).
    assert.deepEqual(container.querySelector('#worklogHistoryView').childNodes.map((node) => node.className.split(' ')[0]), ['active-timer', panel.element.className.split(' ')[0]]);
    assert.ok(container.querySelector('#worklogHistoryView').childNodes[1] === panel.element);
    assert.equal(search.value, 'login');
  });

  it('has no tab without the panel (no Jira site), as before', () => {
    const { container } = renderViews();
    assert.deepEqual(tabs(container).map(([name]) => name), ['Daily', 'Weekly Summary']);
    assert.equal(container.querySelector('#worklogHistoryView'), null);
  });
});

describe('Timesheet History - page wiring', () => {
  const js = readFileSync(new URL('../options.js', import.meta.url), 'utf8');
  const functionSource = (name) => {
    const start = js.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `${name} exists`);
    return js.slice(start, js.indexOf('\n}\n', start));
  };

  it('is the week\'s third view, not a My Work group', () => {
    const renderDays = functionSource('renderDays');
    assert.match(renderDays, /history: worklogHistoryOptions\(\),/);
    assert.match(renderDays, /onSelectView: \(view\) => \{\s*selectedView = view;[\s\S]*?if \(view === 'history'\) loadWorklogHistory\(\);/);
    assert.doesNotMatch(functionSource('workingIssuesOptions'), /history|loadWorklogHistory/);
  });

  it('asks Jira only while its tab is selected', () => {
    const load = functionSource('loadWorklogHistory');
    assert.match(load, /if \(force\) worklogHistory\.invalidate\(\);\s*if \(selectedView !== 'history'\) return;/);
    assert.match(load, /worklogHistory\.load\(currentClient, historySince\(new Date\(\), worklogHistoryPanel\.days\)\)/);
  });

  it('loads again on Sync, and after a worklog is logged, edited, deleted, or submitted', () => {
    assert.match(functionSource('loadAndRenderWorklogs'), /loadWorklogHistory\(\{ force: Boolean\(options\.force\) \}\);/);
    for (const name of ['openLogWork', 'openEditor', 'deleteWorklogAndRefresh', 'sendPendingWorklog']) {
      assert.match(functionSource(name), /refreshActiveIssues\(\);\s*loadWorklogHistory\(\{ force: true \}\);/, name);
    }
  });

  it('keeps focus in the panel (its search, say) when the week is drawn again', () => {
    const renderDays = functionSource('renderDays');
    assert.match(renderDays, /const historyFocus = currentClient && worklogHistoryPanel\.element\.contains\(document\.activeElement\) \? document\.activeElement : null;/);
    assert.match(renderDays, /if \(historyFocus\?\.isConnected && document\.activeElement !== historyFocus\) historyFocus\.focus\(\);/);
  });

  it('remembers the sort order in this browser, but never the period', () => {
    assert.match(js, /sort: localStorage\.getItem\('jts-worklog-history-sort'\) \?\? undefined,\s*onSortChange: \(sort\) => localStorage\.setItem\('jts-worklog-history-sort', sort\),/);
    assert.doesNotMatch(js, /jts-worklog-history-(period|days)/);
  });

  it('forgets the history without a Jira site, as Issues does', () => {
    assert.equal(js.split('workingIssues.clear();\n').length, js.split(/workingIssues\.clear\(\);\n\s*worklogHistory\.clear\(\);/).length);
  });
});

// Time off recorded here, by when it was recorded (`created`), never by its days: Christmas, recorded
// today; a sick day long ago, recorded yesterday and edited this morning; a personal day this week,
// recorded 20 days ago; and a 1.3.0 entry, which has no record of when it was recorded.
const TIME_OFF = [
  { id: 'xmas', startDate: '2026-12-21', endDate: '2026-12-24', reason: 'annual', description: 'Christmas trip', scope: 'all',
    created: local(2026, 10, 30, 11, 0), updated: local(2026, 10, 30, 11, 0) },
  { id: 'flu', startDate: '2026-10-05', endDate: '2026-10-05', reason: 'sick', description: '', scope: 'all',
    created: local(2026, 10, 29, 20, 0), updated: local(2026, 10, 30, 9, 0) },
  { id: 'errand', startDate: '2026-11-27', endDate: '2026-11-27', reason: 'personal', description: 'Moving house', scope: 'all',
    created: local(2026, 10, 10, 9, 0), updated: local(2026, 10, 10, 9, 0) },
  { id: 'legacy', startDate: '2026-11-30', endDate: '2026-11-30', reason: 'other', description: '', scope: 'all' }
];
// Their working days, as the page counts them for the connection: Christmas Eve's week has four.
const WORKING_DAYS = { xmas: 4, flu: 1, errand: 1, legacy: 1 };
const timeOffItems = () => timeOffHistoryItems(TIME_OFF, { workingDays: (entry) => WORKING_DAYS[entry.id] });

describe('Timesheet History - time off entries', () => {
  const worklogs = HISTORY.slice(0, 3);
  const ids = (list) => list.map((item) => item.id);

  it('lists time off by when it was recorded, with its calendar days and working days; 1.3.0\'s entries have no such time', () => {
    const items = timeOffItems();
    assert.deepEqual(ids(items), ['xmas', 'flu', 'errand'], 'the entry with no record of when it was recorded is left out');
    const xmas = items[0];
    assert.equal(xmas.kind, 'time-off');
    assert.ok(isTimeOffItem(xmas));
    assert.equal(isTimeOffItem(worklogs[0]), false);
    assert.equal(xmas.calendarDays, 4);
    assert.equal(xmas.workingDays, 4);
    assert.equal(timeOffHistoryItems([TIME_OFF[0]])[0].workingDays, null, 'no working days when they can\'t be counted');
    assert.deepEqual(timeOffHistoryItems(undefined), []);
  });

  it('chooses the type: both (the default), worklogs only, or time off only', () => {
    const items = [...worklogs, ...timeOffItems()];
    assert.deepEqual(HISTORY_TYPES, ['all', 'worklogs', 'time-off']);
    for (const value of [undefined, null, '', 'leave']) assert.equal(normalizeHistoryType(value), 'all');
    assert.deepEqual(ids(filterWorklogHistory(items, {})), ['11', '10', '9', 'xmas', 'flu', 'errand']);
    assert.deepEqual(ids(filterWorklogHistory(items, { type: 'worklogs' })), ['11', '10', '9']);
    assert.deepEqual(ids(filterWorklogHistory(items, { type: 'time-off' })), ['xmas', 'flu', 'errand']);
    assert.equal(hasHistoryFilters({ type: 'time-off' }), false, 'the type isn\'t a search');
  });

  it('searches a worklog by its issue key or summary, and time off by its reason or description, in any case', () => {
    const items = [...worklogs, ...timeOffItems()];
    assert.deepEqual(ids(filterWorklogHistory(items, { query: 'annual' })), ['xmas'], 'its reason\'s name');
    assert.deepEqual(ids(filterWorklogHistory(items, { query: 'SICK LEAVE' })), ['flu']);
    assert.deepEqual(ids(filterWorklogHistory(items, { query: 'christmas' })), ['xmas'], 'its description');
    assert.deepEqual(ids(filterWorklogHistory(items, { query: 'kan' })), ['11', '10'], 'issue keys');
    assert.deepEqual(ids(filterWorklogHistory(items, { query: 'leave', type: 'worklogs' })), [], 'Worklogs: the issue key or summary only');
    assert.deepEqual(ids(filterWorklogHistory(items, { query: 'leave', type: 'time-off' })), ['xmas', 'flu', 'errand']);
    assert.deepEqual(ids(filterWorklogHistory(items, { query: 'kan-12', type: 'time-off' })), []);
    assert.deepEqual(ids(filterWorklogHistory(items, { query: 'other' })), [], 'never another field (its scope, its dates)');
  });

  it('sorts worklogs and time off together by when they were submitted, never by their days, and groups them by that day', () => {
    const items = [...worklogs, ...timeOffItems()];
    assert.deepEqual(ids(sortWorklogHistory(items, 'newest')), ['11', 'xmas', '10', 'flu', '9', 'errand']);
    assert.deepEqual(ids(sortWorklogHistory(items, 'oldest')), ['errand', '9', 'flu', '10', 'xmas', '11']);
    assert.deepEqual(ids(submittedSince(items, historySince(NOW, 7))), ['11', '10', '9', 'xmas', 'flu'],
      'Christmas is weeks away and the sick day long gone, but both were recorded this week');
    const days = groupBySubmittedDay(sortWorklogHistory(items, 'newest'));
    assert.deepEqual(days.map((day) => [day.dateKey, ids(day.entries), day.seconds, day.hasWorklogs]), [
      ['2026-11-30', ['11', 'xmas', '10'], 7200, true],
      ['2026-11-29', ['flu', '9'], 3600, true],
      ['2026-11-10', ['errand'], 0, false]
    ]);
    // Recorded in the same millisecond: by ID, the same way.
    const twins = timeOffHistoryItems([{ ...TIME_OFF[0], id: 'b' }, { ...TIME_OFF[0], id: 'a' }]);
    assert.deepEqual(ids(sortWorklogHistory(twins, 'oldest')), ['a', 'b']);
    assert.deepEqual(ids(sortWorklogHistory(twins, 'newest')), ['b', 'a']);
  });

  it('never counts time off as worked time: totals keep the time worked and the days off apart', () => {
    const items = [...worklogs, ...timeOffItems()];
    assert.equal(totalSeconds(items), 10800, 'the worklogs\' time alone');
    assert.equal(totalSeconds(timeOffItems()), 0);
    assert.deepEqual(historyTotals(items), { worklogs: 3, seconds: 10800, timeOff: 3, calendarDays: 6, workingDays: 6 });
    assert.equal(historySummary('all', items, items, false), '6 entries \u00b7 3h 00m worked \u00b7 Time off: 3 entries, 6 working days');
    assert.equal(historySummary('all', worklogs, worklogs, false), '3 entries \u00b7 3h 00m worked', 'no time off part without time off');
    assert.equal(historySummary('worklogs', worklogs, worklogs.slice(0, 1), true), '1 of 3 worklogs \u00b7 1h 30m');
    assert.equal(historySummary('time-off', timeOffItems(), timeOffItems(), false), '3 time off entries \u00b7 6 calendar days \u00b7 6 working days');
    assert.equal(historySummary('time-off', timeOffItems(), timeOffItems().slice(1, 2), true), '1 of 3 time off entries \u00b7 1 calendar day \u00b7 1 working day');
  });
});

describe('Timesheet History - time off in the panel', () => {
  let restoreDocument;
  before(() => { restoreDocument = installFakeDocument(); });
  after(() => restoreDocument());

  function panelWith(state, { timeOff = timeOffItems(), ...options } = {}) {
    const calls = { edited: [], deleted: [], periods: [] };
    const panel = createWorklogHistoryPanel({
      onEditTimeOff: (id) => calls.edited.push(id), onDeleteTimeOff: (id) => calls.deleted.push(id),
      onPeriodChange: (days) => calls.periods.push(days), ...options
    });
    panel.update({ state, timeOff, baseUrl: 'https://acme.atlassian.net', timeFormat: '24h', now: NOW });
    return { panel, calls };
  }
  const ids = (panel) => panel.element.querySelectorAll('.worklog-history-item').map((el) => el.dataset.worklogId || el.dataset.timeOffId);
  const entry = (panel, id) => panel.element.querySelectorAll('.worklog-history-item').find((el) => el.dataset.timeOffId === id);
  const summary = (panel) => text(panel.element.querySelector('.worklog-history-summary'));
  const choose = (panel, selector, value) => {
    const select = panel.element.querySelector(selector);
    select.value = value;
    select.dispatchEvent({ type: 'change' });
  };
  const typeIn = (panel, value) => {
    const input = panel.element.querySelector('.worklog-history-search');
    input.value = value;
    input.dispatchEvent({ type: 'input' });
  };

  it('has a Type filter between Submitted and Sort: All types (the default), Worklogs, or Time Off', () => {
    const { panel } = panelWith(ready());
    const select = panel.element.querySelector('.worklog-history-type');
    assert.equal(select.value, 'all');
    assert.equal(panel.type, 'all');
    assert.equal(select.getAttribute('aria-label'), 'Type');
    assert.deepEqual(select.querySelectorAll('option').map((option) => [option.getAttribute('value'), text(option)]),
      [['all', 'All types'], ['worklogs', 'Worklogs'], ['time-off', 'Time Off']]);
    assert.deepEqual(HISTORY_TYPE_OPTIONS.map((option) => option.label), ['All types', 'Worklogs', 'Time Off']);
    const toolbar = panel.element.querySelector('.worklog-history-toolbar');
    assert.equal(toolbar.getAttribute('aria-label'), 'Filter Timesheet History');
    assert.deepEqual(toolbar.querySelectorAll('select').map((el) => el.className), ['worklog-history-period', 'worklog-history-type', 'worklog-history-sort']);
  });

  it('All types: lists worklogs and time off together, by when they were submitted, with the time worked and the time off apart', () => {
    const { panel } = panelWith(ready());
    assert.deepEqual(ids(panel), ['11', 'xmas', '10', 'flu', '9']);
    assert.equal(summary(panel), '5 entries \u00b7 3h 00m worked \u00b7 Time off: 2 entries, 5 working days');
    assert.deepEqual(panel.element.querySelectorAll('.worklog-history-day-total').map(text), ['2h 00m', '1h 00m'], 'the worklogs\' time, never the days off');
    assert.deepEqual(panel.header(), { label: 'Last 7 days', count: 3, seconds: 10800 }, 'the header still counts the worklogs');
  });

  it('Worklogs: only the worklogs, searched by issue key or summary, as before', () => {
    const { panel } = panelWith(ready());
    choose(panel, '.worklog-history-type', 'worklogs');
    assert.deepEqual(ids(panel), ['11', '10', '9']);
    assert.equal(summary(panel), '3 worklogs \u00b7 3h 00m');
    const search = panel.element.querySelector('.worklog-history-search');
    assert.equal(search.placeholder, 'Issue key or summary');
    assert.equal(search.getAttribute('aria-label'), 'Search by issue key or summary');
    typeIn(panel, 'login');
    assert.deepEqual(ids(panel), ['11']);
    assert.equal(summary(panel), '1 of 3 worklogs \u00b7 1h 30m');
    typeIn(panel, 'annual');
    assert.equal(text(panel.element.querySelector('.working-issues-empty')), HISTORY_NO_MATCHES);
  });

  it('Time Off: only the time off, searched by reason or description, its days counted, never as time worked', () => {
    const { panel } = panelWith(ready());
    choose(panel, '.worklog-history-type', 'time-off');
    assert.deepEqual(ids(panel), ['xmas', 'flu']);
    assert.equal(summary(panel), '2 time off entries \u00b7 5 calendar days \u00b7 5 working days');
    assert.equal(panel.element.querySelectorAll('.worklog-history-day-total').length, 0, 'no time worked to total');
    const search = panel.element.querySelector('.worklog-history-search');
    assert.equal(search.placeholder, 'Reason or description');
    assert.equal(search.getAttribute('aria-label'), 'Search by time off reason or description');
    typeIn(panel, 'christmas');
    assert.deepEqual(ids(panel), ['xmas']);
    assert.equal(summary(panel), '1 of 2 time off entries \u00b7 4 calendar days \u00b7 4 working days');
    typeIn(panel, 'KAN');
    assert.equal(text(panel.element.querySelector('.working-issues-empty')), 'No time off matches these filters.');
    typeIn(panel, '');
    // The period follows when each was recorded: the personal day this week was recorded 20 days ago.
    choose(panel, '.worklog-history-period', '30');
    assert.deepEqual(ids(panel), ['xmas', 'flu', 'errand']);
    choose(panel, '.worklog-history-sort', 'oldest');
    assert.deepEqual(ids(panel), ['errand', 'flu', 'xmas']);
  });

  it('shows a time off row\'s reason, days, counts, and description, as Time off, with no issue, link, or duration', () => {
    const { panel } = panelWith(ready());
    const xmas = entry(panel, 'xmas');
    assert.ok(xmas.classList.contains('is-time-off'));
    assert.equal(text(xmas.querySelector('.worklog-history-submitted')), 'Submitted at 11:00');
    assert.equal(xmas.querySelector('.worklog-history-submitted').title, 'Recorded 30 Nov 2026, Monday, 11:00');
    assert.equal(text(xmas.querySelector('.worklog-history-time-off-badge')), 'Time off');
    assert.equal(text(xmas.querySelector('.worklog-history-time-off-reason')), 'Annual Leave');
    assert.equal(text(xmas.querySelector('.worklog-history-date')), 'Time off dates Mon, Dec 21 \u2013 Thu, Dec 24, 2026');
    assert.equal(text(xmas.querySelector('.worklog-history-days')), '4 calendar days \u00b7 4 working days');
    assert.equal(text(xmas.querySelector('.worklog-history-comment')), 'Christmas trip');
    assert.deepEqual(xmas.querySelectorAll('.worklog-history-flag'), [], 'not edited since');
    for (const selector of ['a', '.issue-key-badge', '.worklog-history-duration']) assert.equal(xmas.querySelector(selector), null, selector);

    const flu = entry(panel, 'flu');
    assert.equal(text(flu.querySelector('.worklog-history-date')), 'Time off date Mon, Oct 5, 2026');
    assert.equal(text(flu.querySelector('.worklog-history-days')), '1 calendar day \u00b7 1 working day');
    assert.deepEqual(flu.querySelectorAll('.worklog-history-flag').map(text), ['Edited']);
    assert.equal(flu.querySelector('.worklog-history-comment'), null, 'no description');
  });

  it('edits and deletes time off from its row\'s buttons', () => {
    const { panel, calls } = panelWith(ready());
    const xmas = entry(panel, 'xmas');
    const edit = xmas.querySelector('.time-off-edit-btn');
    assert.equal(edit.getAttribute('aria-label'), 'Edit time off: Annual Leave, Mon, Dec 21 \u2013 Thu, Dec 24, 2026');
    edit.click();
    xmas.querySelector('.time-off-delete-btn').click();
    assert.deepEqual(calls.edited, ['xmas']);
    assert.deepEqual(calls.deleted, ['xmas']);
    // Without the handlers, no buttons.
    const { panel: readOnly } = panelWith(ready(), { onEditTimeOff: undefined, onDeleteTimeOff: undefined });
    assert.equal(entry(readOnly, 'xmas').querySelector('button'), null);
  });

  it('shows time off alone without waiting for Jira, and both once the worklogs are in', () => {
    const { panel } = panelWith(null);
    assert.equal(text(panel.element.querySelector('.working-issues-empty')), HISTORY_LOADING, 'All types waits for the worklogs');
    choose(panel, '.worklog-history-type', 'time-off');
    assert.deepEqual(ids(panel), ['xmas', 'flu']);
    assert.equal(panel.element.querySelector('.working-issues-empty'), null);
    panel.update({ state: { site: 'x', status: 'error', worklogs: [], since: null, message: 'Unauthorized' }, timeOff: timeOffItems(), now: NOW });
    assert.equal(panel.element.querySelector('.working-issues-message'), null, 'Jira\'s error is the worklogs\'');
    assert.deepEqual(ids(panel), ['xmas', 'flu']);
    choose(panel, '.worklog-history-type', 'all');
    assert.equal(text(panel.element.querySelector('.working-issues-message').querySelector('p')), 'Unauthorized');

    const { panel: none } = panelWith(ready(), { timeOff: [] });
    choose(none, '.worklog-history-type', 'time-off');
    assert.equal(text(none.element.querySelector('.working-issues-empty')), 'No time off recorded in the last 7 days.');
    assert.equal(summary(none), '0 time off entries \u00b7 0 calendar days \u00b7 0 working days');
  });

  it('follows changes to the time off, and draws again only when its list changed', () => {
    const items = timeOffItems();
    const { panel } = panelWith(ready(), { timeOff: items });
    const state = ready();
    panel.update({ state, timeOff: items, now: NOW });
    const drawn = panel.element.querySelector('.worklog-history-days');
    panel.update({ state, timeOff: items, now: NOW });
    assert.ok(panel.element.querySelector('.worklog-history-days') === drawn, 'the same lists');
    panel.update({ state, timeOff: items.filter((item) => item.id !== 'xmas'), now: NOW });
    assert.deepEqual(ids(panel), ['11', '10', 'flu', '9'], 'a deleted entry is gone');
  });

  it('goes on to the first row just shown with Show more, a time off row by its edit button', () => {
    const many = timeOffHistoryItems(Array.from({ length: 31 }, (_, i) => ({
      id: `t${String(i).padStart(2, '0')}`, startDate: '2026-12-01', endDate: '2026-12-01', reason: 'annual', description: '', scope: 'all',
      created: local(2026, 10, 30, 12, 0, 59 - i)
    })));
    const { panel } = panelWith(ready(historySince(NOW, 7), []), { timeOff: many });
    panel.element.querySelector('.worklog-history-more').click();
    assert.ok(panel.element.ownerDocument.activeElement === entry(panel, 't30').querySelector('.time-off-edit-btn'));
  });
});

describe('Timesheet History - time off on the page', () => {
  const js = readFileSync(new URL('../options.js', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../options.css', import.meta.url), 'utf8');

  it('lists the connection\'s time off, edited and deleted as from the day\'s list', () => {
    assert.match(js, /onEditTimeOff: editTimeOffEntry,\s*onDeleteTimeOff: confirmDeleteTimeOff\s*\}\);/);
    assert.match(js, /timeOffHistoryItems\(periodsForSite\(savedSettings\?\.timeOff, connectionSiteShown\(\)\), \{ workingDays: timeOffWorkingDays \}\)/);
    assert.match(js, /worklogHistoryPanel\.update\(\{ state: worklogHistory\.getState\(currentClient\), timeOff: historyTimeOff\(\),/);
    // Time off from before 1.4.0 is dated once, before the settings are first read.
    assert.match(js, /await settingsStore\.stampTimeOffRecordedTimes\(\)\.catch\([^;]*;\s*const settings = await settingsStore\.load\(\);/);
    // Focus goes back to the buttons shown: Timesheet History's while it shows.
    assert.match(js, /return currentClient && selectedView === 'history' \? worklogHistoryPanel\.element : daysContainer;/);
  });

  it('styles a time off row like a worklog\'s, with the calendar\'s Time off gold', () => {
    assert.match(css, /\.worklog-history-time-off-badge \{[^}]*color: var\(--time-off\);[^}]*background-color: var\(--time-off-bg\);/);
    assert.match(css, /\.worklog-history-time-off-reason \{[^}]*text-overflow: ellipsis;/);
    // The issue key badge's shape and size, in gold: the two line up row after row.
    const badge = css.match(/\n\.worklog-history-time-off-badge \{([^}]*)\}/)?.[1] ?? '';
    const issueKey = css.match(/\n\.issue-key-badge \{([^}]*)\}/)?.[1] ?? '';
    for (const property of ['font-size', 'font-weight', 'padding', 'border-radius']) {
      const value = (rule) => rule.match(new RegExp(`\\b${property}: ([^;]+);`))?.[1];
      assert.equal(value(badge), value(issueKey), property);
    }
    assert.match(badge, /border: 1px solid /);
  });
});

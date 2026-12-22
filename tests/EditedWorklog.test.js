process.env.TZ = 'Europe/London';

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDocument, toHtml } from './support/fakeDom.js';
import { JiraClient } from '../src/jira/JiraClient.js';
import { JiraCloudTokenProvider } from '../src/auth/JiraCloudTokenProvider.js';
import { JiraPatProvider } from '../src/auth/JiraPatProvider.js';
import { aggregateWorklogsByWeek, getWeekDays, isWorklogEdited, parseJiraTimestamp } from '../src/worklog/worklogUtils.js';
import { loadWeek, logWork, replaceWorklogInWeek, saveWorklogChanges } from '../src/worklog/weeklyWorklogService.js';
import { renderWeek, renderWorklogItem } from '../src/ui/weekView.js';
import { h } from '../src/ui/dom.js';

// Monday 7 December 2026 (GMT in London, so local times read as UTC).
const MONDAY = new Date(2026, 11, 7);

describe('Edited worklogs - detection', () => {
  const CREATED = '2026-12-07T09:12:44.123+0000';

  it('parses Jira timestamps, with or without the offset\'s colon, and nothing else', () => {
    assert.equal(parseJiraTimestamp('2026-12-07T09:12:44.123+0000'), Date.UTC(2026, 11, 7, 9, 12, 44, 123));
    assert.equal(parseJiraTimestamp('2026-12-07T10:12:44.123+0100'), Date.UTC(2026, 11, 7, 9, 12, 44, 123));
    assert.equal(parseJiraTimestamp('2026-12-07T04:12:44.123-0500'), Date.UTC(2026, 11, 7, 9, 12, 44, 123));
    assert.equal(parseJiraTimestamp('2026-12-07T14:42:44.123+05:30'), Date.UTC(2026, 11, 7, 9, 12, 44, 123));
    assert.equal(parseJiraTimestamp('2026-12-07T09:12:44.123Z'), Date.UTC(2026, 11, 7, 9, 12, 44, 123));
    assert.equal(parseJiraTimestamp(new Date(Date.UTC(2026, 11, 7))), Date.UTC(2026, 11, 7));
    for (const value of [undefined, null, '', '   ', 'not a date', '2026-12-07', 'yesterday', 1765098764123, {}, '2026-13-45T99:00:00.000+0000']) {
      assert.ok(Number.isNaN(parseJiraTimestamp(value)), `${JSON.stringify(value)} isn't a Jira timestamp`);
    }
  });

  it('1. updated later than created: edited', () => {
    assert.equal(isWorklogEdited({ created: CREATED, updated: '2026-12-08T16:40:02.517+0000' }), true);
    assert.equal(isWorklogEdited({ created: CREATED, updated: '2026-12-07T09:12:44.124+0000' }), true, 'a millisecond later');
  });

  it('2. updated equal to created: not edited, even written with another offset', () => {
    assert.equal(isWorklogEdited({ created: CREATED, updated: CREATED }), false);
    assert.equal(isWorklogEdited({ created: CREATED, updated: '2026-12-07T10:12:44.123+0100' }), false, 'the same instant');
  });

  it('compares the instants, not the text', () => {
    // Earlier as text, an hour later in fact.
    assert.equal(isWorklogEdited({ created: '2026-12-07T09:00:00.000+0000', updated: '2026-12-07T08:00:00.000-0200' }), true);
    // Later as text, an hour earlier in fact.
    assert.equal(isWorklogEdited({ created: '2026-12-07T09:00:00.000+0000', updated: '2026-12-07T10:00:00.000+0200' }), false);
  });

  it('3. missing updated (or created, or either invalid): not edited', () => {
    assert.equal(isWorklogEdited({ created: CREATED }), false);
    assert.equal(isWorklogEdited({ created: CREATED, updated: null }), false);
    assert.equal(isWorklogEdited({ created: CREATED, updated: '' }), false);
    assert.equal(isWorklogEdited({ created: CREATED, updated: 'garbage' }), false);
    assert.equal(isWorklogEdited({ updated: '2026-12-08T16:40:02.517+0000' }), false);
    assert.equal(isWorklogEdited({ created: 'garbage', updated: '2026-12-08T16:40:02.517+0000' }), false);
    assert.equal(isWorklogEdited({ created: CREATED, updated: '2026-12-06T09:00:00.000+0000' }), false, 'updated before created');
    assert.equal(isWorklogEdited({}), false);
    assert.equal(isWorklogEdited(null), false);
    assert.equal(isWorklogEdited(undefined), false);
  });

  it('4. the author editing their own worklog: edited', () => {
    const me = { accountId: 'acc-1', displayName: 'Dev One' };
    assert.equal(isWorklogEdited({ author: me, updateAuthor: me, created: CREATED, updated: '2026-12-08T16:40:02.517+0000' }), true);
  });

  it('5. someone else updating it: edited, and only by the timestamps', () => {
    const author = { accountId: 'acc-1', displayName: 'Dev One' };
    const other = { accountId: 'acc-2', displayName: 'Team Lead' };
    assert.equal(isWorklogEdited({ author, updateAuthor: other, created: CREATED, updated: '2026-12-08T16:40:02.517+0000' }), true);
    // A different update author with equal timestamps isn't an edit.
    assert.equal(isWorklogEdited({ author, updateAuthor: other, created: CREATED, updated: CREATED }), false);
  });
});

/**
 * A Jira client whose fetch answers /myself and the week's search with one issue holding the given
 * worklogs, and records every request, for Cloud (API 3, accountId, ADF comments) or Data Center
 * (API 2, name and key, text comments).
 */
function clientWith(kind, myself, worklogs) {
  const requests = [];
  const fetchFn = async (url) => {
    requests.push(new URL(url).pathname);
    const body = url.includes('/myself') ? myself : {
      ...(kind === 'cloud' ? { isLast: true } : { startAt: 0, maxResults: 50, total: 1 }),
      issues: [{ id: '10020', key: 'KAN-20', fields: { summary: 'Write the docs', status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } }, worklog: { startAt: 0, maxResults: 20, total: worklogs.length, worklogs } } }]
    };
    return { ok: true, status: 200, json: async () => body };
  };
  const client = kind === 'cloud'
    ? new JiraClient('https://acme.atlassian.net', new JiraCloudTokenProvider('dev@example.com', 'token'), { fetchFn })
    : new JiraClient('https://jira.example.com', new JiraPatProvider('pat'), { fetchFn });
  return { client, requests };
}

const adf = (text) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

describe('Edited worklogs - Jira responses', () => {
  const CLOUD_ME = { accountId: '5b10a2844c20165700ede21g', displayName: 'Dev One', emailAddress: 'dev@example.com' };
  const CLOUD_LEAD = { accountId: '5b10ac8d82e05b22cc7d4ef5', displayName: 'Team Lead' };
  const cloudWorklog = (id, started, created, updated, updateAuthor = CLOUD_ME) => ({
    self: `https://acme.atlassian.net/rest/api/3/issue/10020/worklog/${id}`,
    author: CLOUD_ME, updateAuthor, comment: adf('Wrote the setup guide'),
    created, updated, started, timeSpent: '1h', timeSpentSeconds: 3600, id, issueId: '10020'
  });

  const DC_ME = { name: 'dev.one', key: 'JIRAUSER10100', displayName: 'Dev One', emailAddress: 'dev@example.com' };
  const DC_LEAD = { name: 'team.lead', key: 'JIRAUSER10200', displayName: 'Team Lead' };
  // Data Center gives its server's offset (+0100 here), Cloud UTC.
  const dcWorklog = (id, started, created, updated, updateAuthor = DC_ME) => ({
    self: `https://jira.example.com/rest/api/2/issue/10020/worklog/${id}`,
    author: DC_ME, updateAuthor, comment: 'Wrote the setup guide',
    created, updated, started, timeSpent: '1h', timeSpentSeconds: 3600, id, issueId: '10020'
  });

  const cases = {
    cloud: {
      myself: CLOUD_ME,
      worklogs: [
        cloudWorklog('1', '2026-12-07T09:00:00.000+0000', '2026-12-07T10:05:00.000+0000', '2026-12-07T10:05:00.000+0000'),
        cloudWorklog('2', '2026-12-08T09:00:00.000+0000', '2026-12-08T10:05:00.000+0000', '2026-12-09T08:30:12.345+0000'),
        cloudWorklog('3', '2026-12-09T09:00:00.000+0000', '2026-12-09T10:05:00.000+0000', '2026-12-09T11:00:00.000+0000', CLOUD_LEAD),
        { ...cloudWorklog('4', '2026-12-10T09:00:00.000+0000', '2026-12-10T10:05:00.000+0000'), updated: undefined }
      ]
    },
    'data center': {
      myself: DC_ME,
      worklogs: [
        dcWorklog('1', '2026-12-07T10:00:00.000+0100', '2026-12-07T11:05:00.000+0100', '2026-12-07T11:05:00.000+0100'),
        dcWorklog('2', '2026-12-08T10:00:00.000+0100', '2026-12-08T11:05:00.000+0100', '2026-12-09T09:30:12.345+0100'),
        dcWorklog('3', '2026-12-09T10:00:00.000+0100', '2026-12-09T11:05:00.000+0100', '2026-12-09T12:00:00.000+0100', DC_LEAD),
        { ...dcWorklog('4', '2026-12-10T10:00:00.000+0100', '2026-12-10T11:05:00.000+0100'), updated: undefined }
      ]
    }
  };

  for (const [kind, { myself, worklogs }] of Object.entries(cases)) {
    it(`6. ${kind}: keeps created, updated, and updateAuthor, and marks only the edited worklogs, with no extra request`, async () => {
      const { client, requests } = clientWith(kind === 'cloud' ? 'cloud' : 'dc', myself, worklogs);

      const week = await loadWeek(client, { monday: MONDAY, now: new Date(2026, 11, 9) });

      // The search embeds every worklog: /myself and one search, nothing per worklog or issue.
      assert.equal(requests.length, 2, requests.join(', '));
      assert.deepEqual(week.sourceWorklogs.map((wl) => [wl.id, wl.created, wl.updated, wl.updateAuthor?.displayName]),
        worklogs.map((wl) => [wl.id, wl.created, wl.updated, wl.updateAuthor.displayName]));

      const shown = week.weekDays.flatMap((day) => day.worklogs);
      assert.deepEqual(shown.map((wl) => [wl.id, wl.edited]), [['1', false], ['2', true], ['3', true], ['4', false]]);
      assert.equal(shown[1].editedAt.getTime(), Date.UTC(2026, 11, 9, 8, 30, 12, 345));
      assert.equal(shown[0].editedAt, null);
      // Who edited it doesn't change whose worklog it is.
      assert.ok(shown.every((wl) => wl.author.displayName === 'Dev One'));
    });
  }
});

describe('Edited worklogs - saving, logging work, and submitting', () => {
  const source = {
    id: '2', issueId: '200', issueKey: 'A-2', issueSummary: 'Two', started: '2026-12-08T09:00:00.000+0000', timeSpentSeconds: 1800,
    comment: 'Keep me', author: { accountId: 'acc-1', displayName: 'Dev One' },
    created: '2026-12-08T10:00:00.000+0000', updated: '2026-12-08T10:00:00.000+0000', updateAuthor: { accountId: 'acc-1', displayName: 'Dev One' }
  };

  it('takes the edit time and editor from Jira\'s answer to a save, so the week shows Edited without reloading', async () => {
    const client = {
      async updateWorklog(issue, id) {
        return { id, started: source.started, timeSpentSeconds: 3600, timeSpent: '1h', comment: 'Keep me',
          created: source.created, updated: '2026-12-09T14:00:00.000+0000', updateAuthor: { accountId: 'acc-1', displayName: 'Dev One' } };
      }
    };
    const saved = await saveWorklogChanges(client, source, { timeSpentSeconds: 3600 });
    assert.equal(saved.created, source.created);
    assert.equal(saved.updated, '2026-12-09T14:00:00.000+0000');

    const before = aggregateWorklogsByWeek([source], getWeekDays(MONDAY));
    const week = replaceWorklogInWeek({ user: {}, sourceWorklogs: [source], ...before }, saved, new Date(2026, 11, 9));
    assert.equal(before.weekDays[1].worklogs[0].edited, false);
    assert.equal(week.weekDays[1].worklogs[0].edited, true);
  });

  it('keeps what it had when Jira\'s answer leaves them out, and never makes up an edit time', async () => {
    const saved = await saveWorklogChanges({ async updateWorklog() { return { id: '2' }; } }, source, { comment: 'New' });
    assert.equal(saved.created, source.created);
    assert.equal(saved.updated, source.updated);
    assert.equal(saved.updateAuthor, source.updateAuthor);
    assert.equal(isWorklogEdited(saved), false);
  });

  it('a newly logged worklog, with Jira\'s equal created and updated, isn\'t marked edited', async () => {
    const client = {
      async createWorklog(issue, worklog) {
        return { id: '9', started: '2026-12-09T09:00:00.000+0000', timeSpentSeconds: worklog.timeSpentSeconds, timeSpent: '1h',
          created: '2026-12-09T12:00:00.000+0000', updated: '2026-12-09T12:00:00.000+0000', author: { accountId: 'acc-1' }, updateAuthor: { accountId: 'acc-1' } };
      }
    };
    const logged = await logWork(client, { issueId: '200', issueKey: 'A-2' }, { started: new Date(2026, 11, 9, 9), timeSpentSeconds: 3600 });
    assert.equal(logged.created, '2026-12-09T12:00:00.000+0000');
    assert.equal(logged.updated, '2026-12-09T12:00:00.000+0000');
    assert.equal(aggregateWorklogsByWeek([logged], getWeekDays(MONDAY)).weekDays[2].worklogs[0].edited, false);
  });
});

describe('Edited worklogs - the badge', () => {
  let restoreDocument;
  before(() => {
    restoreDocument = installFakeDocument();
  });
  after(() => restoreDocument());

  const base = {
    id: '7', issueId: '700', issueKey: 'KAN-7', issueSummary: 'Write the docs', issueStatus: { name: 'In Progress', categoryKey: 'indeterminate' },
    started: '2026-12-08T09:00:00.000+0000', timeSpentSeconds: 5400, comment: 'Setup guide\n\nSecond paragraph',
    author: { accountId: 'acc-1', displayName: 'Dev One' }, created: '2026-12-08T10:00:00.000+0000'
  };
  const aggregated = (updated, updateAuthor) =>
    aggregateWorklogsByWeek([{ ...base, updated, updateAuthor }], getWeekDays(MONDAY)).weekDays[1].worklogs[0];
  const html = (wl, options = { editable: true, canLogWork: true, deletable: true }) => toHtml(renderWorklogItem(wl, 'https://jira.example.com', options));
  const BADGE = /<span class="worklog-edited-badge"[^>]*>Edited<\/span>/;
  // The edited card without its badge: the duration, unwrapped, as on any other card.
  const withoutBadge = (out) => out.replace(
    /<div class="worklog-duration-row"><span class="worklog-edited-badge"[^>]*>Edited<\/span>(<span class="worklog-duration-badge">[^<]*<\/span>)<\/div>/, '$1');

  it('shows a subtle Edited badge to the left of the duration, on its row, above the actions, with when it was edited', () => {
    const out = html(aggregated('2026-12-09T14:30:00.000+0000'));
    assert.match(out, /<div class="worklog-side"><div class="worklog-duration-row"><span class="worklog-edited-badge" title="Edited 09 Dec 2026, 14:30">Edited<\/span><span class="worklog-duration-badge">1h 30m<\/span><\/div><div class="worklog-actions">/);
    assert.match(html(aggregated('2026-12-09T14:30:00.000+0000'), { timeFormat: '12h' }), /title="Edited 09 Dec 2026, 2:30 PM"/);
  });

  it('shows no badge on a worklog that wasn\'t edited, or without the timestamps to tell', () => {
    for (const updated of [base.created, undefined, '', 'garbage', '2026-12-07T09:00:00.000+0000']) {
      assert.doesNotMatch(html(aggregated(updated)), /worklog-edited-badge|Edited/, String(updated));
    }
    // A worklog shown without the aggregated fields (as older callers pass them).
    assert.doesNotMatch(html({ id: '9', issueKey: 'KAN-9', formattedStartTime: '09:00', formattedDuration: '1h' }), /Edited/);
    // The duration as it always was: alone at the top of the side column, not wrapped.
    assert.match(html(aggregated(base.created)), /<div class="worklog-side"><span class="worklog-duration-badge">1h 30m<\/span><div class="worklog-actions">/);
    assert.doesNotMatch(html(aggregated(base.created)), /worklog-duration-row/);
  });

  it('shows it whoever edited the worklog, keeping the worklog\'s own author', () => {
    const self = html(aggregated('2026-12-09T14:30:00.000+0000', base.author));
    const other = html(aggregated('2026-12-09T14:30:00.000+0000', { accountId: 'acc-2', displayName: 'Team Lead' }));
    assert.match(self, BADGE);
    assert.equal(other, self, 'the update author isn\'t shown');
    assert.match(other, /class="worklog-author">.*Dev One<\/span>/);
  });

  it('7. changes nothing else: duration, start, author, comment, and actions read as before', () => {
    const edited = html(aggregated('2026-12-09T14:30:00.000+0000'));
    const unedited = html(aggregated(base.created));
    assert.notEqual(edited, unedited);
    assert.equal(withoutBadge(edited), unedited);
    for (const options of [{}, { editable: true }, { canLogWork: true, timeFormat: '12h' }]) {
      assert.equal(withoutBadge(html(aggregated('2026-12-09T14:30:00.000+0000'), options)), html(aggregated(base.created), options));
    }
  });

  it('shows it in the day panel only on the edited worklogs', () => {
    const raw = [
      { ...base, id: '1', started: '2026-12-08T09:00:00.000+0000', updated: base.created },
      { ...base, id: '2', started: '2026-12-08T11:00:00.000+0000', updated: '2026-12-09T14:30:00.000+0000' },
      { ...base, id: '3', started: '2026-12-08T13:00:00.000+0000' }
    ];
    const week = { user: base.author, sourceWorklogs: raw, ...aggregateWorklogsByWeek(raw, getWeekDays(MONDAY, new Date(2026, 11, 9))) };
    const container = h('div', {});
    renderWeek(container, week, { selectedDateKey: '2026-12-08', dayExpanded: true, onSelectDay: () => {}, onEditWorklog: () => {} });
    const items = container.querySelectorAll('.worklog-item');
    assert.deepEqual(items.map((item) => item.querySelector('.worklog-edited-badge')?.textContent ?? null), [null, 'Edited', null]);
    assert.deepEqual(items.map((item) => item.querySelector('.worklog-duration-badge').textContent), ['1h 30m', '1h 30m', '1h 30m']);
  });

  it('is styled quieter than the duration (smaller, grey, no fill), on one row with it, centered', () => {
    const css = readFileSync(new URL('../options.css', import.meta.url), 'utf8');
    const rule = (selector) => {
      const block = css.slice(css.indexOf(`\n${selector} {`));
      return block.slice(0, block.indexOf('}'));
    };
    const fontSize = (block) => Number(/font-size:\s*(\d+)px/.exec(block)[1]);
    const badge = rule('.worklog-edited-badge');
    assert.ok(fontSize(badge) < fontSize(rule('.worklog-duration-badge')));
    assert.match(badge, /color:\s*var\(--text-subtle\)/);
    assert.doesNotMatch(badge, /background/);
    assert.match(badge, /flex-shrink:\s*0/);
    const row = rule('.worklog-duration-row');
    assert.match(row, /display:\s*flex/);
    assert.match(row, /align-items:\s*center/);
    assert.doesNotMatch(row, /flex-direction:\s*column|flex-wrap:\s*wrap/);
    // It hangs left of the side column by its own width and gap, so the column (and with it the
    // metadata, comment, and actions) keeps its width; only the summary's line makes room for it.
    assert.match(row, /margin-left:\s*calc\(-1 \* \(var\(--worklog-edited-width\) \+ var\(--worklog-edited-gap\)\)\)/);
    assert.match(row, /gap:\s*var\(--worklog-edited-gap\)/);
    assert.match(badge, /width:\s*var\(--worklog-edited-width\)/);
    assert.match(badge, /box-sizing:\s*border-box/);
    assert.match(rule('.worklog-item:has(.worklog-edited-badge) .issue-summary'), /padding-right:\s*var\(--worklog-edited-width\)/);
  });
});

// Local times throughout; pin a time zone so they're the same on every machine.
process.env.TZ = 'Europe/London';

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDocument } from './support/fakeDom.js';
import { h } from '../src/ui/dom.js';
import {
  formatClockTime, formatTimeValue, parseClockTime, normalizeTimeFormat, TIME_FORMATS, DEFAULT_TIME_FORMAT,
  aggregateWorklogsByWeek, getWeekDays
} from '../src/worklog/worklogUtils.js';
import { createSettingsStore, normalizeSettings } from '../src/settings/settingsStore.js';
import { createMemoryStorageArea } from '../src/compat/browser-api.js';
import { renderWeek, renderWorklogItem } from '../src/ui/weekView.js';
import { renderPendingWorklogs, formatPendingStartTime } from '../src/ui/pendingWorklogs.js';
import { describeWorklogForDeletion } from '../src/ui/deleteWorklogDialog.js';
import { renderConnectionStatus } from '../src/ui/connectionStatus.js';
import { openWorklogEditor, timeFieldValue } from '../src/ui/worklogEditor.js';
import { siteId } from '../src/timer/timeTrackingStore.js';

const at = (hours, minutes, seconds = 0) => new Date(2026, 9, 21, hours, minutes, seconds);
const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('Time format - the setting', () => {
  it('is 24-hour unless 12-hour was chosen, also for missing or unknown values', () => {
    assert.deepEqual(TIME_FORMATS, ['24h', '12h']);
    assert.equal(DEFAULT_TIME_FORMAT, '24h');
    assert.equal(normalizeTimeFormat('12h'), '12h');
    for (const value of ['24h', undefined, null, '', '12H', '12', 12, 'am/pm', {}]) {
      assert.equal(normalizeTimeFormat(value), '24h', String(value));
    }
  });

  it('reads as 24-hour for existing users, and is saved on its own, keeping the other settings', async () => {
    assert.equal(normalizeSettings({}).timeFormat, '24h');
    assert.equal(normalizeSettings({ firstDayOfWeek: 'sunday', workingHours: {} }).timeFormat, '24h');
    assert.equal(normalizeSettings({ timeFormat: '12h' }).timeFormat, '12h');
    assert.equal(normalizeSettings({ timeFormat: 'twelve' }).timeFormat, '24h');

    const storage = createMemoryStorageArea();
    const store = createSettingsStore(storage);
    await store.saveFirstDayOfWeek('sunday');
    await store.saveTimeFormat('12h');
    assert.deepEqual(await storage.get(['timeFormat']), { timeFormat: '12h' });
    const settings = await store.load();
    assert.equal(settings.timeFormat, '12h');
    assert.equal(settings.firstDayOfWeek, 'sunday', 'the other settings are kept');
    await store.saveFirstDayOfWeek('monday');
    assert.equal((await store.load()).timeFormat, '12h', 'and kept when they change');
    await store.saveTimeFormat('25h');
    assert.equal((await store.load()).timeFormat, '24h', 'anything else is saved as 24-hour');
  });
});

describe('Time format - showing clock times', () => {
  it('shows 24-hour times with two-digit hours, and 12-hour times with AM or PM', () => {
    const cases = [
      [at(9, 30), '09:30', '9:30 AM'],
      [at(13, 45), '13:45', '1:45 PM'],
      [at(17, 0), '17:00', '5:00 PM'],
      [at(0, 0), '00:00', '12:00 AM'],
      [at(0, 5), '00:05', '12:05 AM'],
      [at(12, 0), '12:00', '12:00 PM'],
      [at(12, 59), '12:59', '12:59 PM'],
      [at(11, 59), '11:59', '11:59 AM'],
      [at(23, 59), '23:59', '11:59 PM'],
      [at(1, 0), '01:00', '1:00 AM']
    ];
    for (const [date, h24, h12] of cases) {
      assert.equal(formatClockTime(date, '24h'), h24);
      assert.equal(formatClockTime(date, '12h'), h12);
      assert.equal(formatClockTime(date), h24, '24-hour by default');
    }
  });

  it('adds seconds when asked, and shows nothing for an invalid date', () => {
    assert.equal(formatClockTime(at(14, 5, 7), '24h', { seconds: true }), '14:05:07');
    assert.equal(formatClockTime(at(14, 5, 7), '12h', { seconds: true }), '2:05:07 PM');
    assert.equal(formatClockTime(at(0, 0, 9), '12h', { seconds: true }), '12:00:09 AM');
    assert.equal(formatClockTime(new Date('not a date'), '12h'), '');
    assert.equal(formatClockTime(undefined), '');
    assert.equal(formatClockTime('2026-10-21T09:30:00'), '', 'only a Date');
  });

  it('shows a start time field\'s value in either format, and anything else as it is', () => {
    assert.equal(formatTimeValue('13:45', '12h'), '1:45 PM');
    assert.equal(formatTimeValue('13:45', '24h'), '13:45');
    assert.equal(formatTimeValue('00:00', '12h'), '12:00 AM');
    assert.equal(formatTimeValue('12:00', '12h'), '12:00 PM');
    for (const other of ['', '9:3', '24:00', '1:45 PM', 'soon']) assert.equal(formatTimeValue(other, '12h'), other);
    assert.equal(formatTimeValue(undefined, '12h'), '');
  });
});

describe('Time format - reading times typed', () => {
  it('reads 24-hour times', () => {
    const cases = { '13:45': '13:45', '9:30': '09:30', '09:30': '09:30', '0930': '09:30', '930': '09:30', '1345': '13:45', '09.30': '09:30',
      '0:00': '00:00', '00:00': '00:00', '23:59': '23:59', ' 17:00 ': '17:00', '12:00': '12:00' };
    for (const [text, value] of Object.entries(cases)) assert.equal(parseClockTime(text), value, text);
  });

  it('reads 12-hour times, with midnight and noon', () => {
    const cases = {
      '9:30 AM': '09:30', '9:30am': '09:30', '9:30 a.m.': '09:30', '1:45 PM': '13:45', '1:45pm': '13:45', '1:45 P.M.': '13:45',
      '5 PM': '17:00', '5pm': '17:00', '12 AM': '00:00', '12:00 AM': '00:00', '12:30 am': '00:30', '12 PM': '12:00',
      '12:00 PM': '12:00', '12:45 pm': '12:45', '11:59 PM': '23:59', '1:00 AM': '01:00', '0930 pm': '21:30'
    };
    for (const [text, value] of Object.entries(cases)) assert.equal(parseClockTime(text), value, text);
  });

  it('refuses what isn\'t a time of day', () => {
    for (const text of ['', ' ', '24:00', '25:00', '9:60', '13:45 PM', '0:30 AM', '00:00 am', '9', '13', '9:5', '9:300', 'noon', 'abc', '9:30 xm', '-1:00', '1:2:3', undefined, null]) {
      assert.equal(parseClockTime(text), null, String(text));
    }
  });

  it('reads back every minute of the day as shown, in both formats', () => {
    for (let minute = 0; minute < 24 * 60; minute++) {
      const value = `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
      for (const format of TIME_FORMATS) assert.equal(parseClockTime(formatTimeValue(value, format)), value, `${value} ${format}`);
    }
  });

  it('keeps the start time field\'s value as "HH:MM", 24-hour, whatever was typed', () => {
    assert.equal(timeFieldValue('1:45 PM'), '13:45');
    assert.equal(timeFieldValue('13:45'), '13:45');
    assert.equal(timeFieldValue('12 am'), '00:00');
    assert.equal(timeFieldValue('later'), 'later', 'kept as typed, for its error');
  });
});

describe('Time format - the views', () => {
  let restoreDocument;
  before(() => { restoreDocument = installFakeDocument(); });
  after(() => restoreDocument());

  const MONDAY = new Date(2026, 9, 19);
  const week = () => aggregateWorklogsByWeek([
    { id: '1', issueKey: 'KAN-1', issueSummary: 'Afternoon', started: at(13, 45).toISOString(), timeSpentSeconds: 9000, author: { displayName: 'Dev' } },
    { id: '2', issueKey: 'KAN-2', issueSummary: 'Midnight', started: new Date(2026, 9, 21, 0, 5).toISOString(), timeSpentSeconds: 600, author: { displayName: 'Dev' } }
  ], getWeekDays(MONDAY));

  it('keeps the loaded worklogs the same in either format: times, durations, and totals', () => {
    const loaded = week();
    const day = loaded.weekDays.find((d) => d.dateKey === '2026-10-21');
    assert.deepEqual(day.worklogs.map((wl) => wl.formattedStartTime), ['00:05', '13:45'], '24-hour, never the browser\'s locale');
    assert.deepEqual(day.worklogs.map((wl) => wl.formattedDuration), ['0h 10m', '2h 30m']);
    assert.equal(loaded.formattedWeekTotal, '2h 40m');
  });

  it('shows the worklogs\' start times in the time format, durations unchanged', () => {
    const texts = (timeFormat) => {
      const container = h('div', {});
      renderWeek(container, week(), { selectedDateKey: '2026-10-21', onSelectDay: () => {}, onEditWorklog: () => {}, onDeleteWorklog: () => {}, dayExpanded: true, timeFormat });
      return {
        times: container.querySelectorAll('.worklog-time').map((el) => el.textContent),
        durations: container.querySelectorAll('.worklog-duration-badge').map((el) => el.textContent),
        labels: container.querySelectorAll('.worklog-edit-btn').map((el) => el.getAttribute('aria-label'))
      };
    };
    const h24 = texts('24h');
    const h12 = texts('12h');
    assert.deepEqual(h24.times, ['Started 00:05', 'Started 13:45']);
    assert.deepEqual(h12.times, ['Started 12:05 AM', 'Started 1:45 PM']);
    assert.deepEqual(texts(undefined).times, h24.times, '24-hour by default');
    assert.deepEqual(h12.durations, h24.durations);
    assert.deepEqual(h12.durations, ['0h 10m', '2h 30m']);
    assert.deepEqual(h12.labels, ['Edit worklog for KAN-2, started 12:05 AM', 'Edit worklog for KAN-1, started 1:45 PM']);
  });

  it('shows a worklog given only its formatted start time as it is', () => {
    const item = h('div', {}, renderWorklogItem({ id: '9', issueKey: 'KAN-9', formattedStartTime: '09:00', formattedDuration: '1h' }, '', { timeFormat: '12h' }));
    assert.equal(item.querySelector('.worklog-time').textContent, 'Started 09:00');
  });

  it('shows the Worklog Queue\'s start times in the time format', () => {
    const site = siteId('cloud', 'https://acme.atlassian.net');
    const startedAt = new Date(2026, 9, 26, 21, 15).getTime();
    const entries = [{ id: 'p1', site, issueId: '1', issueKey: 'KAN-20', issueSummary: 'Docs', startedAt, stoppedAt: startedAt + 1_530_000, timeSpentSeconds: 1530, comment: '' }];
    const row = (timeFormat) => renderPendingWorklogs({ entries, site, onEdit: () => {}, onDiscard: () => {}, timeFormat }).querySelector('[data-pending-id="p1"]');
    assert.equal(row('24h').querySelector('.pending-worklog-when').textContent, '26 Oct 2026 · Monday, 21:15');
    assert.equal(row('12h').querySelector('.pending-worklog-when').textContent, '26 Oct 2026 · Monday, 9:15 PM');
    assert.equal(row('12h').querySelector('.pending-edit-btn').getAttribute('aria-label'), 'Edit pending worklog for KAN-20, started 9:15 PM');
    assert.equal(row('12h').querySelector('.pending-worklog-duration').textContent, row('24h').querySelector('.pending-worklog-duration').textContent);
    assert.equal(formatPendingStartTime(new Date(startedAt), '12h'), '9:15 PM');
  });

  it('shows the delete confirmation\'s start time in the time format', () => {
    const worklog = { issueKey: 'KAN-1', started: at(12, 0).toISOString(), timeSpentSeconds: 3600 };
    assert.equal(describeWorklogForDeletion(worklog, '24h').startTime, '12:00');
    assert.equal(describeWorklogForDeletion(worklog, '12h').startTime, '12:00 PM');
    assert.equal(describeWorklogForDeletion(worklog, '12h').duration, '1h 00m');
  });

  it('shows when a connection test ran in the time format, to the second', () => {
    const text = (timeFormat) => h('div', {}, ...renderConnectionStatus('success', { user: { displayName: 'Dev' }, testedAt: at(14, 5, 7).toISOString(), timeFormat })).textContent;
    assert.match(text('24h'), /Verified at: 14:05:07/);
    assert.match(text('12h'), /Verified at: 2:05:07 PM/);
    assert.match(text(undefined), /Verified at: 14:05:07/);
    const error = h('div', {}, ...renderConnectionStatus('error', { error: 'No.', testedAt: at(0, 0, 1).toISOString(), timeFormat: '12h' })).textContent;
    assert.match(error, /Attempted at: 12:00:01 AM/);
  });
});

describe('Time format - the start time field', () => {
  let restoreDocument;
  before(() => { restoreDocument = installFakeDocument(); });
  after(() => restoreDocument());

  // 09:39 BST on 22 October 2026.
  const worklog = { id: '10042', issueId: '100', issueKey: 'EKB-1', issueSummary: 'Summary', started: '2026-10-22T09:39:00.000+0100', timeSpentSeconds: 7200, comment: '' };

  function open(timeFormat) {
    const root = h('aside', { class: 'worklog-editor hidden' });
    const saved = [];
    const editor = openWorklogEditor(root, { worklog, baseUrl: '', timeFormat, onSave: async (changes) => { saved.push(changes); }, onClose: () => {} });
    const field = root.querySelector('#worklogEditTime');
    const type = (text) => {
      field.value = text;
      field.dispatchEvent({ type: 'input' });
      field.dispatchEvent({ type: 'change' });
    };
    const save = async () => {
      root.querySelector('.editor-form').dispatchEvent({ type: 'submit' });
      await flush();
    };
    return { root, editor, field, type, save, saved };
  }

  it('is a text field showing the start time in the time format, with an example', () => {
    const h24 = open('24h');
    assert.equal(h24.field.getAttribute('type'), 'text');
    assert.equal(h24.field.value, '09:39');
    assert.equal(h24.field.getAttribute('placeholder'), '09:30');
    const h12 = open('12h');
    assert.equal(h12.field.value, '9:39 AM');
    assert.equal(h12.field.getAttribute('placeholder'), '9:30 AM');
    assert.equal(open(undefined).field.value, '09:39', '24-hour by default');
  });

  it('isn\'t a change when the same time is shown in another format', () => {
    const { editor, field } = open('24h');
    editor.setTimeFormat('12h');
    assert.equal(field.value, '9:39 AM');
    assert.equal(field.getAttribute('placeholder'), '9:30 AM');
    assert.equal(editor.isDirty, false);
    editor.setTimeFormat('24h');
    assert.equal(field.value, '09:39');
  });

  it('saves the same time to Jira whichever format it was typed in or shown in', async () => {
    const results = [];
    for (const [format, text] of [['24h', '13:45'], ['12h', '1:45 PM'], ['12h', '1:45pm'], ['24h', '1:45 PM'], ['12h', '13:45']]) {
      const view = open(format);
      view.type(text);
      assert.equal(view.field.value, format === '12h' ? '1:45 PM' : '13:45', `${text} shows in the time format once left`);
      assert.equal(view.editor.isDirty, true);
      await view.save();
      assert.equal(view.saved.length, 1, `${format} ${text} saved`);
      results.push(view.saved[0].started.toISOString());
    }
    assert.deepEqual(new Set(results), new Set([new Date(2026, 9, 22, 13, 45).toISOString()]));
  });

  it('saves midnight and noon typed in 12-hour as 00:00 and 12:00', async () => {
    for (const [text, hours] of [['12:00 AM', 0], ['12:00 PM', 12]]) {
      const view = open('12h');
      view.type(text);
      await view.save();
      assert.equal(view.saved[0].started.getTime(), new Date(2026, 9, 22, hours, 0).getTime(), text);
    }
  });

  it('keeps a time that isn\'t one as typed, and doesn\'t save it', async () => {
    const view = open('12h');
    view.type('13:45 PM');
    assert.equal(view.field.value, '13:45 PM');
    await view.save();
    assert.deepEqual(view.saved, []);
    assert.equal(view.root.querySelector('#worklogEditTimeError').textContent, 'Enter a start time.');
    view.editor.setTimeFormat('24h');
    assert.equal(view.field.value, '13:45 PM', 'left as typed');
  });

  it('doesn\'t count a time typed the same as it was as a change', () => {
    const view = open('12h');
    view.type('09:39');
    assert.equal(view.editor.isDirty, false);
    assert.equal(view.field.value, '9:39 AM');
  });
});

describe('Time format - Settings and page wiring', () => {
  const html = readFileSync(new URL('../options.html', import.meta.url), 'utf8');
  const options = readFileSync(new URL('../options.js', import.meta.url), 'utf8');
  const fn = (name) => {
    const start = options.indexOf(`function ${name}(`);
    return options.slice(start, options.indexOf('\n}\n', start));
  };

  it('is a segmented control below Week starts on in Calendar Preferences, 24-hour first and checked', () => {
    const section = html.slice(html.indexOf('<section id="calendarPreferencesSection"'), html.indexOf('</section>', html.indexOf('<section id="calendarPreferencesSection"')));
    assert.ok(section.indexOf('id="weekStartHint"') < section.indexOf('id="timeFormatLabel"'), 'below Week starts on');
    assert.match(section, /<span id="timeFormatLabel" class="calendar-preferences-label">Time format<\/span>/);
    assert.match(section, /<div class="week-start-control" role="radiogroup" aria-labelledby="timeFormatLabel"\s+aria-describedby="timeFormatHint">/);
    assert.match(section, /<input type="radio" name="timeFormat" id="timeFormat24h" value="24h" checked>\s*<span class="week-start-btn">24-hour<\/span>/);
    assert.match(section, /<input type="radio" name="timeFormat" id="timeFormat12h" value="12h">\s*<span class="week-start-btn">12-hour<\/span>/);
    assert.match(section, /<p id="timeFormatHint" class="field-hint calendar-preferences-hint">\s*Choose how times are displayed throughout the timesheet\.\s*<\/p>/);
  });

  it('applies the saved time format before the first week shows, from Settings, and from other tabs', () => {
    const initial = fn('loadSavedSettings');
    assert.ok(initial.indexOf('applyTimeFormat(settings.timeFormat);') > 0);
    assert.ok(initial.indexOf('applyTimeFormat(settings.timeFormat);') < initial.indexOf('loadAndRenderWorklogs({ initial: true });'));
    assert.match(options, /async onTimeFormatChange\(format\) \{\s*try \{\s*await settingsStore\.saveTimeFormat\(format\);[\s\S]*?applyTimeFormat\(format\);/);
    assert.match(options, /if \(!\('timeFormat' in changes\)\) return;[\s\S]{0,300}applyTimeFormat\(format\);/);
  });

  it('shows the new format at once, without asking Jira for anything', () => {
    const apply = fn('applyTimeFormat');
    assert.match(apply, /if \(currentAggregatedData\) renderDays\(currentAggregatedData, currentBaseUrl\);/);
    assert.match(apply, /worklogEditor\?\.setTimeFormat\(timeFormat\);/);
    assert.match(apply, /if \(shownStatus\) renderStatus\(shownStatus\.type, shownStatus\.payload\);/);
    assert.doesNotMatch(apply, /loadAndRenderWorklogs|settingsStore\.save|client\./);
  });

  it('passes the time format to every view that shows a clock time', () => {
    assert.match(fn('renderDays'), /\n    timeFormat,\n/);
    assert.match(fn('pendingOptions'), /\n    timeFormat,\n/);
    assert.equal([...options.matchAll(/worklogEditor = openWorklogEditor\(worklogEditorRoot, \{\n    timeFormat,/g)].length, 3, 'every worklog panel');
    assert.match(options, /describeWorklogForDeletion\(\{ \.\.\.entry, started: new Date\(entry\.startedAt\) \}, timeFormat\)/);
    assert.match(options, /details: describeWorklogForDeletion\(worklog, timeFormat\),/);
    assert.match(fn('renderStatus'), /renderConnectionStatus\(type, \{ \.\.\.payload, timeFormat \}\)/);
    // No other clock time formatting anywhere in the page's code.
    for (const file of ['options.js', 'src/ui/weekView.js', 'src/ui/pendingWorklogs.js', 'src/ui/deleteWorklogDialog.js', 'src/ui/connectionStatus.js', 'src/ui/worklogEditor.js', 'src/worklog/worklogUtils.js']) {
      const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
      assert.doesNotMatch(source, /toLocaleTimeString|hour12|hourCycle|type: 'time'/, file);
    }
  });
});

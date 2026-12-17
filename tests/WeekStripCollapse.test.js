import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDocument } from './support/fakeDom.js';
import { renderWeek } from '../src/ui/weekView.js';
import { h } from '../src/ui/dom.js';

const worklog = (id, issueKey) => ({
  id, issueId: `1${id}`, issueKey, issueSummary: `Work on ${issueKey}`, comment: '',
  formattedStartTime: '09:00', formattedDuration: '1h', durationSeconds: 3600, author: { displayName: 'Dev' }, isOwn: true
});

// A week of seven days from `first` (a Monday), Monday with one worklog.
const weekFrom = (first) => ({
  weekDays: Array.from({ length: 7 }, (_, index) => {
    const date = new Date(first);
    date.setDate(first.getDate() + index);
    const worklogs = index === 0 ? [worklog(String(first.getDate()), 'KAN-1')] : [];
    return {
      dateKey: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`,
      date, dayName: 'Day', shortDayName: 'Day', formattedDate: '', dayOfMonth: date.getDate(),
      formattedTotal: `${worklogs.length}h 00m`, totalDurationSeconds: worklogs.length * 3600,
      worklogCount: worklogs.length, isToday: false, worklogs
    };
  })
});
const WEEK_43 = weekFrom(new Date(2026, 9, 19));
const WEEK_44 = weekFrom(new Date(2026, 9, 26));

/**
 * The page as options.js runs it: the weekday cards' state kept while the page is open (expanded
 * at first) and changed only by their chevron, as are the selected day, view, and week.
 */
function createPage({ view = 'daily' } = {}) {
  const container = h('div', {});
  const calls = { toggled: [], views: [] };
  let weekExpanded = true;
  let week = WEEK_43;
  let selectedDateKey = '2026-10-21';
  let selectedView = view;
  const history = { element: h('div', { class: 'worklog-history' }) };
  const render = () => renderWeek(container, week, {
    selectedDateKey,
    onSelectDay: (dateKey) => { selectedDateKey = dateKey; render(); },
    weekExpanded,
    onToggleWeek: (expanded) => { calls.toggled.push(expanded); weekExpanded = expanded; },
    dayExpanded: true,
    view: selectedView,
    onSelectView: (id) => { calls.views.push(id); selectedView = id; },
    history
  });
  render();
  const q = (selector) => container.querySelector(selector);
  return {
    container, calls, render, q,
    goToWeek: (next, dateKey) => { week = next; selectedDateKey = dateKey; render(); },
    toggle: () => q('.week-strip-toggle'),
    strip: () => q('.week-strip'),
    shown: (el) => !el.classList.contains('hidden'),
    collapsed: () => q('.week-strip-toggle').getAttribute('aria-expanded') === 'false'
  };
}

describe('Week views - collapsing the weekday cards', () => {
  let restoreDocument;
  before(() => { restoreDocument = installFakeDocument(); });
  after(() => restoreDocument());

  it('puts the tabs and the weekday cards in one box, with a chevron right of the tabs, and starts expanded', () => {
    const page = createPage();
    const box = page.q('.week-calendar');
    assert.equal(page.q('.week-views').childNodes[0], box, 'on top, as the tabs were');
    assert.deepEqual(box.childNodes.map((n) => n.className.split(' ')[0]), ['view-tabs-row', 'week-strip']);
    assert.deepEqual(page.q('.view-tabs-row').childNodes.map((n) => n.className.split(' ')[0]), ['view-tabs', 'week-strip-toggle']);
    assert.deepEqual(page.q('#dailyView').childNodes.map((n) => n.className.split(' ')[0]), ['week-progress', 'active-timer', 'day-panel']);
    const toggle = page.toggle();
    assert.equal(toggle.localName, 'button');
    assert.equal(toggle.getAttribute('aria-controls'), 'weekStrip');
    assert.equal(page.strip().id, 'weekStrip');
    assert.equal(toggle.getAttribute('aria-label'), 'Days of the week');
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(toggle.title, 'Collapse the days of the week');
    assert.ok(toggle.querySelector('.week-strip-chevron'));
    assert.ok(page.shown(page.strip()));
    assert.equal(page.container.querySelectorAll('.day-card').length, 7);
  });

  it('collapses the cards to nothing, leaving only the tabs in the box, and expands them again', () => {
    const page = createPage();
    const strip = page.strip();
    page.toggle().click();
    assert.equal(page.strip(), strip, 'in place, not drawn anew');
    assert.ok(!page.shown(strip));
    assert.equal(page.toggle().getAttribute('aria-expanded'), 'false');
    assert.equal(page.toggle().title, 'Expand the days of the week');
    assert.ok(page.toggle().classList.contains('is-collapsed'));
    const box = page.q('.week-calendar');
    assert.deepEqual(box.childNodes.filter((n) => page.shown(n)).map((n) => n.className.split(' ')[0]), ['view-tabs-row'], 'no summary or label instead');
    page.toggle().click();
    assert.ok(page.shown(strip));
    assert.equal(page.toggle().getAttribute('aria-expanded'), 'true');
    assert.deepEqual(page.calls.toggled, [false, true]);
  });

  it('collapses only the cards: the tabs, the weekly progress, the Active timer, and the selected day stay as they were', () => {
    const page = createPage();
    const daily = page.q('#dailyView');
    const state = () => daily.childNodes.map((n) => [n.className.split(' ')[0], n.classList.contains('hidden')]);
    const before = state();
    page.toggle().click();
    assert.deepEqual(state(), before);
    assert.ok(page.shown(page.q('.day-panel')));
    assert.equal(page.q('.day-panel-title').textContent, 'Day, 21 October 2026', 'the selected day kept');
    assert.ok(page.q('.day-card[data-date-key="2026-10-21"]').classList.contains('is-selected'));
    assert.ok(page.shown(page.q('.view-tabs')));
    assert.equal(page.q('#viewTab-daily').getAttribute('aria-selected'), 'true', 'the view kept');
  });

  it('shows the cards only in Daily, and keeps all three tabs working while collapsed without expanding or collapsing the cards', () => {
    const page = createPage();
    page.q('#viewTab-weekly').click();
    assert.ok(!page.shown(page.strip()), 'no cards in the Weekly Summary');
    assert.ok(page.toggle().classList.contains('is-idle'), 'the chevron out of sight outside Daily, keeping its place');
    page.q('#viewTab-daily').click();
    assert.ok(page.shown(page.strip()));
    page.toggle().click();
    page.q('#viewTab-weekly').click();
    assert.ok(page.shown(page.q('#weeklySummaryView')));
    page.q('#viewTab-history').click();
    assert.ok(page.shown(page.q('#worklogHistoryView')));
    assert.ok(!page.shown(page.strip()));
    page.q('#viewTab-daily').click();
    assert.ok(page.shown(page.q('#dailyView')));
    assert.ok(!page.toggle().classList.contains('is-idle'));
    assert.ok(page.collapsed(), 'still collapsed');
    assert.ok(!page.shown(page.strip()));
    assert.deepEqual(page.calls.views, ['weekly', 'daily', 'weekly', 'history', 'daily']);
    assert.deepEqual(page.calls.toggled, [false], 'only the chevron changed it');
  });

  it('opens on another view with the chevron out of sight and no cards, and the cards as they were left in Daily', () => {
    const page = createPage({ view: 'weekly' });
    assert.ok(page.toggle().classList.contains('is-idle'));
    assert.ok(!page.shown(page.strip()));
    page.q('#viewTab-daily').click();
    assert.ok(!page.toggle().classList.contains('is-idle'));
    assert.ok(page.shown(page.strip()));
  });

  it('stays collapsed as a day or another week is selected', () => {
    const page = createPage();
    page.toggle().click();
    // The page's Ctrl+arrow shortcuts click the (hidden) cards.
    page.q('.day-card[data-date-key="2026-10-22"]').click();
    assert.ok(page.collapsed());
    assert.ok(!page.shown(page.strip()));
    assert.equal(page.q('.day-panel-title').textContent, 'Day, 22 October 2026');
    page.goToWeek(WEEK_44, '2026-10-26');
    assert.ok(page.collapsed());
    assert.ok(!page.shown(page.strip()));
    assert.equal(page.q('.day-panel-title').textContent, 'Day, 26 October 2026');
    assert.deepEqual(page.calls.toggled, [false]);
  });
});

describe('Week views - collapsing the weekday cards: page and styles', () => {
  const options = readFileSync(new URL('../options.js', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../options.css', import.meta.url), 'utf8');
  const plain = css.replace(/\/\*[^]*?\*\//g, '');
  const rulesFor = (selector) => [...plain.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    .filter((m) => m[1].split(',').map((x) => x.trim()).includes(selector)).map((m) => m[2]).join('\n');

  it('keeps one state while the page is open, expanded at first, changed only by the chevron, stored nowhere', () => {
    assert.match(options, /\nlet isWeekStripExpanded = true;\n/);
    assert.match(options, /weekExpanded: isWeekStripExpanded,\s*onToggleWeek: \(expanded\) => \{ isWeekStripExpanded = expanded; \},/);
    assert.equal(options.match(/isWeekStripExpanded = /g).length, 2, 'set at first and from the chevron only');
  });

  it('boxes the tabs and cards as the weekly progress and the Active timer are boxed', () => {
    const box = rulesFor('.week-calendar');
    for (const property of ['padding', 'border', 'border-radius']) {
      const value = (rules) => rules.match(new RegExp(`(?:^|\\n)\\s*${property}: ([^;]+);`))[1];
      assert.equal(value(box), value(rulesFor('.week-progress')), property);
    }
    assert.doesNotMatch(box, /background|shadow/, 'no card of its own');
  });

  it('keeps the chevron bare, right of the tabs and centered on them, turned while collapsed, and out of sight outside Daily', () => {
    assert.match(rulesFor('.view-tabs-row'), /display: flex;\s*align-items: center;\s*gap: 8px;/);
    assert.match(rulesFor('.view-tabs-row .view-tabs'), /flex: 1 1 auto;/, 'the tabs across the width');
    assert.match(rulesFor('.week-strip-toggle'), /padding: 0;[^]*background: none;\s*border: 0;/, 'no background, border, or padding');
    assert.doesNotMatch(rulesFor('.week-strip-toggle'), /width|height|border-color/);
    assert.doesNotMatch(rulesFor('.week-strip-toggle:hover'), /background|border/, 'only darker on hover');
    assert.ok(![...plain.matchAll(/([^{}]+)\{/g)].some((m) => m[1].includes('.week-strip-toggle') && m[1].includes('.day-add-btn')), 'not the circular icon buttons');
    assert.match(rulesFor('.week-strip-toggle.is-idle'), /visibility: hidden;/);
    assert.match(rulesFor('.week-strip-toggle.is-collapsed .week-strip-chevron'), /transform: rotate\(-90deg\);/);
    assert.doesNotMatch(css, /week-strip-summary/, 'no collapsed summary');
  });

  it('leaves the tabs\' names room on a narrow window', () => {
    const start = css.indexOf('@media (max-width: 640px) {\n  .week-calendar');
    const narrow = css.slice(start, css.indexOf('\n}\n', start));
    assert.match(narrow, /\.week-calendar \{\s*padding: 8px;/);
    assert.doesNotMatch(narrow, /\.week-strip-toggle/);
    assert.match(narrow, /\.view-tab \{\s*padding-left: 4px;\s*padding-right: 4px;/);
  });
});

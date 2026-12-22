import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDocument } from './support/fakeDom.js';
import { h } from '../src/ui/dom.js';
import { addMonths, createWeekPicker, getMonthWeeks, placePopover } from '../src/ui/weekPicker.js';
import { getLocalDateKey, getWeekStart, getIsoWeekOfWeek, getWeekRange, formatWeekRange } from '../src/worklog/worklogUtils.js';

const key = getLocalDateKey;
const date = (dateKey) => new Date(`${dateKey}T00:00:00`);

describe('Week picker - month grid', () => {
  const keys = (year, month) => getMonthWeeks(year, month).map((week) => week.map(key));

  it('shows Monday-to-Sunday weeks from the week of the 1st to the week of the last day', () => {
    const weeks = keys(2026, 11); // December 2026: Tue 1st to Thu 31st
    assert.equal(weeks.length, 5);
    assert.deepEqual(weeks[0], ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
    assert.deepEqual(weeks[4], ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
    for (const week of getMonthWeeks(2026, 11)) assert.equal(week[0].getDay(), 1, 'starts on Monday');
  });

  it('has 4 to 6 weeks, as the month needs', () => {
    assert.equal(keys(2021, 1).length, 4, 'February 2021: Monday 1st to Sunday 28th');
    assert.equal(keys(2026, 7).length, 6, 'August 2026: Saturday 1st to Monday 31st');
  });

  it('includes February 29 in a leap year, and not otherwise', () => {
    assert.ok(keys(2028, 1).flat().includes('2028-02-29'));
    assert.ok(!keys(2026, 1).flat().includes('2026-02-29'));
    assert.ok(keys(2026, 1).flat().includes('2026-03-01'), 'the last week runs into March');
  });

  it('covers every day of the month, in order, without gaps', () => {
    for (const [year, month] of [[2024, 1], [2026, 0], [2026, 11], [2100, 1]]) {
      const days = getMonthWeeks(year, month).flat();
      for (let i = 1; i < days.length; i++) {
        assert.equal(key(new Date(days[i - 1].getFullYear(), days[i - 1].getMonth(), days[i - 1].getDate() + 1)), key(days[i]));
      }
      const inMonth = days.filter((d) => d.getMonth() === month);
      assert.equal(inMonth.length, new Date(year, month + 1, 0).getDate(), `${year}-${month + 1}`);
    }
  });
});

describe('Week picker - month grid, weeks starting on Sunday', () => {
  const keys = (year, month) => getMonthWeeks(year, month, 'sunday').map((week) => week.map(key));

  it('shows Sunday-to-Saturday weeks from the week of the 1st to the week of the last day', () => {
    const weeks = keys(2026, 11); // December 2026: Tue 1st to Thu 31st
    assert.equal(weeks.length, 5);
    assert.deepEqual(weeks[0], ['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']);
    assert.deepEqual(weeks[4], ['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    for (const week of getMonthWeeks(2026, 11, 'sunday')) assert.equal(week[0].getDay(), 0, 'starts on Sunday');
  });

  it('has the weeks the month needs on Sunday-first rows', () => {
    assert.equal(keys(2026, 1).length, 4, 'February 2026: Sunday 1st to Saturday 28th');
    assert.equal(keys(2021, 1).length, 5, 'February 2021: Monday 1st, in the week of Sunday January 31');
    assert.equal(keys(2026, 7).length, 6, 'August 2026: Saturday 1st to Monday 31st');
    assert.deepEqual(keys(2026, 7)[0], ['2026-07-26', '2026-07-27', '2026-07-28', '2026-07-29', '2026-07-30', '2026-07-31', '2026-08-01']);
  });

  it('covers every day of the month, in order, without gaps, leap days included', () => {
    for (const [year, month] of [[2024, 1], [2026, 0], [2026, 11], [2028, 1], [2100, 1]]) {
      const days = getMonthWeeks(year, month, 'sunday').flat();
      for (let i = 1; i < days.length; i++) {
        assert.equal(key(new Date(days[i - 1].getFullYear(), days[i - 1].getMonth(), days[i - 1].getDate() + 1)), key(days[i]));
      }
      const inMonth = days.filter((d) => d.getMonth() === month);
      assert.equal(inMonth.length, new Date(year, month + 1, 0).getDate(), `${year}-${month + 1}`);
    }
  });
});

describe('Week picker - moving by months', () => {
  it('keeps the day of the month, or uses the shorter month\'s last day', () => {
    assert.equal(key(addMonths(date('2026-12-15'), 1)), '2027-01-15', 'into the next year');
    assert.equal(key(addMonths(date('2027-01-15'), -1)), '2026-12-15', 'back into the previous year');
    assert.equal(key(addMonths(date('2027-01-31'), 1)), '2027-02-28');
    assert.equal(key(addMonths(date('2028-01-31'), 1)), '2028-02-29', 'leap year');
    assert.equal(key(addMonths(date('2026-03-31'), -1)), '2026-02-28');
    assert.equal(key(addMonths(date('2028-02-29'), 12)), '2029-02-28');
    assert.equal(key(addMonths(date('2026-05-10'), -240)), '2006-05-10', 'no limit');
  });
});

describe('Week picker - popover placement', () => {
  const viewport = { width: 1000, height: 800 };
  const size = { width: 264, height: 300 };

  it('goes under the date range, centred on it', () => {
    const anchor = { left: 400, top: 100, bottom: 130, width: 200 };
    assert.deepEqual(placePopover(anchor, size, viewport), { left: 368, top: 136 });
  });

  it('stays inside the window at its edges', () => {
    assert.equal(placePopover({ left: 0, top: 100, bottom: 130, width: 100 }, size, viewport).left, 8);
    assert.equal(placePopover({ left: 950, top: 100, bottom: 130, width: 50 }, size, viewport).left, 1000 - 8 - 264);
  });

  it('goes above the date range when there is no room below', () => {
    const anchor = { left: 400, top: 600, bottom: 630, width: 200 };
    assert.equal(placePopover(anchor, size, viewport).top, 600 - 6 - 300);
  });

  it('stays in the window when it fits neither below nor above', () => {
    const { top } = placePopover({ left: 400, top: 200, bottom: 230, width: 200 }, size, { width: 1000, height: 400 });
    assert.equal(top, 400 - 8 - 300, 'as low as it can be without leaving the window');
  });
});

describe('Week picker - calendar', () => {
  let restoreDocument;
  beforeEach(() => { restoreDocument = installFakeDocument(); });
  afterEach(() => restoreDocument());

  /**
   * The page around the picker: the date range button, the shown week (its first day, `monday` for
   * the default Monday-first weeks) and selected day, and the first day of the week.
   */
  function setup({ monday = '2026-12-21', selected = '2026-12-23', today = '2026-12-23', firstDayOfWeek = 'monday' } = {}) {
    const state = { weekStart: date(monday), selectedDateKey: selected, firstDayOfWeek };
    const chosen = [];
    const trigger = h('button', { type: 'button', id: 'weekPickerBtn' }, 'Dec 21 – 27, 2026');
    const outside = h('button', { type: 'button', id: 'refreshWorklogsBtn' }, 'Sync');
    const body = h('body', {}, h('div', { class: 'week-nav-bar' }, trigger, outside));
    const picker = createWeekPicker({
      trigger,
      container: body,
      getSelection: () => ({ ...state }),
      today: () => date(today),
      onSelect: (day) => {
        chosen.push(key(day));
        // As options.js does: the chosen day's week, with the day selected.
        state.weekStart = getWeekStart(day, state.firstDayOfWeek);
        state.selectedDateKey = key(day);
      }
    });
    const popover = body.querySelector('#weekPicker');
    const day = (dateKey) => popover.querySelector(`[data-date="${dateKey}"]`);
    const month = () => popover.querySelector('.week-picker-month').textContent;
    const shownWeek = () => popover.querySelectorAll('.is-shown-week').map((row) => row.querySelectorAll('.week-picker-day')
      .map((button) => button.dataset.date));
    const press = (keyName, extra = {}) => document.activeElement.dispatchEvent({ type: 'keydown', key: keyName, ...extra });
    const isVisible = () => !popover.classList.contains('hidden');
    return { picker, trigger, outside, popover, day, month, shownWeek, press, isVisible, chosen, state };
  }

  it('opens from the date range on the shown week\'s month, and closes from it again', () => {
    const view = setup();
    assert.equal(view.isVisible(), false);
    assert.equal(view.trigger.getAttribute('aria-haspopup'), 'dialog');
    assert.equal(view.trigger.getAttribute('aria-expanded'), 'false');
    view.trigger.click();
    assert.equal(view.isVisible(), true);
    assert.equal(view.picker.isOpen(), true);
    assert.equal(view.trigger.getAttribute('aria-expanded'), 'true');
    assert.equal(view.popover.getAttribute('role'), 'dialog');
    assert.equal(view.month(), 'December 2026');
    view.trigger.click();
    assert.equal(view.isVisible(), false);
    assert.equal(view.trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(view.chosen.length, 0);
  });

  it('marks today, highlights the shown week, and focuses the selected day', () => {
    const view = setup({ today: '2026-12-08' });
    view.trigger.click();
    assert.deepEqual(view.shownWeek(), [['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27']]);
    assert.equal(view.day('2026-12-08').getAttribute('aria-current'), 'date');
    assert.ok(view.day('2026-12-08').classList.contains('is-today'));
    assert.equal(view.popover.querySelectorAll('[aria-current]').length, 1);
    assert.ok(view.day('2026-12-23').classList.contains('is-selected'));
    assert.equal(document.activeElement, view.day('2026-12-23'));
    assert.equal(view.day('2026-12-23').getAttribute('tabindex'), '0');
    assert.equal(view.popover.querySelectorAll('[tabindex="0"]').length, 1, 'one tab stop in the grid');
    assert.equal(view.day('2026-12-23').getAttribute('aria-label'), 'Wednesday, 23 December 2026');
    assert.ok(view.day('2026-11-30').classList.contains('is-outside'), 'a November day in the first week');
  });

  it('labels the weekdays from Monday, and the grid by its month', () => {
    const view = setup();
    view.trigger.click();
    const headings = view.popover.querySelectorAll('th');
    assert.deepEqual(headings.map((th) => th.textContent), ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']);
    assert.equal(headings[0].getAttribute('abbr'), 'Monday');
    assert.equal(view.popover.querySelector('.week-picker-grid').getAttribute('aria-labelledby'), 'weekPickerMonth');
    assert.equal(view.popover.querySelector('#weekPickerMonth').textContent, 'December 2026');
  });

  it('chooses a day in the shown week: closes, and selects that day', () => {
    const view = setup();
    view.trigger.click();
    view.day('2026-12-25').click();
    assert.deepEqual(view.chosen, ['2026-12-25']);
    assert.equal(view.isVisible(), false);
    assert.equal(key(view.state.weekStart), '2026-12-21', 'the same week');
    assert.equal(document.activeElement, view.trigger, 'focus goes back to the date range');
  });

  it('chooses a day in another week, and the next opening shows that week', () => {
    const view = setup();
    view.trigger.click();
    view.day('2026-12-09').click();
    assert.deepEqual(view.chosen, ['2026-12-09']);
    assert.equal(key(view.state.weekStart), '2026-12-07');
    view.trigger.click();
    assert.deepEqual(view.shownWeek()[0][0], '2026-12-07');
    assert.equal(document.activeElement, view.day('2026-12-09'));
  });

  it('chooses a day of the next month shown in the last week', () => {
    const view = setup();
    view.trigger.click();
    view.day('2027-01-03').click();
    assert.deepEqual(view.chosen, ['2027-01-03']);
    assert.equal(key(view.state.weekStart), '2026-12-28', 'Sunday January 3 is in the week of Monday December 28');
  });

  it('moves between months, across years, and back', () => {
    const view = setup();
    view.trigger.click();
    const [prev, next] = view.popover.querySelectorAll('.week-picker-month-btn');
    assert.equal(prev.getAttribute('aria-label'), 'Previous month');
    assert.equal(next.getAttribute('aria-label'), 'Next month');
    next.click();
    assert.equal(view.month(), 'January 2027');
    assert.ok(view.day('2027-01-31'));
    assert.deepEqual(view.shownWeek(), [], 'the shown week is in December');
    prev.click();
    prev.click();
    assert.equal(view.month(), 'November 2026');
    for (let i = 0; i < 26; i++) prev.click();
    assert.equal(view.month(), 'September 2024', 'no limit');
    assert.equal(view.isVisible(), true, 'still open');
    assert.equal(view.chosen.length, 0);
  });

  it('chooses a leap day, in the week of Monday February 28', () => {
    const view = setup({ monday: '2028-02-21', selected: '2028-02-21', today: '2028-02-21' });
    view.trigger.click();
    assert.equal(view.month(), 'February 2028');
    view.day('2028-02-29').click();
    assert.deepEqual(view.chosen, ['2028-02-29']);
    assert.equal(key(view.state.weekStart), '2028-02-28');
  });

  it('opens on the week\'s Monday when the selected day is in another week', () => {
    const view = setup({ monday: '2027-01-04', selected: '2026-12-23' });
    view.trigger.click();
    assert.equal(view.month(), 'January 2027');
    assert.equal(document.activeElement, view.day('2027-01-04'));
  });

  describe('weeks starting on Sunday', () => {
    it('labels the weekdays from Sunday, and highlights the shown Sunday-to-Saturday week', () => {
      const view = setup({ monday: '2026-12-20', selected: '2026-12-23', firstDayOfWeek: 'sunday' });
      view.trigger.click();
      const headings = view.popover.querySelectorAll('th');
      assert.deepEqual(headings.map((th) => th.textContent), ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']);
      assert.equal(headings[0].getAttribute('abbr'), 'Sunday');
      assert.deepEqual(view.shownWeek(), [['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26']]);
      assert.equal(document.activeElement, view.day('2026-12-23'));
    });

    it('goes to the week\'s Sunday and Saturday with Home and End', () => {
      const view = setup({ monday: '2026-12-20', selected: '2026-12-23', firstDayOfWeek: 'sunday' });
      view.trigger.click();
      view.press('Home');
      assert.equal(document.activeElement, view.day('2026-12-20'));
      view.press('End');
      assert.equal(document.activeElement, view.day('2026-12-26'));
    });

    it('chooses a Sunday as the first day of its own week, across New Year', () => {
      const view = setup({ monday: '2026-12-20', selected: '2026-12-23', firstDayOfWeek: 'sunday' });
      view.trigger.click();
      view.day('2027-01-02').click();
      assert.equal(key(view.state.weekStart), '2026-12-27', 'Saturday January 2 is in the week of Sunday December 27');
      view.trigger.click();
      assert.deepEqual(view.shownWeek(), [['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']]);
      view.press('ArrowDown');
      assert.equal(view.month(), 'January 2027');
      assert.equal(document.activeElement, view.day('2027-01-09'));
      view.day('2027-01-03').click();
      assert.equal(key(view.state.weekStart), '2027-01-03', 'Sunday January 3 starts its own week');
    });

    it('opens on the week\'s Sunday when the selected day is in another week', () => {
      const view = setup({ monday: '2027-01-03', selected: '2026-12-23', firstDayOfWeek: 'sunday' });
      view.trigger.click();
      assert.equal(view.month(), 'January 2027');
      assert.equal(document.activeElement, view.day('2027-01-03'));
    });
  });

  describe('keyboard', () => {
    it('moves by day and week with the arrows, across a year', () => {
      const view = setup({ monday: '2026-12-28', selected: '2026-12-31' });
      view.trigger.click();
      assert.equal(view.press('ArrowRight'), false, 'handled');
      assert.equal(view.month(), 'January 2027');
      assert.equal(document.activeElement, view.day('2027-01-01'));
      view.press('ArrowUp');
      assert.equal(view.month(), 'December 2026');
      assert.equal(document.activeElement, view.day('2026-12-25'));
      view.press('ArrowDown');
      view.press('ArrowLeft');
      assert.equal(document.activeElement, view.day('2026-12-31'));
    });

    it('goes to the week\'s Monday and Sunday with Home and End', () => {
      const view = setup();
      view.trigger.click();
      view.press('Home');
      assert.equal(document.activeElement, view.day('2026-12-21'));
      view.press('End');
      assert.equal(document.activeElement, view.day('2026-12-27'));
    });

    it('moves a month with Page Up and Page Down, and a year with Shift', () => {
      const view = setup({ monday: '2028-01-31', selected: '2028-01-31' });
      view.trigger.click();
      view.press('PageDown');
      assert.equal(view.month(), 'February 2028');
      assert.equal(document.activeElement, view.day('2028-02-29'), 'January 31 to the leap day');
      view.press('PageDown', { shiftKey: true });
      assert.equal(view.month(), 'February 2029');
      assert.equal(document.activeElement, view.day('2029-02-28'));
      view.press('PageUp');
      assert.equal(view.month(), 'January 2029');
    });

    it('chooses the focused day with Enter or Space, as its button', () => {
      const view = setup();
      view.trigger.click();
      view.press('ArrowRight');
      // A native button: Enter and Space click it.
      assert.equal(document.activeElement.localName, 'button');
      document.activeElement.click();
      assert.deepEqual(view.chosen, ['2026-12-24']);
    });

    it('leaves keys with a modifier to the page\'s shortcuts', () => {
      const view = setup();
      view.trigger.click();
      assert.equal(view.press('ArrowRight', { ctrlKey: true }), true);
      assert.equal(document.activeElement, view.day('2026-12-23'));
    });
  });

  describe('closing', () => {
    it('closes on Escape, keeping the key from the page, and focuses the date range', () => {
      const view = setup();
      let pageSawEscape = false;
      document.addEventListener('keydown', () => { pageSawEscape = true; });
      view.trigger.click();
      assert.equal(view.press('Escape'), false);
      assert.equal(view.isVisible(), false);
      assert.equal(pageSawEscape, false, 'Escape doesn\'t also close a panel');
      assert.equal(document.activeElement, view.trigger);
      assert.equal(view.chosen.length, 0);
    });

    it('closes on Escape with focus still on the date range', () => {
      const view = setup();
      view.trigger.click();
      view.trigger.focus();
      view.trigger.dispatchEvent({ type: 'keydown', key: 'Escape' });
      assert.equal(view.isVisible(), false);
    });

    it('closes on a click outside, but not inside', () => {
      const view = setup();
      view.trigger.click();
      view.popover.querySelector('.week-picker-month').dispatchEvent({ type: 'pointerdown' });
      view.day('2026-12-01').dispatchEvent({ type: 'pointerdown' });
      assert.equal(view.isVisible(), true);
      view.outside.dispatchEvent({ type: 'pointerdown' });
      assert.equal(view.isVisible(), false);
      assert.equal(view.chosen.length, 0);
    });

    it('closes when focus moves outside', () => {
      const view = setup();
      view.trigger.click();
      view.outside.dispatchEvent({ type: 'focusin' });
      assert.equal(view.isVisible(), false);
    });

    it('stops listening once closed', () => {
      const view = setup();
      view.trigger.click();
      view.picker.close();
      assert.deepEqual(document.listeners.pointerdown ?? [], []);
      assert.deepEqual(document.listeners.focusin ?? [], []);
      view.trigger.click();
      assert.equal(view.isVisible(), true, 'and opens again');
    });
  });
});

describe('Week picker - page wiring', () => {
  const html = readFileSync(new URL('../options.html', import.meta.url), 'utf8');
  const options = readFileSync(new URL('../options.js', import.meta.url), 'utf8');
  const nav = html.slice(html.indexOf('<div class="week-nav-bar">'), html.indexOf('id="refreshWorklogsBtn"') + 400);

  it('makes the date range a button between the previous and next week buttons', () => {
    const button = nav.match(/<button type="button" id="weekPickerBtn" class="week-range-btn"[^>]*>/)?.[0];
    assert.ok(button);
    assert.ok(nav.indexOf('id="prevWeekBtn"') < nav.indexOf('id="weekPickerBtn"'));
    assert.ok(nav.indexOf('id="weekPickerBtn"') < nav.indexOf('id="nextWeekBtn"'));
    // The heading's text is still set as before, and the button says what it does.
    assert.match(nav, /<h2 class="week-date-range">\s*<button[^>]*id="weekPickerBtn"[\s\S]*?<span id="weekDateRangeText">/);
    assert.match(nav, /<span class="sr-only">, choose a week<\/span>/);
    assert.match(nav, /class="week-range-icon"[^>]*aria-hidden="true"/);
  });

  it('puts the calendar icon before the date range, inside the button', () => {
    const button = nav.slice(nav.indexOf('id="weekPickerBtn"'), nav.indexOf('</button>', nav.indexOf('id="weekPickerBtn"')));
    const icon = button.indexOf('class="week-range-icon"');
    assert.ok(icon > 0, 'the icon is in the button, so it opens the calendar too');
    assert.ok(icon < button.indexOf('id="weekDateRangeText"'), 'the icon comes first');
    assert.ok(button.indexOf('id="weekDateRangeText"') < button.indexOf('class="sr-only"'), 'the date, then what the button does');
  });

  it('keeps Today and Sync as they were', () => {
    assert.match(nav, /<button type="button" id="thisWeekBtn" class="btn btn-secondary btn-today" title="Jump to Today">\s*Today\s*<\/button>/);
    assert.match(nav, /<button type="button" id="refreshWorklogsBtn" class="btn btn-secondary btn-refresh"/);
    // Sync is its icon alone, named by its label and tooltip.
    const sync = nav.slice(nav.indexOf('id="refreshWorklogsBtn"'), nav.indexOf('</button>', nav.indexOf('id="refreshWorklogsBtn"')));
    assert.match(sync, /title="Sync"\s+aria-label="Sync">/);
    assert.match(sync, /<svg id="refreshIcon" class="icon"[^>]*aria-hidden="true">/);
    assert.doesNotMatch(sync.replace(/<svg[\s\S]*<\/svg>/, ''), /<span|Sync</, 'no visible text');
    const listener = (id) => options.slice(options.indexOf(`${id}.addEventListener('click'`), options.indexOf('\n});', options.indexOf(`${id}.addEventListener('click'`)));
    assert.match(listener('thisWeekBtn'), /currentWeekStart = weekStartOf\(new Date\(\)\);\s*selectedDateKey = getLocalDateKey\(new Date\(\)\);\s*loadAndRenderWorklogs\(\);/);
    assert.match(listener('refreshWorklogsBtn'), /loadAndRenderWorklogs\(\{ force: true \}\);/);
    assert.doesNotMatch(listener('thisWeekBtn') + listener('refreshWorklogsBtn'), /weekPicker/);
  });

  it('shows the chosen day\'s week through the same state as the week buttons', () => {
    const wiring = options.slice(options.indexOf('const weekPicker = createWeekPicker({'));
    const block = wiring.slice(0, wiring.indexOf('\n});') + 4);
    assert.match(block, /getSelection: \(\) => \(\{ weekStart: currentWeekStart, selectedDateKey, firstDayOfWeek \}\)/);
    assert.match(block, /currentWeekStart = weekStartOf\(date\);\s*selectedDateKey = getLocalDateKey\(date\);\s*loadAndRenderWorklogs\(\);/);
    assert.match(options, /prevWeekBtn\.addEventListener\('click', \(\) => \{\s*currentWeekStart\.setDate\(currentWeekStart\.getDate\(\) - 7\);\s*loadAndRenderWorklogs\(\);/);
    assert.match(options, /nextWeekBtn\.addEventListener\('click', \(\) => \{\s*currentWeekStart\.setDate\(currentWeekStart\.getDate\(\) \+ 7\);\s*loadAndRenderWorklogs\(\);/);
    // One definition of a week: the first day of the week from Settings.
    assert.match(options, /const weekStartOf = \(date\) => getWeekStart\(date, firstDayOfWeek\);/);
    assert.doesNotMatch(options, /getMondayOfWeek/);
  });

  it('is unavailable, and closed, while a week loads, like the buttons around it', () => {
    const start = options.indexOf('function setWorklogBusy(');
    const busy = options.slice(start, options.indexOf('\n}\n', start));
    assert.match(busy, /nextWeekBtn\.disabled = isBusy;\s*weekPickerBtn\.disabled = isBusy;/);
    assert.match(busy, /if \(isBusy\) weekPicker\.close\(\);/);
    // Created before anything can load a week.
    assert.ok(options.indexOf('const weekPicker = createWeekPicker({') < options.indexOf('function loadAndRenderWorklogs('));
  });
});

describe('Week navigation - week number', () => {
  const html = readFileSync(new URL('../options.html', import.meta.url), 'utf8');
  const options = readFileSync(new URL('../options.js', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../options.css', import.meta.url), 'utf8');
  const fn = (name) => {
    const start = options.indexOf(`function ${name}(`);
    return options.slice(start, options.indexOf('\n}\n', start));
  };
  /** The heading as showWeekHeading() writes it, for a week's first day. */
  const heading = (start) => {
    const { monday, sunday } = getWeekRange(start);
    return `${formatWeekRange(monday, sunday)} \u00b7 Week ${getIsoWeekOfWeek(start).week}`;
  };
  const day = (y, m, d) => new Date(y, m - 1, d);

  it('follows the dates on the same line, inside the date range button, before what the button does', () => {
    assert.match(html, /<span id="weekDateRangeText">Loading week\.\.\.<\/span><span id="weekNumberText" class="week-number-text"><\/span><span class="sr-only">, choose a week<\/span>/);
  });

  it('is the ISO 8601 number of the week shown, with its dates', () => {
    assert.equal(heading(day(2026, 11, 23)), 'Nov 23 \u2013 29, 2026 \u00b7 Week 48');
    assert.equal(heading(day(2026, 11, 22)), 'Nov 22 \u2013 28, 2026 \u00b7 Week 48', 'a week starting on Sunday: its Monday\'s number');
  });

  it('follows ISO 8601 around New Year, whichever day weeks start on', () => {
    assert.equal(heading(day(2025, 12, 29)), 'Dec 29, 2025 \u2013 Jan 4, 2026 \u00b7 Week 1', 'week 1 of the next ISO year');
    assert.equal(heading(day(2025, 12, 28)), 'Dec 28, 2025 \u2013 Jan 3, 2026 \u00b7 Week 1', 'from Sunday too');
    assert.equal(heading(day(2026, 12, 28)), 'Dec 28, 2026 \u2013 Jan 3, 2027 \u00b7 Week 53', 'week 53 of the previous ISO year');
    assert.equal(heading(day(2026, 12, 27)), 'Dec 27, 2026 \u2013 Jan 2, 2027 \u00b7 Week 53', 'from Sunday too');
    assert.equal(heading(day(2027, 1, 3)), 'Jan 3 \u2013 9, 2027 \u00b7 Week 1');
    assert.equal(heading(day(2021, 1, 4)), 'Jan 4 \u2013 10, 2021 \u00b7 Week 1');
    assert.equal(heading(day(2020, 12, 28)), 'Dec 28, 2020 \u2013 Jan 3, 2021 \u00b7 Week 53');
  });

  it('is written with the dates, for the week shown, whenever a week is shown', () => {
    const show = fn('showWeekHeading');
    assert.match(show, /const \{ monday, sunday \} = getWeekRange\(currentWeekStart\);\s*weekDateRangeText\.textContent = formatWeekRange\(monday, sunday\);/);
    assert.match(show, /h\('span', \{ class: 'week-number-separator', 'aria-hidden': 'true' \}, '\\u00b7'\),\s*` Week \$\{getIsoWeekOfWeek\(currentWeekStart\)\.week\}`/);
    // Every heading goes through it: when a week loads, and when the first day of the week changes.
    assert.equal([...options.matchAll(/weekDateRangeText\.textContent =/g)].length, 1);
    assert.equal([...fn('loadAndRenderWorklogs').matchAll(/showWeekHeading\(\);/g)].length, 2);
  });

  it('is quieter than the dates: smaller, in the secondary color, with no badge', () => {
    const rule = css.match(/\n\.week-number-text \{([^}]*)\}/)[1];
    assert.match(rule, /font-size: 13px;/);
    assert.match(rule, /color: var\(--text-subtle\);/);
    assert.doesNotMatch(rule, /background|border|padding|display: block/);
    assert.match(css, /\.week-date-range \{[^}]*white-space: nowrap;/, 'one line');
  });

  it('stays on one line in a narrow window: tighter there, and the week number gives way before the dates', () => {
    assert.match(css, /\n#weekDateRangeText \{\s*flex-shrink: 0;\s*\}/);
    assert.match(css.match(/\n\.week-number-text \{([^}]*)\}/)[1], /min-width: 0;\s*overflow: hidden;\s*text-overflow: ellipsis;/);
    assert.match(css.match(/\n\.week-range-btn \{([^}]*)\}/)[1], /max-width: 100%;\s*min-width: 0;/);
    const narrow = css.slice(css.indexOf('@media (max-width: 480px) {'));
    assert.match(narrow, /^@media \(max-width: 480px\) \{\s*\.week-nav-bar \{\s*padding: 10px 8px;\s*\}[\s\S]*?\.week-date-range \{\s*min-width: 0;\s*font-size: 13px;\s*\}[\s\S]*?\.week-number-text \{\s*font-size: 11px;\s*\}\s*\}/);
  });
});

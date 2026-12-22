import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../options.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../options.css', import.meta.url), 'utf8');

const form = html.slice(html.indexOf('<form id="settingsForm"'), html.indexOf('</form>'));
const at = (marker) => {
  const index = form.indexOf(marker);
  assert.ok(index >= 0, `missing ${marker}`);
  return index;
};
/** The declarations of a CSS rule, by its exact selector. */
const rule = (selector) => css.match(new RegExp(`^${selector.replace('.', '\\.')} \\{([^}]*)\\}`, 'm'))?.[1] ?? '';

describe('Connection Settings layout - section dividers', () => {
  it('separates Jira Connection (with the edition selector), Additional Assignment Fields, Calendar Preferences, Public Holidays, and Working Hours & Targets with a divider each', () => {
    const dividers = [...form.matchAll(/<hr class="settings-divider">/g)].map((match) => match.index);
    assert.equal(dividers.length, 4);
    const [first, second, third, fourth] = dividers;
    assert.ok(at('id="connectionSection"') < at('id="typeCloud"'));
    assert.ok(at('id="typeCloud"') < first);
    assert.ok(first < at('id="assignmentFieldsTitle"') && at('id="assignmentFieldsStatus"') < second);
    assert.ok(second < at('id="calendarPreferencesSection"') && at('id="weekStartHint"') < third);
    assert.ok(third < at('id="publicHolidaysEnabled"') && at('id="publicHolidaysHint"') < fourth);
    assert.ok(fourth < at('id="workingHoursDays"'), 'Working Hours & Targets last');
    // Time Off is recorded in the calendar (src/ui/timeOffEditor.js), no longer a section of Settings.
    assert.doesNotMatch(form, /timeOff/);
  });

  it('adds no divider inside the collapsible connection details', () => {
    const section = form.slice(at('id="connectionSection"'), form.indexOf('</section>', at('id="connectionSection"')));
    assert.doesNotMatch(section, /<hr|settings-divider/);
  });

  it('draws the dividers as a thin subtle border, spaced like About', () => {
    const divider = rule('.settings-divider');
    const about = rule('.settings-about');
    assert.match(divider, /border: 0;/);
    assert.match(divider, /border-top: 1px solid var\(--border-subtle\);/);
    assert.match(about, /border-top: 1px solid var\(--border-subtle\);/);
    assert.match(divider, /margin: 0 0 18px;/);
    assert.match(about, /padding-top: 18px;/);
  });

  it('keeps About last, set off by its own border, with nothing after it', () => {
    const about = html.indexOf('id="aboutSection"');
    assert.ok(about > html.indexOf('</form>'));
    // No separate divider before About: its border-top is the divider.
    assert.doesNotMatch(html.slice(html.indexOf('</form>'), about), /<hr/);
    assert.match(html.slice(about), /^id="aboutSection"[^>]*><\/section>\s*<\/div>\s*<\/div>\s*<\/aside>/);
  });
});

describe('Settings drawer - width', () => {
  it('is a little wider than the other side panels, which keep 380px, never wider than the window', () => {
    const shared = css.match(/\.worklog-editor,\n\.shortcuts-drawer,\n\.changelog-drawer,\n\.custom-view-editor,\n\.settings-drawer \{([^}]*)\}/)[1];
    assert.match(shared, /width: var\(--panel-width, 380px\);\s*max-width: 100%;/);
    assert.match(css, /\n\.settings-drawer \{\s*--panel-width: 424px;\s*\}/);
    assert.equal([...css.matchAll(/--panel-width:/g)].length, 1, 'only Settings sets its own width');
  });

  it('still takes the full width of narrow windows, like the other panels', () => {
    assert.match(css, /@media \(max-width: 720px\) \{\s*\.worklog-editor,\s*\.shortcuts-drawer,\s*\.changelog-drawer,\s*\.custom-view-editor,\s*\.settings-drawer \{\s*width: 100%;/);
  });
});

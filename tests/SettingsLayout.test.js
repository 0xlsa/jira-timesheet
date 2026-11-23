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
  it('separates Jira Connection (with the edition selector), Additional Assignment Fields, Working Hours & Targets, and Public Holidays with a divider each', () => {
    const dividers = [...form.matchAll(/<hr class="settings-divider">/g)].map((match) => match.index);
    assert.equal(dividers.length, 3);
    const [first, second, third] = dividers;
    assert.ok(at('id="connectionSection"') < at('id="typeCloud"'));
    assert.ok(at('id="typeCloud"') < first);
    assert.ok(first < at('id="assignmentFieldsTitle"') && at('id="assignmentFieldsStatus"') < second);
    assert.ok(second < at('id="workingHoursDays"') && at('id="workingHoursError"') < third);
    assert.ok(third < at('id="publicHolidaysEnabled"'));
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

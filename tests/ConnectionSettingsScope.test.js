import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createConnectionsStore, connectionSite, SITE_MAP_KEYS } from '../src/settings/connections.js';
import { createSettingsStore, assignmentFieldsForSite } from '../src/settings/settingsStore.js';
import { normalizeWorkingHours, weeklyMinutes, overtimeLimitSeconds, effectiveHolidayDaysOff, evaluateWeek } from '../src/worklog/workingHours.js';
import { buildEmptyWeek } from '../src/worklog/worklogUtils.js';
import { buildHolidayIndicators } from '../src/holidays/holidayIcons.js';
import { renderWeek, updateTargets } from '../src/ui/weekView.js';
import { installFakeDocument } from './support/fakeDom.js';
import { siteId } from '../src/timer/timeTrackingStore.js';
import { createMutex, createTestArea } from './support/testStorage.js';

// Each Jira connection has its own Additional Assignment Fields, Public Holidays, and Working Hours
// & Targets, kept per Jira site (one per connection) beside its Worklog Queue. Only Calendar
// Preferences are every connection's.

const ACME = { deploymentType: 'cloud', baseUrl: 'https://acme.atlassian.net', email: 'dev@acme.example', token: 'acme-token' };
const BETA = { deploymentType: 'cloud', baseUrl: 'https://beta.atlassian.net', email: 'dev@beta.example', token: 'beta-token' };
const DC = { deploymentType: 'server', baseUrl: 'https://jira.acme.example', token: 'dc-pat' };
const SITE_ACME = siteId('cloud', ACME.baseUrl);
const SITE_BETA = siteId('cloud', BETA.baseUrl);
const SITE_DC = siteId('server', DC.baseUrl);

const week = (minutes, days = 5) => normalizeWorkingHours({
  enabled: true,
  days: Array.from({ length: 7 }, (_, i) => ({ enabled: i < days, minutes })),
  overtimePercent: 25, holidayDaysOff: 'all', colors: { below: 'amber', met: 'blue', overtime: 'green' }
});
const SIX_HOURS = week(360);
const NINE_HOURS_FOUR_DAYS = { ...week(540, 4), overtimePercent: 10, holidayDaysOff: 'DE', colors: { below: 'amber', met: 'green', overtime: 'blue' } };

// A 1.2.3 install: one set of Public Holidays and Working Hours for whichever connection was used,
// Cloud's assignment fields, and Calendar Preferences.
const LEGACY_1_2_3 = {
  jiraBaseUrl: ACME.baseUrl, deploymentType: 'cloud', email: ACME.email, token: ACME.token,
  cloudBaseUrl: ACME.baseUrl, cloudToken: ACME.token, serverBaseUrl: DC.baseUrl, serverToken: DC.token,
  publicHolidaysEnabled: true, publicHolidaysCountries: ['GB', 'PT'], publicHolidaysCountry: 'GB', publicHolidaysShowNext: false,
  primaryCountryIndicator: 'star',
  workingHours: { enabled: true, days: SIX_HOURS.days.map(({ enabled, minutes }) => ({ enabled, minutes })), overtimePercent: 25, holidayDaysOff: 'PT', colors: { below: 'amber', met: 'blue', overtime: 'green' } },
  assignmentFieldsBySite: { [SITE_ACME]: [{ id: 'customfield_10010', name: 'Reviewer' }] },
  firstDayOfWeek: 'sunday', timeFormat: '12h'
};

function setup(initial = {}) {
  const area = createTestArea(structuredClone(initial));
  const lock = createMutex();
  let ids = 0;
  return {
    area,
    connections: createConnectionsStore(area, { lock, newId: () => `c${++ids}` }),
    settings: createSettingsStore(area)
  };
}
const idOf = async (connections, baseUrl) => (await connections.load()).connections.find((c) => c.baseUrl === baseUrl).id;

/** What the page uses for a connection: its settings, and the targets they give. */
async function inUse(settings) {
  const s = await settings.load();
  const site = siteId(s.deploymentType, s.jiraBaseUrl);
  return {
    site,
    fields: assignmentFieldsForSite(s, site).map((f) => f.id),
    holidays: s.publicHolidays,
    indicator: s.primaryCountryIndicator,
    weeklyMinutes: weeklyMinutes(s.workingHours),
    overtimeAfterEightHours: overtimeLimitSeconds(8 * 3600, s.workingHours.overtimePercent),
    holidayDaysOff: effectiveHolidayDaysOff(s.workingHours.holidayDaysOff, s.publicHolidays.countryCodes),
    colors: s.workingHours.colors,
    calendar: { firstDayOfWeek: s.firstDayOfWeek, timeFormat: s.timeFormat }
  };
}

describe('Connection settings - each connection its own, Calendar Preferences shared', () => {
  it('switching between connections shows each one\'s assignment fields, holidays, and working-hour targets', async () => {
    const { connections, settings } = setup();
    await connections.save(DC);
    await connections.save(ACME);
    await settings.saveAssignmentFields(SITE_ACME, [{ id: 'customfield_1', name: 'Reviewer' }]);
    await settings.savePublicHolidays({ enabled: true, countryCodes: ['GB'], showNext: true }, SITE_ACME);
    await settings.savePrimaryCountryIndicator('check', SITE_ACME);
    await settings.saveWorkingHours(SIX_HOURS, SITE_ACME);
    await settings.saveAssignmentFields(SITE_DC, [{ id: 'customfield_2', name: 'Tester' }, { id: 'customfield_3', name: 'QA' }]);
    await settings.savePublicHolidays({ enabled: true, countryCodes: ['DE', 'AT'], showNext: false }, SITE_DC);
    await settings.saveWorkingHours(NINE_HOURS_FOUR_DAYS, SITE_DC);
    await settings.saveFirstDayOfWeek('sunday');
    await settings.saveTimeFormat('12h');

    const acme = await inUse(settings);
    assert.deepEqual(acme, {
      site: SITE_ACME, fields: ['customfield_1'],
      holidays: { enabled: true, countryCodes: ['GB'], showNext: true }, indicator: 'check',
      weeklyMinutes: 5 * 360, overtimeAfterEightHours: 36000, holidayDaysOff: 'all',
      colors: { below: 'amber', met: 'blue', overtime: 'green' },
      calendar: { firstDayOfWeek: 'sunday', timeFormat: '12h' }
    });

    await connections.activate(await idOf(connections, DC.baseUrl));
    const dc = await inUse(settings);
    assert.deepEqual(dc, {
      site: SITE_DC, fields: ['customfield_2', 'customfield_3'],
      holidays: { enabled: true, countryCodes: ['DE', 'AT'], showNext: false }, indicator: 'circle',
      weeklyMinutes: 4 * 540, overtimeAfterEightHours: 31680, holidayDaysOff: 'DE',
      colors: { below: 'amber', met: 'green', overtime: 'blue' },
      calendar: { firstDayOfWeek: 'sunday', timeFormat: '12h' }
    }, 'Calendar Preferences the same; everything else Data Center\'s');

    await connections.activate(await idOf(connections, ACME.baseUrl));
    assert.deepEqual(await inUse(settings), acme, 'switching back shows the first one\'s again');
  });

  describe('the weekly progress footer\'s targets', () => {
    let restoreDocument;
    before(() => { restoreDocument = installFakeDocument(); });
    after(() => restoreDocument());

    // A week with today in it (Tuesday), and the footer as the page draws it from the connection in
    // use: its working hours, and its public holidays (here, Tuesday is Portugal's), as
    // targetsForWeek() evaluates them.
    const WEEK = buildEmptyWeek(new Date(2026, 10, 23));
    const TUESDAY = '2026-11-24';
    const PT_HOLIDAY = buildHolidayIndicators([{ date: TUESDAY, name: 'Feriado', countryCode: 'PT' }]);
    const targetsFor = async (settings) => {
      const s = await settings.load();
      const holidays = s.publicHolidays.countryCodes.includes('PT') ? PT_HOLIDAY : new Map();
      return evaluateWeek(WEEK.weekDays, s.workingHours, {
        todayKey: TUESDAY, holidays, holidayDaysOff: effectiveHolidayDaysOff(s.workingHours.holidayDaysOff, s.publicHolidays.countryCodes)
      });
    };
    const footer = (container) => `${container.querySelector('.week-progress-targets').textContent} | ${container.querySelector('.week-progress-remaining').textContent}`;

    it('shows the connection in use\'s weekly and daily targets, and follows a switch in place', async () => {
      const { connections, settings } = setup();
      await connections.save(DC);
      await connections.save(ACME);
      await settings.saveWorkingHours(SIX_HOURS, SITE_ACME);
      await settings.saveWorkingHours(NINE_HOURS_FOUR_DAYS, SITE_DC);
      await connections.save(BETA);
      await settings.saveWorkingHours(SIX_HOURS, SITE_BETA);
      await settings.savePublicHolidays({ enabled: true, countryCodes: ['PT'], showNext: true }, SITE_BETA);

      const container = document.createElement('div');
      renderWeek(container, WEEK, { selectedDateKey: TUESDAY, onSelectDay: () => {}, targets: await targetsFor(settings) });
      assert.equal(footer(container), '24h weekly target \u00b7 Public holiday | 24h remaining', 'Beta: Tuesday is its holiday, off the week too');

      await connections.activate(await idOf(connections, DC.baseUrl));
      updateTargets(container, WEEK, await targetsFor(settings));
      assert.equal(footer(container), '36h weekly target \u00b7 9h daily target | 36h remaining', 'Data Center: 9 hours, Monday to Thursday');

      await connections.activate(await idOf(connections, ACME.baseUrl));
      updateTargets(container, WEEK, await targetsFor(settings));
      assert.equal(footer(container), '30h weekly target \u00b7 6h daily target | 30h remaining', 'Acme: 6 hours, its holidays not Portugal\'s');

      await connections.activate(await idOf(connections, BETA.baseUrl));
      updateTargets(container, WEEK, await targetsFor(settings));
      assert.equal(footer(container), '24h weekly target \u00b7 Public holiday | 24h remaining', 'back to Beta\'s, nothing mixed');
    });
  });

  it('keeps two connections of the same edition apart', async () => {
    const { connections, settings } = setup();
    await connections.save(ACME);
    await settings.saveWorkingHours(SIX_HOURS, SITE_ACME);
    await settings.savePublicHolidays({ enabled: true, countryCodes: ['PT'], showNext: true }, SITE_ACME);
    await connections.save(BETA);
    await settings.saveWorkingHours(NINE_HOURS_FOUR_DAYS, SITE_BETA);
    await settings.savePublicHolidays({ enabled: false, countryCodes: ['US'], showNext: true }, SITE_BETA);
    assert.equal((await inUse(settings)).weeklyMinutes, 4 * 540);
    assert.deepEqual((await inUse(settings)).holidays, { enabled: false, countryCodes: ['US'], showNext: true });
    await connections.activate(await idOf(connections, ACME.baseUrl));
    assert.equal((await inUse(settings)).weeklyMinutes, 5 * 360);
    assert.deepEqual((await inUse(settings)).holidays.countryCodes, ['PT']);
  });

  it('keeps a 1.2.3 install\'s settings for every connection it had, and changing one connection\'s leaves the other\'s', async () => {
    const { connections, settings, area } = setup(LEGACY_1_2_3);
    await connections.reconcile();
    const stored = area.snapshot();
    for (const key of ['workingHours', 'publicHolidaysEnabled', 'publicHolidaysCountries', 'primaryCountryIndicator', 'assignmentFieldsBySite']) {
      assert.deepEqual(stored[key], LEGACY_1_2_3[key], `${key} kept as it was`);
    }
    const expectedLegacy = {
      holidays: { enabled: true, countryCodes: ['GB', 'PT'], showNext: false }, indicator: 'star',
      weeklyMinutes: 5 * 360, holidayDaysOff: 'PT'
    };
    const pick = ({ holidays, indicator, weeklyMinutes: minutes, holidayDaysOff }) => ({ holidays, indicator, weeklyMinutes: minutes, holidayDaysOff });
    assert.deepEqual(pick(await inUse(settings)), expectedLegacy, 'Cloud, as in 1.2.3');
    assert.deepEqual((await inUse(settings)).fields, ['customfield_10010']);
    await connections.activate(await idOf(connections, DC.baseUrl));
    assert.deepEqual(pick(await inUse(settings)), expectedLegacy, 'Data Center, as in 1.2.3');
    assert.deepEqual((await inUse(settings)).fields, [], 'Cloud\'s assignment fields stay Cloud\'s');

    // Data Center's own schedule and holidays: Cloud's stay as they were.
    await settings.saveWorkingHours(NINE_HOURS_FOUR_DAYS, SITE_DC);
    await settings.saveShowNextHoliday(true, SITE_DC);
    assert.equal((await inUse(settings)).weeklyMinutes, 4 * 540);
    assert.equal((await inUse(settings)).holidays.showNext, true);
    await connections.activate(await idOf(connections, ACME.baseUrl));
    assert.deepEqual(pick(await inUse(settings)), expectedLegacy, 'Cloud unchanged');
  });

  it('adding, editing, and removing a connection never overwrite another\'s settings; a moved site takes its own along', async () => {
    const { connections, settings, area } = setup();
    await connections.save(ACME);
    await settings.saveWorkingHours(SIX_HOURS, SITE_ACME);
    await settings.savePublicHolidays({ enabled: true, countryCodes: ['GB'], showNext: true }, SITE_ACME);
    const before = structuredClone(area.snapshot());
    const { connection: dc } = await connections.save(DC);
    await settings.saveWorkingHours(NINE_HOURS_FOUR_DAYS, SITE_DC);
    await connections.save({ ...ACME, token: 'rotated' }, { id: await idOf(connections, ACME.baseUrl) });
    assert.deepEqual(area.snapshot().workingHoursBySite[SITE_ACME], before.workingHoursBySite[SITE_ACME]);
    assert.deepEqual(area.snapshot().publicHolidaysBySite, before.publicHolidaysBySite);

    // Data Center moved to another URL: its schedule goes with it.
    await connections.save({ ...DC, baseUrl: 'https://jira2.acme.example' }, { id: dc.id });
    const moved = siteId('server', 'https://jira2.acme.example');
    assert.equal(area.snapshot().workingHoursBySite[SITE_DC], undefined);
    assert.equal(weeklyMinutes(normalizeWorkingHours(area.snapshot().workingHoursBySite[moved])), 4 * 540);
    assert.ok(SITE_MAP_KEYS.includes('workingHoursBySite') && SITE_MAP_KEYS.includes('publicHolidaysBySite'));

    // Removed: Cloud's settings untouched (and the removed connection's kept, for adding it again).
    await connections.activate(await idOf(connections, ACME.baseUrl));
    await connections.remove(dc.id);
    assert.deepEqual(area.snapshot().workingHoursBySite[SITE_ACME], before.workingHoursBySite[SITE_ACME]);
    assert.ok(area.snapshot().workingHoursBySite[moved]);
    assert.equal(connectionSite((await connections.load()).connections[0]), SITE_ACME);
  });

  it('before any connection is saved, the settings are saved for every connection, and the first one starts from them', async () => {
    const { connections, settings, area } = setup();
    await settings.saveWorkingHours(SIX_HOURS, null);
    await settings.savePublicHolidays({ enabled: true, countryCodes: ['NZ'], showNext: true }, null);
    assert.equal(area.snapshot().workingHoursBySite, undefined);
    await connections.save(ACME);
    const acme = await inUse(settings);
    assert.equal(acme.weeklyMinutes, 5 * 360);
    assert.deepEqual(acme.holidays.countryCodes, ['NZ']);
  });
});

describe('Connection settings - the page (options.js)', () => {
  const js = readFileSync(new URL('../options.js', import.meta.url), 'utf8');
  const fn = (name) => {
    const start = js.indexOf(`function ${name}(`);
    assert.ok(start >= 0, name);
    return js.slice(start, js.indexOf('\n}\n', start));
  };

  it('saves each section for the connection in use', () => {
    assert.match(js, /settingsStore\.savePublicHolidays\(values, connectionSiteShown\(\)\)/);
    assert.equal(js.match(/settingsStore\.saveWorkingHours\(hours, connectionSiteShown\(\)\)/g)?.length, 2);
    assert.match(js, /settingsStore\.savePrimaryCountryIndicator\(indicator, connectionSiteShown\(\)\)/);
    assert.match(js, /settingsStore\.saveShowNextHoliday\(showNext, connectionSiteShown\(\)\)/);
    assert.match(js, /settingsStore\.saveAssignmentFields\(site, fields\)/);
    // Calendar Preferences: for every connection.
    assert.match(js, /settingsStore\.saveFirstDayOfWeek\(day\);/);
    assert.match(js, /settingsStore\.saveTimeFormat\(format\);/);
  });

  it('a switch shows the new connection\'s settings and their summaries, and what they decide, at once', () => {
    const apply = fn('applyActiveConnection');
    assert.match(apply, /settingsStore\.load\(\)\.then\(\(settings\) => \{\s*if \(shownConnectionSite !== site\) return;\s*savedSettings = settings;\s*showConnectionSettings\(settings\);/);
    const show = fn('showConnectionSettings');
    for (const call of ['publicHolidaysSettings.fill(settings.publicHolidays);', 'workingHoursSettings.fill(settings.workingHours);',
      'applyStatusColors(document.documentElement, settings.workingHours.colors);', 'showPrimaryCountry(settings);',
      'showAssignmentFieldsSettings();', 'publicHolidays.configure(settings.publicHolidays);', 'showTargets();', 'showUpcomingHolidays();']) {
      assert.ok(show.includes(call), call);
    }
    assert.doesNotMatch(show, /calendarPreferences|applyFirstDayOfWeek|applyTimeFormat/, 'Calendar Preferences stay');
  });

  it('follows another tab\'s change of a connection\'s working hours or holidays', () => {
    assert.match(js, /if \(!\('workingHours' in changes\) && !\('workingHoursBySite' in changes\)\) return;/);
    assert.match(js, /if \(!\('primaryCountryIndicator' in changes\) && !\('publicHolidaysBySite' in changes\)\) return;/);
  });
});

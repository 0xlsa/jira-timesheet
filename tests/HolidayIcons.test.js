import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { classifyHoliday, buildHolidayIndicators, indicatorCountries, countryFlag, westernEaster, orthodoxEaster, HOLIDAY_ICONS } from '../src/holidays/holidayIcons.js';

const isoDate = (time) => new Date(time).toISOString().slice(0, 10);

describe('Holiday icons', () => {
  it('computes Western and Orthodox Easter', () => {
    assert.equal(isoDate(westernEaster(2025)), '2025-04-20');
    assert.equal(isoDate(westernEaster(2026)), '2026-04-05');
    assert.equal(isoDate(westernEaster(2027)), '2027-03-28');
    assert.equal(isoDate(orthodoxEaster(2025)), '2025-04-20');
    assert.equal(isoDate(orthodoxEaster(2026)), '2026-04-12');
    assert.equal(isoDate(orthodoxEaster(2027)), '2027-05-02');
  });

  it('classifies holidays by their date, when the name agrees', () => {
    const cases = [
      ['2026-12-25', 'Christmas Day', 'christmas'],
      ['2026-01-07', 'Orthodox Christmas Day', 'christmas'],
      ['2026-04-05', 'Easter Sunday', 'easter'],
      ['2026-04-06', 'Easter Monday', 'easter'],
      ['2026-04-03', 'Good Friday', 'goodFriday'],
      ['2026-04-10', 'Orthodox Good Friday', 'goodFriday'],
      ['2026-04-13', 'Orthodox Easter Monday', 'easter'],
      ['2026-01-01', "New Year's Day", 'newYear'],
      ['2026-05-01', 'Labour Day', 'labour'],
      ['2026-09-07', 'Labor Day', 'labour'],
      ['2026-12-26', 'Boxing Day', 'boxingDay'],
      ['2026-12-26', "St. Stephen's Day", 'boxingDay'],
      ['2026-12-26', 'Day of Goodwill', 'boxingDay'],
      ['2026-12-26', 'Second Day of Christmas', 'boxingDay']
    ];
    for (const [date, name, kind] of cases) assert.equal(classifyHoliday({ date, name }), kind, `${date} ${name}`);
  });

  it('uses the generic icon when the date and the name do not agree', () => {
    // Another holiday on Christmas's date, and holidays named like a rule on another date.
    assert.equal(classifyHoliday({ date: '2026-12-25', name: 'Quaid-e-Azam Day' }), 'other');
    assert.equal(classifyHoliday({ date: '2026-10-26', name: 'Labour Day' }), 'other');
    assert.equal(classifyHoliday({ date: '2026-04-20', name: 'Easter Monday' }), 'other');
    assert.equal(classifyHoliday({ date: '2026-06-02', name: 'Festa della Repubblica' }), 'other');
    assert.equal(classifyHoliday({ date: 'not a date', name: 'Christmas Day' }), 'other');
    assert.equal(classifyHoliday({ date: '2026-12-28', name: 'Boxing Day (substitute day)' }), 'other');
  });

  it('shows one icon per date, with every distinct name in the tooltip', () => {
    const indicators = buildHolidayIndicators([
      { date: '2026-12-25', name: 'Quaid-e-Azam Day' },
      { date: '2026-12-25', name: 'Christmas Day' },
      { date: '2026-12-25', name: 'Christmas Day' },
      { date: '2026-06-02', name: 'Republic Day' }
    ]);
    assert.equal(indicators.size, 2);
    assert.deepEqual(indicators.get('2026-12-25'), {
      icon: HOLIDAY_ICONS.christmas, label: 'Quaid-e-Azam Day / Christmas Day',
      holidays: [{ name: 'Quaid-e-Azam Day', countryCodes: [] }, { name: 'Christmas Day', countryCodes: [] }]
    });
    assert.deepEqual(indicators.get('2026-06-02'), { icon: '🎉', label: 'Republic Day', holidays: [{ name: 'Republic Day', countryCodes: [] }] });
  });

  it("keeps each holiday's countries, the same name once per date", () => {
    const indicators = buildHolidayIndicators([
      { date: '2026-12-25', name: 'Christmas Day', countryCode: 'IT' },
      { date: '2026-12-25', name: 'Christmas Day', countryCode: 'ZA' },
      { date: '2026-12-25', name: 'Christmas Day', countryCode: 'ZA' },
      { date: '2026-12-25', name: 'Quaid-e-Azam Day', countryCode: 'PK' }
    ]);
    const christmas = indicators.get('2026-12-25');
    assert.deepEqual(christmas.holidays, [{ name: 'Christmas Day', countryCodes: ['IT', 'ZA'] }, { name: 'Quaid-e-Azam Day', countryCodes: ['PK'] }]);
    assert.deepEqual(indicatorCountries(christmas), ['IT', 'ZA', 'PK']);
    assert.deepEqual(indicatorCountries(undefined), []);
  });

  it("turns a country code into its flag, and anything else into nothing", () => {
    assert.equal(countryFlag('IT'), '🇮🇹');
    assert.equal(countryFlag('ZA'), '🇿🇦');
    assert.equal(countryFlag('GB'), '🇬🇧');
    for (const value of ['it', 'ITA', '', 'I1', null, undefined]) assert.equal(countryFlag(value), '', String(value));
  });

  it('maps each kind to its icon', () => {
    assert.deepEqual(HOLIDAY_ICONS, { christmas: '🎄', boxingDay: '🎁', easter: '🐰', goodFriday: '✝️', newYear: '✨', labour: '⚒️', other: '🎉' });
  });
});

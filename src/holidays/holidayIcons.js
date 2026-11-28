/**
 * Which festive icon a public holiday gets (shown in the Upcoming Public Holidays banner).
 *
 * A holiday is classified by an explicit date rule (Christmas on 25 December or, in the Orthodox
 * calendar, 7 January; Easter computed for the year; and so on) and only when its English name
 * agrees, so another holiday that happens to fall on the same date isn't mislabeled. Anything
 * else, including holidays these rules don't cover, gets the generic icon. Only holidays the API
 * returned for the selected countries are ever classified: nothing here adds a holiday.
 *
 * Also the flag that marks which country a holiday belongs to. Flags are only ever shown next to a
 * holiday (the banner and the weekday cards, which show flags only, without the festive icon),
 * never in the country list in Settings.
 */

/**
 * The marks that can stand before the primary holiday country's flag in the Upcoming Public
 * Holidays banner (the country, or countries, whose holidays Working Hours & Targets counts as
 * days off): Calendar Preferences' Primary country indicator, as stored. The green circle is the
 * default; the green checkmark is the drawn check shown before the choice existed.
 */
export const PRIMARY_COUNTRY_INDICATORS = Object.freeze([
  Object.freeze({ id: 'check', name: 'Green checkmark', symbol: '\u2705' }),
  Object.freeze({ id: 'circle', name: 'Green circle', symbol: '\u{1F7E2}' }),
  Object.freeze({ id: 'star', name: 'Favorite star', symbol: '\u2B50' })
]);
export const DEFAULT_PRIMARY_COUNTRY_INDICATOR = 'circle';

/**
 * A stored primary country indicator, checked: one of PRIMARY_COUNTRY_INDICATORS' IDs, else the
 * green circle, the default (also when it's missing, for settings saved before the choice existed).
 *
 * @param {unknown} value
 * @returns {'check' | 'circle' | 'star'}
 */
export function normalizePrimaryCountryIndicator(value) {
  return PRIMARY_COUNTRY_INDICATORS.some(({ id }) => id === value) ? value : DEFAULT_PRIMARY_COUNTRY_INDICATOR;
}

export const HOLIDAY_ICONS = {
  christmas: '🎄',
  boxingDay: '🎁',
  easter: '🐰',
  goodFriday: '✝️',
  newYear: '✨',
  labour: '⚒️',
  other: '🎉'
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** UTC midnight of a Gregorian date, as epoch milliseconds. */
const utcDay = (year, month, day) => Date.UTC(year, month - 1, day);

/** Western (Gregorian) Easter Sunday, anonymous Gregorian algorithm. */
export function westernEaster(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return utcDay(year, month, day);
}

/** Orthodox Easter Sunday (Julian computus, Meeus), as a Gregorian date. */
export function orthodoxEaster(year) {
  const d = (19 * (year % 19) + 15) % 30;
  const e = (2 * (year % 4) + 4 * (year % 7) - d + 34) % 7;
  const month = Math.floor((d + e + 114) / 31);
  const day = ((d + e + 114) % 31) + 1;
  // Days the Julian calendar is behind the Gregorian one in March and April of `year`.
  const julianOffset = Math.floor(year / 100) - Math.floor(year / 400) - 2;
  return utcDay(year, month, day + julianOffset);
}

/** First Monday of September (Labor Day in the United States and Canada). */
function firstMondayOfSeptember(year) {
  const first = new Date(utcDay(year, 9, 1));
  return utcDay(year, 9, 1 + ((8 - first.getUTCDay()) % 7));
}

/**
 * @param {string} date - YYYY-MM-DD
 * @returns {{ year: number, time: number, monthDay: string } | null}
 */
function parseDate(date) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return null;
  const year = Number(match[1]);
  return { year, time: utcDay(year, Number(match[2]), Number(match[3])), monthDay: `${match[2]}-${match[3]}` };
}

// Each rule: does the date fit, and does the name agree. Checked in this order.
const RULES = [
  {
    kind: 'goodFriday',
    date: ({ year, time }) => time === westernEaster(year) - 2 * DAY_MS || time === orthodoxEaster(year) - 2 * DAY_MS,
    name: /good friday|holy friday|great friday/i
  },
  {
    kind: 'easter',
    date: ({ year, time }) => [westernEaster(year), orthodoxEaster(year)].some((easter) => time === easter || time === easter + DAY_MS),
    name: /easter/i
  },
  {
    kind: 'christmas',
    date: ({ monthDay }) => monthDay === '12-25' || monthDay === '01-07',
    name: /christmas|nativity/i
  },
  {
    kind: 'boxingDay',
    date: ({ monthDay }) => monthDay === '12-26',
    name: /boxing day|st\.? stephen|saint stephen|second day of christmas|day of goodwill/i
  },
  {
    kind: 'newYear',
    date: ({ monthDay }) => monthDay === '01-01',
    name: /new year/i
  },
  {
    kind: 'labour',
    date: ({ year, time, monthDay }) => monthDay === '05-01' || time === firstMondayOfSeptember(year),
    name: /labou?r|workers/i
  }
];

/**
 * @param {{ date: string, name: string }} holiday
 * @returns {keyof HOLIDAY_ICONS}
 */
export function classifyHoliday({ date, name }) {
  const parsed = parseDate(date);
  if (!parsed) return 'other';
  return RULES.find((rule) => rule.date(parsed) && rule.name.test(name))?.kind ?? 'other';
}

/**
 * A country's flag emoji: its ISO 3166-1 alpha-2 code as two regional indicator symbols. Where the
 * system has no flag glyphs (Windows), they show as the code's two letters, which still name the
 * country.
 *
 * @param {string} countryCode - Uppercase ISO 3166-1 alpha-2
 * @returns {string} '' when `countryCode` isn't such a code
 */
export function countryFlag(countryCode) {
  if (typeof countryCode !== 'string' || !/^[A-Z]{2}$/.test(countryCode)) return '';
  return String.fromCodePoint(...[...countryCode].map((letter) => 0x1F1E6 + letter.charCodeAt(0) - 65));
}

/**
 * One indicator per date: the icon of the first classified holiday that day (else the generic
 * one), every distinct name, for the tooltip, and each distinct name with the countries it's a
 * holiday in (in the order given), so the same holiday in two countries shows once, with both flags.
 *
 * @param {Array<{ date: string, name: string, countryCode?: string }>} holidays
 * @returns {Map<string, { icon: string, label: string, holidays: Array<{ name: string, countryCodes: string[] }> }>} By YYYY-MM-DD date
 */
export function buildHolidayIndicators(holidays) {
  const byDate = new Map();
  for (const holiday of holidays) {
    const entry = byDate.get(holiday.date) ?? { kinds: [], byName: new Map() };
    entry.kinds.push(classifyHoliday(holiday));
    const countryCodes = entry.byName.get(holiday.name) ?? [];
    if (holiday.countryCode && !countryCodes.includes(holiday.countryCode)) countryCodes.push(holiday.countryCode);
    entry.byName.set(holiday.name, countryCodes);
    byDate.set(holiday.date, entry);
  }
  const indicators = new Map();
  for (const [date, { kinds, byName }] of byDate) {
    const kind = kinds.find((k) => k !== 'other') ?? 'other';
    indicators.set(date, {
      icon: HOLIDAY_ICONS[kind],
      label: [...byName.keys()].join(' / '),
      holidays: [...byName].map(([name, countryCodes]) => ({ name, countryCodes }))
    });
  }
  return indicators;
}

/**
 * The countries with a holiday in an indicator, once each, in order.
 * @param {{ holidays?: Array<{ countryCodes: string[] }> }} indicator
 * @returns {string[]}
 */
export function indicatorCountries(indicator) {
  return [...new Set((indicator?.holidays ?? []).flatMap((holiday) => holiday.countryCodes))];
}

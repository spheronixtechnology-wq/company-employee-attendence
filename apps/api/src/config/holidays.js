/**
 * Company working-day calendar (Asia/Kolkata).
 * Single source of truth for the EOD absence job and the daily roster, so neither
 * reports employees as absent on a weekend or holiday.
 *
 * - FIXED_HOLIDAYS repeat every year (MM-DD).
 * - VARIABLE_HOLIDAYS hold lunar/festival dates that change yearly (YYYY-MM-DD).
 *   Example: 2027: ['2027-03-04', '2027-11-08'],
 *   An empty list blocks nothing, but holidayReminder() warns in the server log and in CI until it is filled.
 * - HOLIDAYS_EXTRA (comma-separated YYYY-MM-DD) adds company or regional days without a deploy.
 * - Holidays saved on the "Holidays & hours" screen (Holiday collection) and the company working
 *   days setting are loaded into `registry` by services/workCalendar.service.js. That is now the
 *   normal way to manage holidays; the code lists above are only a safety net.
 */

/** Filled from the database at start-up and after every change (see workCalendar.service.js). */
const registry = {
  dbHolidays: new Set(), // 'YYYY-MM-DD'
  workingDays: [1, 2, 3, 4, 5], // 0 = Sunday ... 6 = Saturday
};

const setCalendarData = ({ holidays, workingDays } = {}) => {
  if (Array.isArray(holidays)) registry.dbHolidays = new Set(holidays);
  if (Array.isArray(workingDays) && workingDays.length) registry.workingDays = [...workingDays];
};

const FIXED_HOLIDAYS = [
  '01-26', // Republic Day
  '08-15', // Independence Day
  '10-02', // Gandhi Jayanti
  '12-25', // Christmas
];

const FIXED_NAMES = { '01-26': 'Republic Day', '08-15': 'Independence Day', '10-02': "Mahatma Gandhi's Birthday", '12-25': 'Christmas Day' };

const VARIABLE_HOLIDAYS = {
  2026: [],
  2027: [],
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const parseExtraHolidays = (raw = process.env.HOLIDAYS_EXTRA || '') =>
  raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => DATE_RE.test(s));

/** True when the date is a holiday from any source (code lists, HOLIDAYS_EXTRA or the database). */
const isHolidayDate = (dateStr) => {
  const year = Number(dateStr.slice(0, 4));
  return (
    FIXED_HOLIDAYS.includes(dateStr.slice(5)) ||
    (VARIABLE_HOLIDAYS[year] || []).includes(dateStr) ||
    parseExtraHolidays().includes(dateStr) ||
    registry.dbHolidays.has(dateStr)
  );
};

/**
 * @param {string} dateStr 'YYYY-MM-DD'
 * @param {{ workingDays?: number[] }} [opts] a shift's working days; defaults to the company's
 * @returns {{ isNonWorkingDay: boolean, reason: 'weekend' | 'holiday' | null }}
 */
const isNonWorkingDay = (dateStr, { workingDays = registry.workingDays } = {}) => {
  const day = new Date(`${dateStr}T12:00:00+05:30`).getUTCDay();
  if (!workingDays.includes(day)) return { isNonWorkingDay: true, reason: 'weekend' };
  if (isHolidayDate(dateStr)) return { isNonWorkingDay: true, reason: 'holiday' };
  return { isNonWorkingDay: false, reason: null };
};

/** A reminder while this year's list (next year's, in December) has no festival dates; otherwise null. */
const holidayReminder = (now = new Date()) => {
  const year = now.getFullYear() + (now.getMonth() === 11 ? 1 : 0);
  const filled =
    (VARIABLE_HOLIDAYS[year] || []).length > 0 ||
    parseExtraHolidays().some((d) => d.startsWith(`${year}-`)) ||
    [...registry.dbHolidays].some((d) => d.startsWith(`${year}-`));
  return filled ? null : `No festival holidays are set for ${year}, so staff will be marked absent on them. Add them on the "Holidays & hours" screen in the admin website.`;
};

module.exports = { holidayReminder, isNonWorkingDay, isHolidayDate, setCalendarData, registry, FIXED_HOLIDAYS, FIXED_NAMES, VARIABLE_HOLIDAYS, parseExtraHolidays };

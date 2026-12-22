const { isNonWorkingDay, isHolidayDate, setCalendarData, holidayReminder, registry } = require('../../src/config/holidays');
const { minutesLate, isWorkingDayFor } = require('../../src/services/workCalendar.service');
const { earnedSoFar, roundHalf } = require('../../src/services/leaveRules.service');
const { daysOfMonth, isPaidType } = require('../../src/services/payroll.service');
const { passwordProblem } = require('../../src/services/password.service');
const catalog = require('../../src/data/indiaHolidays');

describe('Holidays saved on the screen', () => {
  const original = { holidays: [...registry.dbHolidays], workingDays: [...registry.workingDays] };
  afterEach(() => setCalendarData(original));

  test('a holiday from the database stops absence marking that day', () => {
    expect(isNonWorkingDay('2027-03-23')).toEqual({ isNonWorkingDay: false, reason: null });
    setCalendarData({ holidays: ['2027-03-23'] });
    expect(isHolidayDate('2027-03-23')).toBe(true);
    expect(isNonWorkingDay('2027-03-23')).toEqual({ isNonWorkingDay: true, reason: 'holiday' });
  });

  test('company working days can include Saturday', () => {
    expect(isNonWorkingDay('2027-01-02').reason).toBe('weekend'); // Saturday
    setCalendarData({ workingDays: [1, 2, 3, 4, 5, 6] });
    expect(isNonWorkingDay('2027-01-02').isNonWorkingDay).toBe(false);
  });

  test('a shift can have its own week', () => {
    expect(isWorkingDayFor('2027-01-02', { workingDays: [1, 2, 3, 4, 5, 6] })).toBe(true);
    expect(isWorkingDayFor('2027-01-04', { workingDays: [0, 6] })).toBe(false); // Monday
  });

  test('the reminder is quiet once next year has holidays in the database', () => {
    setCalendarData({ holidays: ['2041-03-10'] });
    expect(holidayReminder(new Date(2040, 11, 5))).toBeNull();
  });

  test('the ready 2027 list has real dates and no duplicates', () => {
    const dates = catalog[2027].map((h) => h.date);
    expect(new Set(dates).size).toBe(dates.length);
    for (const d of dates) expect(new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10)).toBe(d);
    expect(dates).toContain('2027-10-29'); // Diwali
  });
});

describe('Lateness by shift', () => {
  test('grace minutes are respected', () => {
    const r = { startTime: '09:30', lateGraceMinutes: 10 };
    expect(minutesLate('09:40', r)).toBe(0);
    expect(minutesLate('09:41', r)).toBe(1);
    expect(minutesLate('10:30', { startTime: null })).toBe(0);
  });
});

describe('Leave rules', () => {
  test('monthly accrual earns quota/12 per month, rounded to half days', () => {
    const t = { accrual: 'monthly' };
    expect(earnedSoFar(t, 12, { year: 2027, today: '2027-01-01' })).toBe(1);
    expect(earnedSoFar(t, 18, { year: 2027, today: '2027-03-15' })).toBe(4.5);
    expect(earnedSoFar(t, 12, { year: 2026, today: '2027-01-05' })).toBe(12); // past year: all earned
    expect(earnedSoFar(t, 12, { year: 2028, today: '2027-12-31' })).toBe(0);
  });
  test('yearly types get the full quota; comp-off types get none', () => {
    expect(earnedSoFar({ accrual: 'yearly' }, 12, { year: 2027, today: '2027-01-01' })).toBe(12);
    expect(earnedSoFar({ isCompOff: true }, 12, { year: 2027 })).toBe(0);
    expect(roundHalf(1.26)).toBe(1.5);
  });
});

describe('Payroll export helpers', () => {
  test('days of month handles leap years', () => {
    expect(daysOfMonth('2028-02')).toHaveLength(29);
    expect(daysOfMonth('2027-02')).toHaveLength(28);
    expect(daysOfMonth('2027-12')[30]).toBe('2027-12-31');
  });
  test('unpaid leave is UL/LOP unless the type says otherwise', () => {
    expect(isPaidType({ code: 'UL' })).toBe(false);
    expect(isPaidType({ code: 'SL' })).toBe(true);
    expect(isPaidType({ code: 'UL', isPaid: true })).toBe(true);
    expect(isPaidType({ code: 'CL', isPaid: false })).toBe(false);
  });
});

describe('Password rules', () => {
  test('needs 8+ characters with a letter and a number', () => {
    expect(passwordProblem('short1')).toMatch(/8/);
    expect(passwordProblem('longpassword')).toMatch(/number/);
    expect(passwordProblem('longpassw0rd')).toBeNull();
  });
});

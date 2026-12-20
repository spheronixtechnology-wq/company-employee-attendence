const t = require('../../src/services/ops/opsTime');

describe('opsTime', () => {
  test('nowIn gives IST day and time', () => {
    expect(t.nowIn('Asia/Kolkata', new Date('2026-12-21T04:30:00Z'))).toMatchObject({ day: '2026-12-21', hhmm: '10:00', weekday: 1 });
    expect(t.nowIn('Asia/Kolkata', new Date('2026-12-20T19:00:00Z')).day).toBe('2026-12-21');
  });
  test('ISO weeks', () => {
    expect(t.weekKeyOf('2026-12-21')).toBe('2026-W52');
    expect(t.weekKeyOf('2027-01-01')).toBe('2026-W53');
    expect(t.weekRange('2026-W52')).toEqual({ from: '2026-12-21', to: '2026-12-27' });
    expect(t.weekRange(t.weekKeyOf('2027-03-10')).from <= '2027-03-10').toBe(true);
  });
  test('month range and period keys', () => {
    expect(t.monthRange('2027-02')).toEqual({ from: '2027-02-01', to: '2027-02-28' });
    expect(t.periodKeyOf('month', '2026-12-21')).toBe('2026-12');
    expect(() => t.periodRange('year', '2026')).toThrow();
  });
  test('working days follow the setting and holidays', () => {
    expect(t.isWorkingDay('2026-12-25', [1, 2, 3, 4, 5])).toBe(false); // Christmas
    expect(t.isWorkingDay('2026-12-26', [1, 2, 3, 4, 5, 6])).toBe(true); // Saturday when Saturday is on
    expect(t.isWorkingDay('2026-12-26', [1, 2, 3, 4, 5])).toBe(false);
    expect(t.workingDaysIn('2026-12-21', '2026-12-27', [1, 2, 3, 4, 5])).toEqual(['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24']);
  });
  test('deadline comparison and day bounds', () => {
    expect(t.isAfter('10:01', '10:00')).toBe(true);
    expect(t.isAfter('10:00', '10:00')).toBe(false);
    const b = t.dayBoundsUtc('2026-12-21', 'Asia/Kolkata');
    expect(b.start.toISOString()).toBe('2026-12-20T18:30:00.000Z');
  });
});

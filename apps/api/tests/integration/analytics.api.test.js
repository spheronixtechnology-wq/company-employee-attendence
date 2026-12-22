/** The HR figures come from the attendance records, and a manager sees only the own teams. */
const app = require('../../src/app');
const Attendance = require('../../src/models/Attendance');
const Holiday = require('../../src/models/Holiday');
const Overtime = require('../../src/models/Overtime');
const calendar = require('../../src/services/workCalendar.service');
const { startReplSet, stopReplSet, clearDatabase } = require('../helpers/dbMemoryReplSet');
const { createCompany, as } = require('../helpers/people');
const { at, realTime } = require('../helpers/clock');

let c;
beforeAll(startReplSet);
afterAll(stopReplSet);
beforeEach(async () => {
  await clearDatabase();
  at('2026-12-22T19:00:00+05:30');
  c = await createCompany();
  await as(app, c.admin).put('/api/calendar/hours').send({ startTime: '09:30', lateGraceMinutes: 10 });
  await Holiday.create({ date: '2026-12-04', name: 'Local holiday', kind: 'regional' });
  await calendar.refresh();
});
afterEach(realTime);

const day = (user, date, time, extra = {}) => Attendance.create({ userId: user._id, date, status: time ? 'present' : 'absent', checkInTime: time ? new Date(`${date}T${time}:00+05:30`) : null, ...extra });
const get = async (user, query = 'month=2026-12') => (await as(app, user).get(`/api/reports/analytics?${query}`)).body.data;

test('rates, late times, overtime and earlier months', async () => {
  await day(c.employeeA, '2026-12-01', '09:35'); // in the 10 allowed minutes
  await day(c.employeeA, '2026-12-02', '10:05'); // late, a Wednesday
  await day(c.employeeA, '2026-12-03', null);
  await day(c.employeeA, '2026-12-04', '11:00'); // a holiday: does not count
  await day(c.employeeA, '2026-12-05', '11:00'); // a Saturday: does not count
  await day(c.employeeA, '2026-12-07', null, { status: 'leave' });
  await day(c.employeeA, '2026-12-08', '09:30', { checkInMethod: 'remote' });
  await day(c.employeeA, '2026-11-02', '09:30');
  await Overtime.create({ userId: c.employeeA._id, date: '2026-12-02', requestedStartTime: new Date(), requestedEndTime: new Date(), expectedDurationMinutes: 60, reason: 'x', status: 'completed_approved', approvedMinutes: 90 });
  await Overtime.create({ userId: c.employeeA._id, date: '2026-12-03', requestedStartTime: new Date(), requestedEndTime: new Date(), expectedDurationMinutes: 60, reason: 'x', status: 'completed_rejected', approvedMinutes: 0 });
  const d = await get(c.admin);
  expect(d.people.find((p) => p.name === 'Employee A')).toMatchObject({ present: 3, absent: 1, leave: 1, late: 1, remote: 1, overtimeMinutes: 90, attendanceRate: 75, lateRate: 33 });
  expect(d.people.find((p) => p.name === 'Employee B')).toMatchObject({ present: 0, attendanceRate: null, lateRate: null });
  expect(d.lateTimes).toEqual([{ weekday: 3, hour: 10, count: 1 }]);
  expect(d.months.map((m) => m.month)).toEqual(['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
  expect(d.months[4]).toMatchObject({ present: 1, attendanceRate: 100 });
  expect(d.teams.find((t) => t.name === 'Team A')).toMatchObject({ people: 1, present: 3, overtimeMinutes: 90 });
});

test('the figures agree with the late report', async () => {
  for (const [d, t] of [['2026-12-01', '09:50'], ['2026-12-02', '09:40'], ['2026-12-08', '12:00']]) await day(c.employeeA, d, t);
  const late = (await as(app, c.admin).get('/api/reports/late?from=2026-12-01&to=2026-12-22')).body.data.people[0];
  expect((await get(c.admin)).people[0]).toMatchObject({ late: late.lateDays, present: late.daysPresent });
});

test('a manager sees only the own teams, an employee nothing', async () => {
  expect((await get(c.managerA)).people.map((p) => p.name)).toEqual(['Employee A']);
  expect((await get(c.managerA, `month=2026-12&teamId=${c.teamB._id}`)).people).toEqual([]);
  expect((await as(app, c.employeeA).get('/api/reports/analytics?month=2026-12')).status).toBe(403);
  expect((await as(app, c.admin).get('/api/reports/analytics?month=2026-13')).status).toBe(400);
});

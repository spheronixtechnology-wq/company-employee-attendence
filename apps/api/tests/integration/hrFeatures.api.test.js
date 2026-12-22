/** Team calendar, late arrivals and onboarding. */
const app = require('../../src/app');
const Attendance = require('../../src/models/Attendance');
const AuditLog = require('../../src/models/AuditLog');
const Holiday = require('../../src/models/Holiday');
const LeaveRequest = require('../../src/models/LeaveRequest');
const LeaveType = require('../../src/models/LeaveType');
const ManagerPermission = require('../../src/models/ManagerPermission');
const PrivacyAcknowledgement = require('../../src/models/PrivacyAcknowledgement');
const RegisteredDevice = require('../../src/models/RegisteredDevice');
const Shift = require('../../src/models/Shift');
const User = require('../../src/models/User');
const calendar = require('../../src/services/workCalendar.service');
const payroll = require('../../src/services/payroll.service');
const { startReplSet, stopReplSet, clearDatabase } = require('../helpers/dbMemoryReplSet');
const { createCompany, add, as } = require('../helpers/people');
const { at, realTime } = require('../helpers/clock');

let c;
beforeAll(startReplSet);
afterAll(stopReplSet);
beforeEach(async () => {
  await clearDatabase();
  at('2026-12-22T11:00:00+05:30');
  c = await createCompany();
  await Holiday.create({ date: '2026-12-15', name: 'Founders Day', kind: 'company' });
  await calendar.refresh();
});
afterEach(async () => {
  realTime();
  await clearDatabase();
  await calendar.refresh();
});
const get = (who, url) => as(app, who).get(url);

describe('Team calendar', () => {
  beforeEach(async () => {
    const type = await LeaveType.create({ name: 'Casual Leave', code: 'CL', annualQuota: 12 });
    const leave = (person, startDate, endDate, status) => LeaveRequest.create({ userId: person._id, leaveTypeId: type._id, startDate, endDate, totalDays: 2, reason: 'Hospital visit', status });
    await leave(c.employeeA, '2026-12-23', '2026-12-24', 'approved');
    await leave(c.employeeA, '2026-12-30', '2027-01-02', 'pending');
    await leave(c.employeeA, '2026-12-10', '2026-12-11', 'rejected');
    await leave(c.employeeB, '2026-12-23', '2026-12-23', 'approved');
  });
  const month = (who, query = '') => get(who, `/api/calendar/team?month=2026-12${query}`);

  test('shows approved and waiting leave of the own team, without the reason', async () => {
    const { data } = (await month(c.managerA)).body;
    expect(data.people.map((p) => p.name)).toEqual(['Employee A']);
    expect(data.people[0].away).toEqual([
      { from: '2026-12-23', to: '2026-12-24', days: 2, status: 'approved', type: 'Casual Leave' },
      { from: '2026-12-30', to: '2027-01-02', days: 2, status: 'pending', type: 'Casual Leave' },
    ]);
    expect(JSON.stringify(data)).not.toMatch(/Hospital/);
  });
  test('knows the holidays', async () => {
    const { days } = (await month(c.managerA)).body.data;
    expect(days).toHaveLength(31);
    expect(days.filter((d) => d.holiday).map((d) => [d.date, d.holiday])).toEqual([['2026-12-15', 'Founders Day'], ['2026-12-25', 'Christmas Day']]);
  });
  test('leave that goes into the next month shows there too', async () => {
    const res = await get(c.managerA, '/api/calendar/team?month=2027-01');
    expect(res.body.data.people[0].away).toHaveLength(1);
  });
  test('admins see everybody, or one team; managers only their own; employees nothing', async () => {
    expect((await month(c.admin)).body.data.people.map((p) => p.name)).toEqual(expect.arrayContaining(['Employee A', 'Employee B']));
    expect((await month(c.admin, `&teamId=${c.teamB._id}`)).body.data.people.map((p) => p.name)).toEqual(['Employee B']);
    expect((await month(c.managerA, `&teamId=${c.teamB._id}`)).body.data.people).toEqual([]);
    expect((await month(c.employeeA)).status).toBe(403);
  });
  test('a month that does not exist is refused', async () => {
    expect((await get(c.admin, '/api/calendar/team?month=2026-13')).status).toBe(400);
    expect((await get(c.admin, '/api/calendar/team?month[]=2026-12')).status).toBe(400);
  });
});

describe('Late arrivals', () => {
  const hours = { startTime: '09:30', endTime: '18:30', lateGraceMinutes: 10, workingDays: [1, 2, 3, 4, 5] };
  const day = (person, date, time, status = 'present') => Attendance.create({ userId: person._id, date, checkInTime: new Date(`${date}T${time}:00+05:30`), status });
  const late = (who, query = '') => get(who, `/api/reports/late?from=2026-12-01&to=2026-12-31${query}`);
  beforeEach(async () => {
    const shift = await Shift.create({ name: 'Day', ...hours });
    await User.updateMany({}, { shiftId: shift._id });
    await day(c.employeeA, '2026-12-01', '09:40'); // the last allowed minute
    await day(c.employeeA, '2026-12-02', '09:41');
    await day(c.employeeA, '2026-12-03', '10:40');
    await day(c.employeeA, '2026-12-15', '12:00'); // holiday
    await day(c.employeeA, '2026-12-19', '12:00'); // Saturday
    await day(c.employeeB, '2026-12-02', '09:00');
  });

  test('counts from the end of the allowed minutes, and not on free days', async () => {
    const { data } = (await late(c.managerA)).body;
    expect(data.people).toHaveLength(1);
    expect(data.people[0]).toMatchObject({
      name: 'Employee A', team: 'Team A', start: '09:30', allowedMinutes: 10, daysPresent: 3, lateDays: 2, totalMinutes: 61, averageMinutes: 31,
      days: [{ date: '2026-12-02', checkIn: '09:41', minutes: 1 }, { date: '2026-12-03', checkIn: '10:40', minutes: 60 }],
    });
  });
  test('says the same as the payroll export', async () => {
    await User.updateMany({}, { joinedDate: new Date('2026-01-01') });
    const { rows } = await payroll.buildMonth({ month: '2026-12' });
    const { people } = (await late(c.admin)).body.data;
    for (const r of rows) expect([r.name, r.lateDays]).toEqual([r.name, people.find((p) => p.name === r.name)?.lateDays || 0]);
  });
  test('downloads as a file that a spreadsheet cannot be tricked with, and records who took it', async () => {
    await User.updateOne({ _id: c.employeeA._id }, { name: '=HYPERLINK("http://x","A")' });
    const res = await late(c.managerA, '&format=csv');
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.text.split('\r\n')[1]).toBe(`${c.employeeA.employeeId},"'=HYPERLINK(""http://x"",""A"")",Team A,2026-12-02,09:30,10,09:41,1`);
    expect(await AuditLog.countDocuments({ action: 'LATE_REPORT_EXPORTED', performedBy: c.managerA._id })).toBe(1);
  });
  test('needs the report permission, and only covers the own team', async () => {
    expect((await late(c.managerB)).body.data.people).toEqual([]);
    expect((await late(c.managerB, `&teamId=${c.teamA._id}`)).status).toBe(400);
    await ManagerPermission.create({ userId: c.managerA._id, permissions: { canViewTeamReports: false } });
    expect((await late(c.managerA)).status).toBe(403);
    expect((await late(c.employeeA)).status).toBe(403);
  });
  test.each(['from=2026-12-31&to=2026-12-01', 'from=2026-01-01&to=2026-12-31', 'from=2026-02-30&to=2026-03-01', ''])('refuses %s', async (query) => {
    expect((await get(c.admin, `/api/reports/late?${query}`)).status).toBe(400);
  });
});

describe('Onboarding', () => {
  const url = '/api/onboarding';
  const person = async (name) => (await get(c.admin, url)).body.data.people.find((p) => p.name === name);
  const step = (p, key) => p.steps.find((s) => s.key === key);

  test('the app ticks what it can see', async () => {
    await User.updateOne({ _id: c.employeeA._id }, { forcePasswordChange: true });
    let p = await person('Employee A');
    expect(p.steps.filter((s) => !s.byHand && s.done).map((s) => s.key)).toEqual(['team']);
    expect(step(p, 'two-step')).toBeUndefined(); // managers only

    await User.updateOne({ _id: c.employeeA._id }, { forcePasswordChange: false, emergencyContactNumber: '9000000000' });
    await RegisteredDevice.create({ userId: c.employeeA._id, deviceFingerprint: 'fp', isActive: true, status: 'ACTIVE' });
    await PrivacyAcknowledgement.create({ userId: c.employeeA._id, version: 1 });
    await Attendance.create({ userId: c.employeeA._id, date: '2026-12-22', checkInTime: new Date() });
    p = await person('Employee A');
    expect(p.steps.filter((s) => !s.byHand).every((s) => s.done)).toBe(true);
    expect(step(await person('Manager A'), 'two-step')).toMatchObject({ done: false });
  });

  test('HR ticks the rest, and the list shows who did it', async () => {
    const tick = (done) => as(app, c.admin).patch(`${url}/${c.employeeA._id}/step`).send({ key: 'id-card', done });
    await tick(true);
    await tick(true); // twice is once
    expect(step(await person('Employee A'), 'id-card')).toMatchObject({ done: true, by: 'Admin' });
    await tick(false);
    expect(step(await person('Employee A'), 'id-card')).toMatchObject({ done: false });
    expect(await AuditLog.countDocuments({ action: /ONBOARDING_STEP/, targetUserId: c.employeeA._id })).toBe(3);
  });

  test('a step the app sees cannot be ticked by hand', async () => {
    expect((await as(app, c.admin).patch(`${url}/${c.employeeA._id}/step`).send({ key: 'phone', done: true })).status).toBe(400);
  });

  test('a renamed step keeps its ticks, a removed one leaves the list', async () => {
    await as(app, c.admin).patch(`${url}/${c.employeeA._id}/step`).send({ key: 'id-card', done: true });
    const res = await as(app, c.admin).put(`${url}/items`).send({ items: [{ key: 'id-card', label: 'Access card given' }, { label: 'Bank details received' }] });
    expect(res.body.data.items).toHaveLength(2);
    const byHand = (await person('Employee A')).steps.filter((s) => s.byHand);
    expect(byHand.map((s) => [s.label, s.done])).toEqual([['Access card given', true], ['Bank details received', false]]);
  });

  test('finished people leave the list and can come back', async () => {
    const finish = (finished) => as(app, c.admin).patch(`${url}/${c.employeeA._id}/finished`).send({ finished });
    await finish(true);
    expect(await person('Employee A')).toBeUndefined();
    expect((await get(c.admin, `${url}?finished=true`)).body.data.people.map((p) => p.name)).toEqual(['Employee A']);
    await finish(false);
    expect(await person('Employee A')).toBeDefined();
  });

  test('only people who joined lately and are still here', async () => {
    await add('Old Hand', 'employee', { joinedDate: new Date('2026-01-01') });
    await User.updateOne({ _id: c.employeeB._id }, { isActive: false });
    const names = (await get(c.admin, url)).body.data.people.map((p) => p.name).sort();
    expect(names).toEqual(['Employee A', 'Manager A', 'Manager B']);
  });

  test('is for admins', async () => {
    expect((await get(c.managerA, url)).status).toBe(403);
    expect((await as(app, c.employeeA).patch(`${url}/${c.employeeA._id}/finished`).send({ finished: true })).status).toBe(403);
    expect((await as(app, c.admin).patch(`${url}/${c.admin._id}/finished`).send({ finished: true })).status).toBe(404);
  });
});

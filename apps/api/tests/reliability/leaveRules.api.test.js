/** Which days a leave takes from the balance, how far back it may start, and taking a request back. */
const app = require('../../src/app');
const Holiday = require('../../src/models/Holiday');
const LeaveBalance = require('../../src/models/LeaveBalance');
const LeaveRequest = require('../../src/models/LeaveRequest');
const LeaveType = require('../../src/models/LeaveType');
const Notification = require('../../src/models/Notification');
const calendar = require('../../src/services/workCalendar.service');
const settings = require('../../src/services/opsSettings.service');
const { startReplSet, stopReplSet, clearDatabase } = require('../helpers/dbMemoryReplSet');
const { createCompany, as } = require('../helpers/people');
const { at, realTime } = require('../helpers/clock');

let c;
let type;
beforeAll(startReplSet);
afterAll(stopReplSet);
beforeEach(async () => {
  await clearDatabase();
  settings.clearCache?.();
  at('2026-12-22T10:00:00+05:30'); // a Tuesday
  c = await createCompany();
  type = await LeaveType.create({ name: 'Casual Leave', code: 'CL', annualQuota: 10, isPaid: true });
  await Holiday.create({ date: '2026-12-25', name: 'Christmas', kind: 'festival' });
  await calendar.refresh();
});
afterEach(realTime);

const me = () => as(app, c.employeeA);
const apply = (startDate, endDate = startDate) => me().post('/api/employee/leave/apply').send({ leaveTypeId: type._id, startDate, endDate, reason: 'Family visit' });
const used = async () => (await LeaveBalance.findOne({ userId: c.employeeA._id, year: 2026 }).lean())?.used;

describe('Only working days are taken from the balance', () => {
  test('a leave over Christmas and a weekend takes the working days in it', async () => {
    const res = await apply('2026-12-24', '2026-12-28'); // Thu, holiday, Sat, Sun, Mon
    expect(res.status).toBe(200);
    expect(res.body.data.request.totalDays).toBe(2);
    await as(app, c.managerA).post(`/api/manager/team/leave/${res.body.data.request._id}/decision`).send({ decision: 'approved' });
    expect(await used()).toBe(2);
  });

  test.each([['a Sunday', '2026-12-27'], ['a holiday', '2026-12-25']])('leave on %s alone is refused, because nothing needs to be asked for', async (_n, day) => {
    const res = await apply(day);
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/already a day off/);
    expect(await LeaveRequest.countDocuments()).toBe(0);
  });

  test('the screen can ask how many days it will be', async () => {
    const res = await me().get('/api/employee/leave/days?startDate=2026-12-24&endDate=2026-12-28');
    expect(res.body.data).toMatchObject({ days: 2, daysOff: ['2026-12-25', '2026-12-26', '2026-12-27'] });
    expect((await me().get('/api/employee/leave/days?startDate=x&endDate=2026-12-28')).status).toBe(400);
  });

  test('a company that counts days off can say so, and only an admin can change it', async () => {
    expect((await as(app, c.managerA).put('/api/leave-rules/rules').send({ countsDaysOff: true })).status).toBe(403);
    expect((await as(app, c.admin).put('/api/leave-rules/rules').send({ countsDaysOff: true })).status).toBe(200);
    expect((await apply('2026-12-24', '2026-12-28')).body.data.request.totalDays).toBe(5);
    expect((await apply('2027-01-02')).status).toBe(400); // a Saturday alone still needs no leave
  });
});

test('the report lists older leaves that took days off from the balance, and changes nothing', async () => {
  await LeaveRequest.create({ userId: c.employeeA._id, leaveTypeId: type._id, startDate: '2026-12-10', endDate: '2026-12-13', totalDays: 4, reason: 'Trip', status: 'approved' });
  await LeaveRequest.create({ userId: c.employeeA._id, leaveTypeId: type._id, startDate: '2026-12-01', endDate: '2026-12-02', totalDays: 2, reason: 'Trip', status: 'approved' });
  expect(await require('../../src/scripts/leave_days_report').find(2026)).toMatchObject([{ from: '2026-12-10', taken: 4, working: 2 }]);
  expect((await LeaveRequest.findOne({ startDate: '2026-12-10' })).totalDays).toBe(4);
});

test('leave may start a week back at most, and the admin can change that', async () => {
  expect((await apply('2026-12-15')).status).toBe(200);
  const old = await apply('2026-12-14');
  expect(old.status).toBe(400);
  expect(old.body.message).toMatch(/7 day/);
  await as(app, c.admin).put('/api/leave-rules/rules').send({ maxPastDays: 30 });
  expect((await apply('2026-12-14')).status).toBe(200);
});

describe('Taking a request back', () => {
  test('the person can, while nobody has decided; the manager is told and it leaves the list', async () => {
    const id = (await apply('2026-12-28')).body.data.request._id;
    expect((await me().post(`/api/employee/leave/${id}/cancel`)).status).toBe(200);
    expect((await LeaveRequest.findById(id)).status).toBe('cancelled');
    expect(await Notification.countDocuments({ userId: c.managerA._id, type: 'leave_cancelled' })).toBe(1);
    expect((await as(app, c.managerA).get('/api/approvals')).body.data.total).toBe(0);
    expect((await as(app, c.managerA).post(`/api/manager/team/leave/${id}/decision`).send({ decision: 'approved' })).status).toBe(400);
    expect((await apply('2026-12-28')).status).toBe(200); // the days are free again
  });

  test('nobody else can, and a decided request stays', async () => {
    const id = (await apply('2026-12-28')).body.data.request._id;
    expect((await as(app, c.employeeB).post(`/api/employee/leave/${id}/cancel`)).status).toBe(404);
    await as(app, c.managerA).post(`/api/manager/team/leave/${id}/decision`).send({ decision: 'approved' });
    expect((await me().post(`/api/employee/leave/${id}/cancel`)).status).toBe(409);
    expect(await used()).toBe(1);
  });
});

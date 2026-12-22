/**
 * Leave balances around the end of the year, impossible dates and double clicks.
 * The tests run in UTC like the servers (jest.config.js), while the company works in India time.
 */
const app = require('../../src/app');
const LeaveBalance = require('../../src/models/LeaveBalance');
const LeaveRequest = require('../../src/models/LeaveRequest');
const LeaveType = require('../../src/models/LeaveType');
const { overrideLeaveDecision } = require('../../src/services/leave.service');
const { startReplSet, stopReplSet, clearDatabase } = require('../helpers/dbMemoryReplSet');
const { createCompany, as } = require('../helpers/people');
const { at, realTime } = require('../helpers/clock');

let c;
let type;
beforeAll(startReplSet);
afterAll(stopReplSet);
beforeEach(async () => {
  await clearDatabase();
  at('2026-12-22T10:00:00+05:30');
  c = await createCompany();
  type = await LeaveType.create({ name: 'Casual Leave', code: 'CL', annualQuota: 10, isPaid: true });
});
afterEach(realTime);

const me = () => as(app, c.employeeA);
const apply = (startDate, endDate = startDate, extra = {}) =>
  me().post('/api/employee/leave/apply').send({ leaveTypeId: type._id, startDate, endDate, reason: 'Family visit', ...extra });
const approve = async (leaveId) => {
  const res = await as(app, c.managerA).post(`/api/manager/team/leave/${leaveId}/decision`).send({ decision: 'approved' });
  expect(res.status).toBe(200);
};
const balance = async (year) => {
  const res = await me().get('/api/employee/leave/balance');
  expect(res.status).toBe(200);
  const row = res.body.data.balances.find((b) => b.year === year && String(b.leaveTypeId._id) === String(type._id));
  return row && { allocated: row.allocated, used: row.used };
};

describe('Leave that falls in the next year', () => {
  test('leave approved in December for January is taken off January\'s days', async () => {
    const res = await apply('2027-01-04', '2027-01-05');
    expect(res.status).toBe(200);
    await approve(res.body.data.request._id);
    expect(await balance(2026)).toEqual({ allocated: 10, used: 0 });
    at('2027-01-02T10:00:00+05:30');
    expect(await balance(2027)).toEqual({ allocated: 10, used: 2 });
  });

  test('it is checked against next year\'s days, not what is left of this year', async () => {
    at('2026-12-01T10:00:00+05:30');
    const used = await apply('2026-12-01', '2026-12-11'); // 9 working days
    await approve(used.body.data.request._id); // 1 day left in 2026
    const january = await apply('2027-01-04', '2027-01-06'); // 3 of the 10 days of 2027
    expect(january.status).toBe(200);
    await approve(january.body.data.request._id);
    const tooLong = await apply('2027-02-01', '2027-02-10'); // 8 more working days would be 11
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.message).toMatch(/2027/);
  });

  test('just after midnight on 1 January in India it is already the new year', async () => {
    at('2027-01-01T00:30:00+05:30'); // still 31 December on a server clock in UTC
    expect(await balance(2027)).toEqual({ allocated: 10, used: 0 });
  });
});

describe('Dates that make no sense are refused and nothing is saved', () => {
  test.each([
    ['ends before it starts', '2027-01-10', '2027-01-05'],
    ['a day that does not exist', '2027-02-30', '2027-02-30'],
    ['not a date', 'next monday', 'next monday'],
    ['a list instead of a date', ['2027-01-04'], '2027-01-04'],
  ])('%s', async (_name, startDate, endDate) => {
    const res = await apply(startDate, endDate);
    expect(res.status).toBe(400);
    expect(res.body.message).not.toMatch(/Cast|validation failed|Path `/);
    expect(await LeaveRequest.countDocuments()).toBe(0);
  });

  test('an unknown leave type gets a clear answer', async () => {
    const res = await apply('2027-01-04', '2027-01-04', { leaveTypeId: 'abc' });
    expect(res.status).toBe(400);
    expect(res.body.message).not.toMatch(/Cast/);
  });
});

describe('Double clicks', () => {
  test('two requests for the same days sent at once give one leave request', async () => {
    const results = await Promise.all([apply('2027-01-04', '2027-01-05'), apply('2027-01-04', '2027-01-05')]);
    expect(results.map((r) => r.status).sort()).toEqual([200, expect.any(Number)].sort());
    expect(await LeaveRequest.countDocuments()).toBe(1);
  });

  test('an admin changing a decision twice at the same moment gives the days back once', async () => {
    const res = await apply('2026-12-28', '2026-12-29');
    await approve(res.body.data.request._id);
    expect(await balance(2026)).toEqual({ allocated: 10, used: 2 });
    const change = () => overrideLeaveDecision({ leaveId: res.body.data.request._id, adminUser: c.admin, newDecision: 'rejected', overrideReason: 'Wrong dates' });
    await Promise.allSettled([change(), change()]);
    expect(await balance(2026)).toEqual({ allocated: 10, used: 0 });
    expect(await LeaveBalance.countDocuments({ used: { $lt: 0 } })).toBe(0);
  });
});

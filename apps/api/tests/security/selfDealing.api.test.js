/**
 * Found in a second review of Milestone 1: rules that a manager or an employee could step around
 * for their own benefit. Each test failed before its fix.
 */
const app = require('../../src/app');
const Attendance = require('../../src/models/Attendance');
const CompOffGrant = require('../../src/models/CompOffGrant');
const DailyLog = require('../../src/models/DailyLog');
const LeaveType = require('../../src/models/LeaveType');
const ManagerPermission = require('../../src/models/ManagerPermission');
const OfficeLocation = require('../../src/models/OfficeLocation');
const PasswordToken = require('../../src/models/PasswordToken');
const RegisteredDevice = require('../../src/models/RegisteredDevice');
const User = require('../../src/models/User');
const { startReplSet, stopReplSet, clearDatabase } = require('../helpers/dbMemoryReplSet');
const { createCompany, as, add } = require('../helpers/people');
const { getTodayDateString } = require('../../src/utils/dateUtils');

const DAY = '2026-12-15';
const SUNDAY = '2026-12-13';
let c;
let peer;
beforeAll(startReplSet);
afterAll(stopReplSet);
beforeEach(async () => {
  await clearDatabase();
  c = await createCompany();
  // The usual set-up: a manager is also a member of the team they lead.
  await User.updateOne({ _id: c.managerA._id }, { teamId: c.teamA._id });
  c.managerA = await User.findById(c.managerA._id);
  peer = await add('Second Manager', 'manager', { teamId: c.teamA._id });
  await ManagerPermission.create({ userId: c.managerA._id, permissions: { canEditAttendance: true } });
});

describe('A manager with "Edit attendance times"', () => {
  const saveLog = (person) =>
    as(app, c.managerA).post('/api/manager/team/daily-log').send({
      userId: String(person._id), logDate: DAY, hoursSpent: 9, checkInTime: '09:00', checkOutTime: '18:00',
      taskTitle: 'Work', projectName: 'Project', description: 'What was done that day',
    });
  const minutes = async (person) => (await Attendance.findOne({ userId: person._id, date: DAY }).lean())?.actualWorkMinutes ?? null;

  test('can still correct the hours of an employee in their team', async () => {
    expect((await saveLog(c.employeeA)).body.data.attendanceChanged).toBe(true);
    expect(await minutes(c.employeeA)).toBe(540);
  });

  test('cannot give themself hours', async () => {
    const res = await saveLog(c.managerA);
    expect(await minutes(c.managerA)).toBeNull();
    expect(res.body.data.attendanceChanged).toBe(false);
  });

  test('cannot give a fellow manager hours', async () => {
    await saveLog(peer);
    expect(await minutes(peer)).toBeNull();
  });

  test('cannot do it by editing an existing log either', async () => {
    const log = (await saveLog(c.managerA)).body.data.log;
    await as(app, c.managerA).patch(`/api/manager/team/daily-log/${log._id}`).send({ hoursSpent: 12, checkInTime: '08:00' });
    expect(await minutes(c.managerA)).toBeNull();
  });
});

describe('Comp-off days', () => {
  const grant = (by, person) => as(app, by).post('/api/leave-rules/comp-off').send({ userId: String(person._id), workedDate: SUNDAY, days: 1 });
  beforeEach(async () => {
    await LeaveType.create({ name: 'Comp-off', code: 'CO', annualQuota: 0, isPaid: true, isCompOff: true });
    for (const person of [c.managerA, c.employeeA]) {
      await Attendance.create({ userId: person._id, date: SUNDAY, checkInTime: new Date(`${SUNDAY}T10:00:00+05:30`), status: 'present' });
    }
  });

  test('a manager can give one to an employee but not to themself', async () => {
    expect((await grant(c.managerA, c.employeeA)).status).toBe(201);
    expect((await grant(c.managerA, c.managerA)).status).toBe(403);
    expect(await CompOffGrant.countDocuments({ userId: c.managerA._id })).toBe(0);
  });

  test('an admin can give one to a manager', async () => {
    expect((await grant(c.admin, c.managerA)).status).toBe(201);
  });
});

test('a check-out that does not say which phone it comes from is refused', async () => {
  const today = getTodayDateString();
  await OfficeLocation.create({ officeName: 'Head office', latitude: 17.4, longitude: 78.4, radiusMeters: 100, status: 'active' });
  await RegisteredDevice.create({ userId: c.employeeA._id, deviceFingerprint: 'phone-1', status: 'ACTIVE', isActive: true });
  await Attendance.create({ userId: c.employeeA._id, date: today, checkInTime: new Date(), status: 'present', checkInMethod: 'qr_code' });
  await DailyLog.collection.insertOne({ userId: c.employeeA._id, logDate: today, hoursSpent: 1 });
  const checkOut = (extra) => as(app, c.employeeA).post('/api/employee/attendance/check-out').send({ lat: 17.4, lng: 78.4, accuracy: 10, ...extra });

  const unnamed = await checkOut();
  expect(unnamed.status).toBe(400);
  expect(unnamed.body.message).toMatch(/Registered Mobile/);
  expect((await checkOut({ deviceFingerprint: 'phone-1' })).status).toBe(200);
});

describe('Password links that were already sent stop working', () => {
  const openLinks = () => PasswordToken.countDocuments({ userId: c.employeeA._id, usedAt: null });
  test.each([
    ['the email address changes', { email: 'new.address@x.com' }],
    ['an admin sets a new password', { password: 'Another1pass' }],
    ['the account is switched off', { isActive: false }],
  ])('when %s', async (_, change) => {
    await as(app, c.admin).post('/api/auth/forgot-password').send({ email: c.employeeA.email });
    expect(await openLinks()).toBe(1);
    expect((await as(app, c.admin).patch(`/api/admin/users/${c.employeeA._id}`).send(change)).status).toBe(200);
    expect(await openLinks()).toBe(0);
  });
});

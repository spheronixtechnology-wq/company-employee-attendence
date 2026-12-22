/**
 * Rules around a working day: requests for days that already have a record, days closed by the
 * system, the hours on the daily log, and what a person sees when something breaks on our side.
 */
const app = require('../../src/app');
const Attendance = require('../../src/models/Attendance');
const DailyLog = require('../../src/models/DailyLog');
const DeviceRequest = require('../../src/models/DeviceRequest');
const LeaveType = require('../../src/models/LeaveType');
const ManualAttendanceRequest = require('../../src/models/ManualAttendanceRequest');
const OfficeLocation = require('../../src/models/OfficeLocation');
const Overtime = require('../../src/models/Overtime');
const AttendanceMethodSetting = require('../../src/models/AttendanceMethodSetting');
const RegisteredDevice = require('../../src/models/RegisteredDevice');
const jobs = require('../../src/jobs/allJobs');
const { cleanupExpiredTemporaryAccess } = require('../../src/services/cleanup.service');
const { startReplSet, stopReplSet, clearDatabase } = require('../helpers/dbMemoryReplSet');
const { createCompany, as } = require('../helpers/people');
const { at, realTime } = require('../helpers/clock');

const DAY = '2026-12-22';
const HQ = { lat: 12.9716, lng: 77.5946, accuracy: 10 };
const ist = (date, time) => new Date(`${date}T${time}:00+05:30`);
let c;
beforeAll(startReplSet);
afterAll(stopReplSet);
beforeEach(async () => {
  await clearDatabase();
  at(`${DAY}T11:00:00+05:30`);
  c = await createCompany();
});
afterEach(() => {
  realTime();
  jest.restoreAllMocks();
});

const me = () => as(app, c.employeeA, { 'x-device-fingerprint': 'fp-a' });
const row = (date = DAY) => Attendance.findOne({ userId: c.employeeA._id, date }).lean();

describe('Asking for manual attendance', () => {
  const ask = (requestDate) => me().post('/api/employee/manual-attendance/request').send({ requestDate, reason: 'Phone was broken' });
  const decide = async (action) => {
    const request = await ManualAttendanceRequest.findOne().lean();
    const res = await as(app, c.managerA).post(`/api/manager/team/manual-attendance/${request._id}/decision`).send({ action });
    expect(res.status).toBe(200);
  };

  test('a day on leave stays a day on leave until the manager says otherwise', async () => {
    await Attendance.create({ userId: c.employeeA._id, date: '2026-12-21', status: 'leave', leaveTypeName: 'Casual Leave', leaveFraction: 1 });
    expect((await ask('2026-12-21')).status).toBe(200);
    expect(await row('2026-12-21')).toMatchObject({ status: 'leave', leaveTypeName: 'Casual Leave' });
    await decide('reject');
    expect(await row('2026-12-21')).toMatchObject({ status: 'leave', leaveTypeName: 'Casual Leave' });
  });

  test('a day marked absent waits for the decision, as before', async () => {
    await Attendance.create({ userId: c.employeeA._id, date: '2026-12-21', status: 'absent' });
    await ask('2026-12-21');
    expect((await row('2026-12-21')).status).toBe('manual_pending');
    await decide('approve');
    expect((await row('2026-12-21')).status).toBe('present');
  });

  test('a day that has not come yet is refused', async () => {
    const res = await ask('2026-12-23');
    expect(res.status).toBe(400);
    expect(await ManualAttendanceRequest.countDocuments()).toBe(0);
    expect(await row('2026-12-23')).toBeNull();
  });
});

describe('Days closed by the system', () => {
  const lateDay = () => Attendance.create({ userId: c.employeeA._id, date: DAY, checkInTime: ist(DAY, '19:00'), status: 'present' });

  test('a day that started after 6:30 PM is not closed before it started (midnight job)', async () => {
    await lateDay();
    at('2026-12-23T00:00:30+05:30');
    await jobs.runMidnightAutoCheckout();
    const r = await row();
    expect(r.checkOutTime.getTime()).toBeGreaterThanOrEqual(r.checkInTime.getTime());
  });

  test('nor when the person opens the app that evening', async () => {
    await lateDay();
    at(`${DAY}T19:30:00+05:30`);
    expect((await me().get('/api/employee/dashboard')).status).toBe(200);
    const r = await row();
    expect(r.checkOutTime.getTime()).toBeGreaterThanOrEqual(r.checkInTime.getTime());
  });

  test('characterization: the last day of the year closes at 6:30 PM of that day', async () => {
    await Attendance.create({ userId: c.employeeA._id, date: '2026-12-31', checkInTime: ist('2026-12-31', '09:30'), status: 'present' });
    at('2027-01-01T00:00:30+05:30');
    await jobs.runMidnightAutoCheckout();
    const r = await row('2026-12-31');
    expect(r.checkOutTime.toISOString()).toBe(ist('2026-12-31', '18:30').toISOString());
    expect(r.actualWorkMinutes).toBe(8 * 60); // 9 hours minus the lunch hour
  });
});

describe('Checking in and out', () => {
  beforeEach(async () => {
    await OfficeLocation.create({ officeName: 'HQ', latitude: HQ.lat, longitude: HQ.lng, radiusMeters: 100 });
    await AttendanceMethodSetting.create({ activeMethod: 'device_fingerprint', allowedMethods: [] });
    await RegisteredDevice.create({ userId: c.employeeA._id, deviceFingerprint: 'fp-a', isActive: true, status: 'ACTIVE' });
  });

  test('just after midnight in India the check-in belongs to the new day', async () => {
    at('2027-01-01T00:10:00+05:30');
    expect((await me().post('/api/employee/attendance/check-in').send(HQ)).status).toBe(200);
    expect((await Attendance.findOne().lean()).date).toBe('2027-01-01');
  });

  test('checking out ten minutes after checking in works, and the log shows half an hour', async () => {
    expect((await me().post('/api/employee/attendance/check-in').send(HQ)).status).toBe(200);
    await DailyLog.create({ userId: c.employeeA._id, teamId: c.teamA._id, logDate: DAY, hoursSpent: 1 });
    at(`${DAY}T11:10:00+05:30`);
    const res = await me().post('/api/employee/attendance/check-out').send(HQ);
    expect([res.status, res.body.message]).toEqual([200, 'Checked out successfully']);
    expect((await DailyLog.findOne().lean()).hoursSpent).toBe(0.5);
  });

  test.each([[{ lat: { $gt: 0 }, lng: 77 }], [{ lat: [12.9], lng: 77 }], [{ lat: 'north', lng: 77 }]])('a position that is not a number is refused: %j', async (place) => {
    await Attendance.create({ userId: c.employeeA._id, date: DAY, checkInTime: new Date(), status: 'present' });
    expect((await me().post('/api/employee/presence/ping').send(place)).status).toBe(400);
  });
});

describe('Requests and the records they leave', () => {
  test('a temporary device request whose time has passed is closed, and its record stays usable', async () => {
    const request = await DeviceRequest.create({ userId: c.employeeA._id, requestType: 'temporary', requestedUntil: ist('2026-12-20', '18:00') });
    await cleanupExpiredTemporaryAccess();
    const after = await DeviceRequest.findById(request._id);
    expect(after.status).toBe('expired');
    await expect(after.save()).resolves.toBeTruthy();
  });

  test('overtime for a day that does not exist is refused', async () => {
    const res = await me().post('/api/employee/overtime/request').send({ date: '2026-13-45', requestedStartTime: ist(DAY, '19:00'), requestedEndTime: ist(DAY, '21:00'), reason: 'Release' });
    expect(res.status).toBe(400);
    expect(await Overtime.countDocuments()).toBe(0);
  });

  test('starting approved overtime twice at the same moment starts one session', async () => {
    at(ist(DAY, '19:00'));
    const make = () => Overtime.create({ userId: c.employeeA._id, date: DAY, requestedStartTime: ist(DAY, '19:00'), requestedEndTime: ist(DAY, '21:00'), expectedDurationMinutes: 120, reason: 'Release', status: 'permission_approved', permissionStatus: 'approved' });
    const [a, b] = [await make(), await make()];
    const results = await Promise.all([me().post(`/api/employee/overtime/${a._id}/start`), me().post(`/api/employee/overtime/${b._id}/start`)]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses[0]).toBe(200); // one starts; the other is refused, either while the first is being saved (409) or after (400)
    expect([400, 409]).toContain(statuses[1]);
    expect(await Overtime.countDocuments({ status: 'in_progress' })).toBe(1);
  });
});

describe('When something breaks on our side', () => {
  const INTERNAL = 'connect ECONNREFUSED 10.1.2.3:27017';
  test.each([
    ['applying for leave', () => jest.spyOn(LeaveType, 'findById'), () => me().post('/api/employee/leave/apply').send({ leaveTypeId: c.teamA._id, startDate: '2027-01-04', endDate: '2027-01-04', reason: 'Trip' })],
    ['asking for manual attendance', () => jest.spyOn(ManualAttendanceRequest, 'create'), () => me().post('/api/employee/manual-attendance/request').send({ requestDate: '2026-12-21', reason: 'Phone was broken' })],
    ['updating the profile', () => jest.spyOn(require('../../src/services/auth.service'), 'buildUserPayload'), () => as(app, c.employeeA).put('/api/employee/profile').send({ phone: '123' })],
  ])('%s gives a general answer, without internal details, and a 500', async (_name, spy, send) => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    spy().mockRejectedValue(new Error(INTERNAL));
    const res = await send();
    expect(res.status).toBe(500);
    expect(res.body.message).not.toContain('10.1.2.3');
  });
});

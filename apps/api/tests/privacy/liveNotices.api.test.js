/**
 * Who hears about whom. Live notices about a person may reach that person, the managers who may
 * act on them, and admins. Colleagues and other managers get nothing.
 */
const http = require('http');
const request = require('supertest');
const app = require('../../src/app');
const socket = require('../../src/socket');
const Attendance = require('../../src/models/Attendance');
const AttendanceMethodSetting = require('../../src/models/AttendanceMethodSetting');
const LeaveType = require('../../src/models/LeaveType');
const ManagerPermission = require('../../src/models/ManagerPermission');
const Notification = require('../../src/models/Notification');
const OfficeLocation = require('../../src/models/OfficeLocation');
const RegisteredDevice = require('../../src/models/RegisteredDevice');
const { getTodayDateString } = require('../../src/utils/dateUtils');
const { startReplSet, stopReplSet, clearDatabase } = require('../helpers/dbMemoryReplSet');
const { createCompany, add, as, listen, PASSWORD } = require('../helpers/people');
const { at, realTime } = require('../helpers/clock');

const HERE = { lat: 12.9716, lng: 77.5946, accuracy: 10 };
const SECRET = 'my surgery on Friday';
let server;
let io;
let c;
let live; // the open connections, by person
let log;

beforeAll(async () => {
  await startReplSet();
  server = http.createServer(app);
  io = socket.initSocket(server);
  await new Promise((done) => server.listen(0, done));
});
afterAll(async () => {
  await new Promise((done) => io.close(done));
  await stopReplSet();
});
beforeEach(async () => {
  await clearDatabase();
  at('2026-12-21T11:00:00+05:30');
  log = jest.spyOn(console, 'log').mockImplementation(() => {});
  c = await createCompany();
  c.colleagueA = await add('Colleague A', 'employee', { teamId: c.teamA._id });
  live = {};
  for (const who of ['admin', 'managerA', 'managerB', 'employeeA', 'colleagueA']) live[who] = await listen(server.address().port, c[who]);
});
afterEach(() => {
  Object.values(live).forEach((l) => l.close());
  log.mockRestore();
  realTime();
});

const arrived = () => new Promise((done) => setTimeout(done, 150));
/** Runs something, then lists who received each kind of notice. */
const whoGot = async (event) => {
  await arrived();
  return Object.keys(live).filter((who) => live[who].events().includes(event));
};
const everythingSent = () => JSON.stringify(Object.values(live).map((l) => l.got));
const bellOf = async (who) => (await Notification.find({ userId: c[who]._id }).lean()).map((n) => n.type);
const me = () => as(app, c.employeeA, { 'x-device-fingerprint': 'fp-a' });
const checkedIn = (extra = {}) => Attendance.create({ userId: c.employeeA._id, date: getTodayDateString(), checkInTime: new Date(Date.now() - 1000), status: 'present', ...extra });

const applyForLeave = async () => {
  const type = await LeaveType.create({ name: 'Sick', code: 'SL', annualQuota: 10, isPaid: true });
  const res = await me().post('/api/employee/leave/apply').send({ leaveTypeId: type._id, startDate: getTodayDateString(), endDate: getTodayDateString(), reason: SECRET });
  expect(res.status).toBe(200);
  return res.body.data.request;
};

describe('Only the right people hear about someone', () => {
  test('a leave request reaches their own manager and admins, and the reason is not sent around', async () => {
    await applyForLeave();
    expect((await whoGot('leave:request_created')).sort()).toEqual(['admin', 'managerA']);
    expect(everythingSent()).not.toContain(SECRET);
  });

  test('a check-in and a break reach their own manager, admins and the person', async () => {
    await AttendanceMethodSetting.create({ activeMethod: 'device_fingerprint', allowedMethods: [] });
    await OfficeLocation.create({ officeName: 'HQ', latitude: HERE.lat, longitude: HERE.lng, radiusMeters: 100 });
    await RegisteredDevice.create({ userId: c.employeeA._id, deviceFingerprint: 'fp-a', isActive: true, status: 'ACTIVE' });
    expect((await me().post('/api/employee/attendance/check-in').send(HERE)).status).toBe(200);
    expect((await whoGot('attendance:update')).sort()).toEqual(['admin', 'employeeA', 'managerA']);
    expect((await me().post('/api/employee/break/start').send({})).status).toBe(200);
    expect((await whoGot('break:update')).sort()).toEqual(['admin', 'employeeA', 'managerA']);
  });

  test('a request to reopen a closed day keeps the explanation and email private', async () => {
    await checkedIn({ checkOutTime: new Date(), autoCheckedOut: true });
    expect((await me().post('/api/employee/presence/reason').send({ reason: SECRET })).status).toBe(200);
    expect((await whoGot('reactivation:requested')).sort()).toEqual(['admin', 'managerA']);
    expect(everythingSent()).not.toMatch(new RegExp(`${SECRET}|employee\\.a@x\\.com`));
  });

  test('a manual attendance request rings the bell of the team lead and admins', async () => {
    expect((await me().post('/api/employee/manual-attendance/request').send({ requestDate: getTodayDateString(), reason: SECRET })).status).toBe(200);
    expect((await whoGot('attendance:manual_request_created')).sort()).toEqual(['admin', 'managerA']);
    expect(everythingSent()).not.toContain(SECRET);
    expect(await bellOf('managerA')).toEqual(['manual_attendance_submitted']);
    expect(await bellOf('admin')).toEqual(['manual_attendance_submitted']);
    expect(await bellOf('managerB')).toEqual([]);
  });

  test('a device request, also from the sign-in page, does not reach other managers', async () => {
    expect((await me().post('/api/employee/device-requests').send({ requestType: 'register', reason: SECRET })).status).toBe(200);
    expect((await whoGot('device:request_created')).sort()).toEqual(['admin', 'managerA']);
    expect(await bellOf('managerB')).toEqual([]);
    expect(await bellOf('managerA')).toEqual(['device_request_submitted']);
    Object.values(live).forEach((l) => l.clear());
    const res = await request(app).post('/api/auth/device-access-request').send({ email: c.colleagueA.email, password: PASSWORD, reason: SECRET, requestedDeviceLabel: 'New phone' });
    expect(res.status).toBe(200);
    expect((await whoGot('device:request_created')).sort()).toEqual(['admin', 'managerA']);
    expect(everythingSent()).not.toMatch(/colleague\.a@x\.com/);
  });

  test('overtime requests ring the bell of their own manager and admins only', async () => {
    const start = new Date(Date.now() + 3600000);
    const res = await me().post('/api/employee/overtime/request').send({ date: getTodayDateString(), requestedStartTime: start, requestedEndTime: new Date(start.getTime() + 3600000), reason: SECRET });
    expect(res.status).toBe(201);
    expect((await whoGot('overtime:request_created')).sort()).toEqual(['admin', 'managerA']);
    expect(await bellOf('managerA')).toEqual(['overtime_request']);
    expect(await bellOf('admin')).toEqual(['overtime_request']);
    expect(await bellOf('managerB')).toEqual([]);
  });

  test('"See all departments" counts from the moment it is switched, without signing in again', async () => {
    await ManagerPermission.create({ userId: c.managerB._id, permissions: { canViewAllDepartments: true } });
    await checkedIn();
    await me().post('/api/employee/break/start').send({});
    expect(await whoGot('break:update')).toContain('managerB');
    live.managerB.clear();
    await ManagerPermission.updateOne({ userId: c.managerB._id }, { 'permissions.canViewAllDepartments': false });
    await me().post('/api/employee/break/end').send({});
    expect(await whoGot('break:update')).not.toContain('managerB');
  });
});

describe('Notices say the right thing', () => {
  test.each([['managerA', 'manager'], ['admin', 'admin']])('leave approved by %s is shown as approved', async (who, area) => {
    const leave = await applyForLeave();
    const url = area === 'admin' ? `/api/admin/leave/${leave._id}/decision` : `/api/manager/team/leave/${leave._id}/decision`;
    const res = await as(app, c[who]).post(url).send({ decision: 'approved' });
    expect([res.status, res.body.message]).toEqual([200, 'Leave request approved']);
    await arrived();
    const [notice] = live.employeeA.got.filter((g) => g.event === 'leave:request_resolved');
    expect(notice.data.status).toBe('approved'); // the web and phone screens read "status"
  });

  test('a long explanation is shortened instead of losing the notification', async () => {
    expect((await me().post('/api/employee/device-requests').send({ requestType: 'register', reason: 'x'.repeat(900) })).status).toBe(200);
    expect(await bellOf('managerA')).toEqual(['device_request_submitted']);
  });

  test('connecting writes no name or email to the log', async () => {
    (await listen(server.address().port, c.employeeB)).close();
    await arrived();
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/Employee B|employee\.b@x\.com/);
  });
});

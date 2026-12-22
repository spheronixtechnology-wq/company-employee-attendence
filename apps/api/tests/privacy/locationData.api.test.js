/**
 * Location data: collect it only as often as needed, compare it with the right office, keep no
 * trail of positions, and never write a person's position or name to the server log.
 */
const LIMITS = { GLOBAL_RATE_LIMIT_MAX: '6', PRESENCE_PING_MAX: '12' };
Object.assign(process.env, LIMITS); // limits are read when the app loads
const app = require('../../src/app');
const Attendance = require('../../src/models/Attendance');
const AttendanceMethodSetting = require('../../src/models/AttendanceMethodSetting');
const AuditLog = require('../../src/models/AuditLog');
const DailyLog = require('../../src/models/DailyLog');
const GeofenceSession = require('../../src/models/GeofenceSession');
const OfficeLocation = require('../../src/models/OfficeLocation');
const RegisteredDevice = require('../../src/models/RegisteredDevice');
const jobs = require('../../src/jobs/allJobs');
const { startReplSet, stopReplSet, clearDatabase } = require('../helpers/dbMemoryReplSet');
const { createCompany, as } = require('../helpers/people');
const { at, realTime } = require('../helpers/clock');

const DAY = '2026-12-21';
const HQ = { lat: 12.9716, lng: 77.5946, accuracy: 10 };
const BRANCH = { lat: 13.0827, lng: 80.2707, accuracy: 10 };
const STREET = { lat: 13.0927, lng: 80.2807, accuracy: 10 }; // about 1.5 km from the branch
let c;
beforeAll(startReplSet);
afterAll(async () => {
  for (const name of Object.keys(LIMITS)) delete process.env[name];
  await stopReplSet();
});
beforeEach(async () => {
  await clearDatabase();
  at(`${DAY}T11:00:00+05:30`);
  c = await createCompany();
  const office = (officeName, p) => OfficeLocation.create({ officeName, latitude: p.lat, longitude: p.lng, radiusMeters: 100 });
  await office('HQ', HQ);
  await office('Branch', BRANCH);
  await AttendanceMethodSetting.create({ activeMethod: 'device_fingerprint', allowedMethods: [], heartbeatMonitoringEnabled: true, heartbeatMonitoringStartedAt: new Date(`${DAY}T09:00:00+05:30`) });
  await RegisteredDevice.create({ userId: c.employeeA._id, deviceFingerprint: 'fp-a', isActive: true, status: 'ACTIVE' });
});
afterEach(realTime);

const me = () => as(app, c.employeeA, { 'x-device-fingerprint': 'fp-a' });
const checkIn = (place) => me().post('/api/employee/attendance/check-in').send(place);
const ping = (place) => me().post('/api/employee/presence/ping').send(place);
const today = () => Attendance.findOne({ userId: c.employeeA._id }).lean();

describe('More than one office', () => {
  test('someone working at the second office is not reported as outside', async () => {
    expect((await checkIn(BRANCH)).status).toBe(200);
    const res = await ping(BRANCH);
    expect(res.body.data).toMatchObject({ geofenceStatus: 'INSIDE', currentAlertLevel: 0, isOutOfBounds: false, distance: 0 });
    expect(await GeofenceSession.countDocuments()).toBe(0);
  });

  test('the phone is told to watch the office where the person checked in', async () => {
    const watched = async () => (await me().get('/api/employee/dashboard')).body.data.officeLocation.officeName;
    expect(await watched()).toBe('HQ'); // nothing to compare with yet
    await checkIn(BRANCH);
    expect(await watched()).toBe('Branch');
  });

  test('outside means outside every office, measured from the nearest one', async () => {
    await checkIn(BRANCH);
    const res = await ping(STREET);
    expect(res.body.data).toMatchObject({ geofenceStatus: 'OUTSIDE', currentAlertLevel: 1 });
    expect(res.body.data.distance).toBeGreaterThan(1000);
    expect(res.body.data.distance).toBeLessThan(2500);
    const restored = await me().get('/api/employee/attendance/geofence/session');
    expect(restored.body.data).toMatchObject({ hasActiveSession: true, officeName: 'Branch', radius: 100 });
  });
});

describe('No trail of positions', () => {
  test('leaving the office records the distance, not the position', async () => {
    await checkIn(BRANCH);
    await ping(STREET);
    await ping({ ...STREET, lat: 13.0937 });
    const [session] = await GeofenceSession.collection.find().toArray();
    expect(session.latestLocation.distance).toBeGreaterThan(1000);
    expect(JSON.stringify(session)).not.toMatch(/13\.09[23]7|80\.2807/);
  });

  test('a day of pings, check-in and check-out leaves no position, name or email in the log', async () => {
    const lines = [];
    const spies = ['log', 'info', 'warn', 'error'].map((m) => jest.spyOn(console, m).mockImplementation((...a) => lines.push(a)));
    try {
      await as(app, c.employeeA).post('/api/auth/login').send({ email: c.employeeA.email, password: 'Password@123', role: 'employee', isMobile: true, deviceFingerprint: 'fp-a' });
      await checkIn(BRANCH);
      await ping(STREET);
      at(`${DAY}T11:02:00+05:30`);
      await ping(STREET); // second alert
      await DailyLog.create({ userId: c.employeeA._id, teamId: c.teamA._id, logDate: DAY, hoursSpent: 8 });
      expect((await me().post('/api/employee/attendance/check-out').send(BRANCH)).status).toBe(200);
      await Attendance.updateOne({}, { checkOutTime: null });
      at(`${DAY}T12:30:00+05:30`);
      await jobs.runPresenceMonitoring(); // closes the day because the phone went quiet
      await Attendance.updateOne({}, { checkOutTime: null });
      at('2026-12-22T00:00:30+05:30');
      await jobs.runMidnightAutoCheckout();
    } finally {
      spies.forEach((s) => s.mockRestore());
    }
    expect(JSON.stringify(lines)).not.toMatch(/13\.0[89]|80\.2[78]|Employee A|employee\.a@x\.com|\d+m \/ \d+m/);
    expect((await today()).autoCheckoutReason).toBe('MIDNIGHT_AUTO_CHECKOUT');
  });
});

test('a day closed because the phone went quiet is written to the audit history', async () => {
  await checkIn(HQ);
  at(`${DAY}T11:30:00+05:30`);
  await jobs.runPresenceMonitoring();
  expect((await today()).autoCheckoutReason).toBe('HEARTBEAT_TIMEOUT');
  expect(await AuditLog.findOne({ action: 'AUTO_CHECKOUT_HEARTBEAT_TIMEOUT' }).lean()).toMatchObject({ performedByRole: 'system', targetUserId: c.employeeA._id });
});

describe('Pings and the request limit', () => {
  beforeEach(() => {
    process.env.RATE_LIMIT_IN_TESTS = 'true';
  });
  afterEach(() => {
    delete process.env.RATE_LIMIT_IN_TESTS;
  });

  test('pings do not use up the requests a person needs for the rest of the app', async () => {
    await Attendance.create({ userId: c.employeeA._id, date: DAY, checkInTime: new Date(), status: 'present' });
    const statuses = [];
    for (let i = 0; i < 10; i += 1) statuses.push((await ping(HQ)).status);
    expect(new Set(statuses)).toEqual(new Set([200]));
    expect((await me().get('/api/employee/device-status')).status).toBe(200);
  });

  test('pings have a limit of their own, and other requests keep the general one', async () => {
    const someone = as(app, c.employeeB);
    const last = async (send, times) => {
      let res;
      for (let i = 0; i < times; i += 1) res = await send();
      return res.status;
    };
    expect(await last(() => someone.post('/api/employee/presence/ping').send(HQ), 13)).toBe(429);
    expect(await last(() => someone.get('/api/employee/device-status'), 7)).toBe(429);
  });
});

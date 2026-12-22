/**
 * Automatic check-out when someone leaves the office. The phone or website reports it, and the
 * server checks the report before it closes the day.
 */
const app = require('../../src/app');
const Attendance = require('../../src/models/Attendance');
const AuditLog = require('../../src/models/AuditLog');
const DailyLog = require('../../src/models/DailyLog');
const GeofenceSession = require('../../src/models/GeofenceSession');
const Notification = require('../../src/models/Notification');
const OfficeLocation = require('../../src/models/OfficeLocation');
const { startReplSet, stopReplSet, clearDatabase } = require('../helpers/dbMemoryReplSet');
const { createCompany, as } = require('../helpers/people');
const { at, realTime } = require('../helpers/clock');

const DAY = '2026-12-21';
const HQ = { lat: 12.9716, lng: 77.5946 };
const BRANCH = { lat: 13.0827, lng: 80.2707 };
const STREET = { lat: 12.9816, lng: 77.5946 }; // about 1.1 km from HQ
let c;
beforeAll(startReplSet);
afterAll(stopReplSet);
beforeEach(async () => {
  await clearDatabase();
  at(`${DAY}T16:00:00+05:30`);
  c = await createCompany();
  for (const [officeName, p] of [['HQ', HQ], ['Branch', BRANCH]]) await OfficeLocation.create({ officeName, latitude: p.lat, longitude: p.lng, radiusMeters: 100 });
  await Attendance.create({ userId: c.employeeA._id, date: DAY, checkInTime: new Date(`${DAY}T09:30:00+05:30`), status: 'present' });
});
afterEach(realTime);

const report = (body) => as(app, c.employeeA).post('/api/employee/attendance/geofence/auto-checkout').send(body);
const day = () => Attendance.findOne({ userId: c.employeeA._id }).lean();
const now = () => new Date().toISOString();

const refused = async (body, reason) => {
  const res = await report(body);
  expect(res.status).toBe(200); // an answer, not a fault: phones repeat a failed request for ever
  expect(res.body.data).toMatchObject({ autoCheckedOut: false, reason });
  expect((await day()).checkOutTime).toBeFalsy();
};

test('someone who left is checked out, and the day records why', async () => {
  const res = await report({ ...STREET, distance: 1112, timestamp: now() });
  expect(res.body.data.autoCheckedOut).toBe(true);
  expect(await day()).toMatchObject({ autoCheckedOut: true, autoCheckoutReason: 'STRICT_GEOFENCE_EXIT', checkOutTime: new Date(`${DAY}T16:00:00+05:30`) });
  const audit = await AuditLog.findOne({ action: 'AUTO_CHECKOUT_LEFT_OFFICE' }).lean();
  expect(audit.metadata).toMatchObject({ dailyLogMissing: true });
  expect(audit.metadata.distanceMeters).toBeGreaterThan(1000);
  expect(JSON.stringify(audit)).not.toMatch(/12\.98|77\.59/); // the distance, not the position
});

test('a report from inside the office changes nothing, whatever distance the phone claims', () => refused({ ...HQ, distance: 5000, timestamp: now() }, 'at_an_office'));
test('walking into the other office is not leaving', () => refused({ ...BRANCH, distance: 290000, timestamp: now() }, 'at_an_office'));
test('a report without a position or a warning is not enough', () => refused({}, 'no_position'));
test('a position that is not a number is not enough', async () => {
  expect((await report({ lat: 'north', lng: 'east' })).status).toBe(400);
  expect((await day()).checkOutTime).toBeFalsy();
});
test('a report that was stuck on the phone since before check-in is ignored', () => refused({ ...STREET, timestamp: `${DAY}T03:00:00.000Z` }, 'too_old'));
test('a report from before the day was opened again is ignored', async () => {
  await Attendance.updateOne({}, { reactivatedAt: new Date(`${DAY}T15:30:00+05:30`) });
  await refused({ ...STREET, timestamp: `${DAY}T09:45:00.000Z` }, 'too_old');
});
test('going out during a break is allowed', async () => {
  await Attendance.updateOne({}, { breaks: [{ type: 'meal', startedAt: new Date(`${DAY}T15:50:00+05:30`) }] });
  await refused({ ...STREET, timestamp: now() }, 'on_a_break');
});

describe('The website, which counts down before it reports', () => {
  const warned = (state = {}, person = c.employeeA) =>
    day().then((d) =>
      GeofenceSession.create({
        employeeId: person._id, attendanceId: d._id, sessionId: 'S1', configuredLocation: { latitude: 1, longitude: 1, radiusMeters: 100 }, latestLocation: { distance: 700 },
        alertState: { currentLevel: 5, gracePeriodEndsAt: new Date(`${DAY}T15:59:00+05:30`) }, ...state,
      })
    );

  test('checks out when the countdown is over', async () => {
    await warned();
    expect((await report({ sessionId: 'S1' })).body.data.autoCheckedOut).toBe(true);
    expect(await GeofenceSession.findOne().lean()).toMatchObject({ status: 'AUTO_CHECKED_OUT' });
  });
  test('not before the countdown is over', async () => {
    await warned({ alertState: { currentLevel: 5, gracePeriodEndsAt: new Date(`${DAY}T16:01:00+05:30`) } });
    await refused({ sessionId: 'S1' }, 'grace_not_expired');
  });
  test('not when the person is on the way back in', async () => {
    await warned({ insideConfirmationCount: 1 });
    await refused({ sessionId: 'S1' }, 'returning');
  });
  test('not with the warning of someone else', async () => {
    await warned({}, c.employeeB);
    await refused({ sessionId: 'S1' }, 'session_not_found');
  });
});

describe('The daily log', () => {
  test('is asked for when it is missing, and the managers know', async () => {
    await report({ ...STREET, timestamp: now() });
    expect(await Notification.findOne({ userId: c.employeeA._id }).lean()).toMatchObject({ type: 'daily_log_reminder' });
    expect((await Notification.findOne({ userId: c.managerA._id }).lean()).message).toMatch(/daily log is missing/);
    expect(await Notification.countDocuments({ userId: c.managerB._id })).toBe(0);
  });
  test('nobody is reminded when it is there', async () => {
    await DailyLog.create({ userId: c.employeeA._id, teamId: c.teamA._id, logDate: DAY, hoursSpent: 6 });
    await report({ ...STREET, timestamp: now() });
    expect(await Notification.countDocuments({ type: 'daily_log_reminder' })).toBe(0);
    expect((await Notification.findOne({ userId: c.managerA._id }).lean()).message).not.toMatch(/missing/);
  });
});

test('a repeated report is answered calmly and changes nothing', async () => {
  await report({ ...STREET, timestamp: now() });
  const first = await day();
  at(`${DAY}T16:05:00+05:30`);
  expect((await report({ ...STREET, timestamp: now() })).body.data).toMatchObject({ autoCheckedOut: true, alreadyClosed: true });
  expect((await day()).checkOutTime).toEqual(first.checkOutTime);
  expect(await Notification.countDocuments({ userId: c.managerA._id })).toBe(1);
});

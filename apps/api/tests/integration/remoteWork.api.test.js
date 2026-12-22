/** Working from home or on duty: asking, deciding, checking in without the office, and who may see it. */
const app = require('../../src/app');
const Attendance = require('../../src/models/Attendance');
const DailyLog = require('../../src/models/DailyLog');
const GeofenceSession = require('../../src/models/GeofenceSession');
const Notification = require('../../src/models/Notification');
const OfficeLocation = require('../../src/models/OfficeLocation');
const RemoteWorkRequest = require('../../src/models/RemoteWorkRequest');
const { startReplSet, stopReplSet, clearDatabase } = require('../helpers/dbMemoryReplSet');
const { createCompany, as } = require('../helpers/people');
const { at, realTime } = require('../helpers/clock');

let c;
beforeAll(startReplSet);
afterAll(stopReplSet);
beforeEach(async () => {
  await clearDatabase();
  at('2026-12-22T09:20:00+05:30'); // a Tuesday
  c = await createCompany();
  await OfficeLocation.create({ officeName: 'HQ', latitude: 13, longitude: 80, radiusMeters: 100, status: 'active' });
});
afterEach(realTime);

const me = () => as(app, c.employeeA);
const boss = () => as(app, c.managerA);
const ask = (extra = {}, who = me()) => who.post('/api/remote-work').send({ kind: 'home', startDate: '2026-12-22', endDate: '2026-12-22', reason: 'Plumber at home', ...extra });
const approve = (id, who = boss()) => who.post(`/api/remote-work/${id}/decision`).send({ action: 'approve' });
const approvedToday = async () => {
  const { request } = (await ask()).body.data;
  expect((await approve(request._id)).status).toBe(200);
  return request;
};

describe('Asking and deciding', () => {
  test('the manager is told, finds it in Approvals, and the person hears the answer', async () => {
    const id = (await ask()).body.data.request._id;
    expect(await Notification.countDocuments({ userId: c.managerA._id, type: 'remote_work' })).toBe(1);
    const list = (await boss().get('/api/approvals')).body.data;
    expect(list.items).toMatchObject([{ kind: 'remote', title: 'Work from home', from: '2026-12-22', canDecide: true }]);
    await approve(id);
    expect((await boss().get('/api/approvals')).body.data.total).toBe(0);
    expect(await Notification.countDocuments({ userId: c.employeeA._id, type: 'remote_work' })).toBe(1);
    expect((await approve(id)).body.message).toBe('Someone has already decided this request.');
  });

  test.each([
    ['a day that is over', { startDate: '2026-12-21', endDate: '2026-12-21' }],
    ['the end before the start', { startDate: '2026-12-24', endDate: '2026-12-23' }],
    ['only a weekend', { startDate: '2026-12-26', endDate: '2026-12-27' }],
    ['on duty without a place', { kind: 'duty' }],
    ['no reason', { reason: ' ' }],
  ])('refused: %s', async (_n, extra) => {
    expect((await ask(extra)).status).toBe(400);
    expect(await RemoteWorkRequest.countDocuments()).toBe(0);
  });

  test('two requests for the same day are refused', async () => {
    await ask();
    expect((await ask({ kind: 'duty', place: 'Client office' })).status).toBe(400);
  });

  test('another team, the person and a manager without the permission cannot decide', async () => {
    const id = (await ask()).body.data.request._id;
    expect((await approve(id, as(app, c.managerB))).status).toBe(403);
    expect((await approve(id, me())).status).toBe(403);
    const own = (await ask({}, boss())).body.data.request._id;
    expect((await approve(own)).status).toBe(403);
    expect((await approve(own, as(app, c.admin))).status).toBe(200);
    expect((await RemoteWorkRequest.findById(id)).status).toBe('pending');
  });

  test('it can be taken back until the day has started', async () => {
    const today = await approvedToday();
    expect((await me().post(`/api/remote-work/${today._id}/cancel`)).status).toBe(409);
    const later = (await ask({ startDate: '2026-12-28', endDate: '2026-12-28' })).body.data.request._id;
    await approve(later);
    expect((await as(app, c.employeeB).post(`/api/remote-work/${later}/cancel`)).status).toBe(404);
    expect((await me().post(`/api/remote-work/${later}/cancel`)).status).toBe(200);
  });
});

describe('The day itself', () => {
  const checkIn = (who = me()) => who.post('/api/remote-work/check-in').send({});

  test('without approval there is no check-in from home', async () => {
    expect((await checkIn()).status).toBe(403);
    await ask(); // asked, not approved
    expect((await checkIn()).status).toBe(403);
    expect(await Attendance.countDocuments()).toBe(0);
  });

  test('an approval is for its own days and its own person', async () => {
    const id = (await ask({ startDate: '2026-12-23', endDate: '2026-12-23' })).body.data.request._id;
    await approve(id);
    expect((await checkIn()).status).toBe(403);
    at('2026-12-23T09:20:00+05:30');
    expect((await checkIn(as(app, c.employeeB))).status).toBe(403);
    expect((await checkIn()).status).toBe(200);
  });

  test('check-in needs no location and saves none; check-out still needs the daily log', async () => {
    await approvedToday();
    expect((await checkIn()).status).toBe(200);
    expect((await checkIn()).status).toBe(400);
    at('2026-12-22T17:20:00+05:30');
    const early = await me().post('/api/employee/attendance/check-out').send({});
    expect(early.status).toBe(400);
    expect(early.body.message).toMatch(/Log sheet is mandatory/);
    await DailyLog.create({ userId: c.employeeA._id, teamId: c.teamA._id, logDate: '2026-12-22', taskTitle: 'Report', description: 'Wrote the report', hoursSpent: 8 });
    expect((await me().post('/api/employee/attendance/check-out').send({ lat: 12, lng: 77 })).status).toBe(200);
    const day = await Attendance.findOne({ userId: c.employeeA._id }).lean();
    expect(day).toMatchObject({ status: 'present', checkInMethod: 'remote', remoteKind: 'home' });
    expect(day.checkInLocation?.lat ?? null).toBeNull();
    expect(day.checkOutLocation?.lat ?? null).toBeNull();
  });

  test('being far from the office does not close the day', async () => {
    await approvedToday();
    await checkIn();
    const ping = await me().post('/api/employee/presence/ping').send({ lat: 12, lng: 77, accuracy: 5 });
    expect(ping.body.data).toMatchObject({ geofenceStatus: 'REMOTE', currentAlertLevel: 0 });
    expect(await GeofenceSession.countDocuments()).toBe(0); // the position was not used
    const left = await me().post('/api/employee/attendance/geofence/auto-checkout').send({ lat: 12, lng: 77, accuracy: 5, reason: 'left' });
    expect(left.body.data?.autoCheckedOut ?? false).toBe(false);
    expect((await Attendance.findOne({ userId: c.employeeA._id })).checkOutTime).toBeFalsy();
  });

  test('the office check-in is as strict as before, also on such a day', async () => {
    await approvedToday();
    const res = await me().post('/api/employee/attendance/check-in').send({ method: 'remote', lat: 12, lng: 77 });
    expect(res.status).toBe(403);
    expect(await Attendance.countDocuments()).toBe(0);
  });

  test('the team calendar shows it, and own data includes it', async () => {
    await approvedToday();
    const people = (await boss().get('/api/calendar/team?month=2026-12')).body.data.people;
    expect(people.find((p) => p.name === 'Employee A').remote).toEqual([{ from: '2026-12-22', to: '2026-12-22', status: 'approved', type: 'Work from home' }]);
    const file = await me().get('/api/privacy/my-data');
    expect(file.status).toBe(200);
    expect(JSON.stringify(file.body)).toContain('Plumber at home');
  });
});

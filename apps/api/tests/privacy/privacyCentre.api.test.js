/** The privacy notice, people's own data, their requests to HR, and removing old positions. */
const app = require('../../src/app');
const Attendance = require('../../src/models/Attendance');
const AuditLog = require('../../src/models/AuditLog');
const PrivacyAcknowledgement = require('../../src/models/PrivacyAcknowledgement');
const RegisteredDevice = require('../../src/models/RegisteredDevice');
const { NOTICE_VERSION } = require('../../src/config/privacyNotice');
const { applyRetention } = require('../../src/services/privacy.service');
const { startReplSet, stopReplSet, clearDatabase } = require('../helpers/dbMemoryReplSet');
const { createCompany, as } = require('../helpers/people');
const { at, realTime } = require('../helpers/clock');

let c;
beforeAll(startReplSet);
afterAll(stopReplSet);
beforeEach(async () => {
  await clearDatabase();
  c = await createCompany();
});
afterEach(realTime);

const day = (person, date) =>
  Attendance.create({
    userId: person._id, date, checkInTime: new Date(`${date}T09:30:00+05:30`), checkOutTime: new Date(`${date}T18:00:00+05:30`), actualWorkMinutes: 480, status: 'present',
    checkInIp: '103.5.135.7', checkOutIp: '103.5.135.7', checkInLocation: { lat: 17.4, lng: 78.4, accuracy: 9 }, checkOutLocation: { lat: 17.4, lng: 78.4, accuracy: 9 },
  });
const settings = (body, who = c.admin) => as(app, who).put('/api/privacy/admin/settings').send({ contact: '', ...body });

describe('The notice', () => {
  test('is unread until the person confirms it, and confirming twice keeps the first time', async () => {
    const me = as(app, c.employeeA);
    expect((await me.get('/api/privacy/notice')).body.data.readAt).toBeNull();
    await Promise.all([1, 2].map(() => me.post('/api/privacy/acknowledge').send({ version: NOTICE_VERSION })));
    const { readAt } = (await me.get('/api/privacy/notice')).body.data;
    expect(readAt).not.toBeNull();
    await me.post('/api/privacy/acknowledge').send({ version: NOTICE_VERSION });
    expect((await me.get('/api/privacy/notice')).body.data.readAt).toBe(readAt);
    expect(await PrivacyAcknowledgement.countDocuments()).toBe(1);
  });

  test('confirming a version that is not the current one does not count', async () => {
    expect((await as(app, c.employeeA).post('/api/privacy/acknowledge').send({ version: NOTICE_VERSION - 1 })).status).toBe(400);
    expect(await PrivacyAcknowledgement.countDocuments()).toBe(0);
  });

  test('says how long positions are kept, as HR has set it', async () => {
    const text = async () => JSON.stringify((await as(app, c.employeeA).get('/api/privacy/notice')).body.data.notice);
    expect(await text()).toMatch(/No automatic removal is set yet/);
    await settings({ locationRetentionDays: 90 });
    expect(await text()).toMatch(/after 90 days/);
  });
});

describe('My data', () => {
  test('holds the person\'s own records only, without sign-in secrets, and is written to the audit history', async () => {
    await day(c.employeeA, '2026-12-01');
    await day(c.employeeB, '2026-12-02');
    await RegisteredDevice.create({ userId: c.employeeA._id, deviceFingerprint: 'phone-secret', deviceLabel: 'Pixel' });
    const res = await as(app, c.employeeA).get('/api/privacy/my-data').buffer(true).parse((r, done) => { let s = ''; r.on('data', (d) => (s += d)); r.on('end', () => done(null, s)); });
    const data = JSON.parse(res.body);
    expect(data.profile.email).toBe(c.employeeA.email);
    expect(data.attendance.map((a) => a.date)).toEqual(['2026-12-01']);
    expect(data.devices[0].deviceLabel).toBe('Pixel');
    expect(res.body).not.toMatch(/passwordHash|mfaSecret|mfaRecoveryCodes|phone-secret|tokenVersion|expoPushTokens/);
    expect(await AuditLog.countDocuments({ action: 'OWN_DATA_DOWNLOADED', targetUserId: c.employeeA._id })).toBe(1);
  });

  test('needs a sign-in', async () => {
    expect((await require('supertest')(app).get('/api/privacy/my-data')).status).toBe(401);
  });
});

describe('Requests to HR', () => {
  const ask = (who, body = { kind: 'correction', message: 'My joining date is wrong' }) => as(app, who).post('/api/privacy/requests').send(body);

  test('HR answers once, and the person sees the answer', async () => {
    const { _id } = (await ask(c.employeeA)).body.data.request;
    const answer = () => as(app, c.admin).patch(`/api/privacy/admin/requests/${_id}`).send({ status: 'done', answer: 'Corrected to 1 June.' });
    expect((await answer()).status).toBe(200);
    expect((await answer()).status).toBe(400);
    const mine = (await as(app, c.employeeA).get('/api/privacy/requests')).body.data.requests;
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ status: 'done', answer: 'Corrected to 1 June.' });
  });

  test('two admins answering at the same moment give one answer', async () => {
    const { _id } = (await ask(c.employeeA)).body.data.request;
    const answer = (text) => as(app, c.admin).patch(`/api/privacy/admin/requests/${_id}`).send({ status: 'done', answer: text });
    expect((await Promise.all([answer('One'), answer('Two')])).map((r) => r.status).sort()).toEqual([200, 400]);
  });

  test('others do not see them, and managers and employees cannot answer or change settings', async () => {
    const { _id } = (await ask(c.employeeA)).body.data.request;
    expect((await as(app, c.employeeB).get('/api/privacy/requests')).body.data.requests).toEqual([]);
    for (const who of [c.managerA, c.employeeA]) {
      expect((await as(app, who).get('/api/privacy/admin')).status).toBe(403);
      expect((await as(app, who).patch(`/api/privacy/admin/requests/${_id}`).send({ status: 'done', answer: 'x' })).status).toBe(403);
      expect((await settings({ locationRetentionDays: 30 }, who)).status).toBe(403);
    }
  });

  test('a deletion request deletes nothing by itself', async () => {
    await day(c.employeeA, '2026-12-01');
    const { _id } = (await ask(c.employeeA, { kind: 'deletion', message: 'Please remove my data' })).body.data.request;
    await as(app, c.admin).patch(`/api/privacy/admin/requests/${_id}`).send({ status: 'done', answer: 'Done' });
    expect(await Attendance.countDocuments({ userId: c.employeeA._id })).toBe(1);
  });

  test.each([[{ kind: 'other', message: 'x' }], [{ kind: 'question', message: '  ' }], [{ kind: 'question', message: 'x'.repeat(1001) }]])('a request that makes no sense is refused (%#)', async (body) => {
    expect((await ask(c.employeeA, body)).status).toBe(400);
  });
});

describe('Removing old positions', () => {
  beforeEach(() => at('2026-12-22T10:00:00+05:30'));

  test('does nothing until HR sets a period', async () => {
    await day(c.employeeA, '2024-01-01');
    expect(await applyRetention()).toEqual({ records: 0 });
    expect((await Attendance.findOne().lean()).checkInLocation.lat).toBe(17.4);
  });

  test('removes positions and addresses from old records only, and leaves hours, pay and the sync date alone', async () => {
    await day(c.employeeA, '2026-09-01');
    await day(c.employeeA, '2026-12-01');
    const before = await Attendance.findOne({ date: '2026-09-01' }).lean();
    await settings({ locationRetentionDays: 90 });
    expect((await as(app, c.admin).get('/api/privacy/admin/retention-preview?days=90')).body.data.records).toBe(1);
    at('2026-12-22T11:00:00+05:30');
    expect(await applyRetention()).toEqual({ records: 1 });

    const old = await Attendance.findOne({ date: '2026-09-01' }).lean();
    expect(old.checkInLocation?.lat).toBeUndefined();
    expect([old.checkInIp, old.checkOutIp]).toEqual([null, null]);
    expect(old).toMatchObject({ actualWorkMinutes: 480, status: 'present', checkInTime: before.checkInTime, checkOutTime: before.checkOutTime, updatedAt: before.updatedAt });
    expect((await Attendance.findOne({ date: '2026-12-01' }).lean()).checkInLocation.lat).toBe(17.4);
    expect(await applyRetention()).toEqual({ records: 0 }); // nothing left to do the next night
    expect(await AuditLog.countDocuments({ action: 'LOCATION_DATA_EXPIRED' })).toBe(1);
  });

  test.each([29, 0, 45.5, '90'])('a period of %p is refused', async (locationRetentionDays) => {
    expect((await settings({ locationRetentionDays })).status).toBe(400);
  });
});

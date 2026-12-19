const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../../src/app');
const User = require('../../src/models/User');
const Setting = require('../../src/models/Setting');
const AuditLog = require('../../src/models/AuditLog');
const settingsService = require('../../src/services/opsSettings.service');
const { startReplSet, stopReplSet, clearDatabase } = require('../helpers/dbMemoryReplSet');

// NOTE: written to match tests/integration/stepUpAuth.api.test.js. Needs mongodb-memory-server,
// so run it on a machine that can download mongod: `npm test -- opsSettings.api`.
describe('Ops settings admin API', () => {
  let adminCookie;
  let employeeCookie;

  const cookieFor = (user) => {
    const token = jwt.sign({ id: user._id, tokenVersion: user.tokenVersion || 0 }, process.env.JWT_SECRET, { expiresIn: '1h' });
    return [`token_admin=${token}`];
  };

  beforeAll(async () => {
    await startReplSet();
  });
  afterAll(async () => {
    await stopReplSet();
  });
  beforeEach(async () => {
    await clearDatabase();
    settingsService.configure();
    const admin = await User.create({ name: 'A', email: 'a@x.com', passwordHash: 'Password@123', role: 'admin', tokenVersion: 0 });
    const emp = await User.create({ name: 'E', email: 'e@x.com', passwordHash: 'Password@123', role: 'employee', tokenVersion: 0 });
    adminCookie = cookieFor(admin);
    employeeCookie = cookieFor(emp);
  });

  const asAdmin = (req) => req.set('Cookie', adminCookie).set('x-portal-role', 'admin');

  test('employees cannot read or change settings', async () => {
    const res = await request(app).get('/api/admin/ops/settings').set('Cookie', employeeCookie).set('x-portal-role', 'admin');
    expect([401, 403]).toContain(res.status);
    const patch = await request(app).patch('/api/admin/ops/settings').set('Cookie', employeeCookie).set('x-portal-role', 'admin').send({ changes: { 'plan.minTasks': 2 } });
    expect([401, 403]).toContain(patch.status);
  });

  test('admin lists settings with defaults', async () => {
    const res = await asAdmin(request(app).get('/api/admin/ops/settings?group=plan'));
    expect(res.status).toBe(200);
    const keys = res.body.data.settings.map((s) => s.key);
    expect(keys).toContain('plan.minTasks');
    expect(keys).not.toContain('schedule.planDeadline');
  });

  test('admin changes a setting; it is saved, versioned and audited', async () => {
    const res = await asAdmin(request(app).patch('/api/admin/ops/settings')).send({ changes: { 'plan.minTasks': 2 }, reason: 'smaller plans' });
    expect(res.status).toBe(200);
    expect(res.body.data.changed).toEqual(['plan.minTasks']);
    const row = await Setting.findOne({ key: 'plan.minTasks' }).lean();
    expect(row).toMatchObject({ value: 2, version: 1 });
    const log = await AuditLog.findOne({ action: 'OPS_SETTINGS_CHANGED' }).lean();
    expect(log.reason).toBe('smaller plans');
  });

  test('invalid value is rejected with 400 and nothing is saved', async () => {
    const res = await asAdmin(request(app).patch('/api/admin/ops/settings')).send({ changes: { 'schedule.planDeadline': '99:99' } });
    expect(res.status).toBe(400);
    expect(await Setting.countDocuments({})).toBe(0);
  });

  test('unknown key gives 404, empty body gives 400', async () => {
    expect((await asAdmin(request(app).patch('/api/admin/ops/settings')).send({ changes: { nope: 1 } })).status).toBe(404);
    expect((await asAdmin(request(app).patch('/api/admin/ops/settings')).send({})).status).toBe(400);
  });

  test('reset puts the default back', async () => {
    await asAdmin(request(app).patch('/api/admin/ops/settings')).send({ changes: { 'plan.minTasks': 2 } });
    const res = await asAdmin(request(app).post('/api/admin/ops/settings/plan.minTasks/reset')).send({});
    expect(res.status).toBe(200);
    expect(await settingsService.get('plan.minTasks')).toBe(3);
  });

  test('admin can set the new employee fields; existing fields are untouched', async () => {
    const emp = await User.findOne({ email: 'e@x.com' });
    const res = await asAdmin(request(app).patch(`/api/admin/users/${emp._id}`)).send({ jiraAccountId: ' 5b10 ', githubUsername: 'vishwa-dev', callsAgentId: '' });
    expect(res.status).toBe(200);
    const after = await User.findById(emp._id).lean();
    expect(after).toMatchObject({ jiraAccountId: '5b10', githubUsername: 'vishwa-dev', callsAgentId: null, name: 'E', role: 'employee' });
  });
});

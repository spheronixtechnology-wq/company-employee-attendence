const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../../src/app');
const User = require('../../src/models/User');
const Team = require('../../src/models/Team');
const settingsService = require('../../src/services/opsSettings.service');
const registry = require('../../src/integrations/registry');
const { clearCallsTodayCache } = require('../../src/services/ops/opsCallsToday.service');
const { nowIn } = require('../../src/services/ops/opsTime');
const { startReplSet, stopReplSet, clearDatabase } = require('../helpers/dbMemoryReplSet');

jest.setTimeout(60000);
const bearer = (u) => `Bearer ${jwt.sign({ id: u._id, tokenVersion: 0 }, process.env.JWT_SECRET)}`;

describe('My Day by team: ticket board for technical, targets for marketing', () => {
  let admin;
  let dev;
  let caller;
  let noId;
  const today = () => nowIn('Asia/Kolkata', new Date()).day;
  const get = (u, path) => request(app).get(`/api/ops${path}`).set('Authorization', bearer(u));
  const put = (u, path, body) => request(app).put(`/api/ops${path}`).set('Authorization', bearer(u)).send(body);
  const post = (u, path, body) => request(app).post(`/api/ops${path}`).set('Authorization', bearer(u)).send(body);
  const targetsPlan = { tasks: [{ title: "Today's targets", type: 'calls', source: 'manual', target: { calls: 55, followUps: 10, demoBookings: 3 } }] };

  beforeAll(async () => {
    await startReplSet();
  });
  beforeEach(async () => {
    await clearDatabase();
    settingsService.configure();
    registry.configure({ fallback: false });
    clearCallsTodayCache();
    admin = await User.create({ name: 'Admin', email: 'admin@x.com', passwordHash: 'Password@123', role: 'admin' });
    const tech = await Team.create({ name: 'Technical' });
    const mk = await Team.create({ name: 'Marketing' });
    dev = await User.create({ name: 'Dev', email: 'd@x.com', passwordHash: 'Password@123', role: 'employee', teamId: tech._id });
    caller = await User.create({ name: 'Caller', email: 'c@x.com', passwordHash: 'Password@123', role: 'employee', teamId: mk._id, callsAgentId: 'ag-1' });
    noId = await User.create({ name: 'NoId', email: 'n@x.com', passwordHash: 'Password@123', role: 'employee', teamId: mk._id });
    await settingsService.setMany({ 'modules.dailyPlan': true, 'integrations.calls.mode': 'mock', 'plan.boardOnlyRoles': ['technical'] }, { user: admin, reason: 'test' });
    registry.getMockState().calls.summaries.push({ agentId: 'ag-1', day: today(), calls: 31, connectedCalls: 20, followUps: 6, demoBookings: 2, demoAttended: 1, payments: [{ leadId: 'L1', paymentId: 'pay_ABC123xyz', amount: 15000, at: new Date().toISOString() }] });
  });
  afterAll(async () => {
    registry.configure();
    await stopReplSet();
  });

  it('tells My Day which page to show: board for technical, targets for marketing', async () => {
    const d = await get(dev, '/me/today');
    expect(d.body.data.boardOnly).toBe(true);
    const c = await get(caller, '/me/today');
    expect(c.body.data.boardOnly).toBe(false);
    expect(c.body.data.role).toBe('marketing');
    expect(c.body.data.rules.minTasks).toBe(1);
    expect(c.body.data.targets.calls).toBe(55);
  });

  it('refuses a daily plan from a board-only role', async () => {
    const res = await put(dev, '/me/plan', { tasks: [{ title: 'Build login', type: 'dev' }, { title: 'Fix bug', type: 'dev' }, { title: 'Review', type: 'dev' }] });
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/ticket board/);
  });

  it('lets a marketer confirm a one-task targets plan and finish the day with numbers and a payment', async () => {
    const plan = await put(caller, '/me/plan', targetsPlan);
    expect(plan.status).toBe(200);
    const t = await get(caller, '/me/today');
    const task = t.body.data.tasks[0];
    expect(task.target).toMatchObject({ calls: 55, followUps: 10, demoBookings: 3 });

    const eod = await post(caller, '/me/eod', {
      tasks: [
        { id: task._id, status: 'partly', claim: { calls: 31, followUps: 6, demoBookings: 2 } },
        { title: 'Admission', type: 'admission', status: 'done', claim: { paymentId: 'pay_ABC123xyz', amount: 15000 } },
      ],
    });
    expect(eod.status).toBe(200);
    const after = await get(caller, '/me/today');
    expect(after.body.data.plan.eodSubmittedAt).toBeTruthy();
    expect(after.body.data.tasks.map((x) => x.type).sort()).toEqual(['admission', 'calls']);
  });

  it("reads today's numbers so far from Spheronix Calls", async () => {
    const res = await get(caller, '/me/calls-today');
    expect(res.status).toBe(200);
    expect(res.body.data.available).toBe(true);
    expect(res.body.data.summary).toMatchObject({ calls: 31, followUps: 6, demoBookings: 2 });
    expect(res.body.data.summary.payments[0].paymentId).toBe('pay_ABC123xyz');
  });

  it('explains when the Calls ID is missing or Calls is off, instead of failing', async () => {
    const a = await get(noId, '/me/calls-today');
    expect(a.status).toBe(200);
    expect(a.body.data.available).toBe(false);
    expect(a.body.data.note).toMatch(/Calls ID is not set/);

    await settingsService.setMany({ 'integrations.calls.mode': 'off' }, { user: admin, reason: 'test' });
    clearCallsTodayCache();
    const b = await get(caller, '/me/calls-today');
    expect(b.body.data.available).toBe(false);
    expect(b.body.data.note).toMatch(/type your numbers/i);
  });

  it('leaves board-only people out of the 7 PM digest’s "No plan" and "No EOD" lists', async () => {
    const { buildDigest } = require('../../src/services/ops/opsDigest.service');
    const { data } = await buildDigest();
    expect(data.planMissing).not.toContain('Dev');
    expect(data.eodMissing).not.toContain('Dev');
    expect(data.planMissing).toContain('NoId');
  });

  it('on Ops Today: board-only people are never "missing"; marketers show targets against actuals', async () => {
    await put(caller, '/me/plan', targetsPlan);
    const t = await get(caller, '/me/today');
    await post(caller, '/me/eod', { tasks: [{ id: t.body.data.tasks[0]._id, status: 'partly', claim: { calls: 31, followUps: 6, demoBookings: 2 } }] });

    const res = await get(admin, '/team/today?day=2020-01-06'); // a past day: every deadline has passed
    const devRow = res.body.data.rows.find((r) => r.user.name === 'Dev');
    expect(devRow.plan).toMatchObject({ notUsed: true, missing: false });
    expect(devRow.eod).toMatchObject({ notUsed: true, missing: false });
    const noIdRow = res.body.data.rows.find((r) => r.user.name === 'NoId');
    expect(noIdRow.plan.missing).toBe(true);

    const now = await get(admin, '/team/today');
    const callerRow = now.body.data.rows.find((r) => r.user.name === 'Caller');
    expect(callerRow.marketing.target).toMatchObject({ calls: 55, followUps: 10, demoBookings: 3 });
    expect(callerRow.marketing.actual).toMatchObject({ calls: 31, followUps: 6, demoBookings: 2 });
  });
});

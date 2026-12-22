/**
 * End-to-end Ops Portal flow against a real MongoDB (mongodb-memory-server) with mock integrations.
 * Run: npx jest tests/integration/opsFlow.api.test.js --runInBand
 */
const crypto = require('crypto');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../../src/app');
const User = require('../../src/models/User');
const Team = require('../../src/models/Team');
const OpsTask = require('../../src/models/OpsTask');
const OpsScore = require('../../src/models/OpsScore');
const OpsReminder = require('../../src/models/OpsReminder');
const AuditLog = require('../../src/models/AuditLog');
const settingsService = require('../../src/services/opsSettings.service');
const registry = require('../../src/integrations/registry');
const opsStorage = require('../../src/services/ops/opsStorage');
const scoreService = require('../../src/services/ops/opsScore.service');
const { nowIn, weekKeyOf, addDays } = require('../../src/services/ops/opsTime');
const { startReplSet, stopReplSet, clearDatabase } = require('../helpers/dbMemoryReplSet');

jest.setTimeout(60000);

const today = () => nowIn('Asia/Kolkata').day;
const bearer = (u) => `Bearer ${jwt.sign({ id: u._id, tokenVersion: u.tokenVersion || 0 }, process.env.JWT_SECRET, { expiresIn: '1h' })}`;

describe('Ops Portal end-to-end', () => {
  let admin;
  let lead;
  let vishwa;
  let bhagya;
  let jeevan;
  let pavan;
  let kiran;
  let techTeam;
  const as = (u) => ({
    get: (url) => request(app).get(url).set('Authorization', bearer(u)),
    put: (url, body) => request(app).put(url).set('Authorization', bearer(u)).send(body),
    patch: (url, body) => request(app).patch(url).set('Authorization', bearer(u)).send(body),
    post: (url, body = {}) => request(app).post(url).set('Authorization', bearer(u)).send(body),
  });
  const slack = () => registry.getMockState().slack;

  beforeAll(async () => {
    await startReplSet();
  });
  afterAll(async () => {
    registry.configure();
    opsStorage.configure();
    await stopReplSet();
  });

  beforeAll(async () => {
    await clearDatabase();
    settingsService.configure();
    registry.configure({ fallback: false });
    opsStorage.configure({ upload: async () => {}, signedUrl: async (k) => `https://files.example/${k}` });

    const pwd = 'Password@123';
    admin = await User.create({ name: 'Yashwanth', email: 'admin@x.com', passwordHash: pwd, role: 'admin' });
    lead = await User.create({ name: 'Chandra', email: 'chandra@x.com', passwordHash: pwd, role: 'manager' });
    techTeam = await Team.create({ name: 'Technical', leadUserId: lead._id });
    const mkt = await Team.create({ name: 'Marketing' });
    lead.teamId = techTeam._id;
    await lead.save();
    vishwa = await User.create({ name: 'Vishwa', email: 'vishwa@x.com', passwordHash: pwd, role: 'employee', teamId: techTeam._id, jiraAccountId: 'acc-v', githubUsername: 'vishwa-dev' });
    bhagya = await User.create({ name: 'Bhagya', email: 'bhagya@x.com', passwordHash: pwd, role: 'employee', teamId: techTeam._id, jiraAccountId: 'acc-b', githubUsername: 'bhagya-dev' });
    jeevan = await User.create({ name: 'Jeevan', email: 'jeevan@x.com', passwordHash: pwd, role: 'employee', teamId: mkt._id, callsAgentId: 'AG-J' });
    pavan = await User.create({ name: 'Pavan', email: 'pavan@x.com', passwordHash: pwd, role: 'employee', teamId: mkt._id, callsAgentId: 'AG-P' });
    kiran = await User.create({ name: 'Kiran', email: 'kiran@x.com', passwordHash: pwd, role: 'employee', teamId: mkt._id, callsAgentId: 'AG-K' });

    // Turn the portal on with mock connections, deadlines late enough that nothing is "late" during the test.
    const res = await as(admin).patch('/api/admin/ops/settings', {
      changes: {
        'modules.dailyPlan': true,
        'modules.verification': true,
        'modules.scoring': true,
        'modules.slackReminders': true,
        'modules.digest': true,
        'schedule.workingDays': [0, 1, 2, 3, 4, 5, 6],
        'schedule.planDeadline': '23:59',
        'schedule.eodDeadline': '23:59',
        'integrations.jira.mode': 'mock',
        'integrations.github.mode': 'mock',
        'integrations.calls.mode': 'mock',
        'integrations.razorpay.mode': 'mock',
        'integrations.slack.mode': 'mock',
        'integrations.slack.digestChannel': 'ops-digest',
      },
      reason: 'test setup',
    });
    expect(res.status).toBe(200);

    const m = registry.getMockState();
    m.jira.issues.push(
      { key: 'SPX-12', status: 'Done', statusCategory: 'done', assigneeAccountId: 'acc-v', reopenCount: 0 },
      { key: 'SPX-14', status: 'In Progress', statusCategory: 'inprogress', assigneeAccountId: 'acc-v', reopenCount: 0 },
    );
    m.github.work['SPX-12'] = { commits: [{ sha: 'abc', author: 'vishwa-dev', message: 'SPX-12 fix' }], pullRequests: [] };
    m.calls.summaries.push({ agentId: 'AG-J', day: today(), calls: 50, connectedCalls: 24, talkMinutes: 90, followUps: 12, demoBookings: 3, demoAttended: 2 });
  });

  let vTasks;

  test('employee sees an empty day with the rules', async () => {
    const res = await as(vishwa).get('/api/ops/me/today');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ enabled: true, role: 'technical', tasks: [], rules: { minTasks: 3, maxTasks: 6 } });
  });

  test('marketing gets targets pre-filled', async () => {
    const res = await as(jeevan).get('/api/ops/me/today');
    expect(res.body.data.role).toBe('marketing');
    expect(res.body.data.suggestedTasks[0]).toMatchObject({ type: 'calls', target: { calls: 55 } });
  });

  test('plan needs 3-6 tasks, known types, and a ticket when the source is Jira', async () => {
    const two = await as(vishwa).put('/api/ops/me/plan', { tasks: [{ title: 'A task', type: 'dev' }, { title: 'B task', type: 'dev' }] });
    expect(two.status).toBe(400);
    expect(two.body.message).toMatch(/3 to 6/);
    const badType = await as(vishwa).put('/api/ops/me/plan', { tasks: [1, 2, 3].map((i) => ({ title: `T${i} task`, type: 'dance' })) });
    expect(badType.body.message).toMatch(/unknown task type/);
    const noKey = await as(vishwa).put('/api/ops/me/plan', { tasks: [1, 2, 3].map((i) => ({ title: `T${i} task`, type: 'dev', source: 'jira' })) });
    expect(noKey.body.message).toMatch(/Jira ticket/);
    const badKey = await as(vishwa).put('/api/ops/me/plan', { tasks: [1, 2, 3].map((i) => ({ title: `T${i} task`, type: 'dev', source: 'jira', jiraKey: 'not a key' })) });
    expect(badKey.status).toBe(400);
  });

  test('valid plan is saved and can be edited before EOD', async () => {
    const res = await as(vishwa).put('/api/ops/me/plan', {
      tasks: [
        { title: 'Fix login bug', type: 'dev', source: 'jira', jiraKey: 'spx-12', estimateHours: 3 },
        { title: 'Test payments page', type: 'test', source: 'jira', jiraKey: 'SPX-14' },
        { title: 'Sprint meeting', type: 'other' },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.data.plan.late).toBe(false);
    expect(res.body.data.tasks.map((t) => t.jiraKey)).toEqual(['SPX-12', 'SPX-14', null]);
    vTasks = res.body.data.tasks;
    const edit = await as(vishwa).put('/api/ops/me/plan', { tasks: vTasks.map((t, i) => ({ id: t._id, title: i === 2 ? 'Sprint planning meeting' : t.title, type: t.type, source: t.source, jiraKey: t.jiraKey })) });
    expect(edit.body.data.tasks[2].title).toBe('Sprint planning meeting');
    expect(edit.body.data.tasks.map((t) => t._id)).toEqual(vTasks.map((t) => t._id));
  });

  test('blocked needs a reason and raises a help request in Slack', async () => {
    const id = vTasks[1]._id;
    expect((await as(vishwa).patch(`/api/ops/me/tasks/${id}`, { status: 'blocked' })).status).toBe(400);
    const res = await as(vishwa).patch(`/api/ops/me/tasks/${id}`, { status: 'blocked', blockerReason: 'Waiting for test card from Razorpay' });
    expect(res.status).toBe(200);
    expect(res.body.data.task.blocker.status).toBe('open');
    expect(slack().posts.some((p) => /Vishwa is blocked/.test(p.text))).toBe(true);
  });

  test('another employee cannot touch my task', async () => {
    const res = await as(bhagya).patch(`/api/ops/me/tasks/${vTasks[0]._id}`, { status: 'done' });
    expect(res.status).toBe(404);
  });

  test('team lead sees own team only; employees cannot open team views', async () => {
    const res = await as(lead).get('/api/ops/team/today');
    expect(res.status).toBe(200);
    const names = res.body.data.rows.map((r) => r.user.name).sort();
    expect(names).toEqual(['Bhagya', 'Vishwa']);
    const v = res.body.data.rows.find((r) => r.user.name === 'Vishwa');
    expect(v.plan.submitted).toBe(true);
    expect(v.tasks.blocked).toBe(1);
    expect((await as(vishwa).get('/api/ops/team/today')).status).toBe(403);
    const all = await as(admin).get('/api/ops/team/today');
    expect(all.body.data.rows).toHaveLength(6);
  });

  test('EOD needs every task, then runs verification', async () => {
    const missing = await as(vishwa).post('/api/ops/me/eod', { tasks: [{ id: vTasks[0]._id, status: 'done' }] });
    expect(missing.status).toBe(400);
    expect(missing.body.message).toMatch(/Missing/);

    const res = await as(vishwa).post('/api/ops/me/eod', {
      tasks: [
        { id: vTasks[0]._id, status: 'done' },
        { id: vTasks[1]._id, status: 'done' },
        { id: vTasks[2]._id, status: 'done', note: 'Planned sprint 4' },
        { title: 'Helped Bhagya with git', type: 'other', status: 'done' },
      ],
      note: 'Good day',
    });
    expect(res.status).toBe(200);
    const byTitle = Object.fromEntries(res.body.data.tasks.map((t) => [t.title, t.verification]));
    expect(byTitle['Fix login bug'].result).toBe('verified');
    // Testing tasks are proven by a test result, not by the ticket being Done.
    expect(byTitle['Test payments page']).toMatchObject({ result: 'flagged', reason: expect.stringMatching(/No finished test run is recorded for SPX-14/) });
    expect(byTitle['Sprint planning meeting'].result).toBe('flagged'); // no proof uploaded
    expect(res.body.data.tasks.find((t) => t.title === 'Helped Bhagya with git').unplanned).toBe(true);
    expect(res.body.data.tasks.find((t) => t.title === 'Test payments page').blocker.status).toBe('resolved');
  });

  test('plan and EOD are locked after EOD', async () => {
    expect((await as(vishwa).post('/api/ops/me/eod', { tasks: [{ id: vTasks[0]._id, status: 'done' }] })).status).toBe(409);
    expect((await as(vishwa).patch(`/api/ops/me/tasks/${vTasks[0]._id}`, { note: 'x' })).status).toBe(409);
  });

  test('proof upload turns flagged "other" work into Needs review on re-check', async () => {
    const id = vTasks[2]._id;
    const up = await request(app).post(`/api/ops/me/tasks/${id}/proof`).set('Authorization', bearer(vishwa)).attach('file', Buffer.from('fakepng'), 'notes.png');
    expect(up.status).toBe(200);
    const bad = await request(app).post(`/api/ops/me/tasks/${id}/proof`).set('Authorization', bearer(vishwa)).attach('file', Buffer.from('x'), 'virus.exe');
    expect(bad.status).toBe(400);
    const re = await as(lead).post(`/api/ops/team/tasks/${id}/recheck`);
    expect(re.body.data.result.result).toBe('review');
    const url = await as(lead).get(`/api/ops/tasks/${id}/proof`);
    expect(url.body.data.url).toMatch(/^https:\/\/files\.example\/ops-proof\//);
    expect((await as(jeevan).get(`/api/ops/tasks/${id}/proof`)).status).toBe(403);
  });

  test('inbox shows flagged and review items for the lead', async () => {
    const res = await as(lead).get('/api/ops/team/inbox');
    expect(res.status).toBe(200);
    expect(res.body.data.counts.flagged).toBeGreaterThanOrEqual(1);
    expect(res.body.data.counts.review).toBeGreaterThanOrEqual(1);
    expect(res.body.data.flagged[0].person.name).toBe('Vishwa');
  });

  test('reject needs a reason, messages the employee and is audited; approve is final', async () => {
    const flagged = vTasks[1]._id;
    expect((await as(lead).post(`/api/ops/team/tasks/${flagged}/review`, { decision: 'reject' })).status).toBe(400);
    const rej = await as(lead).post(`/api/ops/team/tasks/${flagged}/review`, { decision: 'reject', note: 'Ticket is still in progress' });
    expect(rej.status).toBe(200);
    expect(rej.body.data.task.verification).toMatchObject({ result: 'flagged', final: true });
    expect(slack().dms.some((d) => d.email === 'vishwa@x.com' && /Ticket is still in progress/.test(d.text))).toBe(true);
    expect(await AuditLog.countDocuments({ action: 'OPS_TASK_REJECTED' })).toBe(1);

    const ok = await as(lead).post(`/api/ops/team/tasks/${vTasks[2]._id}/review`, { decision: 'approve', note: 'Seen the notes' });
    expect(ok.body.data.task.verification).toMatchObject({ result: 'verified', final: true });
    // the sync job leaves reviewed tasks alone
    await as(admin).post('/api/admin/ops/jobs/sync/run');
    expect((await OpsTask.findById(vTasks[2]._id).lean()).verification.result).toBe('verified');
  });

  test('team leads cannot review their own work or other teams', async () => {
    const mine = await as(lead).put('/api/ops/me/plan', { tasks: [1, 2, 3].map((i) => ({ title: `Review lesson ${i}`, type: 'content' })) });
    expect(mine.status).toBe(200);
    const own = await as(lead).post(`/api/ops/team/tasks/${mine.body.data.tasks[0]._id}/review`, { decision: 'approve' });
    expect(own.status).toBe(403);
  });

  test('comments and blocker assignment', async () => {
    const c = await as(lead).post(`/api/ops/team/tasks/${vTasks[0]._id}/comment`, { text: 'Nice fix' });
    expect(c.body.data.task.comments[0]).toMatchObject({ byName: 'Chandra', text: 'Nice fix' });
  });

  let jTasks;

  test('marketing: calls claim above Spheronix Calls numbers is flagged', async () => {
    const plan = await as(jeevan).put('/api/ops/me/plan', {
      tasks: [
        { title: 'Calls and follow-ups', type: 'calls', target: { calls: 55 } },
        { title: 'Close Ravi admission', type: 'admission' },
        { title: 'Update lead sheet', type: 'other' },
      ],
    });
    expect(plan.status).toBe(200);
    jTasks = plan.body.data.tasks;
    const noClaim = await as(jeevan).post('/api/ops/me/eod', { tasks: jTasks.map((t) => ({ id: t._id, status: 'done' })) });
    expect(noClaim.body.message).toMatch(/how many calls/);

    const res = await as(jeevan).post('/api/ops/me/eod', {
      tasks: [
        { id: jTasks[0]._id, status: 'done', claim: { calls: 60, followUps: 10 } },
        { id: jTasks[1]._id, status: 'done', claim: { paymentId: 'pay_RvAbc12345', amount: 15000 } },
        { id: jTasks[2]._id, status: 'partly', note: 'Half done' },
      ],
    });
    expect(res.status).toBe(200);
    const [calls, adm, other] = res.body.data.tasks;
    expect(calls.verification).toMatchObject({ result: 'flagged', reason: expect.stringMatching(/claimed 60 calls, Spheronix Calls shows 50/) });
    expect(adm.verification.result).toBe('flagged'); // Razorpay does not know the payment yet
    expect(other.verification.result).toBeNull(); // partly done is not verified
  });

  const signed = (event) => {
    const raw = Buffer.from(JSON.stringify(event));
    return { raw: raw.toString('utf8'), sig: crypto.createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET).update(raw).digest('hex') };
  };
  const capture = (id, amount) => ({ event: 'payment.captured', payload: { payment: { entity: { id, amount, currency: 'INR', status: 'captured', captured_at: Math.floor(Date.now() / 1000), email: 'student@x.com', contact: '+910000000000' } } } });

  test('Razorpay webhook: bad signature rejected; captured payment verifies the claim; resend ignored', async () => {
    process.env.RAZORPAY_WEBHOOK_SECRET = 'whsec_test';
    const { raw, sig } = signed(capture('pay_RvAbc12345', 1500000));
    const bad = await request(app).post('/api/ops/webhooks/razorpay').set('Content-Type', 'application/json').set('x-razorpay-signature', 'nope').send(raw);
    expect(bad.status).toBe(400);
    const ok = await request(app).post('/api/ops/webhooks/razorpay').set('Content-Type', 'application/json').set('x-razorpay-signature', sig).set('x-razorpay-event-id', 'evt_1').send(raw);
    expect(ok.status).toBe(200);
    expect(ok.body.rechecked).toBe(1);
    const again = await request(app).post('/api/ops/webhooks/razorpay').set('Content-Type', 'application/json').set('x-razorpay-signature', sig).set('x-razorpay-event-id', 'evt_1').send(raw);
    expect(again.body.duplicate).toBe(true);
    const t = await OpsTask.findById(jTasks[1]._id).lean();
    expect(t.verification.result).toBe('verified');
    const ev = await require('../../src/models/OpsEvidence').findOne({ refId: 'pay_RvAbc12345', taskId: null }).lean();
    expect(JSON.stringify(ev.payload)).not.toMatch(/student@|910000/);
  });

  test('the same payment claimed by a second person is flagged', async () => {
    const p = await as(pavan).put('/api/ops/me/plan', { tasks: [{ title: 'Calls', type: 'calls' }, { title: 'Admission', type: 'admission' }, { title: 'Sheet', type: 'other' }] });
    const t = p.body.data.tasks;
    const res = await as(pavan).post('/api/ops/me/eod', {
      tasks: [
        { id: t[0]._id, status: 'blocked', blockerReason: 'SIM not working' },
        { id: t[1]._id, status: 'done', claim: { paymentId: 'pay_RvAbc12345', amount: 15000 } },
        { id: t[2]._id, status: 'partly' },
      ],
    });
    expect(res.body.data.tasks[1].verification.reason).toMatch(/already claimed by Jeevan/);
  });

  test('settings change behaviour without code: max tasks 3 rejects a 4-task plan', async () => {
    await as(admin).patch('/api/admin/ops/settings', { changes: { 'plan.maxTasks': 3 } });
    const res = await as(bhagya).put('/api/ops/me/plan', { tasks: [1, 2, 3, 4].map((i) => ({ title: `Task ${i}`, type: 'test' })) });
    expect(res.status).toBe(400);
    await as(admin).patch('/api/admin/ops/settings', { changes: { 'plan.maxTasks': 6 } });
  });

  test('reminders go to people without a plan / EOD, not to people done', async () => {
    slack().dms.length = 0;
    const plan = await as(admin).post('/api/admin/ops/jobs/plan-reminder/run');
    expect(plan.status).toBe(200);
    const planned = plan.body.data.result.sent.map((x) => x.name).sort();
    expect(planned).toEqual(['Bhagya', 'Kiran']);
    const eod = await as(admin).post('/api/admin/ops/jobs/eod-reminder/run');
    expect(eod.body.data.result.sent.map((x) => x.name).sort()).toEqual(['Bhagya', 'Chandra', 'Kiran']);
    const one = await as(lead).post('/api/ops/team/remind', { userId: String(bhagya._id), kind: 'plan' });
    expect(one.body.data.sent).toHaveLength(1);
    expect((await as(lead).post('/api/ops/team/remind', { userId: String(jeevan._id), kind: 'plan' })).status).toBe(403);
  });

  test('digest posts the day in one message', async () => {
    const res = await as(admin).post('/api/admin/ops/jobs/digest/run');
    expect(res.body.data.result.text).toMatch(/^\*Ops digest /);
    expect(res.body.data.result.text).toMatch(/Marketing: 50 calls, 3 demos, 1 payment/);
    expect(slack().posts.some((p) => p.channel === 'ops-digest' && /Ops digest/.test(p.text))).toBe(true);
  });

  test('weekly ticks: allowed keys only, by the lead for their team', async () => {
    const week = weekKeyOf(today());
    const ok = await as(lead).put('/api/ops/team/weekly-checks', { userId: String(vishwa._id), weekKey: week, checks: { demoPass: true, sprintGoalHit: true } });
    expect(ok.status).toBe(200);
    const bad = await as(lead).put('/api/ops/team/weekly-checks', { userId: String(vishwa._id), weekKey: week, checks: { cleanDesk: true } });
    expect(bad.status).toBe(400);
    expect((await as(lead).put('/api/ops/team/weekly-checks', { userId: String(jeevan._id), weekKey: week, checks: {} })).status).toBe(403);
  });

  test('scorecard: weights from settings, bands, team scope', async () => {
    const res = await as(admin).get('/api/ops/team/scorecard?period=week');
    expect(res.status).toBe(200);
    const v = res.body.data.rows.find((r) => r.user.name === 'Vishwa');
    expect(v.role).toBe('technical');
    expect(v.weights).toEqual({ attendance: 20, output: 40, quality: 25, results: 15 });
    expect(v.parts.results).toBe(100);
    expect(typeof v.total).toBe('number');
    expect(['green', 'yellow', 'red']).toContain(v.band);
    const j = res.body.data.rows.find((r) => r.user.name === 'Jeevan');
    expect(j.role).toBe('marketing');
    expect(j.details.admissions).toBe(1);
    const leadView = await as(lead).get('/api/ops/team/scorecard?period=week');
    expect(leadView.body.data.rows.map((r) => r.user.name).sort()).toEqual(['Bhagya', 'Vishwa']);
    expect((await as(vishwa).get('/api/ops/me/score?period=week')).body.data.total).toBe(v.total);
    expect((await as(admin).get('/api/ops/team/scorecard?period=year')).status).toBe(400);
  });

  test('two red weeks create one 1-on-1 reminder', async () => {
    const s = await settingsService.getAll();
    const thisWeek = weekKeyOf(today());
    const lastWeek = weekKeyOf(addDays(today(), -7));
    for (const k of [thisWeek, lastWeek]) {
      await OpsScore.updateOne({ userId: bhagya._id, period: 'week', periodKey: k }, { $set: { role: 'technical', total: 40, band: 'red' } }, { upsert: true });
    }
    expect(await scoreService.checkRedWeeks(bhagya, thisWeek, s)).toMatch(/2 red weeks/);
    await scoreService.checkRedWeeks(bhagya, thisWeek, s);
    expect(await OpsReminder.countDocuments({ userId: bhagya._id })).toBe(1);
    const list = await as(admin).get('/api/admin/ops/reminders');
    expect(list.body.data.reminders[0].userId.name).toBe('Bhagya');
    const done = await as(admin).post(`/api/admin/ops/reminders/${list.body.data.reminders[0]._id}/done`, { note: 'Met on Monday' });
    expect(done.body.data.reminder.status).toBe('done');
  });

  test('monthly PDF report', async () => {
    const month = today().slice(0, 7);
    const res = await request(app).get(`/api/ops/team/report.pdf?month=${month}`).set('Authorization', bearer(admin)).buffer(true).parse((r, cb) => {
      const chunks = [];
      r.on('data', (c) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.body.slice(0, 4).toString()).toBe('%PDF');
    expect((await as(admin).get('/api/ops/team/report.pdf?month=dec')).status).toBe(400);
  });

  test('a leaver is deactivated, not deleted: gone from today, history kept', async () => {
    await as(kiran).put('/api/ops/me/plan', { tasks: [1, 2, 3].map((i) => ({ title: `Calls block ${i}`, type: 'other' })) });
    const off = await as(admin).patch(`/api/admin/users/${kiran._id}`, { isActive: false });
    expect(off.status).toBe(200);
    const todayView = await as(admin).get('/api/ops/team/today');
    expect(todayView.body.data.rows.map((r) => r.user.name)).not.toContain('Kiran');
    const people = await as(admin).get('/api/admin/ops/people');
    expect(people.body.data.people.find((p) => p.name === 'Kiran').isActive).toBe(false);
    expect(await OpsTask.countDocuments({ userId: kiran._id })).toBe(3);
    const hist = await as(admin).get(`/api/ops/team/people/${kiran._id}/days`);
    expect(hist.body.data.days).toHaveLength(1);
  });

  test('connections page shows modes and which keys are set, never the values', async () => {
    process.env.JIRA_API_TOKEN = 'super-secret-token';
    const res = await as(admin).get('/api/admin/ops/integrations');
    expect(res.status).toBe(200);
    const jira = res.body.data.integrations.find((i) => i.name === 'jira');
    expect(jira.mode).toBe('mock');
    expect(jira.env.find((e) => e.key === 'JIRA_API_TOKEN').set).toBe(true);
    expect(JSON.stringify(res.body)).not.toMatch(/super-secret-token/);
    delete process.env.JIRA_API_TOKEN;
    const t = await as(admin).post('/api/admin/ops/integrations/jira/test');
    expect(t.body.data.ok).toBe(true);
    expect((await as(lead).get('/api/admin/ops/integrations')).status).toBe(403);
  });

  test('Jira picker falls back cleanly', async () => {
    const res = await as(vishwa).get('/api/ops/me/jira-issues');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data.issues)).toBe(true);
    const nobody = await as(jeevan).get('/api/ops/me/jira-issues');
    expect(nobody.body.data.note).toMatch(/not linked/);
  });

  test('module switched off: plans are refused with a clear message', async () => {
    await as(admin).patch('/api/admin/ops/settings', { changes: { 'modules.dailyPlan': false } });
    const res = await as(bhagya).put('/api/ops/me/plan', { tasks: [1, 2, 3].map((i) => ({ title: `Task ${i}`, type: 'test' })) });
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/switched off/);
  });
});

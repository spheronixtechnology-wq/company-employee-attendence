const crypto = require('crypto');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../../src/app');
const User = require('../../src/models/User');
const settingsService = require('../../src/services/opsSettings.service');
const registry = require('../../src/integrations/registry');
const { linkUnlinkedByEmail } = require('../../src/services/ops/opsJiraLink.service');
const { startReplSet, stopReplSet, clearDatabase } = require('../helpers/dbMemoryReplSet');

jest.setTimeout(60000);
const bearer = (u) => `Bearer ${jwt.sign({ id: u._id, tokenVersion: 0 }, process.env.JWT_SECRET)}`;
const jiraId = async (u) => (await User.findById(u._id).lean()).jiraAccountId;

describe('Jira account linking by email', () => {
  let admin;
  const jiraUsers = () => registry.getMockState().jira.users;
  const person = (name, email, extra = {}) => User.create({ name, email, passwordHash: 'Password@123', role: 'employee', ...extra });

  beforeAll(async () => {
    await startReplSet();
    settingsService.configure();
    registry.configure({ fallback: false });
  });
  beforeEach(async () => {
    await clearDatabase();
    settingsService.configure();
    registry.configure({ fallback: false });
    admin = await User.create({ name: 'Admin', email: 'admin@x.com', passwordHash: 'Password@123', role: 'admin' });
    await settingsService.setMany({ 'modules.dailyPlan': true, 'integrations.jira.mode': 'mock' }, { user: admin, reason: 'test' });
  });
  afterAll(async () => {
    delete process.env.JIRA_WEBHOOK_SECRET;
    registry.configure();
    await stopReplSet();
  });

  it('links people whose email matches one Jira account, ignoring case and spaces', async () => {
    const v = await person('Vishwa', 'vishwa@x.com');
    jiraUsers().push({ accountId: 'acc-v', email: '  VISHWA@x.com ' });
    const out = await linkUnlinkedByEmail();
    expect(await jiraId(v)).toBe('acc-v');
    expect(out.linked).toEqual(['Vishwa']);
  });

  it('never matches by name: a different email stays unlinked', async () => {
    const c = await person('Chandra', 'chandra.work@x.com');
    jiraUsers().push({ accountId: 'acc-c', email: 'chandra.home@x.com', name: 'Chandra' });
    await linkUnlinkedByEmail();
    expect(await jiraId(c)).toBeNull();
  });

  it('never overwrites an ID that is already saved', async () => {
    const c = await person('Chandra', 'chandra@x.com', { jiraAccountId: 'typed-by-admin' });
    jiraUsers().push({ accountId: 'acc-other', email: 'chandra@x.com' });
    await linkUnlinkedByEmail();
    expect(await jiraId(c)).toBe('typed-by-admin');
  });

  it('skips deactivated people, and a Jira account another person already has', async () => {
    const gone = await person('Kiran', 'kiran@x.com', { isActive: false });
    await person('Yash', 'yash@x.com', { jiraAccountId: 'acc-y' });
    const twin = await person('Yash 2', 'yash.two@x.com');
    jiraUsers().push({ accountId: 'acc-k', email: 'kiran@x.com' }, { accountId: 'acc-y', email: 'yash.two@x.com' });
    await linkUnlinkedByEmail();
    expect(await jiraId(gone)).toBeNull();
    expect(await jiraId(twin)).toBeNull();
  });

  it('links nobody when two Jira accounts share the email', async () => {
    const v = await person('Vishwa', 'vishwa@x.com');
    jiraUsers().push({ accountId: 'a1', email: 'vishwa@x.com' }, { accountId: 'a2', email: 'vishwa@x.com' });
    await linkUnlinkedByEmail();
    expect(await jiraId(v)).toBeNull();
  });

  it('does nothing, without failing, when Jira is off or down', async () => {
    const v = await person('Vishwa', 'vishwa@x.com');
    jiraUsers().push({ accountId: 'acc-v', email: 'vishwa@x.com' });
    await settingsService.setMany({ 'integrations.jira.mode': 'off' }, { user: admin, reason: 'test' });
    expect(await linkUnlinkedByEmail()).toMatchObject({ skipped: 'off', linked: [] });
    await settingsService.setMany({ 'integrations.jira.mode': 'mock' }, { user: admin, reason: 'test' });
    registry.getMockState().jira.failWith = 'Jira is down';
    expect((await linkUnlinkedByEmail()).linked).toEqual([]);
    expect(await jiraId(v)).toBeNull();
  });

  it('My Day links the person on the spot and shows their open tickets', async () => {
    const v = await person('Vishwa', 'vishwa@x.com');
    jiraUsers().push({ accountId: 'acc-v', email: 'vishwa@x.com' });
    registry.getMockState().jira.issues.push({ key: 'KAN-33', summary: 'develop 2', status: 'To Do', statusCategory: 'todo', assigneeAccountId: 'acc-v' });
    const res = await request(app).get('/api/ops/me/jira-issues').set('Authorization', bearer(v));
    expect(res.status).toBe(200);
    expect(res.body.data.note).toBeUndefined();
    expect(res.body.data.issues.map((i) => i.key)).toEqual(['KAN-33']);
    expect(await jiraId(v)).toBe('acc-v');
  });

  it('My Day still says "not linked" when no Jira account has that email', async () => {
    const v = await person('Vishwa', 'vishwa@x.com');
    const res = await request(app).get('/api/ops/me/jira-issues').set('Authorization', bearer(v));
    expect(res.body.data.note).toMatch(/not linked yet: no Jira account uses your email/);
  });

  it('My Day does not blame the email when Jira is down', async () => {
    const v = await person('Vishwa', 'vishwa@x.com');
    registry.getMockState().jira.failWith = 'Jira is down';
    const res = await request(app).get('/api/ops/me/jira-issues').set('Authorization', bearer(v));
    expect(res.body.data.note).toMatch(/did not respond/);
  });

  describe('Jira webhook', () => {
    const send = (body, secret = 'jira-secret') => {
      const raw = JSON.stringify(body);
      const sig = `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;
      return request(app).post('/api/ops/webhooks/jira').set('Content-Type', 'application/json').set('X-Hub-Signature', sig).send(raw);
    };
    const assigned = { webhookEvent: 'jira:issue_updated', issue: { key: 'KAN-34', fields: { assignee: { accountId: 'acc-v' } } }, changelog: { items: [{ field: 'assignee' }] } };

    it('is refused without a configured secret or with a wrong signature', async () => {
      delete process.env.JIRA_WEBHOOK_SECRET;
      expect((await send(assigned)).status).toBe(503);
      process.env.JIRA_WEBHOOK_SECRET = 'jira-secret';
      expect((await send(assigned, 'wrong')).status).toBe(400);
    });

    it('an assignment links unlinked people by email, never from the payload alone', async () => {
      process.env.JIRA_WEBHOOK_SECRET = 'jira-secret';
      const v = await person('Vishwa', 'vishwa@x.com');
      const other = await person('Naveen', 'naveen@x.com');
      jiraUsers().push({ accountId: 'acc-v', email: 'vishwa@x.com' });
      const res = await send(assigned);
      expect(res.status).toBe(200);
      expect(res.body.linked).toEqual(['Vishwa']);
      expect(await jiraId(v)).toBe('acc-v');
      expect(await jiraId(other)).toBeNull();
    });

    it('ignores updates that do not touch the assignee', async () => {
      process.env.JIRA_WEBHOOK_SECRET = 'jira-secret';
      const v = await person('Vishwa', 'vishwa@x.com');
      jiraUsers().push({ accountId: 'acc-v', email: 'vishwa@x.com' });
      const res = await send({ webhookEvent: 'jira:issue_updated', issue: { key: 'KAN-34', fields: {} }, changelog: { items: [{ field: 'status' }] } });
      expect(res.body.ignored).toBe('jira:issue_updated');
      expect(await jiraId(v)).toBeNull();
    });
  });

  describe('a person added to Jira after the portal', () => {
    const { linkIfJiraChanged, resetJiraWatch } = require('../../src/services/ops/opsJiraLink.service');
    beforeEach(() => resetJiraWatch());

    it('is linked on the next check once their Jira account appears', async () => {
      const n = await person('Naveen', 'naveen@x.com');
      await linkIfJiraChanged();
      expect(await jiraId(n)).toBeNull();
      jiraUsers().push({ accountId: 'acc-n', email: 'naveen@x.com' }); // invited to Jira later
      const out = await linkIfJiraChanged();
      expect(out).toMatchObject({ changed: true, linked: ['Naveen'] });
      expect(await jiraId(n)).toBe('acc-n');
    });

    it('asks Jira about each email only when a new Jira account appears', async () => {
      await person('Naveen', 'naveen@x.com');
      jiraUsers().push({ accountId: 'acc-x', email: 'someone@x.com' });
      await linkIfJiraChanged();
      const jira = await registry.getAdapter('jira');
      const spy = jest.spyOn(jira, 'findAccountByEmail');
      const again = await linkIfJiraChanged();
      expect(again.changed).toBe(false);
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });

    it('opening the tester list checks too, so a new tester shows at once', async () => {
      const dev = await person('Vishwa', 'vishwa@x.com', { jiraAccountId: 'acc-v' });
      await linkIfJiraChanged();
      const n = await person('Naveen', 'naveen@x.com');
      jiraUsers().push({ accountId: 'acc-n', email: 'naveen@x.com' });
      const res = await request(app).get('/api/ops/me/handover/people?key=KAN-1').set('Authorization', bearer(dev));
      expect(res.body.data.people.map((p) => p.name)).toContain('Naveen');
      expect(await jiraId(n)).toBe('acc-n');
    });

    it('Jira off or down never throws', async () => {
      await settingsService.setMany({ 'integrations.jira.mode': 'off' }, { user: admin, reason: 'test' });
      await expect(linkIfJiraChanged()).resolves.toMatchObject({ changed: false });
    });
  });

  describe('linking straight away when a person is added', () => {
    const create = (body) =>
      request(app)
        .post('/api/admin/users')
        .set('Authorization', bearer(admin))
        .send({ name: 'Navya', email: 'navya@x.com', password: 'Password@123', role: 'employee', ...body });

    it('the admin creating a person links them at once', async () => {
      jiraUsers().push({ accountId: 'acc-navya', email: 'navya@x.com' });
      const res = await create({});
      expect(res.status).toBe(200);
      expect(await jiraId({ _id: res.body.data.user._id || res.body.data.user.id })).toBe('acc-navya');
    });

    it('the company email is tried too', async () => {
      jiraUsers().push({ accountId: 'acc-work', email: 'navya@company.in' });
      const res = await create({ companyEmail: 'navya@company.in' });
      expect(await jiraId({ _id: res.body.data.user._id || res.body.data.user.id })).toBe('acc-work');
    });

    it('changing a person’s email links them when the new one matches', async () => {
      const p = await person('Elon', 'elon@old.com');
      jiraUsers().push({ accountId: 'acc-elon', email: 'elon@company.in' });
      const res = await request(app).patch(`/api/admin/users/${p._id}`).set('Authorization', bearer(admin)).send({ email: 'elon@company.in' });
      expect(res.status).toBe(200);
      expect(await jiraId(p)).toBe('acc-elon');
    });

    it('no match, or Jira off, still creates the person', async () => {
      await settingsService.setMany({ 'integrations.jira.mode': 'off' }, { user: admin, reason: 'test' });
      const res = await create({});
      expect(res.status).toBe(200);
      expect(await jiraId({ _id: res.body.data.user._id || res.body.data.user.id })).toBeNull();
    });
  });
});
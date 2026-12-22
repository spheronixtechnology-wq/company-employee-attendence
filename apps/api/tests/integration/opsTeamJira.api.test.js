const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../../src/app');
const User = require('../../src/models/User');
const Team = require('../../src/models/Team');
const settingsService = require('../../src/services/opsSettings.service');
const registry = require('../../src/integrations/registry');
const { clearJiraWorkCache } = require('../../src/services/ops/opsTeamJira.service');
const { startReplSet, stopReplSet, clearDatabase } = require('../helpers/dbMemoryReplSet');

jest.setTimeout(60000);
const bearer = (u) => `Bearer ${jwt.sign({ id: u._id, tokenVersion: 0 }, process.env.JWT_SECRET)}`;
const issue = (key, assignee, o = {}) => ({ key, summary: `Work ${key}`, status: 'To Do', statusCategory: 'todo', assigneeAccountId: assignee, project: 'KAN', updatedAt: '2026-12-22T10:00:00.000Z', ...o });

describe('Team Jira work (Ops Today)', () => {
  let admin;
  let lead;
  let vishwa;
  let chandra;
  let content;
  const get = (u) => request(app).get('/api/ops/team/jira').set('Authorization', bearer(u));

  beforeAll(async () => {
    await startReplSet();
  });
  beforeEach(async () => {
    await clearDatabase();
    settingsService.configure();
    registry.configure({ fallback: false });
    clearJiraWorkCache();
    admin = await User.create({ name: 'Admin', email: 'admin@x.com', passwordHash: 'Password@123', role: 'admin' });
    const tech = await Team.create({ name: 'Technical' });
    const cont = await Team.create({ name: 'Content' });
    lead = await User.create({ name: 'Yash', email: 'yash@x.com', passwordHash: 'Password@123', role: 'manager', teamId: tech._id, jiraAccountId: 'acc-y' });
    await Team.updateOne({ _id: tech._id }, { leadUserId: lead._id });
    vishwa = await User.create({ name: 'Vishwa', email: 'v@x.com', passwordHash: 'Password@123', role: 'employee', teamId: tech._id, jiraAccountId: 'acc-v' });
    chandra = await User.create({ name: 'Chandra', email: 'c@x.com', passwordHash: 'Password@123', role: 'employee', teamId: tech._id, jiraAccountId: 'acc-c' });
    await User.create({ name: 'Naveen', email: 'n@x.com', passwordHash: 'Password@123', role: 'employee', teamId: tech._id });
    content = await User.create({ name: 'Writer', email: 'w@x.com', passwordHash: 'Password@123', role: 'employee', teamId: cont._id, jiraAccountId: 'acc-w' });
    await settingsService.setMany({ 'integrations.jira.mode': 'mock' }, { user: admin, reason: 'test' });
    registry.getMockState().jira.issues.push(
      issue('KAN-33', 'acc-v'),
      issue('KAN-32', 'acc-v', { status: 'In Progress', statusCategory: 'inprogress' }),
      issue('KAN-34', 'acc-c', { status: 'Testing', statusCategory: 'inprogress' }),
      issue('KAN-8', 'acc-v', { status: 'Done', statusCategory: 'done' }),
      issue('SC-1', 'acc-w', { project: 'SC' }),
      issue('KAN-28', null),
    );
  });
  afterAll(async () => {
    registry.configure();
    await stopReplSet();
  });

  it('admin sees every linked person with their open tickets; Done tickets are left out', async () => {
    const res = await get(admin);
    expect(res.status).toBe(200);
    const byName = Object.fromEntries(res.body.data.people.map((p) => [p.name, p]));
    expect(byName.Vishwa.issues.map((i) => i.key).sort()).toEqual(['KAN-32', 'KAN-33']);
    expect(byName.Chandra.issues[0]).toMatchObject({ key: 'KAN-34', status: 'Testing' });
    expect(byName.Writer.issues.map((i) => i.key)).toEqual(['SC-1']);
    expect(byName.Yash.issues).toEqual([]);
    expect(res.body.data.unlinked).toEqual(['Naveen']);
    expect(res.body.data.totals).toMatchObject({ todo: 2, inprogress: 2, open: 4 });
  });

  it('a team lead sees only their own team, never themselves', async () => {
    const names = (await get(lead)).body.data.people.map((p) => p.name).sort();
    expect(names).toEqual(['Chandra', 'Vishwa']);
  });

  it('employees cannot open it', async () => {
    expect((await get(vishwa)).status).toBe(403);
  });

  it('says so when Jira is off, and when Jira is down, without failing the page', async () => {
    await settingsService.setMany({ 'integrations.jira.mode': 'off' }, { user: admin, reason: 'test' });
    expect((await get(admin)).body.data).toMatchObject({ available: false, note: expect.stringMatching(/not connected/) });
    clearJiraWorkCache();
    await settingsService.setMany({ 'integrations.jira.mode': 'mock' }, { user: admin, reason: 'test' });
    registry.getMockState().jira.failWith = 'down';
    const res = await get(admin);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ available: false, note: expect.stringMatching(/did not respond/) });
  });

  it('a new assignment shows on the next load once the short cache expires', async () => {
    await get(admin);
    registry.getMockState().jira.issues.push(issue('KAN-35', 'acc-c'));
    clearJiraWorkCache();
    const chandraNow = (await get(admin)).body.data.people.find((p) => p.name === 'Chandra');
    expect(chandraNow.issues.map((i) => i.key).sort()).toEqual(['KAN-34', 'KAN-35']);
  });

  it('ticket links point at the Jira site when it is set', async () => {
    process.env.JIRA_BASE_URL = 'https://site.atlassian.net/';
    const res = await get(admin);
    delete process.env.JIRA_BASE_URL;
    expect(res.body.data.people.find((p) => p.name === 'Chandra').issues[0].url).toBe('https://site.atlassian.net/browse/KAN-34');
  });

  it('content team members are not shown to the technical lead', async () => {
    const res = await get(lead);
    expect(res.body.data.people.some((p) => String(p._id) === String(content._id))).toBe(false);
  });
});

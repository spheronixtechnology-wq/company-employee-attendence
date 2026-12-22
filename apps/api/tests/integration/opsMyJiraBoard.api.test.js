const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../../src/app');
const User = require('../../src/models/User');
const settingsService = require('../../src/services/opsSettings.service');
const registry = require('../../src/integrations/registry');
const { clearBoardCache } = require('../../src/services/ops/opsMyJira.service');
const { startReplSet, stopReplSet, clearDatabase } = require('../helpers/dbMemoryReplSet');

jest.setTimeout(60000);
const bearer = (u) => `Bearer ${jwt.sign({ id: u._id, tokenVersion: 0 }, process.env.JWT_SECRET)}`;
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString();
const issue = (key, assignee, o = {}) => ({ key, summary: `Work ${key}`, status: 'To Do', statusCategory: 'todo', assigneeAccountId: assignee, assigneeName: assignee, project: 'KAN', updatedAt: daysAgo(0), ...o });

describe('My Day ticket board', () => {
  let admin;
  let vishwa;
  const board = (u = vishwa) => request(app).get('/api/ops/me/jira-board').set('Authorization', bearer(u));
  const col = (res, key) => res.body.data.columns.find((c) => c.key === key).issues.map((i) => i.key);

  beforeAll(async () => {
    await startReplSet();
  });
  beforeEach(async () => {
    await clearDatabase();
    settingsService.configure();
    registry.configure({ fallback: false });
    clearBoardCache();
    admin = await User.create({ name: 'Admin', email: 'admin@x.com', passwordHash: 'Password@123', role: 'admin' });
    vishwa = await User.create({ name: 'Vishwa', email: 'v@x.com', passwordHash: 'Password@123', role: 'employee', jiraAccountId: 'acc-v' });
    await settingsService.setMany({ 'integrations.jira.mode': 'mock' }, { user: admin, reason: 'test' });
    registry.getMockState().jira.issues.push(
      issue('KAN-33', 'acc-v'),
      issue('KAN-32', 'acc-v', { status: 'In Progress', statusCategory: 'inprogress' }),
      issue('KAN-34', 'acc-v', { status: 'Testing', statusCategory: 'inprogress' }),
      issue('SC-2', 'acc-v', { status: 'Review', statusCategory: 'inprogress', project: 'SC' }),
      issue('KAN-8', 'acc-v', { status: 'Done', statusCategory: 'done', updatedAt: daysAgo(2) }),
      issue('KAN-6', 'acc-v', { status: 'Done', statusCategory: 'done', updatedAt: daysAgo(20) }),
      issue('KAN-7', 'acc-n'),
    );
  });
  afterAll(async () => {
    registry.configure();
    await stopReplSet();
  });

  it('puts each of my tickets in the right column; testing stages go to Testing', async () => {
    const res = await board();
    expect(res.status).toBe(200);
    expect(res.body.data.columns.map((c) => c.name)).toEqual(['To Do', 'In Progress', 'Testing', 'Done']);
    expect(col(res, 'todo')).toEqual(['KAN-33']);
    expect(col(res, 'inprogress')).toEqual(['KAN-32']);
    expect(col(res, 'testing').sort()).toEqual(['KAN-34', 'SC-2']);
  });

  it('shows Done tickets only from the last 7 days, and never other people’s tickets', async () => {
    const res = await board();
    expect(col(res, 'done')).toEqual(['KAN-8']);
    expect(res.body.data.columns.flatMap((c) => c.issues).some((i) => i.key === 'KAN-7')).toBe(false);
  });

  it('the Done window follows the handover.doneDays setting', async () => {
    await settingsService.setMany({ 'handover.doneDays': 30 }, { user: admin, reason: 'test' });
    expect(col(await board(), 'done').sort()).toEqual(['KAN-6', 'KAN-8']);
  });

  it('marks my own tickets, and links each card to Jira when the site is set', async () => {
    process.env.JIRA_BASE_URL = 'https://site.atlassian.net';
    const res = await board();
    delete process.env.JIRA_BASE_URL;
    const card = res.body.data.columns[0].issues[0];
    expect(card).toMatchObject({ key: 'KAN-33', mine: true, url: 'https://site.atlassian.net/browse/KAN-33' });
  });

  it('says "not linked" for someone with no Jira account, without calling Jira', async () => {
    const naveen = await User.create({ name: 'Naveen', email: 'n@x.com', passwordHash: 'Password@123', role: 'employee' });
    registry.getMockState().jira.failWith = 'should not be called';
    const res = await board(naveen);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ linked: false, available: false });
    expect(res.body.data.note).toMatch(/not linked/);
  });

  it('Jira off or down gives a note, never an error', async () => {
    registry.getMockState().jira.failWith = 'down';
    const res = await board();
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ linked: true, available: false });
    expect(res.body.data.note).toMatch(/did not respond/);
  });
});

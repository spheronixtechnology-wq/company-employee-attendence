const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../../src/app');
const User = require('../../src/models/User');
const Team = require('../../src/models/Team');
const OpsHandover = require('../../src/models/OpsHandover');
const settingsService = require('../../src/services/opsSettings.service');
const registry = require('../../src/integrations/registry');
const { clearBoardCache } = require('../../src/services/ops/opsMyJira.service');
const { startReplSet, stopReplSet, clearDatabase } = require('../helpers/dbMemoryReplSet');

jest.setTimeout(60000);
const bearer = (u) => `Bearer ${jwt.sign({ id: u._id, tokenVersion: 0 }, process.env.JWT_SECRET)}`;
const CAT = { 'To Do': 'todo', 'In Progress': 'inprogress', Testing: 'inprogress', Done: 'done' };
const issue = (key, assignee, status = 'To Do') => ({ key, summary: `Work ${key}`, status, statusCategory: CAT[status], assigneeAccountId: assignee, project: 'KAN' });

describe('Ticket hand-over from My Day', () => {
  let admin;
  let lead;
  let dev;
  let tester;
  let other;
  const jira = () => registry.getMockState().jira;
  const find = (key) => jira().issues.find((i) => i.key === key);
  const post = (u, key, path, body = {}) => request(app).post(`/api/ops/me/jira/${key}/${path}`).set('Authorization', bearer(u)).send(body);

  beforeAll(async () => {
    await startReplSet();
  });
  beforeEach(async () => {
    await clearDatabase();
    settingsService.configure();
    registry.configure({ fallback: false });
    clearBoardCache();
    delete process.env.JIRA_PROJECT_KEYS;
    admin = await User.create({ name: 'Admin', email: 'admin@x.com', passwordHash: 'Password@123', role: 'admin' });
    const tech = await Team.create({ name: 'Technical' });
    const qa = await Team.create({ name: 'Testing' });
    lead = await User.create({ name: 'Yash', email: 'y@x.com', passwordHash: 'Password@123', role: 'manager', teamId: tech._id, jiraAccountId: 'acc-y' });
    await Team.updateOne({ _id: tech._id }, { leadUserId: lead._id });
    dev = await User.create({ name: 'Vishwa', email: 'v@x.com', passwordHash: 'Password@123', role: 'employee', teamId: tech._id, jiraAccountId: 'acc-v' });
    tester = await User.create({ name: 'Naveen', email: 'n@x.com', passwordHash: 'Password@123', role: 'employee', teamId: qa._id, jiraAccountId: 'acc-n' });
    other = await User.create({ name: 'Chandra', email: 'c@x.com', passwordHash: 'Password@123', role: 'employee', teamId: tech._id, jiraAccountId: 'acc-c' });
    await settingsService.setMany({ 'integrations.jira.mode': 'mock' }, { user: admin, reason: 'test' });
    jira().issues.push(issue('KAN-33', 'acc-v'), issue('KAN-32', 'acc-v', 'In Progress'), issue('KAN-34', 'acc-c', 'Testing'));
  });
  afterAll(async () => {
    registry.configure();
    await stopReplSet();
  });

  it('Start moves my To Do ticket to In Progress and says who did it', async () => {
    const res = await post(dev, 'KAN-33', 'start');
    expect(res.status).toBe(200);
    expect(find('KAN-33').status).toBe('In Progress');
    expect(jira().comments).toEqual([{ key: 'KAN-33', text: expect.stringMatching(/Started by Vishwa/) }]);
    expect(await OpsHandover.countDocuments({ jiraKey: 'KAN-33', action: 'start' })).toBe(1);
  });

  it('Send to testing moves, reassigns to the tester, comments the note, and remembers the developer', async () => {
    const res = await post(dev, 'KAN-32', 'send-to-testing', { toUserId: tester._id, note: 'Check login on mobile' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ outcome: 'ok', message: expect.stringMatching(/Testing with Naveen/) });
    expect(find('KAN-32')).toMatchObject({ status: 'Testing', assigneeAccountId: 'acc-n' });
    expect(jira().comments[0].text).toMatch(/Handed to Naveen for testing by Vishwa.*Check login on mobile/s);
    const h = await OpsHandover.findOne({ jiraKey: 'KAN-32' }).lean();
    expect(h).toMatchObject({ action: 'toTesting', toName: 'Naveen' });
    expect(String(h.developerUserId)).toBe(String(dev._id));
  });

  it('needs a note and a tester, and nobody can test their own work', async () => {
    expect((await post(dev, 'KAN-32', 'send-to-testing', { toUserId: tester._id })).status).toBe(400);
    expect((await post(dev, 'KAN-32', 'send-to-testing', { note: 'please test' })).status).toBe(400);
    const self = await post(dev, 'KAN-32', 'send-to-testing', { toUserId: dev._id, note: 'please test' });
    expect(self.status).toBe(400);
    expect(self.body.message).toMatch(/own work/);
    expect(find('KAN-32').status).toBe('In Progress');
  });

  it('only the assignee, their team lead or an admin can press the buttons', async () => {
    expect((await post(other, 'KAN-32', 'send-to-testing', { toUserId: tester._id, note: 'please test' })).status).toBe(403);
    expect((await post(lead, 'KAN-33', 'start')).status).toBe(200);
    expect((await post(admin, 'KAN-32', 'send-to-testing', { toUserId: tester._id, note: 'please test' })).status).toBe(200);
  });

  it('a button must match the ticket’s stage right now', async () => {
    const res = await post(dev, 'KAN-33', 'send-to-testing', { toUserId: tester._id, note: 'please test' });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/To Do/);
  });

  it('Passed moves to Done; Failed goes back to the developer with the note', async () => {
    await post(dev, 'KAN-32', 'send-to-testing', { toUserId: tester._id, note: 'please test' });
    const fail = await post(tester, 'KAN-32', 'fail', { note: 'Button does nothing on Safari' });
    expect(fail.status).toBe(200);
    expect(find('KAN-32')).toMatchObject({ status: 'In Progress', assigneeAccountId: 'acc-v' });
    expect(jira().comments.at(-1).text).toMatch(/Failed testing by Naveen.*back to Vishwa.*Safari/s);

    await post(dev, 'KAN-32', 'send-to-testing', { toUserId: tester._id, note: 'fixed' });
    const pass = await post(tester, 'KAN-32', 'pass', {});
    expect(pass.status).toBe(200);
    expect(find('KAN-32').status).toBe('Done');
  });

  it('the developer cannot pass or fail their own ticket', async () => {
    await post(dev, 'KAN-32', 'send-to-testing', { toUserId: tester._id, note: 'please test' });
    await User.updateOne({ _id: tester._id }, { jiraAccountId: 'acc-n' });
    find('KAN-32').assigneeAccountId = 'acc-v'; // someone gave it back in Jira by hand
    const res = await post(dev, 'KAN-32', 'pass', {});
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/own work/);
  });

  it('Failed without a portal hand-over asks the tester who built it', async () => {
    const chandraTester = other; // KAN-34 sits in Testing with Chandra, no portal record
    const missing = await post(chandraTester, 'KAN-34', 'fail', { note: 'Broken layout' });
    expect(missing.status).toBe(400);
    expect(missing.body.message).toMatch(/who built it/);
    const people = await request(app).get('/api/ops/me/handover/people?key=KAN-34').set('Authorization', bearer(chandraTester));
    expect(people.body.data.developer).toBeNull();
    const ok = await post(chandraTester, 'KAN-34', 'fail', { note: 'Broken layout', developerUserId: dev._id });
    expect(ok.status).toBe(200);
    expect(find('KAN-34').assigneeAccountId).toBe('acc-v');
  });

  it('if Jira refuses the move, nothing changes and no record is kept', async () => {
    jira().refuseMove = true;
    const res = await post(dev, 'KAN-32', 'send-to-testing', { toUserId: tester._id, note: 'please test' });
    expect(res.status).toBe(502);
    expect(res.body.message).toMatch(/nothing was changed/i);
    expect(find('KAN-32')).toMatchObject({ status: 'In Progress', assigneeAccountId: 'acc-v' });
    expect(await OpsHandover.countDocuments()).toBe(0);
  });

  it('if the move works but the reassign fails, it says exactly what happened', async () => {
    jira().refuseAssign = true;
    const res = await post(dev, 'KAN-32', 'send-to-testing', { toUserId: tester._id, note: 'please test' });
    expect(res.status).toBe(200);
    expect(res.body.data.outcome).toBe('partial');
    expect(res.body.data.message).toMatch(/moved to Testing.*assign it to Naveen in Jira/s);
    expect(find('KAN-32').status).toBe('Testing');
    expect((await OpsHandover.findOne().lean()).outcome).toBe('partial');
  });

  it('refuses a tester Jira will not assign, before changing anything', async () => {
    jira().unassignable = ['acc-n'];
    const res = await post(dev, 'KAN-32', 'send-to-testing', { toUserId: tester._id, note: 'please test' });
    expect(res.status).toBe(400);
    expect(find('KAN-32').status).toBe('In Progress');
  });

  it('refuses tickets outside the projects in JIRA_PROJECT_KEYS', async () => {
    process.env.JIRA_PROJECT_KEYS = 'SC';
    const res = await post(dev, 'KAN-33', 'start');
    delete process.env.JIRA_PROJECT_KEYS;
    expect(res.status).toBe(403);
    expect(find('KAN-33').status).toBe('To Do');
  });

  it('a ticket with no Testing stage is refused with a clear message', async () => {
    jira().statusCatalog = { 'To Do': 'todo', 'In Progress': 'inprogress', Done: 'done' };
    const res = await post(dev, 'KAN-32', 'send-to-testing', { toUserId: tester._id, note: 'please test' });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/cannot move to Testing/);
  });

  it('the switch turns the buttons off', async () => {
    await settingsService.setMany({ 'modules.handover': false }, { user: admin, reason: 'test' });
    expect((await post(dev, 'KAN-33', 'start')).status).toBe(403);
  });

  it('people list puts the testing team first and leaves me out', async () => {
    const res = await request(app).get('/api/ops/me/handover/people?key=KAN-32').set('Authorization', bearer(dev));
    const names = res.body.data.people.map((p) => p.name);
    expect(names[0]).toBe('Naveen');
    expect(names).not.toContain('Vishwa');
    expect(res.body.data.people[0].tester).toBe(true);
  });

  it('a failed test counts against the developer’s Quality, like a reopen', async () => {
    const OpsTask = require('../../src/models/OpsTask');
    const { collect } = require('../../src/services/ops/opsScore.service');
    const { nowIn } = require('../../src/services/ops/opsTime');
    const s = await settingsService.getAll();
    const day = nowIn(s['schedule.timezone']).day;
    await OpsTask.create({ planId: dev._id, userId: dev._id, day, title: 'Login form', type: 'dev', source: 'jira', jiraKey: 'KAN-32', status: 'done' });
    const before = await collect(dev, { from: day, to: day }, s);
    expect(before.input.tasks[0].reopenCount).toBeUndefined();

    await post(dev, 'KAN-32', 'send-to-testing', { toUserId: tester._id, note: 'please test' });
    await post(tester, 'KAN-32', 'fail', { note: 'Broken on Safari' });
    const after = await collect(dev, { from: day, to: day }, s);
    expect(after.input.tasks[0].reopenCount).toBe(1);
  });

  it('hand-over proof only counts from the task’s day on', async () => {
    const { handoverProof } = require('../../src/services/ops/opsHandover.service');
    await post(dev, 'KAN-32', 'send-to-testing', { toUserId: tester._id, note: 'please test' });
    expect((await handoverProof('KAN-32', dev._id)).developer).not.toBeNull();
    expect((await handoverProof('KAN-32', dev._id, { since: new Date(Date.now() + 3600000) })).developer).toBeNull();
  });

  it('team leads and admins see recent hand-overs for their people', async () => {
    await post(dev, 'KAN-32', 'send-to-testing', { toUserId: tester._id, note: 'please test' });
    const res = await request(app).get('/api/ops/team/handovers').set('Authorization', bearer(admin));
    expect(res.body.data.handovers[0]).toMatchObject({ jiraKey: 'KAN-32', action: 'toTesting', byName: 'Vishwa', toName: 'Naveen' });
    const leadView = await request(app).get('/api/ops/team/handovers').set('Authorization', bearer(lead));
    expect(leadView.body.data.handovers.map((h) => h.jiraKey)).toEqual(['KAN-32']);
  });

  describe('Testing team queue', () => {
    const toTeam = (u = dev, key = 'KAN-32') => post(u, key, 'send-to-testing', { toTeam: true, note: 'please test the login' });
    const queue = (u = admin) => request(app).get('/api/ops/team/testing-queue').set('Authorization', bearer(u));
    const assign = (u, key, toUserId) => request(app).post(`/api/ops/team/jira/${key}/assign-tester`).set('Authorization', bearer(u)).send({ toUserId });

    it('sending to the Testing team moves it to Testing, unassigned, and the developer sees it waiting', async () => {
      const res = await toTeam();
      expect(res.status).toBe(200);
      expect(res.body.data.message).toMatch(/waiting for the Testing team/);
      expect(find('KAN-32')).toMatchObject({ status: 'Testing', assigneeAccountId: null });
      expect(jira().comments[0].text).toMatch(/Sent to the Testing team by Vishwa.*please test the login/s);
      const board = await request(app).get('/api/ops/me/jira-board').set('Authorization', bearer(dev));
      const card = board.body.data.columns.find((c) => c.key === 'testing').issues[0];
      expect(card).toMatchObject({ key: 'KAN-32', mine: false, waitingForTester: true });
    });

    it('admin and the developer’s lead see it in the queue and assign a tester; Jira gets the assignee', async () => {
      await toTeam();
      const q = await queue(admin);
      expect(q.status).toBe(200);
      expect(q.body.data.team).toMatchObject({ name: 'Testing', members: 1 });
      expect(q.body.data.items).toEqual([expect.objectContaining({ key: 'KAN-32', sentBy: 'Vishwa', developerName: 'Vishwa', note: 'please test the login' })]);
      expect(q.body.data.items[0].candidates.map((p) => p.name)).toEqual(['Naveen']);
      expect((await queue(lead)).body.data.items.map((i) => i.key)).toEqual(['KAN-32']);

      const res = await assign(lead, 'KAN-32', tester._id);
      expect(res.status).toBe(200);
      expect(find('KAN-32')).toMatchObject({ status: 'Testing', assigneeAccountId: 'acc-n' });
      expect(jira().comments.at(-1).text).toMatch(/Assigned to Naveen for testing by Yash/);
      expect((await queue(admin)).body.data.items).toEqual([]);

      // the tester now passes it as usual, and the developer is still known
      const pass = await post(tester, 'KAN-32', 'pass', {});
      expect(pass.status).toBe(200);
      expect(find('KAN-32').status).toBe('Done');
    });

    it('the developer can never be picked as the tester', async () => {
      await toTeam();
      const res = await assign(admin, 'KAN-32', dev._id);
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/own work/);
      expect(find('KAN-32').assigneeAccountId).toBeNull();
    });

    it('a ticket assigned by hand in Jira drops out of the queue, and assigning it again is refused', async () => {
      await toTeam();
      find('KAN-32').assigneeAccountId = 'acc-c';
      expect((await queue(admin)).body.data.items).toEqual([]);
      const res = await assign(admin, 'KAN-32', tester._id);
      expect(res.status).toBe(409);
      expect(find('KAN-32').assigneeAccountId).toBe('acc-c');
    });

    it('with an empty Testing team, anyone linked except the developer can be picked', async () => {
      await User.updateOne({ _id: tester._id }, { teamId: null });
      await toTeam();
      const q = await queue(admin);
      expect(q.body.data.team).toMatchObject({ name: 'Testing', members: 0 });
      const names = q.body.data.items[0].candidates.map((p) => p.name);
      expect(names).toEqual(expect.arrayContaining(['Naveen', 'Chandra', 'Yash']));
      expect(names).not.toContain('Vishwa');
    });

    it('sending to the team needs a Testing team to exist', async () => {
      await Team.deleteMany({ name: 'Testing' });
      const res = await toTeam();
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/Teams page/);
      expect(find('KAN-32').status).toBe('In Progress');
    });

    it('employees cannot open the queue or assign', async () => {
      await toTeam();
      expect((await queue(other)).status).toBe(403);
      expect((await assign(other, 'KAN-32', tester._id)).status).toBe(403);
    });

    it('the people list offers the Testing team, even with no members', async () => {
      await User.updateOne({ _id: tester._id }, { teamId: null });
      const res = await request(app).get('/api/ops/me/handover/people?key=KAN-32').set('Authorization', bearer(dev));
      expect(res.body.data.testingTeam).toMatchObject({ name: 'Testing', members: 0 });
    });
  });
});

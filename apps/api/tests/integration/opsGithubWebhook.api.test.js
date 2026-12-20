const crypto = require('crypto');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../../src/app');
const User = require('../../src/models/User');
const Team = require('../../src/models/Team');
const OpsTask = require('../../src/models/OpsTask');
const OpsPullRequest = require('../../src/models/OpsPullRequest');
const settingsService = require('../../src/services/opsSettings.service');
const registry = require('../../src/integrations/registry');
const scores = require('../../src/services/ops/opsScore.service');
const { nowIn } = require('../../src/services/ops/opsTime');
const { startReplSet, stopReplSet, clearDatabase } = require('../helpers/dbMemoryReplSet');

jest.setTimeout(60000);
const REPO = 'acme/app';
const ago = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();
const bearer = (u) => `Bearer ${jwt.sign({ id: u._id, tokenVersion: 0 }, process.env.JWT_SECRET)}`;

describe('GitHub webhook', () => {
  let admin;
  let dev;
  let task;
  let delivery = 0;

  const send = (event, body, { id = `d${(delivery += 1)}`, secret = 'hook-secret', repo = REPO } = {}) => {
    const raw = JSON.stringify({ repository: { full_name: repo }, ...body });
    const signature = `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;
    return request(app).post('/api/ops/webhooks/github').set('Content-Type', 'application/json').set({ 'x-github-event': event, 'x-github-delivery': id, 'x-hub-signature-256': signature }).send(raw);
  };
  const pr = (o = {}) => ({ number: 5, title: 'SPX-42: quiz timer', html_url: 'https://x/5', user: { login: 'Vishwa-Dev' }, head: { ref: 'SPX-42-timer', sha: 'sha1' }, state: 'open', merged_at: null, created_at: ago(300), updated_at: ago(300), ...o });
  const run = (o = {}) => ({ action: 'completed', workflow_run: { id: 1, run_attempt: 1, name: 'CI', head_branch: 'SPX-42-timer', head_sha: 'sha1', conclusion: 'failure', run_started_at: ago(290), updated_at: ago(284), html_url: 'u', ...o } });
  const result = async () => (await OpsTask.findById(task._id).lean()).verification;

  beforeAll(async () => {
    await startReplSet();
    await clearDatabase();
    settingsService.configure();
    registry.configure({ fallback: false });
    process.env.GITHUB_WEBHOOK_SECRET = 'hook-secret';
    admin = await User.create({ name: 'Admin', email: 'admin@x.com', passwordHash: 'Password@123', role: 'admin' });
    const team = await Team.create({ name: 'Technical' });
    dev = await User.create({ name: 'Vishwa', email: 'v@x.com', passwordHash: 'Password@123', role: 'employee', teamId: team._id, githubUsername: 'vishwa-dev', jiraAccountId: 'acc' });
    await settingsService.setMany({ 'modules.dailyPlan': true, 'modules.verification': true, 'modules.pipelineChecks': true, 'integrations.jira.mode': 'mock', 'integrations.github.mode': 'mock' }, { user: admin, reason: 'test' });
    registry.getMockState().jira.issues.push({ key: 'SPX-42', status: 'Done', statusCategory: 'done', assigneeAccountId: 'acc', reopenCount: 0 });
    task = await OpsTask.create({ planId: dev._id, userId: dev._id, day: nowIn('Asia/Kolkata').day, title: 'Quiz timer', type: 'dev', jiraKey: 'SPX-42', status: 'done' });
  });
  afterAll(async () => {
    delete process.env.GITHUB_WEBHOOK_SECRET;
    delete process.env.GITHUB_REPOS;
    registry.configure();
    await stopReplSet();
  });

  it('refuses a wrong signature and ignores other repos and events', async () => {
    expect((await send('pull_request', { pull_request: pr() }, { secret: 'wrong' })).status).toBe(400);
    expect((await send('ping', {})).body.ignored).toBe('ping');
    process.env.GITHUB_REPOS = REPO;
    expect((await send('pull_request', { pull_request: pr() }, { repo: 'evil/app' })).body.ignored).toBe('pull_request');
    expect(await OpsPullRequest.countDocuments()).toBe(0);
  });

  it('follows a pull request until the task is Verified', async () => {
    expect((await send('pull_request', { pull_request: pr() })).body.rechecked).toBe(1);
    expect(await result()).toMatchObject({ result: 'flagged', reason: expect.stringMatching(/#5 for SPX-42 is not merged/) });

    await send('workflow_run', run()); // first CI run fails
    const fixed = { head: { ref: 'SPX-42-timer', sha: 'sha2' } };
    await send('pull_request', { pull_request: pr({ ...fixed, updated_at: ago(200) }) });
    await send('workflow_run', run({ id: 2, head_sha: 'sha2', conclusion: 'success', run_started_at: ago(199), updated_at: ago(195) }));
    await send('pull_request', { pull_request: pr({ ...fixed, state: 'closed', merged_at: ago(100), updated_at: ago(100) }) });
    expect(await result()).toMatchObject({ result: 'review', reason: expect.stringMatching(/without an approval/) });

    const review = { review: { user: { login: 'bhagya' }, state: 'approved', submitted_at: ago(150) }, pull_request: pr({ ...fixed, updated_at: ago(150) }) };
    await send('pull_request_review', review); // arrives late, and must not "un-merge" the pull request
    expect((await result()).result).toBe('verified');
  });

  it('a resent delivery changes nothing', async () => {
    await send('workflow_run', run({ id: 3, name: 'Release to production', conclusion: 'success' }), { id: 'same' });
    expect((await send('workflow_run', run({ id: 3, name: 'Release to production', conclusion: 'failure' }), { id: 'same' })).body.duplicate).toBe(true);
  });

  it('a delivery that failed can be sent again', async () => {
    const broken = { pull_request: { number: 9 } };
    const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
    expect((await send('pull_request', broken, { id: 'retry' })).status).toBe(500);
    quiet.mockRestore();
    expect((await send('pull_request', { pull_request: pr({ number: 9, title: 'SPX-50: no review', head: { ref: 'SPX-50', sha: 'z' }, state: 'closed', merged_at: ago(10), updated_at: ago(10) }) }, { id: 'retry' })).body.stored).toBe('pull_request');
  });

  it('shows the delivery numbers to the admin only', async () => {
    await send('workflow_run', run({ id: 4, name: 'Roll back production', conclusion: 'success' }));
    const res = await request(app).get('/api/admin/ops/pipeline').set('Authorization', bearer(admin));
    const rows = Object.fromEntries(res.body.data.rows.map((r) => [r.key, r]));
    expect(rows.firstPass).toMatchObject({ value: 0, ok: false }); // one pull request with CI, and its first run failed
    expect(rows.releases.value).toBe(0.3);
    expect(rows.failedDeploys).toMatchObject({ value: 1, ok: true });
    expect(rows.ciTime.value).toBe(5);
    expect(res.body.data.unreviewed.map((p) => p.number)).toEqual([9]);
    expect((await request(app).get('/api/admin/ops/pipeline').set('Authorization', bearer(dev))).status).toBe(403);
  });

  it('the score uses the first CI run', async () => {
    const s = await scores.myScore(dev, { period: 'day' });
    expect(s.details.ciFirstPass).toBe('0/1');
    expect(s.parts.quality).toBe(75); // not flagged 100, not reopened 100, first CI run 0, no bugs in production 100
  });
});

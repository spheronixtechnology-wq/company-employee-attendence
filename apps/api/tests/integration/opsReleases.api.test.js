const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../../src/app');
const User = require('../../src/models/User');
const Team = require('../../src/models/Team');
const OpsTask = require('../../src/models/OpsTask');
const OpsPullRequest = require('../../src/models/OpsPullRequest');
const OpsPipelineRun = require('../../src/models/OpsPipelineRun');
const settingsService = require('../../src/services/opsSettings.service');
const registry = require('../../src/integrations/registry');
const { onWorkflowFinished } = require('../../src/services/ops/opsRelease.service');
const { metrics, qualityInput } = require('../../src/services/ops/opsPipeline.service');
const { nowIn } = require('../../src/services/ops/opsTime');
const { startReplSet, stopReplSet, clearDatabase } = require('../helpers/dbMemoryReplSet');

jest.setTimeout(60000);
const REPO = 'acme/ops';
const ago = (h) => new Date(Date.now() - h * 3600000);

describe('manual testing and the release board', () => {
  const people = {};
  const call = (who, method, url, body) => request(app)[method](`/api${url}`).set('Authorization', `Bearer ${jwt.sign({ id: people[who]._id, tokenVersion: 0 }, process.env.JWT_SECRET)}`).send(body);
  const mergedPr = (number, key, hours, o = {}) =>
    OpsPullRequest.create({ repo: REPO, number, title: `${key}: work`, keys: [key], author: 'vishwa-dev', branch: `${key}-x`, headSha: `head${number}`, mergeSha: `merge${number}`, state: 'merged', openedAt: ago(hours + 5), mergedAt: ago(hours), reviews: [{ user: 'bhagya-dev', state: 'approved', at: ago(hours + 1) }], ...o });
  const run = (runId, kind, sha, o = {}) => OpsPipelineRun.create({ repo: REPO, runId, kind, sha, branch: 'x', conclusion: 'success', startedAt: ago(2), finishedAt: ago(1.9), ...o });
  const line = (release, key) => release.checklist.find((c) => c.key === key);
  const board = async () => (await call('admin', 'get', '/admin/ops/releases')).body.data.releases[0];

  beforeAll(async () => {
    await startReplSet();
    await clearDatabase();
    settingsService.configure();
    registry.configure({ fallback: false });
    const tech = await Team.create({ name: 'Technical' });
    const mkt = await Team.create({ name: 'Marketing' });
    const add = (key, role, team, o) => User.create({ name: key, email: `${key}@x.com`, passwordHash: 'Password@123', role, teamId: team && team._id, ...o }).then((u) => (people[key] = u));
    await add('admin', 'admin', null);
    await add('vishwa', 'employee', tech, { githubUsername: 'Vishwa-Dev' });
    await add('tester', 'employee', tech);
    await add('jeevan', 'employee', mkt);
    await OpsPipelineRun.init();
    await require('../../src/models/OpsRelease').init();
  });
  afterAll(async () => {
    registry.configure();
    await stopReplSet();
  });

  it('is off until switched on, and closed to other teams', async () => {
    expect((await call('tester', 'get', '/ops/testing/cases')).body.message).toMatch(/switched off/);
    const changes = { 'modules.testing': true, 'modules.pipelineChecks': true, 'modules.verification': true, 'releases.opsPortalRepo': REPO, 'integrations.jira.mode': 'mock', 'integrations.github.mode': 'mock' };
    await settingsService.setMany(changes, { user: people.admin, reason: 'test' });
    expect((await call('jeevan', 'get', '/ops/testing/cases')).status).toBe(403);
    expect((await call('tester', 'get', '/admin/ops/releases')).status).toBe(403);
  });

  it('adds the 40 starter cases once and keeps edits', async () => {
    expect((await call('tester', 'post', '/ops/testing/cases/starter')).body.data.added).toBe(40);
    const { cases } = (await call('tester', 'get', '/ops/testing/cases')).body.data;
    const { _id, code, project, module, steps, expected, priority } = cases.find((c) => c.code === 'OPS-01');
    expect((await call('tester', 'patch', `/ops/testing/cases/${_id}`, { code, project, module, steps, expected, priority, title: 'Employee can log in' })).status).toBe(200);
    expect((await call('tester', 'post', '/ops/testing/cases/starter')).body.data.added).toBe(0);
    expect((await call('tester', 'post', '/ops/testing/cases', { code: 'ops-01', project, module, steps, expected, title: 'Same code' })).status).toBe(409);
    expect((await call('tester', 'post', '/ops/testing/cases', { code: 'X-1', project, module, steps: [], expected, title: 'No steps' })).status).toBe(400);
  });

  let release;
  it('prepares a release from what was merged, and lists what is missing', async () => {
    expect((await call('admin', 'post', '/admin/ops/releases', { project: 'Ops Portal' })).body.message).toMatch(/Nothing has been merged/);
    await mergedPr(1, 'SPX-1', 20);
    await mergedPr(2, 'SPX-2', 10);
    release = (await call('admin', 'post', '/admin/ops/releases', { project: 'Ops Portal' })).body.data.release;
    expect(release).toMatchObject({ commit: 'merge2', tickets: ['SPX-1', 'SPX-2'], pullRequests: [1, 2] });
    expect(release.checklist.filter((c) => c.ok).map((c) => c.key)).toEqual(['tickets', 'approved']);
    expect(line(release, 'tested').detail).toMatch(/SPX-1 has no finished test run/);
    expect((await call('admin', 'post', '/admin/ops/releases', { project: 'Ops Portal' })).status).toBe(409);
    expect((await call('admin', 'post', `/admin/ops/releases/${release._id}/deploy`)).body.message).toMatch(/^Not ready: ci passed/);
  });

  const finish = async (id, results) => {
    for (const [resultId, body] of results) expect((await call('tester', 'post', `/ops/testing/runs/${id}/results/${resultId}`, body)).status).toBe(200);
    return call('tester', 'post', `/ops/testing/runs/${id}/finish`);
  };

  it('nobody tests their own code; a failed check becomes a Jira bug', async () => {
    const body = { kind: 'ticket', project: 'Ops Portal', jiraKey: 'spx-1', extra: ['Timer counts down', 'Timer stops at zero'] };
    expect((await call('vishwa', 'post', '/ops/testing/runs', body)).body.message).toMatch(/You wrote the code for SPX-1/);
    const task = await OpsTask.create({ planId: people.tester._id, userId: people.tester._id, day: nowIn('Asia/Kolkata').day, title: 'Test timer', type: 'test', jiraKey: 'SPX-1', status: 'done' });

    const { run: r } = (await call('tester', 'post', '/ops/testing/runs', body)).body.data;
    expect((await call('tester', 'post', `/ops/testing/runs/${r._id}/results/${r.results[1]._id}`, { status: 'fail' })).body.message).toMatch(/Say what happened/);
    expect((await call('tester', 'post', `/ops/testing/runs/${r._id}/finish`)).body.message).toMatch(/2 checks have no result/);
    const done = (await finish(r._id, [[r.results[0]._id, { status: 'pass' }], [r.results[1]._id, { status: 'fail', note: 'Goes to -1' }]])).body.data.run;
    expect(done).toMatchObject({ status: 'finished', passed: false });
    expect(done.results[1].bugKey).toBe('SPX-901');
    expect(registry.getMockState().jira.bugs).toEqual([expect.objectContaining({ projectKey: 'SPX', relatesTo: 'SPX-1', lines: expect.arrayContaining(['What happened: Goes to -1']) })]);
    expect((await OpsTask.findById(task._id).lean()).verification).toMatchObject({ result: 'verified', reason: expect.stringMatching(/bugs logged: SPX-901/) });
    expect((await call('tester', 'post', `/ops/testing/runs/${r._id}/results/${r.results[1]._id}`, { status: 'pass' })).status).toBe(409);
    expect(line(await board(), 'tested').detail).toMatch(/SPX-1 failed its last test run/);
  });

  it('when Jira is down the tester types the bug key', async () => {
    registry.getMockState().jira.failWith = 'Jira timed out.';
    const { run: r } = (await call('tester', 'post', '/ops/testing/runs', { kind: 'ticket', project: 'Ops Portal', jiraKey: 'SPX-2', extra: ['Works'] })).body.data;
    const id = r.results[0]._id;
    expect((await finish(r._id, [[id, { status: 'fail', note: 'Broken' }]])).body.message).toMatch(/Add the Jira bug for: Works/);
    expect((await finish(r._id, [[id, { status: 'fail', note: 'Broken', bugKey: 'SPX-77' }]])).body.data.run.results[0].bugKey).toBe('SPX-77');
    registry.getMockState().jira.failWith = null;
  });

  const passTicket = async (jiraKey) => {
    const { run: r } = (await call('tester', 'post', '/ops/testing/runs', { kind: 'ticket', project: 'Ops Portal', jiraKey, extra: ['Works'] })).body.data;
    await finish(r._id, [[r.results[0]._id, { status: 'pass' }]]);
  };
  const regression = async () => {
    const { run: r } = (await call('tester', 'post', '/ops/testing/runs', { kind: 'regression', project: 'Ops Portal' })).body.data;
    expect(r.results).toHaveLength(28);
    const OpsTestRun = require('../../src/models/OpsTestRun');
    await OpsTestRun.updateOne({ _id: r._id }, { $set: { 'results.$[].status': 'pass' } });
    expect((await call('tester', 'post', `/ops/testing/runs/${r._id}/finish`)).body.data.run.passed).toBe(true);
  };

  it('a regression run of an older version does not count', async () => {
    await passTicket('SPX-1');
    await passTicket('SPX-2');
    await regression();
    await mergedPr(3, 'SPX-3', 1);
    const fresh = (await call('admin', 'post', `/admin/ops/releases/${release._id}/refresh`)).body.data.release;
    expect(fresh.commit).toBe('merge3');
    expect(line(fresh, 'regression')).toMatchObject({ ok: false, detail: 'The regression run tested an older version.' });
  });

  it('deploys only when every line is green, and only once', async () => {
    await passTicket('SPX-3');
    await regression();
    for (const n of [1, 2, 3]) await run(n, 'ci', `head${n}`);
    await run(10, 'staging', 'merge3');
    expect((await board()).checklist.filter((c) => !c.ok)).toEqual([]);

    registry.getMockState().github.failWith = 'GitHub timed out.';
    expect((await call('admin', 'post', `/admin/ops/releases/${release._id}/deploy`)).status).toBe(502);
    expect(await board()).toMatchObject({ status: 'preparing', lastError: 'GitHub timed out.' });
    registry.getMockState().github.failWith = null;

    const both = await Promise.all([1, 2].map(() => call('admin', 'post', `/admin/ops/releases/${release._id}/deploy`)));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(registry.getMockState().github.started).toEqual([{ repo: REPO, workflow: 'deploy-prod.yml', ref: 'main', inputs: { commit: 'merge3', tested_by: 'tester' } }]);
  });

  it('follows the result from GitHub, and the next release holds only newer work', async () => {
    await onWorkflowFinished({ repo: REPO, kind: 'release', conclusion: 'failure', url: 'u' });
    expect(await board()).toMatchObject({ status: 'preparing', lastError: expect.stringMatching(/failure/) });
    await call('admin', 'post', `/admin/ops/releases/${release._id}/deploy`);
    await onWorkflowFinished({ repo: REPO, kind: 'release', conclusion: 'success', url: 'u' });
    expect(await board()).toMatchObject({ status: 'released', checklist: null });
    expect((await call('admin', 'post', '/admin/ops/releases', { project: 'Ops Portal' })).body.message).toMatch(/Nothing has been merged/);
    await mergedPr(4, 'SPX-4', 0);
    expect((await call('admin', 'post', '/admin/ops/releases', { project: 'Ops Portal' })).body.data.release.tickets).toEqual(['SPX-4']);
  });

  it('bugs found in production count against the release and the developer', async () => {
    const add = (body) => call('admin', 'post', `/admin/ops/releases/${release._id}/bugs`, body);
    expect((await add({ bugKey: 'SPX-99', ticketKey: 'spx-1' })).status).toBe(200);
    expect((await add({ bugKey: 'SPX-99', ticketKey: 'SPX-1' })).status).toBe(409);
    expect((await metrics({ days: 7 })).rows.find((r) => r.key === 'escapedBugs')).toMatchObject({ value: 1, ok: true });
    expect(await qualityInput('vishwa-dev', ago(48), new Date(Date.now() + 1000))).toMatchObject({ merged: 4, escaped: 1 });
    await onWorkflowFinished({ repo: REPO, kind: 'rollback', conclusion: 'success', url: 'u' });
    const all = (await call('admin', 'get', '/admin/ops/releases')).body.data.releases;
    expect(all.find((r) => r._id === release._id).status).toBe('rolled_back');
  });

  it('wrong ids are "not found"', async () => {
    expect((await call('tester', 'get', '/ops/testing/runs/abc')).status).toBe(404);
    expect((await call('admin', 'post', `/admin/ops/releases/${'a'.repeat(24)}/cancel`)).status).toBe(404);
  });
});

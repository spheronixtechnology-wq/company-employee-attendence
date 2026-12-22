'use strict';

/** Manual test cases and test runs. A failed check becomes a Jira bug; nobody signs off their own work. */
const { z } = require('zod');
const OpsTestCase = require('../../models/OpsTestCase');
const OpsTestRun = require('../../models/OpsTestRun');
const OpsRelease = require('../../models/OpsRelease');
const OpsPullRequest = require('../../models/OpsPullRequest');
const OpsTask = require('../../models/OpsTask');
const registry = require('../../integrations/registry');
const settingsService = require('../opsSettings.service');
const { writeAuditLog } = require('../audit.service');
const { roleFor } = require('./opsPeople.service');
const { OpsError, parseOrThrow } = require('./opsErrors');
const notify = require('./opsNotify.service');

// Kept for old imports; the real list comes from the "releases.projects" setting (getProjects).
const PROJECTS = ['Ops Portal', 'LMS'];
const project = z.string().trim().min(1).max(40);

/** Projects on the Testing and Releases pages: [{ name, repo, deploy: 'button'|'manual' }]. */
const getProjects = async (s = null) => {
  const all = s || (await settingsService.getAll());
  if (Array.isArray(all['releases.projects']) && all['releases.projects'].length) return all['releases.projects'];
  return [
    { name: 'Ops Portal', repo: all['releases.opsPortalRepo'] || null, deploy: 'button' },
    { name: 'LMS', repo: all['releases.lmsRepo'] || null, deploy: 'manual' },
  ];
};

const assertProject = async (name) => {
  const list = await getProjects();
  if (!list.some((p) => p.name === name)) throw new OpsError(`Unknown project "${name}". Add it under Ops Settings → releases.projects.`);
};
const jiraKey = z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9]{0,9}-\d{1,7}$/, 'must look like SPX-12');
const id = z.string().regex(/^[a-f0-9]{24}$/);

const caseBody = z.object({
  code: z.string().trim().min(2).max(20),
  project,
  module: z.string().trim().min(1).max(60),
  title: z.string().trim().min(3).max(200),
  preconditions: z.string().trim().max(500).default(''),
  steps: z.array(z.string().trim().min(1).max(300)).min(1, 'add at least one step').max(30),
  expected: z.string().trim().min(1, 'say what should happen').max(1000),
  priority: z.enum(['P1', 'P2', 'P3']).default('P2'),
  isActive: z.boolean().default(true),
});

const runBody = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('ticket'), project, jiraKey, caseIds: z.array(id).max(100).default([]), extra: z.array(z.string().trim().min(3).max(200)).max(30).default([]) }),
  z.object({ kind: z.literal('regression'), project }),
]);

const resultBody = z.object({ status: z.enum(['pass', 'fail', 'blocked']), note: z.string().trim().max(1000).nullable().optional(), bugKey: jiraKey.nullable().optional() });

/** Admins, team leads and the technical team test. Others get a clear refusal. */
const assertTester = async (user) => {
  const s = await settingsService.getAll();
  if (!s['modules.testing']) throw new OpsError('Testing is switched off. The admin can turn it on in Ops Settings.', 403);
  if (['admin', 'manager'].includes(user.role) || roleFor(user, s) === 'technical') return s;
  throw new OpsError('Only the technical team can open testing.', 403);
};

const listCases = async (user) => {
  await assertTester(user);
  return OpsTestCase.find().sort({ project: 1, code: 1 }).lean();
};

const saveCase = async (user, body, caseId = null) => {
  await assertTester(user);
  const data = { ...parseOrThrow(caseBody, body), updatedBy: user._id };
  await assertProject(data.project);
  try {
    const doc = caseId ? await OpsTestCase.findByIdAndUpdate(caseId, { $set: data }, { new: true, runValidators: true }) : await OpsTestCase.create(data);
    if (!doc) throw new OpsError('Test case not found.', 404);
    return doc.toObject();
  } catch (err) {
    if (err.code === 11000) throw new OpsError(`${data.code.toUpperCase()} is already used by another test case.`, 409);
    throw err;
  }
};

/** Adds the 40 cases that ship with the portal. Never overwrites a case you changed. */
const addStarterCases = async (user) => {
  await assertTester(user);
  const ops = require('../../data/test-cases.json').map(({ id: code, ...c }) => ({ updateOne: { filter: { code }, update: { $setOnInsert: { ...c, code, isActive: true, updatedBy: user._id } }, upsert: true } }));
  const res = await OpsTestCase.bulkWrite(ops);
  return { added: res.upsertedCount };
};

const listRuns = async (user) => {
  await assertTester(user);
  const runs = await OpsTestRun.find().sort({ createdAt: -1 }).limit(50).populate('startedBy finishedBy', 'name').lean();
  return runs.map(({ results, ...r }) => ({ ...r, counts: results.reduce((a, x) => ({ ...a, [x.status]: (a[x.status] || 0) + 1 }), {}), total: results.length }));
};

const getRun = async (user, runId) => {
  await assertTester(user);
  const run = await OpsTestRun.findById(runId).populate('startedBy finishedBy', 'name').lean();
  if (!run) throw new OpsError('Test run not found.', 404);
  return run;
};

const assertNotOwnWork = async (user, key) => {
  if (!key || !user.githubUsername) return;
  const own = await OpsPullRequest.exists({ keys: key, author: new RegExp(`^${user.githubUsername.replace(/[^A-Za-z0-9-]/g, '')}$`, 'i') });
  if (own) throw new OpsError(`You wrote the code for ${key}, so someone else must test it.`, 403);
};

const startRun = async (user, body) => {
  await assertTester(user);
  const input = parseOrThrow(runBody, body);
  await assertProject(input.project);
  const copy = (c) => ({ code: c.code, title: c.title, steps: c.steps, expected: c.expected });
  let results;
  let extra = {};
  if (input.kind === 'ticket') {
    await assertNotOwnWork(user, input.jiraKey);
    const cases = await OpsTestCase.find({ _id: { $in: input.caseIds }, isActive: true }).sort({ code: 1 }).lean();
    results = [...input.extra.map((title) => ({ title })), ...cases.map(copy)];
    if (!results.length) throw new OpsError('Add at least one check.');
    extra = { jiraKey: input.jiraKey };
  } else {
    const release = await OpsRelease.findOne({ project: input.project, status: 'preparing' }).lean();
    if (!release) throw new OpsError(`There is no ${input.project} release being prepared. The admin starts one on the Releases page.`);
    results = (await OpsTestCase.find({ project: input.project, priority: 'P1', isActive: true }).sort({ code: 1 }).lean()).map(copy);
    if (!results.length) throw new OpsError(`There are no P1 test cases for ${input.project} yet.`);
    extra = { releaseId: release._id, commit: release.commit };
  }
  return (await OpsTestRun.create({ project: input.project, kind: input.kind, ...extra, results, startedBy: user._id })).toObject();
};

/** Creates the Jira bug for a failed check. Returns null when Jira is off or down; the tester then types the key. */
const createBug = async (run, check, note, s) => {
  const projectKey = s['testing.bugProject'] || (run.jiraKey || '').split('-')[0] || (process.env.JIRA_PROJECT_KEYS || '').split(',')[0].trim();
  if (!projectKey) return null;
  try {
    const jira = await registry.getAdapter('jira');
    const steps = check.steps.map((x, i) => `${i + 1}. ${x}`);
    const bug = await jira.createBug({
      projectKey,
      summary: `[${run.project}] ${check.title}`,
      lines: ['Found in a manual test run on staging.', ...steps, `Expected: ${check.expected || 'see the ticket'}`, `What happened: ${note}`],
      relatesTo: run.jiraKey,
    });
    return bug.key;
  } catch (err) {
    if (err.name === 'AdapterError' || err.name === 'AdapterOffError') return null;
    throw err;
  }
};

const saveResult = async (user, runId, resultId, body) => {
  const s = await assertTester(user);
  const input = parseOrThrow(resultBody, body);
  const run = await OpsTestRun.findById(runId);
  const check = run && run.results.id(resultId);
  if (!check) throw new OpsError('This check was not found.', 404);
  if (run.status !== 'open') throw new OpsError('This run is finished and cannot be changed.', 409);
  if (input.status !== 'pass' && !input.note) throw new OpsError('Say what happened.');
  const bugKey = input.status === 'fail' ? input.bugKey || check.bugKey || (await createBug(run, check, input.note, s)) : null;
  // a targeted update, so two testers can work in the same run
  await OpsTestRun.updateOne(
    { _id: runId, status: 'open', 'results._id': resultId },
    { $set: { 'results.$.status': input.status, 'results.$.note': input.note || null, 'results.$.bugKey': bugKey, 'results.$.by': user.name, 'results.$.at': new Date() } },
  );
  return getRun(user, runId);
};

const finishRun = async (user, runId, { verifyMany }) => {
  await assertTester(user);
  const run = await OpsTestRun.findById(runId);
  if (!run) throw new OpsError('Test run not found.', 404);
  if (run.status !== 'open') throw new OpsError('This run is already finished.', 409);
  await assertNotOwnWork(user, run.jiraKey);
  const left = run.results.filter((r) => r.status === 'pending').length;
  if (left) throw new OpsError(`${left} check${left === 1 ? ' has' : 's have'} no result yet.`);
  const noBug = run.results.filter((r) => r.status === 'fail' && !r.bugKey);
  if (noBug.length) throw new OpsError(`Add the Jira bug for: ${noBug.map((r) => r.title).join(', ')}.`);
  run.status = 'finished';
  run.passed = run.results.every((r) => r.status === 'pass');
  run.finishedBy = user._id;
  run.finishedAt = new Date();
  await run.save();
  await writeAuditLog({ action: 'OPS_TEST_RUN_FINISHED', performedBy: user, targetCollection: 'opstestruns', targetId: run._id, metadata: { kind: run.kind, jiraKey: run.jiraKey, passed: run.passed } });
  const what = run.jiraKey || `${run.project} regression`;
  await notify.channel(run.passed ? `:white_check_mark: ${what}: manual test passed (${user.name})` : `:x: ${what}: manual test failed. Bugs: ${run.results.map((r) => r.bugKey).filter(Boolean).join(', ') || 'none, some checks were blocked'}`);
  if (run.jiraKey) {
    const tasks = await OpsTask.find({ jiraKey: run.jiraKey, status: 'done', 'verification.final': false }).select('_id').lean();
    if (tasks.length) await verifyMany(tasks.map((t) => t._id));
  }
  return getRun(user, runId);
};

/** Finished runs for a ticket, newest first (used by the tests.runRecorded check). */
const finishedRunsFor = (key) => OpsTestRun.find({ jiraKey: key, status: 'finished' }).sort({ finishedAt: -1 }).lean();

module.exports = { PROJECTS, getProjects, listCases, saveCase, addStarterCases, listRuns, getRun, startRun, saveResult, finishRun, finishedRunsFor };

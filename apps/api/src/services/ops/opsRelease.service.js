'use strict';

/**
 * Release board (admin only). A release collects every pull request merged since the last one, shows a checklist,
 * and starts the "Release to production" workflow. GitHub still asks the release approver before anything is deployed.
 */
const OpsRelease = require('../../models/OpsRelease');
const OpsTestRun = require('../../models/OpsTestRun');
const OpsPullRequest = require('../../models/OpsPullRequest');
const OpsPipelineRun = require('../../models/OpsPipelineRun');
const registry = require('../../integrations/registry');
const settingsService = require('../opsSettings.service');
const { writeAuditLog } = require('../audit.service');
const { OpsError } = require('./opsErrors');
const notify = require('./opsNotify.service');
const { getProjects } = require('./opsTesting.service');

const WORKFLOW = 'deploy-prod.yml';
const OPEN = ['preparing', 'started'];

const projectInfo = async (project) => {
  const p = (await getProjects()).find((x) => x.name === project);
  if (!p) throw new OpsError('Unknown project.');
  return p;
};

const repoFor = async (project) => {
  const { repo } = await projectInfo(project);
  if (!repo) throw new OpsError(`Set the ${project} repo in Ops Settings first.`);
  return repo;
};

/** What has been merged since the last release of this project. */
const contents = async (project) => {
  const repo = await repoFor(project);
  const last = await OpsRelease.findOne({ project, status: 'released' }).sort({ releasedAt: -1 }).lean();
  const prs = await OpsPullRequest.find({ repo, state: 'merged', mergeSha: { $ne: null }, ...(last ? { mergedAt: { $gt: last.includesUntil } } : {}) }).sort({ mergedAt: -1 }).lean();
  if (!prs.length) throw new OpsError(`Nothing has been merged in ${repo} since the last release.`);
  return { repo, commit: prs[0].mergeSha, includesUntil: prs[0].mergedAt, tickets: [...new Set(prs.flatMap((p) => p.keys))].sort(), pullRequests: prs.map((p) => p.number).sort((a, b) => a - b) };
};

const item = (key, label, problems, okText) => ({ key, label, ok: problems.length === 0, detail: problems.length ? problems.join(' ') : okText });

/** The checklist. Every line comes from recorded data; nobody ticks it by hand. */
const checklist = async (release) => {
  const { pullRequestsFor, isApproved } = require('./opsPipeline.service');
  const [prs, regression, staging, runs] = await Promise.all([
    OpsPullRequest.find({ repo: release.repo, number: { $in: release.pullRequests } }).lean(),
    OpsTestRun.findOne({ releaseId: release._id, status: 'finished' }).sort({ finishedAt: -1 }).lean(),
    OpsPipelineRun.exists({ repo: release.repo, kind: 'staging', sha: release.commit, conclusion: 'success' }),
    OpsTestRun.find({ jiraKey: { $in: release.tickets }, status: 'finished' }).sort({ finishedAt: -1 }).lean(),
  ]);
  const untested = [];
  const open = [];
  const red = new Set();
  for (const ticket of release.tickets) {
    const run = runs.find((r) => r.jiraKey === ticket);
    if (!run) untested.push(`${ticket} has no finished test run.`);
    else if (!run.passed) untested.push(`${ticket} failed its last test run.`);
    for (const p of await pullRequestsFor(ticket)) {
      if (p.state === 'open') open.push(`#${p.number} for ${ticket} is still open.`);
      if (p.state === 'merged' && release.pullRequests.includes(p.number) && p.ci !== 'passed') red.add(`#${p.number} has no green CI run.`);
    }
  }
  const noKey = prs.filter((p) => !p.keys.length).map((p) => `#${p.number} has no Jira ticket.`);
  const regressionProblem = !regression ? ['No finished regression run.'] : regression.commit !== release.commit ? ['The regression run tested an older version.'] : !regression.passed ? ['The last regression run had failures.'] : [];
  return [
    item('tickets', 'Every change has a ticket, and no work is half merged', [...noKey, ...open], `${release.tickets.length} ticket(s)`),
    item('approved', 'Every pull request was approved by someone else', prs.filter((p) => !isApproved(p)).map((p) => `#${p.number} was not approved.`), 'All approved'),
    item('ci', 'CI passed', [...red], 'All green'),
    item('tested', 'Every ticket passed its manual test', untested, 'All passed'),
    item('staging', 'This version is running on staging', staging ? [] : ['No successful staging deploy of this version yet.'], 'Yes'),
    item('regression', 'The full regression run passed on this version', regressionProblem, 'Passed'),
  ];
};

const withChecklist = async (r) => ({ ...r, checklist: OPEN.includes(r.status) ? await checklist(r) : null });

const list = async () => {
  const rows = await OpsRelease.find().sort({ createdAt: -1 }).limit(30).lean();
  return Promise.all(rows.map(withChecklist));
};

const audit = (user, action, release, metadata = {}) => writeAuditLog({ action, performedBy: user, targetCollection: 'opsreleases', targetId: release._id, metadata: { project: release.project, commit: release.commit, ...metadata } });

const create = async (user, project) => {
  try {
    const doc = await OpsRelease.create({ project, ...(await contents(project)), createdBy: user._id });
    await audit(user, 'OPS_RELEASE_PREPARED', doc);
    return withChecklist(doc.toObject());
  } catch (err) {
    if (err.code === 11000) throw new OpsError(`A ${project} release is already open. Finish or cancel it first.`, 409);
    throw err;
  }
};

/** Changes a release only while it is in one of `from`, so two clicks cannot both win. */
const move = async (id, from, set) => {
  const doc = await OpsRelease.findOneAndUpdate({ _id: id, status: { $in: from } }, { $set: { ...set, ...(set.status ? { isOpen: OPEN.includes(set.status) } : {}) } }, { new: true }).lean();
  if (doc) return doc;
  if (!(await OpsRelease.exists({ _id: id }))) throw new OpsError('Release not found.', 404);
  throw new OpsError('This release has moved on. Reload the page.', 409);
};

const refresh = async (id) => {
  const r = await OpsRelease.findById(id).lean();
  if (!r) throw new OpsError('Release not found.', 404);
  return withChecklist(await move(id, ['preparing'], { ...(await contents(r.project)), lastError: null }));
};

const cancel = async (user, id) => {
  // also from "started": if GitHub's message never arrives, the board must not stay stuck
  const doc = await move(id, ['preparing', 'started'], { status: 'cancelled' });
  await audit(user, 'OPS_RELEASE_CANCELLED', doc);
  return doc;
};

const assertReady = async (id) => {
  const r = await OpsRelease.findById(id).lean();
  if (!r) throw new OpsError('Release not found.', 404);
  const missing = (await checklist(r)).filter((c) => !c.ok);
  if (missing.length) throw new OpsError(`Not ready: ${missing.map((c) => c.label.toLowerCase()).join('; ')}.`, 409);
  return r;
};

const deploy = async (user, id) => {
  const r = await assertReady(id);
  if ((await projectInfo(r.project)).deploy === 'manual') throw new OpsError(`${r.project} is released on its own server. Run the command, then press "Mark as released".`);
  const run = await OpsTestRun.findOne({ releaseId: r._id, status: 'finished' }).sort({ finishedAt: -1 }).populate('finishedBy', 'name').lean();
  const started = await move(id, ['preparing'], { status: 'started', startedAt: new Date(), lastError: null });
  try {
    const github = await registry.getAdapter('github');
    await github.startWorkflow({ repo: r.repo, workflow: WORKFLOW, ref: 'main', inputs: { commit: r.commit, tested_by: (run.finishedBy && run.finishedBy.name) || 'unknown' } });
  } catch (err) {
    await move(id, ['started'], { status: 'preparing', startedAt: null, lastError: err.message });
    if (err.name === 'AdapterError' || err.name === 'AdapterOffError') throw new OpsError(`The release was not started. ${err.message}`, 502);
    throw err;
  }
  await audit(user, 'OPS_RELEASE_STARTED', started);
  return withChecklist(started);
};

/** For the LMS, which is deployed by a script on its server. */
const markReleased = async (user, id) => {
  const r = await assertReady(id);
  if ((await projectInfo(r.project)).deploy !== 'manual') throw new OpsError('This project is released with the Deploy button.');
  const doc = await move(id, ['preparing'], { status: 'released', releasedAt: new Date() });
  await audit(user, 'OPS_RELEASE_MARKED', doc);
  return doc;
};

/** Called when GitHub reports that a release or rollback workflow finished. */
const onWorkflowFinished = async ({ repo, kind, conclusion, url }) => {
  if (kind === 'release') {
    const ok = conclusion === 'success';
    const set = ok ? { status: 'released', isOpen: false, releasedAt: new Date(), lastError: null } : { status: 'preparing', startedAt: null, lastError: `The release workflow ended as "${conclusion}". See ${url}` };
    const doc = await OpsRelease.findOneAndUpdate({ repo, status: 'started' }, { $set: set }, { new: true });
    if (doc) await notify.channel(ok ? `:rocket: ${doc.project} released: ${doc.tickets.join(', ')}` : `:x: ${doc.project} release did not go through. ${url}`);
  }
  if (kind === 'rollback' && conclusion === 'success') {
    await OpsRelease.findOneAndUpdate({ repo, status: 'released' }, { $set: { status: 'rolled_back' } }, { sort: { releasedAt: -1 } });
  }
};

const addEscapedBug = async (user, id, { bugKey, ticketKey }) => {
  const KEY = /^[A-Z][A-Z0-9]{0,9}-\d{1,7}$/;
  const bug = String(bugKey || '').trim().toUpperCase();
  const ticket = String(ticketKey || '').trim().toUpperCase();
  if (!KEY.test(bug) || !KEY.test(ticket)) throw new OpsError('Give the bug and the ticket that caused it, like SPX-12.');
  const doc = await OpsRelease.findOneAndUpdate({ _id: id, status: { $in: ['released', 'rolled_back'] }, 'escapedBugs.bugKey': { $ne: bug } }, { $push: { escapedBugs: { bugKey: bug, ticketKey: ticket, at: new Date() } } }, { new: true }).lean();
  if (!doc) throw new OpsError('This bug is already listed, or the release is not live yet.', 409);
  await audit(user, 'OPS_ESCAPED_BUG_ADDED', doc, { bugKey: bug, ticketKey: ticket });
  return doc;
};

module.exports = { list, create, refresh, cancel, deploy, markReleased, onWorkflowFinished, addEscapedBug, checklist };

'use strict';

/**
 * Runs the verification engine on Done tasks, records evidence and history, and handles human review.
 */
const OpsTask = require('../../models/OpsTask');
const OpsEvidence = require('../../models/OpsEvidence');
const OpsVerification = require('../../models/OpsVerification');
const User = require('../../models/User');
const registry = require('../../integrations/registry');
const settingsService = require('../opsSettings.service');
const { writeAuditLog } = require('../audit.service');
const { runChecks } = require('./verification/checks');
const { decide } = require('./verification/engine');
const { OpsError } = require('./opsErrors');
const { assertCanSee } = require('./opsPeople.service');
const { nowIn, addDays } = require('./opsTime');
const opsLog = require('./opsLog.service');
const notify = require('./opsNotify.service');
const pipeline = require('./opsPipeline.service');

const lookups = {
  pullRequests: pipeline.pullRequestsFor,
  testRuns: (key) => require('./opsTesting.service').finishedRunsFor(key),
  /** Hand-over proof for a task's ticket, counting only presses on or after the task's day (office time). */
  async handovers(key, userId, day) {
    const since = day ? require('./opsTime').zonedStart(day, (await settingsService.getAll())['schedule.timezone']) : null;
    return require('./opsHandover.service').handoverProof(key, userId, { since });
  },
  /** A webhook-stored Razorpay payment, if any. */
  async storedPayment(paymentId) {
    const ev = await OpsEvidence.findOne({ source: 'razorpay', refId: paymentId, taskId: null }).lean();
    return ev ? ev.payload : null;
  },
  /** Another person's (or another task's) earlier claim of the same payment. */
  async otherClaimOfPayment(task) {
    const other = await OpsTask.findOne({
      _id: { $ne: task._id },
      'claim.paymentId': task.claim.paymentId,
      status: 'done',
      $nor: [{ 'verification.final': true, 'verification.result': 'flagged' }],
      createdAt: { $lte: task.createdAt || new Date() },
    })
      .populate('userId', 'name')
      .lean();
    return other ? { name: (other.userId && other.userId.name) || 'someone', day: other.day } : null;
  },
};

const saveEvidence = async (task, checks) => {
  for (const c of checks) {
    for (const ev of c.evidence || []) {
      await OpsEvidence.updateOne(
        { source: ev.source, refId: ev.refId, taskId: task._id },
        { $set: { userId: task.userId, day: task.day, payload: ev.payload, fetchedAt: new Date() } },
        { upsert: true },
      );
    }
  }
};

/**
 * Re-checks one task. Skips tasks that are not Done or were already reviewed by a person.
 * @returns {Promise<{ result, reason, changed }|null>}
 */
const verifyTask = async (taskId, { settings = null } = {}) => {
  const task = await OpsTask.findById(taskId);
  if (!task || task.status !== 'done' || task.verification.final) return null;
  const s = settings || (await settingsService.getAll());
  const user = await User.findById(task.userId).select('name email jiraAccountId githubUsername callsAgentId').lean();
  const rule = (s['modules.pipelineChecks'] && s['verification.pipelineRules'][task.type]) || s['verification.rules'][task.type];
  const checks = rule ? await runChecks(rule.requires, { task: task.toObject(), user: user || {}, getAdapter: registry.getAdapter, lookups }) : [];
  const { result, reason } = decide(checks);
  await saveEvidence(task, checks);

  const before = task.verification.result;
  task.set('verification.result', result);
  task.set('verification.reason', reason);
  task.set('verification.checks', checks.map(({ check, outcome, reason: r }) => ({ check, outcome, reason: r })));
  task.set('verification.checkedAt', new Date());
  task.set('verification.attempts', (task.verification.attempts || 0) + 1);
  await task.save();

  const changed = before !== result;
  if (changed) {
    await OpsVerification.create({ taskId: task._id, userId: task.userId, result, reason, checks: task.verification.checks, by: 'system' });
  }
  return { result, reason, changed, checks };
};

const verifyMany = async (ids) => {
  const s = await settingsService.getAll();
  const out = [];
  for (const id of ids) {
    try {
      out.push(await verifyTask(id, { settings: s }));
    } catch (err) {
      console.error('[ops] verification failed for task', String(id), err.message);
      out.push(null);
    }
  }
  return out;
};

/**
 * Sync job: re-checks every Done task that no person has reviewed yet, from the last `retryDays` days.
 * Proof that shows up later (a ticket moved to Done, a webhook) turns flagged/review into verified.
 */
const runSync = async ({ now = new Date() } = {}) => {
  const s = await settingsService.getAll();
  if (!s['modules.verification']) {
    await opsLog.record('verification', 'sync', { status: 'off', stats: { skipped: 'module off' } });
    return { skipped: true };
  }
  const { day } = nowIn(s['schedule.timezone'], now);
  const from = addDays(day, -s['verification.retryDays']);
  const tasks = await OpsTask.find({ status: 'done', 'verification.final': false, day: { $gte: from, $lte: day } }).select('_id').lean();
  const results = await verifyMany(tasks.map((t) => t._id));
  const stats = { checked: tasks.length, verified: 0, review: 0, flagged: 0, failed: 0 };
  const sourceTrouble = {};
  for (const r of results) {
    if (!r) {
      stats.failed += 1;
      continue;
    }
    stats[r.result] += 1;
    for (const c of r.checks || []) {
      if (c.outcome === 'unavailable') {
        const src = c.check.split('.')[0];
        sourceTrouble[src] = c.reason;
      }
    }
  }
  await opsLog.record('verification', 'sync', { status: stats.failed ? 'partial' : 'ok', stats });
  for (const src of ['jira', 'github', 'calls', 'razorpay', 'lms']) {
    const mode = await registry.getMode(src);
    if (mode === 'off') continue;
    await opsLog.record(src, 'verification', sourceTrouble[src] ? { status: 'error', error: sourceTrouble[src] } : { status: 'ok' });
  }
  return stats;
};

const loadForReview = async (viewer, taskId) => {
  const task = await OpsTask.findById(taskId);
  if (!task) throw new OpsError('Task not found.', 404);
  await assertCanSee(viewer, task.userId);
  return task;
};

/**
 * A person's decision on a Done task (normally one in Needs review or Flagged).
 * approve -> verified (final), reject -> flagged (final) + Slack message with the reason.
 */
const reviewTask = async (viewer, taskId, { decision, note }, { ipAddress = null } = {}) => {
  if (!['approve', 'reject'].includes(decision)) throw new OpsError('Decision must be approve or reject.');
  if (decision === 'reject' && !(note && note.trim())) throw new OpsError('Give a reason when rejecting; the employee will see it.');
  const task = await loadForReview(viewer, taskId);
  if (task.status !== 'done') throw new OpsError('Only tasks marked Done can be approved or rejected.', 409);
  const result = decision === 'approve' ? 'verified' : 'flagged';
  const reason = decision === 'approve' ? `Approved by ${viewer.name}${note ? `: ${note}` : '.'}` : `Rejected by ${viewer.name}: ${note}`;
  const before = task.verification.result;
  task.set('verification.result', result);
  task.set('verification.reason', reason);
  task.set('verification.final', true);
  task.set('verification.reviewedBy', viewer._id);
  task.set('verification.reviewedAt', new Date());
  task.set('verification.reviewNote', note || null);
  await task.save();
  await OpsVerification.create({ taskId: task._id, userId: task.userId, result, reason, checks: task.verification.checks, by: 'human', reviewedBy: viewer._id, reviewedAt: new Date() });
  await writeAuditLog({
    action: decision === 'approve' ? 'OPS_TASK_APPROVED' : 'OPS_TASK_REJECTED',
    performedBy: viewer,
    targetCollection: 'tasks',
    targetId: task._id,
    targetUserId: task.userId,
    teamId: task.teamId,
    reason: note || null,
    ipAddress,
    metadata: { before, after: result, day: task.day, title: task.title },
  });
  if (decision === 'reject') {
    const owner = await User.findById(task.userId).select('name email').lean();
    if (owner) await notify.taskRejected(owner, task, note);
  }
  return task.toObject();
};

/** Team lead approval for work that needs it (content by default). Re-runs verification afterwards. */
const leadDecision = async (viewer, taskId, { decision, note }, { ipAddress = null } = {}) => {
  if (!['approve', 'reject'].includes(decision)) throw new OpsError('Decision must be approve or reject.');
  if (decision === 'reject' && !(note && note.trim())) throw new OpsError('Say what needs rework.');
  const task = await loadForReview(viewer, taskId);
  if (task.leadApproval.status === 'none') throw new OpsError('This task does not need team lead approval.', 409);
  task.leadApproval = { status: decision === 'approve' ? 'approved' : 'rejected', by: viewer._id, at: new Date(), note: note || null };
  await task.save();
  await writeAuditLog({
    action: decision === 'approve' ? 'OPS_LEAD_APPROVED' : 'OPS_LEAD_REWORK',
    performedBy: viewer,
    targetCollection: 'tasks',
    targetId: task._id,
    targetUserId: task.userId,
    teamId: task.teamId,
    reason: note || null,
    ipAddress,
    metadata: { day: task.day, title: task.title },
  });
  if (decision === 'reject') {
    const owner = await User.findById(task.userId).select('name email').lean();
    if (owner) await notify.reworkRequested(owner, task, note);
  }
  await verifyTask(task._id);
  return (await OpsTask.findById(task._id).lean());
};

const addComment = async (viewer, taskId, text) => {
  const clean = String(text || '').trim();
  if (!clean) throw new OpsError('Write a comment first.');
  if (clean.length > 1000) throw new OpsError('Comments can be up to 1000 characters.');
  const task = await loadForReview(viewer, taskId);
  task.comments.push({ by: viewer._id, byName: viewer.name, text: clean, at: new Date() });
  await task.save();
  return task.toObject();
};

/** Blockers: assign someone to help, or mark resolved. */
const updateBlocker = async (viewer, taskId, { action, ownerId = null }, { ipAddress = null } = {}) => {
  const task = await loadForReview(viewer, taskId);
  if (task.blocker.status === 'none') throw new OpsError('This task has no blocker.', 409);
  if (action === 'assign') {
    const owner = await User.findById(ownerId).select('name email isActive').lean();
    if (!owner || !owner.isActive) throw new OpsError('Pick an active person to help.', 404);
    task.set('blocker.ownerId', owner._id);
    await notify.dm(owner, `Please help with a blocker on "${task.title}" (${task.day}): ${task.blockerReason || ''}`);
  } else if (action === 'resolve') {
    task.set('blocker.status', 'resolved');
    task.set('blocker.resolvedAt', new Date());
  } else {
    throw new OpsError('Action must be assign or resolve.');
  }
  await task.save();
  await writeAuditLog({ action: 'OPS_BLOCKER_UPDATED', performedBy: viewer, targetCollection: 'tasks', targetId: task._id, targetUserId: task.userId, ipAddress, metadata: { action, ownerId } });
  return task.toObject();
};

module.exports = { verifyTask, verifyMany, runSync, reviewTask, leadDecision, addComment, updateBlocker, lookups };

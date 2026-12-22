'use strict';

/**
 * Daily plan, work log and EOD report.
 *
 * Morning:   submitPlan()     3-6 tasks by the plan deadline (late plans are allowed and marked late)
 * Day:       updateTask()     status Done / Partly / Blocked, notes, claims; Blocked opens a help request
 * Evening:   submitEod()      every task gets a final status; Done tasks go to the verification engine
 */
const { z } = require('zod');
const OpsDailyPlan = require('../../models/OpsDailyPlan');
const OpsTask = require('../../models/OpsTask');
const settingsService = require('../opsSettings.service');
const { nowIn, isAfter, isWorkingDay } = require('./opsTime');
const { OpsError, parseOrThrow } = require('./opsErrors');
const { roleFor, usesPlan, minTasksFor } = require('./opsPeople.service');

const JIRA_KEY = /^[A-Z][A-Z0-9]{0,9}-\d{1,7}$/;
const PAYMENT_ID = /^pay_[A-Za-z0-9]{6,40}$/;
const OBJECT_ID = /^[a-f0-9]{24}$/;

const count = z.number().int().min(0).max(10000).nullable().optional();
const text = (max) => z.string().trim().max(max).nullable().optional();

const jiraKey = z
  .string()
  .trim()
  .transform((s) => s.toUpperCase())
  .refine((s) => s === '' || JIRA_KEY.test(s), 'must look like SPX-12')
  .transform((s) => s || null)
  .nullable()
  .optional();

const planTask = z.object({
  id: z.string().regex(OBJECT_ID).optional(),
  title: z.string().trim().min(2, 'needs at least 2 characters').max(200),
  type: z.string().trim().min(1),
  source: z.enum(['jira', 'manual']).default('manual'),
  jiraKey,
  expectedProof: text(300),
  estimateHours: z.number().min(0).max(24).nullable().optional(),
  target: z.object({ calls: count, followUps: count, demoBookings: count }).partial().optional(),
});

const planBody = z.object({ tasks: z.array(planTask).min(1).max(20) });

const claim = z
  .object({
    calls: count,
    followUps: count,
    demoBookings: count,
    paymentId: z
      .string()
      .trim()
      .refine((s) => s === '' || PAYMENT_ID.test(s), 'must be a Razorpay payment ID like pay_Abc123XYZ')
      .transform((s) => s || null)
      .nullable()
      .optional(),
    amount: z.number().positive().max(10000000).nullable().optional(),
  })
  .partial();

const status = z.enum(['done', 'partly', 'blocked']);

const taskUpdate = z
  .object({
    status: z.enum(['planned', 'done', 'partly', 'blocked']).optional(),
    blockerReason: text(500),
    note: text(1000),
    claim: claim.optional(),
    jiraKey,
  })
  .strict();

const eodTask = z.object({
  id: z.string().regex(OBJECT_ID).optional(),
  // only for extra (unplanned) tasks:
  title: z.string().trim().min(2).max(200).optional(),
  type: z.string().trim().optional(),
  status,
  blockerReason: text(500),
  note: text(1000),
  claim: claim.optional(),
  jiraKey,
});

const eodBody = z.object({ tasks: z.array(eodTask).min(1).max(30), note: text(2000) });

const typeKeys = (s) => s['plan.taskTypes'].map((t) => t.key);

const assertType = (s, type, where) => {
  if (!typeKeys(s).includes(type)) {
    throw new OpsError(`${where}: unknown task type "${type}". Use one of: ${typeKeys(s).join(', ')}.`);
  }
};

/** Claims a Done task must carry, by type. Returns an error sentence or null. */
const missingClaim = (type, c = {}) => {
  if (type === 'calls' && (c.calls === null || c.calls === undefined)) return 'enter how many calls you made';
  if (type === 'admission' && (!c.paymentId || !c.amount)) return 'enter the Razorpay payment ID and the amount';
  return null;
};

const needsLeadApproval = (s, type) => {
  const rule = s['verification.rules'][type];
  return !!(rule && rule.requires.includes('lead.approved'));
};

const ctxNow = (ctx) => (ctx && ctx.now) || new Date();

const loadDay = async (userId, day) => {
  const plan = await OpsDailyPlan.findOne({ userId, day }).lean();
  const tasks = plan ? await OpsTask.find({ planId: plan._id }).sort({ order: 1, createdAt: 1 }).lean() : [];
  return { plan, tasks };
};

/** What the employee's "My day" screen needs. */
const getToday = async (user, ctx = {}) => {
  const s = await settingsService.getAll();
  const tz = s['schedule.timezone'];
  const { day, hhmm } = nowIn(tz, ctxNow(ctx));
  const targetDay = ctx.day || day;
  const role = roleFor(user, s);
  const { plan, tasks } = await loadDay(user._id, targetDay);
  const targets = role === 'marketing' ? s['targets.marketing.daily'] : null;
  return {
    day: targetDay,
    now: hhmm,
    isWorkingDay: isWorkingDay(targetDay, s['schedule.workingDays']),
    enabled: s['modules.dailyPlan'],
    role,
    // My Day shows only the Jira ticket board for this person (plan.boardOnlyRoles)
    boardOnly: !usesPlan(user, s),
    rules: {
      minTasks: minTasksFor(user, s),
      maxTasks: s['plan.maxTasks'],
      planDeadline: s['schedule.planDeadline'],
      eodDeadline: s['schedule.eodDeadline'],
      taskTypes: s['plan.taskTypes'],
      needsLeadApproval: typeKeys(s).filter((t) => needsLeadApproval(s, t)),
    },
    targets,
    suggestedTasks:
      role === 'marketing' && targets
        ? [{ title: 'Calls and follow-ups', type: 'calls', source: 'manual', expectedProof: 'Spheronix Calls daily summary', target: { ...targets } }]
        : [],
    plan,
    tasks,
  };
};

const assertModuleOn = (s) => {
  if (!s['modules.dailyPlan']) throw new OpsError('Daily plans are switched off. The admin can turn them on in Ops Settings.', 403);
};

const submitPlan = async (user, body, ctx = {}) => {
  const s = await settingsService.getAll();
  assertModuleOn(s);
  const input = parseOrThrow(planBody, body);
  const { day, hhmm } = nowIn(s['schedule.timezone'], ctxNow(ctx));

  if (!usesPlan(user, s)) throw new OpsError('Your team does not use daily plans. Your work shows on the ticket board.', 403);
  const minTasks = minTasksFor(user, s);
  if (input.tasks.length < minTasks || input.tasks.length > s['plan.maxTasks']) {
    throw new OpsError(`Plan ${minTasks} to ${s['plan.maxTasks']} tasks (you have ${input.tasks.length}).`);
  }
  input.tasks.forEach((t, i) => {
    assertType(s, t.type, `Task ${i + 1}`);
    if (t.source === 'jira' && !t.jiraKey) throw new OpsError(`Task ${i + 1}: pick the Jira ticket, or set the source to manual.`);
  });

  let plan = await OpsDailyPlan.findOne({ userId: user._id, day });
  if (plan && plan.eodSubmittedAt) throw new OpsError('Your EOD report for today is already submitted, so the plan is locked.', 409);
  const late = isAfter(hhmm, s['schedule.planDeadline']);
  const teamId = (user.teamId && (user.teamId._id || user.teamId)) || null;
  if (!plan) {
    plan = await OpsDailyPlan.create({ userId: user._id, teamId, day, submittedAt: ctxNow(ctx), late });
  } else if (late) {
    plan.editedAfterDeadline = true;
    await plan.save();
  }

  const existing = await OpsTask.find({ planId: plan._id, unplanned: false });
  const byId = new Map(existing.map((t) => [String(t._id), t]));
  const keep = new Set();
  for (const [order, t] of input.tasks.entries()) {
    const fields = {
      order,
      title: t.title,
      type: t.type,
      source: t.source,
      jiraKey: t.jiraKey || null,
      expectedProof: t.expectedProof || null,
      estimateHours: t.estimateHours === undefined ? null : t.estimateHours,
      target: { calls: null, followUps: null, demoBookings: null, ...(t.target || {}) },
    };
    if (t.id) {
      const doc = byId.get(t.id);
      if (!doc) throw new OpsError(`Task ${order + 1} is not part of today's plan.`, 404);
      doc.set(fields);
      await doc.save();
      keep.add(t.id);
    } else {
      await OpsTask.create({ ...fields, planId: plan._id, userId: user._id, teamId, day });
    }
  }
  const removeIds = existing.filter((t) => !keep.has(String(t._id))).map((t) => t._id);
  if (removeIds.length) await OpsTask.deleteMany({ _id: { $in: removeIds } });

  return loadDay(user._id, day);
};

const findOwnTask = async (user, taskId) => {
  if (!OBJECT_ID.test(String(taskId))) throw new OpsError('Task not found.', 404);
  const task = await OpsTask.findOne({ _id: taskId, userId: user._id });
  if (!task) throw new OpsError('Task not found.', 404);
  const plan = await OpsDailyPlan.findById(task.planId);
  return { task, plan };
};

const applyStatus = (s, task, { status: st, blockerReason, note, claim: c, jiraKey: jk }, now) => {
  if (jk !== undefined) task.jiraKey = jk;
  if (note !== undefined) task.note = note;
  if (c) task.set('claim', { ...((task.toObject().claim) || {}), ...c });
  if (st) {
    if (st === 'blocked' && !(blockerReason || task.blockerReason)) throw new OpsError(`"${task.title}": say what is blocking you.`);
    task.status = st;
  }
  if (blockerReason !== undefined) task.blockerReason = blockerReason;
  if (task.status === 'blocked') {
    if (task.blocker.status !== 'open') task.blocker = { status: 'open', ownerId: null, resolvedAt: null };
  } else if (task.blocker.status === 'open') {
    task.blocker = { status: 'resolved', ownerId: task.blocker.ownerId, resolvedAt: now };
  }
};

/** Work log update during the day. Returns { task, becameBlocked }. */
const updateTask = async (user, taskId, body, ctx = {}) => {
  const s = await settingsService.getAll();
  assertModuleOn(s);
  const input = parseOrThrow(taskUpdate, body);
  const { task, plan } = await findOwnTask(user, taskId);
  if (plan && plan.eodSubmittedAt) throw new OpsError('The EOD report for this day is submitted, so tasks are locked.', 409);
  const wasBlocked = task.status === 'blocked';
  applyStatus(s, task, input, ctxNow(ctx));
  await task.save();
  return { task: task.toObject(), becameBlocked: !wasBlocked && task.status === 'blocked' };
};

const setAttachment = async (user, taskId, attachment) => {
  const { task, plan } = await findOwnTask(user, taskId);
  if (plan && plan.eodSubmittedAt && task.verification.final) throw new OpsError('This task has already been reviewed.', 409);
  task.attachment = { ...attachment, uploadedAt: new Date() };
  await task.save();
  return task.toObject();
};

/**
 * EOD report. Every planned task needs a final status; extra work can be added.
 * Returns { plan, tasks, toVerify: [taskIds], blockedNow: [tasks] }.
 */
const submitEod = async (user, body, ctx = {}) => {
  const s = await settingsService.getAll();
  assertModuleOn(s);
  const input = parseOrThrow(eodBody, body);
  const now = ctxNow(ctx);
  const { day, hhmm } = nowIn(s['schedule.timezone'], now);

  const plan = await OpsDailyPlan.findOne({ userId: user._id, day });
  if (!plan) throw new OpsError('Submit your daily plan first, then the EOD report.', 400);
  if (plan.eodSubmittedAt) throw new OpsError('Your EOD report for today is already submitted.', 409);

  const tasks = await OpsTask.find({ planId: plan._id });
  const byId = new Map(tasks.map((t) => [String(t._id), t]));
  const seen = new Set();
  const extra = [];
  for (const [i, item] of input.tasks.entries()) {
    if (item.id) {
      if (!byId.has(item.id)) throw new OpsError(`Item ${i + 1} is not part of today's plan.`, 404);
      if (seen.has(item.id)) throw new OpsError(`Item ${i + 1} appears twice.`);
      seen.add(item.id);
    } else {
      if (!item.title || !item.type) throw new OpsError(`Item ${i + 1}: extra tasks need a title and a type.`);
      assertType(s, item.type, `Item ${i + 1}`);
      extra.push(item);
    }
  }
  const missing = tasks.filter((t) => !seen.has(String(t._id)));
  if (missing.length) throw new OpsError(`Give a status for every planned task. Missing: ${missing.map((t) => `"${t.title}"`).join(', ')}.`);

  const teamId = plan.teamId;
  let order = tasks.length;
  const docs = [];
  for (const item of input.tasks) {
    const doc = item.id ? byId.get(item.id) : new OpsTask({ planId: plan._id, userId: user._id, teamId, day, order: order++, unplanned: true, title: item.title, type: item.type, source: item.jiraKey ? 'jira' : 'manual' });
    const wasBlocked = doc.status === 'blocked';
    applyStatus(s, doc, item, now);
    if (doc.status === 'done') {
      const why = missingClaim(doc.type, doc.claim || {});
      if (why) throw new OpsError(`"${doc.title}": ${why}.`);
    }
    doc._becameBlocked = !wasBlocked && doc.status === 'blocked';
    docs.push(doc);
  }

  const toVerify = [];
  const blockedNow = [];
  for (const doc of docs) {
    if (doc.status === 'done') {
      if (needsLeadApproval(s, doc.type) && doc.leadApproval.status === 'none') doc.leadApproval = { status: 'pending' };
      if (!doc.verification.final) doc.set('verification.result', 'pending');
    } else if (!doc.verification.final) {
      doc.set('verification.result', null);
      doc.set('verification.checks', []);
    }
    if (doc._becameBlocked) blockedNow.push(doc);
    await doc.save();
    if (doc.status === 'done') toVerify.push(doc._id);
  }

  plan.eodSubmittedAt = now;
  plan.eodLate = isAfter(hhmm, s['schedule.eodDeadline']);
  plan.eodNote = input.note || null;
  await plan.save();

  if (s['eod.markDailyLogSubmitted']) {
    const Attendance = require('../../models/Attendance');
    await Attendance.updateOne({ userId: user._id, date: day }, { $set: { dailyLogSubmitted: true } });
  }

  const out = await loadDay(user._id, day);
  return { ...out, toVerify, blockedNow: blockedNow.map((d) => d.toObject()) };
};

const getHistory = async (userId, { from, to }) => {
  const plans = await OpsDailyPlan.find({ userId, day: { $gte: from, $lte: to } }).sort({ day: -1 }).lean();
  const tasks = await OpsTask.find({ planId: { $in: plans.map((p) => p._id) } }).sort({ day: -1, order: 1 }).lean();
  return plans.map((p) => ({ plan: p, tasks: tasks.filter((t) => String(t.planId) === String(p._id)) }));
};

module.exports = {
  getToday,
  submitPlan,
  updateTask,
  setAttachment,
  submitEod,
  getHistory,
  loadDay,
  missingClaim,
  needsLeadApproval,
  schemas: { planBody, eodBody, taskUpdate },
  JIRA_KEY,
  PAYMENT_ID,
};

'use strict';

/** Collects each person's data for a period, scores it, stores it, and raises 1-on-1 reminders. */
const Attendance = require('../../models/Attendance');
const { rulesForUsers } = require('../workCalendar.service');
const LeaveRequest = require('../../models/LeaveRequest');
const User = require('../../models/User');
const OpsDailyPlan = require('../../models/OpsDailyPlan');
const OpsTask = require('../../models/OpsTask');
const OpsEvidence = require('../../models/OpsEvidence');
const OpsHandover = require('../../models/OpsHandover');
const OpsScore = require('../../models/OpsScore');
const OpsWeeklyCheck = require('../../models/OpsWeeklyCheck');
const OpsReminder = require('../../models/OpsReminder');
const registry = require('../../integrations/registry');
const settingsService = require('../opsSettings.service');
const { writeAuditLog } = require('../audit.service');
const engine = require('./scoring/engine');
const { visibleUsers, roleFor, usesPlan, assertCanSee, idStr, PARTICIPANT_ROLES } = require('./opsPeople.service');
const { nowIn, periodRange, periodKeyOf, workingDaysIn, zonedStart, weekKeyOf, weekRange, addDays, hhmmOf, toMinutes, monthRange } = require('./opsTime');
const { OpsError } = require('./opsErrors');
const notify = require('./opsNotify.service');
const pipelineData = require('./opsPipeline.service');

const PERIODS = ['day', 'week', 'month'];

const assertPeriod = (period, key) => {
  if (!PERIODS.includes(period)) throw new OpsError('Period must be day, week or month.');
  try {
    periodRange(period, key);
  } catch (e) {
    throw new OpsError(e.message);
  }
};

const currentKey = (period, s, now = new Date()) => periodKeyOf(period, nowIn(s['schedule.timezone'], now).day);

/** Marketing headcount for splitting the team admissions target. */
const marketingHeadcount = async (s) => {
  const all = await User.find({ isActive: true, deletedAt: null, role: { $in: PARTICIPANT_ROLES } }).select('email teamId').populate('teamId', 'name').lean();
  return Math.max(1, all.filter((u) => roleFor(u, s) === 'marketing').length);
};

/** Gathers the engine input for one person and range. Fetches missing Calls summaries when Calls is on. */
const collect = async (user, { from, to }, s, { now = new Date() } = {}) => {
  const tz = s['schedule.timezone'];
  const today = nowIn(tz, now).day;
  const end = to < today ? to : today;
  const role = roleFor(user, s);
  const hasEod = usesPlan(user, s);
  if (end < from) return { role, input: { days: [], tasks: [], calls: [], admissions: 0, weekly: {}, targets: {}, reviewCredit: s['scoring.reviewCredit'] } };

  const workDays = workingDaysIn(from, end, s['schedule.workingDays']);
  const [att, leaves, plans, tasks] = await Promise.all([
    Attendance.find({ userId: user._id, date: { $gte: from, $lte: end } }).lean(),
    LeaveRequest.find({ userId: user._id, status: 'approved', startDate: { $lte: end }, endDate: { $gte: from } }).select('startDate endDate').lean(),
    OpsDailyPlan.find({ userId: user._id, day: { $gte: from, $lte: end } }).lean(),
    OpsTask.find({ userId: user._id, day: { $gte: from, $lte: end } }).lean(),
  ]);
  const attBy = new Map(att.map((a) => [a.date, a]));
  const planBy = new Map(plans.map((p) => [p.day, p]));
  const onLeave = (d) => leaves.some((l) => l.startDate <= d && l.endDate >= d) || (attBy.get(d) && attBy.get(d).status === 'leave');
  const rules = (await rulesForUsers([user])).get(String(user._id)) || {};
  const officeStart = rules.startTime ?? s['attendance.officeStart'];
  const grace = rules.lateGraceMinutes ?? s['attendance.lateGraceMinutes'];

  const days = workDays.map((d) => {
    const a = attBy.get(d);
    const p = planBy.get(d);
    const present = !!(a && a.checkInTime && ['present', 'half_day', 'incomplete'].includes(a.status));
    const onTime = officeStart && present ? toMinutes(hhmmOf(new Date(a.checkInTime), tz)) <= toMinutes(officeStart) + grace : null;
    // today is still in progress: full hours and EOD are only judged once the day is over
    const dayOver = d < today;
    return {
      day: d,
      onLeave: !!onLeave(d),
      present: present || (!dayOver && !!(a && a.checkInTime)),
      onTime,
      fullDay: dayOver ? !!(a && (a.actualWorkMinutes || 0) >= s['attendance.fullDayMinutes']) : true,
      // null = this role has no EOD report (plan.boardOnlyRoles), so it is left out of the score
      eod: !hasEod ? null : p && p.eodSubmittedAt ? (p.eodLate ? 'late' : 'ontime') : dayOver ? 'none' : 'ontime',
    };
  });

  const jiraEv = await OpsEvidence.find({ taskId: { $in: tasks.map((t) => t._id) }, source: 'jira' }).select('taskId payload').lean();
  const reopenBy = new Map(jiraEv.map((e) => [idStr(e.taskId), e.payload && e.payload.reopenCount]));
  // A test that failed after this person built the ticket counts against Quality, like a reopen.
  const keys = [...new Set(tasks.map((t) => t.jiraKey).filter(Boolean))];
  const failRows = keys.length
    ? await OpsHandover.aggregate([{ $match: { action: 'fail', developerUserId: new OpsHandover.base.Types.ObjectId(String(user._id)), jiraKey: { $in: keys } } }, { $group: { _id: '$jiraKey', n: { $sum: 1 } } }])
    : [];
  const failsBy = new Map(failRows.map((r) => [r._id, r.n]));
  const taskInput = tasks.map((t) => {
    const reopen = reopenBy.has(idStr(t._id)) ? Number(reopenBy.get(idStr(t._id)) || 0) : undefined;
    const fails = (t.jiraKey && failsBy.get(t.jiraKey)) || 0;
    return {
      type: t.type,
      unplanned: t.unplanned,
      status: t.status,
      result: t.verification && t.verification.result,
      leadApproval: t.leadApproval && t.leadApproval.status,
      reopenCount: reopen === undefined && !fails ? undefined : (reopen || 0) + fails,
    };
  });

  let calls = [];
  let admissions = 0;
  const targets = {};
  if (role === 'marketing') {
    const daily = s['targets.marketing.daily'];
    const rates = s['targets.marketing.funnelRates'];
    const month = monthRange(from.slice(0, 7));
    const monthDays = workingDaysIn(month.from, month.to, s['schedule.workingDays']).length || 1;
    const head = await marketingHeadcount(s);
    const countedDays = days.filter((d) => !d.onLeave).length;
    Object.assign(targets, {
      callsPerDay: daily.calls,
      followUpsPerDay: daily.followUps,
      demoBookingsPerDay: daily.demoBookings,
      connectRate: rates.connectRate,
      attendRate: rates.attendRate,
      admissions: (s['targets.marketing.monthlyAdmissions'] / head) * (countedDays / monthDays),
    });
    if (user.callsAgentId) {
      const stored = await OpsEvidence.find({ source: 'calls', userId: user._id, day: { $gte: from, $lte: end } }).lean();
      const byDay = new Map(stored.map((e) => [e.day, e.payload]));
      for (const d of days.filter((x) => !x.onLeave)) {
        if (!byDay.has(d.day)) {
          try {
            const adapter = await registry.getAdapter('calls');
            const sum = await adapter.getDailySummary({ agentId: user.callsAgentId, day: d.day });
            if (sum) {
              byDay.set(d.day, sum);
              await OpsEvidence.updateOne({ source: 'calls', refId: `${user.callsAgentId}|${d.day}`, taskId: null }, { $set: { userId: user._id, day: d.day, payload: sum, fetchedAt: new Date() } }, { upsert: true });
            }
          } catch (e) {
            break; // Calls is off or down: score that part from what we have
          }
        }
      }
      calls = [...byDay.values()];
    }
    admissions = tasks.filter((t) => t.type === 'admission' && t.status === 'done' && t.verification && t.verification.result === 'verified').length;
  }

  const weeks = new Set(days.map((d) => weekKeyOf(d.day)));
  const ticks = await OpsWeeklyCheck.find({ userId: user._id, weekKey: { $in: [...weeks] } }).lean();
  const weekly = {};
  for (const t of ticks) {
    for (const [k, val] of Object.entries(t.checks || {})) {
      if (typeof val !== 'boolean') continue;
      (weekly[k] = weekly[k] || []).push(val);
    }
  }

  const pipeline =
    role === 'technical' && s['modules.pipelineChecks']
      ? await pipelineData.qualityInput(user.githubUsername, zonedStart(from, tz), zonedStart(addDays(end, 1), tz))
      : null;

  return { role, input: { days, tasks: taskInput, calls, admissions, weekly, targets, reviewCredit: s['scoring.reviewCredit'], pipeline } };
};

const summarise = (input) => ({
  workingDays: input.days.filter((d) => !d.onLeave).length,
  leaveDays: input.days.filter((d) => d.onLeave).length,
  presentDays: input.days.filter((d) => !d.onLeave && d.present).length,
  planned: input.tasks.filter((t) => !t.unplanned).length,
  done: input.tasks.filter((t) => t.status === 'done').length,
  verified: input.tasks.filter((t) => t.result === 'verified').length,
  review: input.tasks.filter((t) => t.result === 'review').length,
  flagged: input.tasks.filter((t) => t.result === 'flagged').length,
  calls: input.calls.reduce((a, c) => a + (c.calls || 0), 0),
  demoBookings: input.calls.reduce((a, c) => a + (c.demoBookings || 0), 0),
  admissions: input.admissions,
  ciFirstPass: input.pipeline && input.pipeline.firstPass.length ? `${input.pipeline.firstPass.filter(Boolean).length}/${input.pipeline.firstPass.length}` : null,
});

const computeFor = async (user, period, key, { settings = null, now = new Date(), save = true } = {}) => {
  const s = settings || (await settingsService.getAll());
  const range = periodRange(period, key);
  const { role, input } = await collect(user, range, s, { now });
  const weights = s[`scoring.weights.${role}`];
  const r = engine.score(role, input, { weights, bands: s['scoring.bands'] });
  const doc = { userId: user._id, period, periodKey: key, role, parts: r.parts, weights, total: r.total, band: r.band, details: summarise(input), computedAt: new Date() };
  if (save) await OpsScore.updateOne({ userId: user._id, period, periodKey: key }, { $set: doc }, { upsert: true });
  return doc;
};

/** Weekly red check: two red weeks in a row -> one open 1-on-1 reminder (never duplicated). */
const checkRedWeeks = async (user, weekKey, s) => {
  const needed = s['scoring.redWeeksBeforeReminder'];
  const keys = [weekKey];
  let d = weekRange(weekKey).from;
  for (let i = 1; i < needed; i += 1) {
    d = addDays(d, -7);
    keys.push(weekKeyOf(d));
  }
  const scores = await OpsScore.find({ userId: user._id, period: 'week', periodKey: { $in: keys } }).lean();
  const allRed = keys.every((k) => scores.find((x) => x.periodKey === k && x.band === 'red'));
  if (!allRed) return null;
  const reason = `${needed} red weeks in a row (${keys.reverse().join(', ')}).`;
  const res = await OpsReminder.updateOne({ userId: user._id, kind: 'one_on_one', key: weekKey }, { $setOnInsert: { reason, status: 'open' } }, { upsert: true });
  if (res.upsertedCount) await notify.channel(`:red_circle: Schedule a 1-on-1 with ${user.name}: ${reason}`);
  return reason;
};

/** Scores everyone active for a period (used by the scheduled jobs). */
const computeAll = async (period, key, { now = new Date(), redCheck = false } = {}) => {
  const s = await settingsService.getAll();
  const users = await User.find({ isActive: true, deletedAt: null, role: { $in: PARTICIPANT_ROLES } }).select('name email teamId callsAgentId githubUsername').populate('teamId', 'name').lean();
  const out = [];
  for (const u of users) {
    out.push(await computeFor(u, period, key, { settings: s, now }));
    if (redCheck && period === 'week') await checkRedWeeks(u, key, s);
  }
  return out;
};

const previousKey = (period, key) => {
  const { from } = periodRange(period, key);
  if (period === 'day') return addDays(key, -1);
  if (period === 'week') return weekKeyOf(addDays(from, -7));
  return addDays(from, -1).slice(0, 7);
};

/** Scorecard for the viewer's people: fresh scores for the period plus last period for the trend. */
const scorecard = async (viewer, { period = 'week', key = null, now = new Date() } = {}) => {
  const s = await settingsService.getAll();
  const k = key || currentKey(period, s, now);
  assertPeriod(period, k);
  const people = await visibleUsers(viewer, { includeInactive: false });
  const prevK = previousKey(period, k);
  const prev = await OpsScore.find({ userId: { $in: people.map((p) => p._id) }, period, periodKey: prevK }).lean();
  const prevBy = new Map(prev.map((p) => [idStr(p.userId), p.total]));
  const rows = [];
  for (const p of people) {
    const sc = await computeFor(p, period, k, { settings: s, now });
    rows.push({ user: { _id: p._id, name: p.name, team: p.teamId ? p.teamId.name : null }, ...sc, previousTotal: prevBy.has(idStr(p._id)) ? prevBy.get(idStr(p._id)) : null });
  }
  rows.sort((a, b) => (b.total ?? -1) - (a.total ?? -1));
  return { period, key: k, previousKey: prevK, bands: s['scoring.bands'], weeklyChecks: s['scoring.weeklyChecks'], rows };
};

const myScore = async (user, { period = 'week', key = null, now = new Date() } = {}) => {
  const s = await settingsService.getAll();
  const k = key || currentKey(period, s, now);
  assertPeriod(period, k);
  const fresh = await User.findById(user._id).select('name email teamId callsAgentId githubUsername').populate('teamId', 'name').lean();
  return { ...(await computeFor(fresh, period, k, { settings: s, now })), bands: s['scoring.bands'] };
};

const getWeeklyChecks = async (viewer, weekKey) => {
  assertPeriod('week', weekKey);
  const people = await visibleUsers(viewer);
  const rows = await OpsWeeklyCheck.find({ userId: { $in: people.map((p) => p._id) }, weekKey }).lean();
  return rows;
};

const setWeeklyChecks = async (viewer, { userId, weekKey, checks }, { ipAddress = null } = {}) => {
  assertPeriod('week', weekKey);
  await assertCanSee(viewer, userId);
  const s = await settingsService.getAll();
  const user = await User.findById(userId).select('name email teamId').populate('teamId', 'name').lean();
  if (!user) throw new OpsError('Person not found.', 404);
  const allowed = s['scoring.weeklyChecks'][roleFor(user, s)] || [];
  const clean = {};
  for (const [k, v] of Object.entries(checks || {})) {
    if (!allowed.includes(k)) throw new OpsError(`"${k}" is not a weekly check for this person. Allowed: ${allowed.join(', ') || 'none'}.`);
    if (v !== null && typeof v !== 'boolean') throw new OpsError(`"${k}" must be yes, no or empty.`);
    clean[`checks.${k}`] = v;
  }
  await OpsWeeklyCheck.updateOne({ userId, weekKey }, { $set: { ...clean, updatedBy: viewer._id } }, { upsert: true });
  await writeAuditLog({ action: 'OPS_WEEKLY_CHECK_SET', performedBy: viewer, targetCollection: 'weeklychecks', targetUserId: userId, ipAddress, metadata: { weekKey, checks } });
  return OpsWeeklyCheck.findOne({ userId, weekKey }).lean();
};

const listReminders = (status = 'open') => OpsReminder.find(status === 'all' ? {} : { status }).populate('userId', 'name email').sort({ createdAt: -1 }).lean();

const closeReminder = async (viewer, id, note) => {
  const r = await OpsReminder.findById(id);
  if (!r) throw new OpsError('Reminder not found.', 404);
  r.status = 'done';
  r.doneBy = viewer._id;
  r.doneAt = new Date();
  r.note = note || null;
  await r.save();
  await writeAuditLog({ action: 'OPS_REMINDER_DONE', performedBy: viewer, targetCollection: 'opsreminders', targetId: r._id, targetUserId: r.userId, reason: note || null });
  return r.toObject();
};

module.exports = { collect, computeFor, computeAll, checkRedWeeks, scorecard, myScore, getWeeklyChecks, setWeeklyChecks, listReminders, closeReminder, currentKey, previousKey, PERIODS };

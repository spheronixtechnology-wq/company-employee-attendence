'use strict';

/** Reminders and the 7 PM digest. */
const OpsDailyPlan = require('../../models/OpsDailyPlan');
const OpsTask = require('../../models/OpsTask');
const OpsEvidence = require('../../models/OpsEvidence');
const Attendance = require('../../models/Attendance');
const LeaveRequest = require('../../models/LeaveRequest');
const User = require('../../models/User');
const settingsService = require('../opsSettings.service');
const notify = require('./opsNotify.service');
const { nowIn, isWorkingDay } = require('./opsTime');
const { PARTICIPANT_ROLES, roleFor, usesPlan, idStr } = require('./opsPeople.service');
const { taskCounts } = require('./opsTeam.service');

const activePeople = () =>
  User.find({ isActive: true, deletedAt: null, role: { $in: PARTICIPANT_ROLES } }).select('name email teamId callsAgentId').populate('teamId', 'name').lean();

const onLeaveIds = async (ids, day) => {
  const [leaves, att] = await Promise.all([
    LeaveRequest.find({ userId: { $in: ids }, status: 'approved', startDate: { $lte: day }, endDate: { $gte: day } }).select('userId').lean(),
    Attendance.find({ userId: { $in: ids }, date: day, status: 'leave' }).select('userId').lean(),
  ]);
  return new Set([...leaves, ...att].map((x) => idStr(x.userId)));
};

/**
 * kind 'plan': people with no plan today. kind 'eod': people with no EOD report today.
 * Skips non-working days and people on leave. Returns the names reminded.
 */
const sendReminders = async (kind, { now = new Date(), only = null } = {}) => {
  const s = await settingsService.getAll();
  const { day } = nowIn(s['schedule.timezone'], now);
  if (!only && !isWorkingDay(day, s['schedule.workingDays'])) return { skipped: 'not a working day', sent: [] };
  let people = await activePeople();
  if (only) people = people.filter((p) => idStr(p._id) === idStr(only));
  const ids = people.map((p) => p._id);
  const [plans, leave] = await Promise.all([OpsDailyPlan.find({ userId: { $in: ids }, day }).lean(), onLeaveIds(ids, day)]);
  const planBy = new Map(plans.map((p) => [idStr(p.userId), p]));
  const sent = [];
  for (const p of people) {
    if (leave.has(idStr(p._id))) continue;
    if (!usesPlan(p, s)) continue; // ticket-board-only roles have no plan or EOD to remind about
    const plan = planBy.get(idStr(p._id));
    const missing = kind === 'plan' ? !plan : !(plan && plan.eodSubmittedAt);
    if (!missing) continue;
    const marketing = roleFor(p, s) === 'marketing';
    const text =
      kind === 'plan'
        ? `Good morning ${p.name}, your plan for today is not in yet (due ${s['schedule.planDeadline']}). ${marketing ? "Confirm today's targets" : `Add ${s['plan.minTasks']}-${s['plan.maxTasks']} tasks`} in the portal.${notify.link(s)}`
        : `Hi ${p.name}, please submit today's EOD report (due ${s['schedule.eodDeadline']}).${notify.link(s)}`;
    const r = await notify.dm(p, text);
    sent.push({ name: p.name, ok: r.ok, reason: r.reason });
  }
  return { day, sent };
};

/** Pure: digest text from the day's numbers. */
const formatDigest = (d, url = null) => {
  const lines = [
    `*Ops digest ${d.day}*`,
    `${d.present} of ${d.people} present${d.leave ? ` (${d.leave} on leave)` : ''} · ${d.tasks.total} tasks · ${d.tasks.verified} verified · ${d.tasks.review} review · ${d.tasks.flagged} flagged${d.tasks.blocked ? ` · ${d.tasks.blocked} blocked` : ''}`,
    `Marketing: ${d.marketing.calls} calls, ${d.marketing.demos} demos, ${d.marketing.payments} payment${d.marketing.payments === 1 ? '' : 's'}`,
  ];
  if (d.planMissing.length) lines.push(`No plan: ${d.planMissing.join(', ')}`);
  if (d.eodMissing.length) lines.push(`No EOD: ${d.eodMissing.join(', ')}`);
  if (url) lines.push(String(url).replace(/\/+$/, ''));
  return lines.join('\n');
};

const buildDigest = async ({ now = new Date() } = {}) => {
  const s = await settingsService.getAll();
  const { day } = nowIn(s['schedule.timezone'], now);
  const people = await activePeople();
  const ids = people.map((p) => p._id);
  const [att, plans, tasks, leave, callsEv] = await Promise.all([
    Attendance.find({ userId: { $in: ids }, date: day }).lean(),
    OpsDailyPlan.find({ userId: { $in: ids }, day }).lean(),
    OpsTask.find({ userId: { $in: ids }, day }).lean(),
    onLeaveIds(ids, day),
    OpsEvidence.find({ source: 'calls', userId: { $in: ids }, day }).lean(),
  ]);
  const planBy = new Map(plans.map((p) => [idStr(p.userId), p]));
  const present = new Set(att.filter((a) => a.checkInTime).map((a) => idStr(a.userId)));
  const marketingIds = new Set(people.filter((p) => roleFor(p, s) === 'marketing').map((p) => idStr(p._id)));
  const callsByUser = new Map();
  for (const e of callsEv) callsByUser.set(idStr(e.userId), e.payload);
  const sumCalls = (k) => [...callsByUser.entries()].filter(([u]) => marketingIds.has(u)).reduce((a, [, v]) => a + (Number(v && v[k]) || 0), 0);
  const d = {
    day,
    people: people.length,
    present: present.size,
    leave: leave.size,
    tasks: taskCounts(tasks),
    marketing: {
      calls: sumCalls('calls'),
      demos: sumCalls('demoBookings'),
      payments: tasks.filter((t) => t.type === 'admission' && t.status === 'done' && t.verification && t.verification.result === 'verified').length,
    },
    planMissing: people.filter((p) => usesPlan(p, s) && !leave.has(idStr(p._id)) && !planBy.get(idStr(p._id))).map((p) => p.name),
    eodMissing: people.filter((p) => usesPlan(p, s) && !leave.has(idStr(p._id)) && !(planBy.get(idStr(p._id)) || {}).eodSubmittedAt).map((p) => p.name),
  };
  return { data: d, text: formatDigest(d, s['portal.url']) };
};

const sendDigest = async ({ now = new Date() } = {}) => {
  const s = await settingsService.getAll();
  const { day } = nowIn(s['schedule.timezone'], now);
  if (!isWorkingDay(day, s['schedule.workingDays'])) return { skipped: 'not a working day' };
  const digest = await buildDigest({ now });
  const r = await notify.channel(digest.text);
  return { ...digest, sent: r.ok, reason: r.reason };
};

module.exports = { sendReminders, buildDigest, sendDigest, formatDigest };

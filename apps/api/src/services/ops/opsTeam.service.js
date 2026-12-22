'use strict';

/** Today view and exceptions inbox for the admin (everyone) and team leads (their team). */
const Attendance = require('../../models/Attendance');
const LeaveRequest = require('../../models/LeaveRequest');
const OpsDailyPlan = require('../../models/OpsDailyPlan');
const OpsTask = require('../../models/OpsTask');
const OpsReminder = require('../../models/OpsReminder');
const settingsService = require('../opsSettings.service');
const { visibleUsers, roleFor, usesPlan, idStr } = require('./opsPeople.service');
const { nowIn, isAfter, isWorkingDay, addDays, hhmmOf, toMinutes } = require('./opsTime');
const { rulesForUsers } = require('../workCalendar.service');

/** Pure: attendance state for one person and day. */
const attendanceState = ({ attendance, onLeave, officeStart, graceMinutes, tz }) => {
  if (onLeave || (attendance && attendance.status === 'leave')) return { state: 'leave', checkInAt: null, late: false };
  if (!attendance || !attendance.checkInTime) return { state: attendance && attendance.status === 'absent' ? 'absent' : 'not_checked_in', checkInAt: null, late: false };
  const at = hhmmOf(new Date(attendance.checkInTime), tz);
  const late = officeStart ? toMinutes(at) > toMinutes(officeStart) + (graceMinutes || 0) : false;
  return { state: late ? 'late' : 'present', checkInAt: attendance.checkInTime, checkInTime: at, late };
};

const taskCounts = (tasks) => {
  const c = { total: tasks.length, done: 0, partly: 0, blocked: 0, verified: 0, review: 0, flagged: 0, pending: 0 };
  for (const t of tasks) {
    if (t.status in c) c[t.status] += 1;
    const r = t.verification && t.verification.result;
    if (r && r in c) c[r] += 1;
  }
  return c;
};

/**
 * Marketing row on Ops Today: targets from the morning plan and the numbers claimed in the EOD,
 * summed over calls tasks, plus admissions (admission tasks marked done).
 */
const marketingNumbers = (tasks) => {
  const out = { target: { calls: null, followUps: null, demoBookings: null }, actual: { calls: null, followUps: null, demoBookings: null }, admissions: 0 };
  const add = (bag, k, v) => {
    if (v === null || v === undefined) return;
    bag[k] = (bag[k] || 0) + Number(v);
  };
  for (const t of tasks) {
    if (t.type === 'calls') {
      for (const k of ['calls', 'followUps', 'demoBookings']) {
        add(out.target, k, t.target && t.target[k]);
        if (t.status === 'done' || t.status === 'partly') add(out.actual, k, t.claim && t.claim[k]);
      }
    }
    if (t.type === 'admission' && t.status === 'done') out.admissions += 1;
  }
  return out;
};

const getTeamToday = async (viewer, { day: wanted = null, now = new Date() } = {}) => {
  const s = await settingsService.getAll();
  const tz = s['schedule.timezone'];
  const clock = nowIn(tz, now);
  const day = wanted || clock.day;
  const isToday = day === clock.day;
  const people = await visibleUsers(viewer);
  const ids = people.map((p) => p._id);

  const [att, leaves, plans, tasks] = await Promise.all([
    Attendance.find({ userId: { $in: ids }, date: day }).lean(),
    LeaveRequest.find({ userId: { $in: ids }, status: 'approved', startDate: { $lte: day }, endDate: { $gte: day } }).select('userId').lean(),
    OpsDailyPlan.find({ userId: { $in: ids }, day }).lean(),
    OpsTask.find({ userId: { $in: ids }, day }).lean(),
  ]);
  const by = (rows, key = 'userId') => new Map(rows.map((r) => [idStr(r[key]), r]));
  const attBy = by(att);
  const leaveSet = new Set(leaves.map((l) => idStr(l.userId)));
  const planBy = by(plans);

  // Each person's own start time: personal shift > team shift > company office hours.
  const rulesBy = await rulesForUsers(people);

  const planPast = !isToday || isAfter(clock.hhmm, s['schedule.planDeadline']);
  const eodPast = !isToday || isAfter(clock.hhmm, s['schedule.eodDeadline']);

  const rows = people.map((p) => {
    const id = idStr(p._id);
    const r = rulesBy.get(id) || {};
    const a = attendanceState({ attendance: attBy.get(id), onLeave: leaveSet.has(id), officeStart: r.startTime ?? s['attendance.officeStart'], graceMinutes: r.lateGraceMinutes ?? s['attendance.lateGraceMinutes'], tz });
    const plan = planBy.get(id);
    const mine = tasks.filter((t) => idStr(t.userId) === id);
    const role = roleFor(p, s);
    const plans = usesPlan(p, s);
    return {
      user: { _id: p._id, name: p.name, email: p.email, team: p.teamId ? p.teamId.name : null, role, designation: p.designation },
      attendance: a,
      // notUsed: this role works from the ticket board only (plan.boardOnlyRoles), so never "missing"
      plan: plan ? { submitted: true, late: plan.late, submittedAt: plan.submittedAt } : { submitted: false, notUsed: !plans, missing: plans && planPast && a.state !== 'leave' },
      eod:
        plan && plan.eodSubmittedAt
          ? { submitted: true, late: plan.eodLate, submittedAt: plan.eodSubmittedAt }
          : { submitted: false, notUsed: !plans, missing: plans && eodPast && a.state !== 'leave' },
      tasks: taskCounts(mine),
      ...(role === 'marketing' ? { marketing: marketingNumbers(mine) } : {}),
    };
  });

  const summary = {
    people: rows.length,
    present: rows.filter((r) => ['present', 'late'].includes(r.attendance.state)).length,
    late: rows.filter((r) => r.attendance.state === 'late').length,
    leave: rows.filter((r) => r.attendance.state === 'leave').length,
    notCheckedIn: rows.filter((r) => ['not_checked_in', 'absent'].includes(r.attendance.state)).length,
    planMissing: rows.filter((r) => r.plan.missing).length,
    eodMissing: rows.filter((r) => r.eod.missing).length,
    tasks: taskCounts(tasks),
  };

  const reminders = viewer.role === 'admin' ? await OpsReminder.find({ status: 'open' }).populate('userId', 'name').sort({ createdAt: -1 }).lean() : [];

  return {
    day,
    isToday,
    now: clock.hhmm,
    isWorkingDay: isWorkingDay(day, s['schedule.workingDays']),
    deadlines: { plan: s['schedule.planDeadline'], eod: s['schedule.eodDeadline'] },
    officeStartSet: !!s['attendance.officeStart'],
    summary,
    rows,
    reminders,
  };
};

const INBOX_KINDS = ['review', 'flagged', 'blockers', 'approvals', 'leave'];

const getInbox = async (viewer, { kind = 'all', days = 14, now = new Date() } = {}) => {
  const s = await settingsService.getAll();
  const { day } = nowIn(s['schedule.timezone'], now);
  const from = addDays(day, -days);
  const people = await visibleUsers(viewer, { includeInactive: true });
  const ids = people.map((p) => p._id);
  const names = new Map(people.map((p) => [idStr(p._id), { name: p.name, team: p.teamId ? p.teamId.name : null }]));
  const want = (k) => kind === 'all' || kind === k;

  const base = { userId: { $in: ids }, day: { $gte: from } };
  const [review, flagged, blockers, approvals, leave] = await Promise.all([
    // tasks only waiting for the lead's approval are listed once, under Approvals
    want('review') ? OpsTask.find({ ...base, status: 'done', 'verification.final': false, 'verification.result': 'review', 'leadApproval.status': { $ne: 'pending' } }).sort({ day: -1 }).lean() : [],
    want('flagged') ? OpsTask.find({ ...base, status: 'done', 'verification.final': false, 'verification.result': 'flagged' }).sort({ day: -1 }).lean() : [],
    want('blockers') ? OpsTask.find({ ...base, 'blocker.status': 'open' }).sort({ day: -1 }).lean() : [],
    want('approvals') ? OpsTask.find({ ...base, 'leadApproval.status': 'pending' }).sort({ day: -1 }).lean() : [],
    want('leave') ? LeaveRequest.find({ userId: { $in: ids }, status: 'pending' }).sort({ startDate: 1 }).lean() : [],
  ]);
  const withName = (rows) => rows.map((r) => ({ ...r, person: names.get(idStr(r.userId)) || { name: 'Unknown' } }));
  return {
    from,
    counts: { review: review.length, flagged: flagged.length, blockers: blockers.length, approvals: approvals.length, leave: leave.length },
    review: withName(review),
    flagged: withName(flagged),
    blockers: withName(blockers),
    approvals: withName(approvals),
    leave: withName(leave).map((l) => ({ _id: l._id, person: l.person, startDate: l.startDate, endDate: l.endDate, totalDays: l.totalDays, reason: l.reason })),
  };
};

module.exports = { getTeamToday, getInbox, attendanceState, taskCounts, INBOX_KINDS };

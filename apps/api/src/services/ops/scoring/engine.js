'use strict';

/**
 * Pure scoring. All parts are 0-100 or null (no data for that part in this period).
 * Total = weighted average of the parts that have data, using the role's weights from Settings,
 * so a part with no data (e.g. no weekly ticks yet) does not drag the score down.
 *
 * Inputs (all already filtered to one person and one period):
 *   days:      [{ day, onLeave, present, onTime (null if no office start time), fullDay, eod: 'ontime'|'late'|'none' }]
 *              (working days only, up to today)
 *   tasks:     [{ type, unplanned, status, result, leadApproval, reopenCount }]
 *   calls:     [{ calls, connectedCalls, followUps, demoBookings, demoAttended }] one per working day with data
 *   admissions: number of verified admission tasks
 *   weekly:    { demoPass: [true,false], sprintGoalHit: [...], contentOnSchedule: [...], reworkFree: [...] }
 *   targets:   { callsPerDay, followUpsPerDay, demoBookingsPerDay, admissions, connectRate, attendRate }
 *   reviewCredit: 0..1
 */
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const mean = (xs) => {
  const v = xs.filter((x) => x !== null && x !== undefined && !Number.isNaN(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};
const pct = (x) => (x === null ? null : Math.round(clamp01(x) * 1000) / 10);
const ratio = (a, b) => (b > 0 ? clamp01(a / b) : null);
const sum = (xs, k) => xs.reduce((a, x) => a + (Number(x[k]) || 0), 0);
const bool01 = (list) => mean((list || []).filter((x) => typeof x === 'boolean').map((x) => (x ? 1 : 0)));

const attendancePart = (days) => {
  const work = days.filter((d) => !d.onLeave);
  if (!work.length) return null;
  const perDay = work.map((d) => {
    if (!d.present) return 0;
    const eod = d.eod === null || d.eod === undefined ? null : d.eod === 'ontime' ? 1 : d.eod === 'late' ? 0.5 : 0;
    return mean([d.onTime === null || d.onTime === undefined ? null : d.onTime ? 1 : 0, d.fullDay ? 1 : 0, eod]);
  });
  return pct(mean(perDay));
};

const taskCredit = (t, reviewCredit) => {
  if (t.status !== 'done') return 0;
  if (t.result === 'verified') return 1;
  if (t.result === 'review') return reviewCredit;
  return 0; // flagged or not checked yet: no marks until approved
};

const outputTasks = (tasks, workDays, reviewCredit) => {
  const planned = tasks.filter((t) => !t.unplanned);
  if (!planned.length) return workDays > 0 ? 0 : null;
  const credit = tasks.reduce((a, t) => a + taskCredit(t, reviewCredit), 0);
  return pct(credit / planned.length);
};

const outputMarketing = (calls, workDays, targets) => {
  if (!calls.length) return null;
  const parts = [
    targets.callsPerDay ? ratio(sum(calls, 'calls'), targets.callsPerDay * workDays) : null,
    targets.followUpsPerDay ? ratio(sum(calls, 'followUps'), targets.followUpsPerDay * workDays) : null,
  ];
  return pct(mean(parts));
};

const qualityTechnical = (tasks, weekly, pipeline) => {
  const done = tasks.filter((t) => t.status === 'done');
  const flagFree = done.length ? 1 - done.filter((t) => t.result === 'flagged').length / done.length : null;
  const jiraDone = done.filter((t) => typeof t.reopenCount === 'number');
  const reopenFree = jiraDone.length ? 1 - clamp01(jiraDone.filter((t) => t.reopenCount > 0).length / jiraDone.length) : null;
  // CI results replace the Friday demo tick as soon as there are any
  const firstPass = pipeline && pipeline.firstPass.length ? pipeline.firstPass.filter(Boolean).length / pipeline.firstPass.length : null;
  const escapeFree = pipeline && (pipeline.merged || pipeline.escaped) ? 1 - clamp01(pipeline.escaped / Math.max(1, pipeline.merged)) : null;
  return pct(mean([flagFree, reopenFree, firstPass === null ? bool01(weekly.demoPass) : firstPass, escapeFree]));
};

const qualityContent = (tasks, weekly) => {
  const done = tasks.filter((t) => t.status === 'done');
  const flagFree = done.length ? 1 - done.filter((t) => t.result === 'flagged').length / done.length : null;
  const decided = tasks.filter((t) => t.leadApproval === 'approved' || t.leadApproval === 'rejected');
  const reworkFree = decided.length ? 1 - decided.filter((t) => t.leadApproval === 'rejected').length / decided.length : null;
  return pct(mean([flagFree, reworkFree, bool01(weekly.reworkFree)]));
};

const qualityMarketing = (calls, workDays, targets) => {
  if (!calls.length) return null;
  const totalCalls = sum(calls, 'calls');
  const connect = totalCalls > 0 && targets.connectRate ? clamp01(sum(calls, 'connectedCalls') / totalCalls / targets.connectRate) : null;
  const demos = targets.demoBookingsPerDay ? ratio(sum(calls, 'demoBookings'), targets.demoBookingsPerDay * workDays) : null;
  return pct(mean([connect, demos]));
};

const resultsMarketing = (calls, admissions, workDays, targets) => {
  const adm = targets.admissions > 0 ? ratio(admissions, targets.admissions) : null;
  const expectedAttended = (targets.demoBookingsPerDay || 0) * workDays * (targets.attendRate || 0);
  const attended = calls.length && expectedAttended > 0 ? ratio(sum(calls, 'demoAttended'), expectedAttended) : null;
  return pct(mean([adm, attended]));
};

const computeParts = (role, input) => {
  const { days = [], tasks = [], calls = [], admissions = 0, weekly = {}, targets = {}, reviewCredit = 0.5, pipeline = null } = input;
  const workDays = days.filter((d) => !d.onLeave).length;
  const attendance = attendancePart(days);
  if (role === 'marketing') {
    return {
      attendance,
      output: outputMarketing(calls, workDays, targets),
      quality: qualityMarketing(calls, workDays, targets),
      results: resultsMarketing(calls, admissions, workDays, targets),
    };
  }
  if (role === 'content') {
    return { attendance, output: outputTasks(tasks, workDays, reviewCredit), quality: qualityContent(tasks, weekly), results: pct(bool01(weekly.contentOnSchedule)) };
  }
  return { attendance, output: outputTasks(tasks, workDays, reviewCredit), quality: qualityTechnical(tasks, weekly, pipeline), results: pct(bool01(weekly.sprintGoalHit)) };
};

/** Weighted total over parts that have data. Returns null when no part has data. */
const total = (parts, weights) => {
  let w = 0;
  let acc = 0;
  for (const [k, v] of Object.entries(parts)) {
    if (v === null || v === undefined) continue;
    w += weights[k] || 0;
    acc += (weights[k] || 0) * v;
  }
  return w > 0 ? Math.round((acc / w) * 10) / 10 : null;
};

const band = (score, bands) => {
  if (score === null || score === undefined) return null;
  if (score >= bands.green) return 'green';
  if (score >= bands.yellow) return 'yellow';
  return 'red';
};

const score = (role, input, { weights, bands }) => {
  const parts = computeParts(role, input);
  const t = total(parts, weights);
  return { parts, total: t, band: band(t, bands) };
};

module.exports = { computeParts, total, band, score, attendancePart, taskCredit };

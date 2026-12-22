'use strict';

/**
 * Ops Portal — editable settings: defaults + validators.
 *
 * This file is the single source of truth for every setting the admin can change
 * without a deploy. Defaults ship here; on first run they are copied into the
 * `settings` collection (see migrations/ops_phase0.js). After that the database
 * value wins, and every change is versioned and written to the audit log.
 *
 * To add a setting: add one entry to DEFINITIONS. Nothing else needs to change.
 */

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const SLUG_RE = /^[a-z][a-z0-9_]{0,31}$/;
const SLUG_RE_CAMEL = /^[a-zA-Z][a-zA-Z0-9_]{0,31}$/;

const ADAPTER_NAMES = ['jira', 'github', 'calls', 'razorpay', 'lms', 'slack'];
const ADAPTER_MODES = ['off', 'mock', 'live'];
const SCORE_ROLES = ['technical', 'content', 'marketing'];
const SCORE_PARTS = ['attendance', 'output', 'quality', 'results'];

/** Checks the verification engine knows how to run (Phase 2 and 3 implement them). */
const VERIFICATION_CHECKS = [
  'jira.done',
  'github.linked',
  'github.prMerged',
  'github.reviewApproved',
  'github.ciPassed',
  'tests.runRecorded',
  'lead.approved',
  'lms.uploaded',
  'calls.countAtLeastClaim',
  'razorpay.captured',
  'razorpay.amountMatches',
  'manual.upload',
];

const isPlainObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const wholeBetween = (x, min, max) => Number.isInteger(x) && x >= min && x <= max;

// ── Validator builders. Each returns null when valid, else an error message. ──
const v = {
  bool: (x) => (typeof x === 'boolean' ? null : 'Must be true or false.'),
  time: (x) => (typeof x === 'string' && TIME_RE.test(x) ? null : 'Must be a time in HH:MM (24-hour) format.'),
  timeOrNull: (x) => (x === null || (typeof x === 'string' && TIME_RE.test(x)) ? null : 'Must be HH:MM (24-hour) or empty.'),
  int: (min, max) => (x) => (wholeBetween(x, min, max) ? null : `Must be a whole number from ${min} to ${max}.`),
  intOrNull: (min, max) => (x) => (x === null || wholeBetween(x, min, max) ? null : `Must be empty or a whole number from ${min} to ${max}.`),
  stringOrNull: (max) => (x) =>
    x === null || (typeof x === 'string' && x.trim().length > 0 && x.length <= max)
      ? null
      : `Must be empty or text up to ${max} characters.`,
  mode: (x) => (ADAPTER_MODES.includes(x) ? null : `Must be one of: ${ADAPTER_MODES.join(', ')}.`),
  timezone: (x) => {
    if (typeof x !== 'string') return 'Must be a timezone name such as Asia/Kolkata.';
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: x });
      return null;
    } catch (e) {
      return 'Unknown timezone name.';
    }
  },
  workingDays: (x) => {
    if (!Array.isArray(x) || x.length === 0) return 'Pick at least one working day (0 = Sunday ... 6 = Saturday).';
    if (!x.every((d) => wholeBetween(d, 0, 6))) return 'Days must be whole numbers from 0 (Sunday) to 6 (Saturday).';
    if (new Set(x).size !== x.length) return 'Each day can appear only once.';
    return null;
  },
  taskTypes: (x) => {
    if (!Array.isArray(x) || x.length === 0) return 'Provide at least one task type.';
    const seen = new Set();
    for (const t of x) {
      if (!isPlainObject(t) || typeof t.key !== 'string' || !SLUG_RE.test(t.key)) {
        return 'Each task type needs a key of lowercase letters, digits or underscores (starting with a letter).';
      }
      if (typeof t.label !== 'string' || !t.label.trim() || t.label.length > 60) {
        return `Task type "${t.key}" needs a label up to 60 characters.`;
      }
      if (t.hint !== undefined && (typeof t.hint !== 'string' || t.hint.length > 160)) {
        return `Task type "${t.key}" hint must be text up to 160 characters.`;
      }
      if (seen.has(t.key)) return `Task type key "${t.key}" is used twice.`;
      seen.add(t.key);
    }
    return null;
  },
  verificationRules: (x) => {
    if (!isPlainObject(x)) return 'Must be an object of task type key to { requires: [checks] }.';
    for (const [type, rule] of Object.entries(x)) {
      if (!SLUG_RE.test(type)) return `Rule key "${type}" is not a valid task type key.`;
      if (!isPlainObject(rule) || !Array.isArray(rule.requires) || rule.requires.length === 0) {
        return `Rule "${type}" needs a non-empty requires list.`;
      }
      for (const c of rule.requires) {
        if (!VERIFICATION_CHECKS.includes(c)) return `Rule "${type}" uses unknown check "${c}".`;
      }
      if (new Set(rule.requires).size !== rule.requires.length) return `Rule "${type}" lists a check twice.`;
    }
    return null;
  },
  weights: (x) => {
    if (!isPlainObject(x)) return 'Must be an object with attendance, output, quality and results.';
    let sum = 0;
    for (const p of SCORE_PARTS) {
      if (!wholeBetween(x[p], 0, 100)) return `"${p}" must be a whole number from 0 to 100.`;
      sum += x[p];
    }
    if (Object.keys(x).length !== SCORE_PARTS.length) return `Only these parts are allowed: ${SCORE_PARTS.join(', ')}.`;
    return sum === 100 ? null : `Weights must add up to 100 (they add up to ${sum}).`;
  },
  bands: (x) => {
    if (!isPlainObject(x)) return 'Must be an object with green and yellow cut-offs.';
    if (!wholeBetween(x.green, 1, 100) || !wholeBetween(x.yellow, 1, 100)) return 'Cut-offs must be whole numbers from 1 to 100.';
    if (Object.keys(x).length !== 2) return 'Only green and yellow cut-offs are allowed.';
    return x.green > x.yellow ? null : 'The green cut-off must be higher than the yellow cut-off.';
  },
  dailyTargets: (x) => {
    if (!isPlainObject(x)) return 'Must be an object with calls, followUps and demoBookings.';
    for (const k of ['calls', 'followUps', 'demoBookings']) {
      if (!(x[k] === null || wholeBetween(x[k], 0, 1000))) return `"${k}" must be empty or a whole number from 0 to 1000.`;
    }
    return Object.keys(x).length === 3 ? null : 'Only calls, followUps and demoBookings are allowed.';
  },
  funnelRates: (x) => {
    if (!isPlainObject(x)) return 'Must be an object of conversion rates.';
    const keys = ['connectRate', 'bookRate', 'attendRate', 'closeRate'];
    for (const k of keys) {
      if (typeof x[k] !== 'number' || !(x[k] > 0 && x[k] <= 1)) return `"${k}" must be a number above 0 and up to 1.`;
    }
    return Object.keys(x).length === keys.length ? null : `Only these rates are allowed: ${keys.join(', ')}.`;
  },
};

v.roleList = (x) =>
  Array.isArray(x) && x.every((r) => SCORE_ROLES.includes(r)) ? null : `Must be a list of roles from: ${SCORE_ROLES.join(', ')}.`;
v.statusNames = (x) =>
  Array.isArray(x) && x.length >= 1 && x.length <= 10 && x.every((s) => typeof s === 'string' && s.trim() && s.length <= 40)
    ? null
    : 'Must be a list of 1 to 10 Jira stage names, e.g. ["Testing", "Review"].';
v.fraction = (x) => (typeof x === 'number' && x >= 0 && x <= 1 ? null : 'Must be a number from 0 to 1.');
v.urlOrNull = (x) => {
  if (x === null) return null;
  if (typeof x !== 'string' || x.length > 300) return 'Must be a web address or empty.';
  try {
    const u = new URL(x);
    return ['http:', 'https:'].includes(u.protocol) ? null : 'Must start with http:// or https://.';
  } catch (e) {
    return 'Must be a web address or empty.';
  }
};
v.projects = (x) => {
  if (x === null) return null;
  if (!Array.isArray(x) || x.length === 0 || x.length > 20) return 'Give 1 to 20 projects, or leave empty for Ops Portal + LMS.';
  const names = new Set();
  for (const p of x) {
    if (!p || typeof p.name !== 'string' || !p.name.trim() || p.name.length > 40) return 'Each project needs a name up to 40 characters.';
    if (names.has(p.name)) return `Project "${p.name}" is listed twice.`;
    names.add(p.name);
    if (p.repo !== null && p.repo !== undefined && !/^[\w.-]+\/[\w.-]+$/.test(p.repo)) return `Repo of "${p.name}" must look like owner/name.`;
    if (!['button', 'manual'].includes(p.deploy)) return `Deploy of "${p.name}" must be "button" (GitHub workflow) or "manual" (run on its own server).`;
  }
  return null;
};

v.roleMap = (x) => {
  if (!isPlainObject(x)) return 'Must be an object of name to role.';
  for (const [k, r] of Object.entries(x)) {
    if (!k.trim() || k.length > 120) return 'Each name must be 1 to 120 characters.';
    if (!SCORE_ROLES.includes(r)) return `"${k}" has unknown role "${r}". Use one of: ${SCORE_ROLES.join(', ')}.`;
  }
  return null;
};
v.weeklyChecks = (x) => {
  if (!isPlainObject(x)) return 'Must be an object of role to a list of check names.';
  for (const [role, list] of Object.entries(x)) {
    if (!SCORE_ROLES.includes(role)) return `Unknown role "${role}".`;
    if (!Array.isArray(list) || !list.every((c) => typeof c === 'string' && SLUG_RE_CAMEL.test(c))) {
      return `Checks for "${role}" must be a list of short names such as demoPass.`;
    }
  }
  return null;
};

const def = (key, group, description, defaultValue, validate) => ({ key, group, description, default: defaultValue, validate });

const weightsFor = (o) => ({ ...o });

const DEFINITIONS = [
  // ── Module switches: ship dark, turn on phase by phase ──────────────────────
  def('modules.dailyPlan', 'modules', 'Daily plan and EOD report (Phase 1).', false, v.bool),
  def('modules.verification', 'modules', 'Verification engine and exceptions inbox (Phase 2 and 3).', false, v.bool),
  def('modules.scoring', 'modules', 'Performance scoring and scorecards (Phase 4).', false, v.bool),
  def('modules.pipelineChecks', 'modules', 'Developer work is checked against pull requests, reviews and CI (verification.pipelineRules). Turn on once the repos have CI and the GitHub webhook.', false, v.bool),
  def('modules.testing', 'modules', 'Manual test cases, test runs and the release board.', false, v.bool),
  def('modules.handover', 'modules', 'My Day ticket buttons: Start, Send to testing, Passed, Failed. They move and reassign the Jira ticket and add a comment saying who did it.', true, v.bool),
  def('modules.slackReminders', 'modules', 'Slack reminders to employees.', false, v.bool),
  def('modules.digest', 'modules', 'Daily 7 PM digest to the manager channel.', false, v.bool),

  // ── Schedule (all IST by default) ───────────────────────────────────────────
  def('schedule.timezone', 'schedule', 'Timezone used by every ops job and deadline.', 'Asia/Kolkata', v.timezone),
  def('schedule.workingDays', 'schedule', 'Ops working days (0 = Sunday ... 6 = Saturday): who gets reminders and which days count in scores. The existing attendance absence marking keeps its own calendar.', [1, 2, 3, 4, 5, 6], v.workingDays),
  def('schedule.planDeadline', 'schedule', 'Daily plan must be submitted by this time.', '10:00', v.time),
  def('schedule.planReminder', 'schedule', 'Slack reminder to anyone without a plan.', '10:15', v.time),
  def('schedule.eodDeadline', 'schedule', 'EOD report must be submitted by this time.', '18:30', v.time),
  def('schedule.eodReminder', 'schedule', 'Slack reminder to anyone without an EOD report.', '18:45', v.time),
  def('schedule.digestTime', 'schedule', 'Daily digest is posted to the manager channel at this time.', '19:00', v.time),

  // ── Attendance rules the existing app does not have yet ─────────────────────
  def('attendance.officeStart', 'attendance', 'Office start time. Empty means no one is ever marked late.', null, v.timeOrNull),
  def('attendance.lateGraceMinutes', 'attendance', 'Minutes after the start time before check-in counts as late.', 0, v.int(0, 120)),
  def('attendance.officeEnd', 'attendance', 'Office end time (used for overtime and early-leaving). Empty means not set.', null, v.timeOrNull),
  def('attendance.workingDays', 'attendance', 'Days people are expected at work (0 = Sunday ... 6 = Saturday). Absences are only marked on these days. A shift can override this per team.', [1, 2, 3, 4, 5], v.workingDays),

  def('attendance.leaveCountsDaysOff', 'attendance', 'Count weekends and holidays inside a leave as leave days. Off: only working days are taken from the balance, the same way payroll counts them.', false, v.bool),
  def('attendance.leaveMaxPastDays', 'attendance', 'How many days back someone may apply for leave.', 7, v.int(0, 365)),
  def('attendance.overtimeEarlyMinutes', 'attendance', 'How many minutes before the approved time overtime may be started.', 15, v.int(0, 240)),

  // ── Plan rules ──────────────────────────────────────────────────────────────
  def('plan.minTasks', 'plan', 'Fewest tasks allowed in a daily plan.', 3, v.int(1, 20)),
  def('plan.maxTasks', 'plan', 'Most tasks allowed in a daily plan.', 6, v.int(1, 20)),
  def(
    'plan.boardOnlyRoles',
    'plan',
    'Roles whose My Day shows only the Jira ticket board: no daily plan or EOD report, no plan reminders, never "missing" on Ops Today. Roles: technical, content, marketing.',
    [],
    v.roleList,
  ),
  def(
    'plan.taskTypes',
    'plan',
    'Kinds of task an employee can plan. Add a type here and give it a rule under verification.rules.',
    [
      { key: 'dev', label: 'Development', hint: 'Jira ticket Done + a commit or PR that mentions the ticket key' },
      { key: 'test', label: 'Testing', hint: 'Tested: Passed or Failed on the My Day board, or a recorded test run' },
      { key: 'content', label: 'Content', hint: 'Jira ticket in the Content space Done + team lead approval' },
      { key: 'calls', label: 'Calls', hint: 'Spheronix Calls shows at least the calls you claim' },
      { key: 'admission', label: 'Admission or fee', hint: 'Razorpay payment ID, captured, with the same amount' },
      { key: 'other', label: 'Other (meeting, research)', hint: 'Upload a screenshot or file; the manager reviews it' },
    ],
    v.taskTypes,
  ),

  // ── Verification rules: which proof each task type needs to be Verified ─────
  def(
    'verification.rules',
    'verification',
    'Proof each task type needs to be Verified. Anything weaker goes to Needs review or Flagged.',
    {
      dev: { requires: ['jira.done', 'github.linked'] },
      // Testers write no code: their proof is the test result, not a commit.
      test: { requires: ['tests.runRecorded'] },
      content: { requires: ['jira.done', 'lead.approved'] },
      calls: { requires: ['calls.countAtLeastClaim'] },
      admission: { requires: ['razorpay.captured', 'razorpay.amountMatches'] },
      other: { requires: ['manual.upload'] },
    },
    v.verificationRules,
  ),
  def(
    'verification.pipelineRules',
    'verification',
    'Rules that replace the ones above while modules.pipelineChecks is on. Task types not listed keep their normal rule.',
    { dev: { requires: ['jira.done', 'github.prMerged', 'github.reviewApproved', 'github.ciPassed'] }, test: { requires: ['tests.runRecorded'] } },
    v.verificationRules,
  ),

  // ── Scoring ─────────────────────────────────────────────────────────────────
  def('scoring.weights.technical', 'scoring', 'Score weights for developers and testers (must add up to 100).', weightsFor({ attendance: 20, output: 40, quality: 25, results: 15 }), v.weights),
  def('scoring.weights.content', 'scoring', 'Score weights for the content team (must add up to 100).', weightsFor({ attendance: 20, output: 40, quality: 25, results: 15 }), v.weights),
  def('scoring.weights.marketing', 'scoring', 'Score weights for marketing (must add up to 100).', weightsFor({ attendance: 20, output: 40, quality: 25, results: 15 }), v.weights),
  def('scoring.bands', 'scoring', 'Score at or above green is green; at or above yellow is yellow; below that is red.', { green: 80, yellow: 60 }, v.bands),
  def('scoring.redWeeksBeforeReminder', 'scoring', 'Consecutive red weeks before a 1-on-1 reminder is created.', 2, v.int(1, 8)),

  def('scoring.reviewCredit', 'scoring', 'Output credit for a Done task still in Needs review (0 = none, 1 = full). Flagged tasks always get 0 until approved.', 0.5, v.fraction),
  def('scoring.teamRoles', 'scoring', 'Which score sheet each team uses: team name -> technical, content or marketing. Teams not listed are guessed from their name.', {}, v.roleMap),
  def('scoring.userRoles', 'scoring', 'Per-person override: employee email -> technical, content or marketing.', {}, v.roleMap),
  def(
    'scoring.weeklyChecks',
    'scoring',
    'Yes/no items the admin or team lead ticks each week, per role. demoPass (until CI results exist) and reworkFree feed Quality; sprintGoalHit and contentOnSchedule feed Results.',
    { technical: ['demoPass', 'sprintGoalHit'], content: ['contentOnSchedule'], marketing: [] },
    v.weeklyChecks,
  ),
  def('attendance.fullDayMinutes', 'attendance', 'Worked minutes (after breaks) that count as a full day.', 480, v.int(60, 900)),

  def('eod.markDailyLogSubmitted', 'eod', 'When on, submitting the EOD report also counts as the existing daily log for that day.', false, v.bool),
  def('verification.retryDays', 'verification', 'Days the system keeps re-checking a task whose proof source was down, before leaving it for manual review.', 3, v.int(0, 14)),
  def('portal.url', 'portal', 'Admin portal address, used for links in Slack messages. Empty means no link.', null, v.urlOrNull),

  // ── Testing and releases ─────────────────────────────────────────────────────
  def('testing.bugProject', 'testing', 'Jira project for bugs found while testing, e.g. SPX. Empty means the same project as the ticket.', null, v.stringOrNull(10)),
  def('releases.opsPortalRepo', 'testing', 'GitHub repo of the Ops Portal (owner/name).', 'spheronixtechnology-wq/company-employee-attendence', v.stringOrNull(140)),
  def('releases.lmsRepo', 'testing', 'GitHub repo of the LMS (owner/name).', 'spheronix-lms/spheroix-lms', v.stringOrNull(140)),
  def(
    'releases.projects',
    'testing',
    'Projects on the Testing and Releases pages: [{ "name": "Mobile App", "repo": "owner/name", "deploy": "button" | "manual" }]. Empty = Ops Portal (button) + LMS (manual), using the two repo settings above.',
    null,
    v.projects,
  ),

  // ── Marketing targets ───────────────────────────────────────────────────────
  def('targets.marketing.monthlyAdmissions', 'targets', 'Team goal for paid admissions per month.', 30, v.int(0, 10000)),
  def('targets.marketing.daily', 'targets', 'Daily per-person targets pre-filled into each marketing plan. Empty means not set.', { calls: 55, followUps: null, demoBookings: 3 }, v.dailyTargets),
  def(
    'targets.marketing.funnelRates',
    'targets',
    'Assumed conversion rates behind the daily targets. Replace with real numbers after the first month.',
    { connectRate: 0.5, bookRate: 0.1, attendRate: 0.7, closeRate: 0.3 },
    v.funnelRates,
  ),

  // ── Integrations: off, mock (fake data for testing) or live ─────────────────
  ...ADAPTER_NAMES.map((name) => def(`integrations.${name}.mode`, 'integrations', `How the ${name} connection runs: off, mock or live.`, 'off', v.mode)),
  def('handover.inProgressStatuses', 'handover', 'Jira stages that mean "being built". Start moves a ticket to the first one the ticket can reach.', ['In Progress', 'Preparing'], v.statusNames),
  def('handover.testingStatuses', 'handover', 'Jira stages that mean "being tested". Shown in the Testing column; Send to testing moves a ticket to the first one it can reach.', ['Testing', 'Review', 'QA'], v.statusNames),
  def('handover.doneStatuses', 'handover', 'Jira stages Passed moves a ticket to (the first one it can reach).', ['Done'], v.statusNames),
  def('handover.testingTeam', 'handover', 'Team that "Send to testing → Testing team" goes to. Empty means the team whose name contains test or QA.', null, v.stringOrNull(100)),
  def('handover.doneDays', 'handover', 'How many days finished tickets stay in the Done column of My Day.', 7, v.int(1, 30)),
  def('integrations.syncIntervalMinutes', 'integrations', 'How often sync jobs pull proof from outside tools.', 15, v.int(5, 120)),
  def('integrations.slack.digestChannel', 'integrations', 'Slack channel for the daily digest (name or ID). Empty means not set.', null, v.stringOrNull(80)),
];

const DEFINITION_MAP = new Map(DEFINITIONS.map((d) => [d.key, d]));

const getDefaults = () => {
  const out = {};
  for (const d of DEFINITIONS) out[d.key] = JSON.parse(JSON.stringify(d.default));
  return out;
};

/** @returns {{ ok: boolean, error: string|null }} */
const validateSetting = (key, value) => {
  const d = DEFINITION_MAP.get(key);
  if (!d) return { ok: false, error: `Unknown setting "${key}".` };
  const error = d.validate(value);
  return { ok: error === null, error };
};

/**
 * Rules that involve more than one setting. Takes the full map of effective values.
 * @returns {string|null} error message, or null when consistent
 */
const crossCheck = (all) => {
  if (all['plan.minTasks'] > all['plan.maxTasks']) {
    return 'The minimum number of tasks cannot be higher than the maximum.';
  }
  const typeKeys = new Set(all['plan.taskTypes'].map((t) => t.key));
  const ruleKeys = Object.keys(all['verification.rules']);
  for (const k of typeKeys) {
    if (!ruleKeys.includes(k)) return `Task type "${k}" has no verification rule. Add one under verification.rules.`;
  }
  for (const k of ruleKeys) {
    if (!typeKeys.has(k)) return `Verification rule "${k}" does not match any task type.`;
  }
  for (const k of Object.keys(all['verification.pipelineRules'] || {})) {
    if (!typeKeys.has(k)) return `Pipeline rule "${k}" does not match any task type.`;
  }
  return null;
};

module.exports = {
  DEFINITIONS,
  DEFINITION_MAP,
  ADAPTER_NAMES,
  ADAPTER_MODES,
  SCORE_ROLES,
  SCORE_PARTS,
  VERIFICATION_CHECKS,
  getDefaults,
  validateSetting,
  crossCheck,
};

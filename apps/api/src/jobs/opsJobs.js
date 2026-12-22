'use strict';

/**
 * Ops Portal scheduled work. One cron tick per minute reads the times from Settings, so the admin
 * can change reminder and digest times without a restart. Each daily job claims a JobRunMarker
 * first, so it runs once per day even with several PM2 instances or a restart.
 *
 *   plan reminder (10:15)   DM to people with no plan            modules.slackReminders
 *   EOD reminder  (18:45)   DM to people with no EOD report      modules.slackReminders
 *   digest        (19:00)   message to the manager channel       modules.digest
 *   sync (every 15 min)     re-check unreviewed Done tasks        modules.verification
 *   jira link (same minute) link unlinked people to Jira by email modules.dailyPlan or modules.verification
 *   scores 23:40 daily, Monday 06:30 (last week + 1-on-1 check), 1st 06:45 (last month)   modules.scoring
 */
const cron = require('node-cron');
const JobRunMarker = require('../models/JobRunMarker');
const settingsService = require('../services/opsSettings.service');
const { nowIn, addDays, weekKeyOf, monthKeyOf, toMinutes } = require('../services/ops/opsTime');

let syncRunning = false;
let linkRunning = false;

const claim = async (job, date) => {
  try {
    await JobRunMarker.create({ job, date, completedAt: new Date() });
    return true;
  } catch (err) {
    if (err.code === 11000) return false;
    throw err;
  }
};

const JOBS = {
  'plan-reminder': () => require('../services/ops/opsDigest.service').sendReminders('plan'),
  'eod-reminder': () => require('../services/ops/opsDigest.service').sendReminders('eod'),
  digest: () => require('../services/ops/opsDigest.service').sendDigest(),
  sync: () => require('../services/ops/opsVerification.service').runSync(),
  'scores-day': (day) => require('../services/ops/opsScore.service').computeAll('day', day),
  'scores-week': (day) => require('../services/ops/opsScore.service').computeAll('week', weekKeyOf(addDays(day, -1)), { redCheck: true }),
  'scores-month': (day) => require('../services/ops/opsScore.service').computeAll('month', monthKeyOf(addDays(day, -1))),
};

const runOnce = async (name, day, fn) => {
  if (!(await claim(`ops_${name}`, day))) return null;
  console.log(`[ops] running ${name} for ${day}`);
  return fn();
};

const tick = async (now = new Date()) => {
  const s = await settingsService.getAll();
  const { day, hhmm, weekday } = nowIn(s['schedule.timezone'], now);
  const ran = [];
  const at = async (time, name, enabled, fn) => {
    if (enabled && hhmm === time && (await runOnce(name, day, fn)) !== null) ran.push(name);
  };
  await at(s['schedule.planReminder'], 'plan-reminder', s['modules.slackReminders'] && s['modules.dailyPlan'], JOBS['plan-reminder']);
  await at(s['schedule.eodReminder'], 'eod-reminder', s['modules.slackReminders'] && s['modules.dailyPlan'], JOBS['eod-reminder']);
  await at(s['schedule.digestTime'], 'digest', s['modules.digest'], JOBS.digest);
  await at('23:40', 'scores-day', s['modules.scoring'], () => JOBS['scores-day'](day));
  if (weekday === 1) await at('06:30', 'scores-week', s['modules.scoring'], () => JOBS['scores-week'](day));
  if (day.endsWith('-01')) await at('06:45', 'scores-month', s['modules.scoring'], () => JOBS['scores-month'](day));

  const syncMinute = toMinutes(hhmm) % s['integrations.syncIntervalMinutes'] === 0;
  // Jira links: every minute a cheap "any new Jira account?" check (links within a minute of an
  // invite), plus a full email pass on the sync interval as a safety net.
  if ((s['modules.dailyPlan'] || s['modules.verification']) && !linkRunning) {
    linkRunning = true;
    try {
      const link = require('../services/ops/opsJiraLink.service');
      const out = syncMinute ? await link.linkUnlinkedByEmail() : await link.linkIfJiraChanged();
      if (out.linked.length) ran.push('jira-link');
    } finally {
      linkRunning = false;
    }
  }

  if (s['modules.verification'] && syncMinute && !syncRunning) {
    syncRunning = true;
    try {
      await JOBS.sync();
      ran.push('sync');
    } finally {
      syncRunning = false;
    }
  }
  return ran;
};

/** Admin "run now" button: runs a job immediately, ignoring the time and the once-per-day marker. */
const runJobNow = async (name) => {
  const fn = JOBS[name];
  if (!fn) throw Object.assign(new Error(`Unknown job "${name}". Use one of: ${Object.keys(JOBS).join(', ')}.`), { status: 400 });
  const s = await settingsService.getAll();
  return fn(nowIn(s['schedule.timezone']).day);
};

const initOpsJobs = () => {
  cron.schedule('* * * * *', () => {
    tick().catch((err) => console.error('[ops] job tick failed:', err.message));
  });
  console.log('✅ Ops Portal jobs initialized (times come from Ops Settings).');
};

module.exports = { initOpsJobs, tick, runJobNow, JOBS };

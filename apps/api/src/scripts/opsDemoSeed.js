/**
 * Ops Portal demo data — for a TEST or DEMO database only.
 *
 *   OPS_DEMO_PASSWORD='Choose@1234' node src/scripts/opsDemoSeed.js --yes
 *
 * Refuses to run unless the database name contains "test", "demo" or "staging", or the host is localhost.
 * Creates demo teams and people (emails end in @demo.spheronix.local), switches every connection to mock,
 * and fills the last 10 working days with plans, EOD reports, verification results and scores.
 * Re-running removes the previous demo people's Ops data first.
 */
require('dotenv').config();
const mongoose = require('mongoose');
const { describeTarget } = require('../migrations/ops_phase0');

const DOMAIN = 'demo.spheronix.local';
const PEOPLE = [
  { name: 'Demo Admin', key: 'admin', role: 'admin' },
  { name: 'Chandra (demo)', key: 'chandra', role: 'manager', team: 'Content' },
  { name: 'Vishwa (demo)', key: 'vishwa', team: 'Technical', jira: 'demo-acc-vishwa', gh: 'vishwa-demo' },
  { name: 'Bhagya (demo)', key: 'bhagya', team: 'Technical', jira: 'demo-acc-bhagya', gh: 'bhagya-demo' },
  { name: 'Navya (demo)', key: 'navya', team: 'Content' },
  { name: 'Naveen (demo)', key: 'naveen', team: 'Content' },
  { name: 'Jeevan (demo)', key: 'jeevan', team: 'Marketing', calls: 'demo-agent-jeevan' },
  { name: 'Pavan (demo)', key: 'pavan', team: 'Marketing', calls: 'demo-agent-pavan' },
];

const safeTarget = (uri) => {
  const t = describeTarget(uri);
  return /test|demo|staging/i.test(t.db) || /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(t.host);
};

const main = async () => {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is not set.');
  const t = describeTarget(uri);
  console.log(`Target: host=${t.host} database=${t.db}`);
  if (!safeTarget(uri)) throw new Error('Refusing: use a database whose name contains test, demo or staging (or a localhost database).');
  if (!process.argv.includes('--yes')) throw new Error('Add --yes to confirm you want demo data in this database.');
  const password = process.env.OPS_DEMO_PASSWORD;
  if (!password || password.length < 8) throw new Error('Set OPS_DEMO_PASSWORD (8+ characters) for the demo logins.');

  await mongoose.connect(uri);
  const User = require('../models/User');
  const Team = require('../models/Team');
  const Attendance = require('../models/Attendance');
  const OpsDailyPlan = require('../models/OpsDailyPlan');
  const OpsTask = require('../models/OpsTask');
  const OpsEvidence = require('../models/OpsEvidence');
  const OpsScore = require('../models/OpsScore');
  const OpsWeeklyCheck = require('../models/OpsWeeklyCheck');
  const settings = require('../services/opsSettings.service');
  const plan = require('../services/ops/opsPlan.service');
  const verification = require('../services/ops/opsVerification.service');
  const scores = require('../services/ops/opsScore.service');
  const { nowIn, addDays, isWorkingDay, weekKeyOf } = require('../services/ops/opsTime');

  await settings.seedDefaults();

  const teams = {};
  for (const name of ['Technical', 'Content', 'Marketing']) {
    teams[name] = (await Team.findOne({ name })) || (await Team.create({ name }));
  }
  const users = {};
  for (const p of PEOPLE) {
    const email = `${p.key}@${DOMAIN}`;
    let u = await User.findOne({ email }).select('+passwordHash');
    if (!u) u = new User({ email });
    Object.assign(u, { name: p.name, role: p.role || 'employee', isActive: true, teamId: p.team ? teams[p.team]._id : null, jiraAccountId: p.jira || null, githubUsername: p.gh || null, callsAgentId: p.calls || null });
    u.passwordHash = password;
    await u.save();
    users[p.key] = u;
  }
  teams.Content.leadUserId = users.chandra._id;
  await teams.Content.save();

  const changes = {
    'modules.dailyPlan': true,
    'modules.verification': true,
    'modules.scoring': true,
    ...Object.fromEntries(['jira', 'github', 'calls', 'razorpay', 'lms', 'slack'].map((n) => [`integrations.${n}.mode`, 'mock'])),
    'scoring.teamRoles': { Technical: 'technical', Content: 'content', Marketing: 'marketing' },
  };
  await settings.setMany(changes, { user: users.admin, reason: 'demo seed' });
  const s = await settings.getAll();

  const ids = Object.values(users).map((u) => u._id);
  await Promise.all([OpsDailyPlan.deleteMany({ userId: { $in: ids } }), OpsTask.deleteMany({ userId: { $in: ids } }), OpsEvidence.deleteMany({ userId: { $in: ids } }), OpsScore.deleteMany({ userId: { $in: ids } }), OpsWeeklyCheck.deleteMany({ userId: { $in: ids } })]);

  const tz = s['schedule.timezone'];
  const today = nowIn(tz).day;
  const days = [];
  for (let d = today; days.length < 10; d = addDays(d, -1)) if (isWorkingDay(d, s['schedule.workingDays'])) days.unshift(d);
  const at = (day, hhmm) => new Date(`${day}T${hhmm}:00+05:30`);
  let n = 10;

  for (const day of days) {
    const isToday = day === today;
    for (const p of PEOPLE.filter((x) => x.role !== 'admin')) {
      const u = await User.findById(users[p.key]._id).populate('teamId', 'name');
      const late = (n + p.key.length) % 7 === 0;
      await Attendance.updateOne(
        { userId: u._id, date: day },
        { $set: { status: 'present', checkInTime: at(day, late ? '10:05' : '09:20'), checkOutTime: isToday ? null : at(day, '18:40'), actualWorkMinutes: isToday ? 0 : (n % 6 === 0 ? 430 : 505) } },
        { upsert: true },
      );
      if ((n + p.key.length) % 11 === 0) continue; // someone forgets a plan now and then
      let tasks;
      if (p.team === 'Marketing') {
        tasks = [
          { title: 'Calls and follow-ups', type: 'calls', target: { calls: 55 } },
          { title: 'Demo for new leads', type: 'admission' },
          { title: 'Update lead notes', type: 'other' },
        ];
      } else if (p.team === 'Content') {
        tasks = [1, 2, 3].map((i) => ({ title: `${['HTML', 'CSS', 'JavaScript', 'Python'][(n + i) % 4]} lesson ${i}`, type: 'content', source: 'jira', jiraKey: `CNT-${n++}` }));
      } else {
        tasks = [
          { title: 'Feature work', type: 'dev', source: 'jira', jiraKey: `SPX-${n++}` },
          { title: 'Bug fix', type: 'dev', source: 'jira', jiraKey: `SPX-${n++}` },
          { title: 'Regression test', type: 'test', source: 'jira', jiraKey: `SPX-${n++}` },
        ];
      }
      const planned = await plan.submitPlan(u, { tasks }, { now: at(day, late ? '10:20' : '09:40') });
      if (isToday) continue; // today stays open so you can try the EOD yourself
      const eod = planned.tasks.map((t, i) => {
        const base = { id: String(t._id), status: (n + i) % 13 === 0 ? 'blocked' : (n + i) % 8 === 0 ? 'partly' : 'done' };
        if (base.status === 'blocked') base.blockerReason = 'Waiting on access';
        if (base.status === 'done' && t.type === 'calls') base.claim = { calls: n % 7 === 0 ? 75 : 45 };
        if (base.status === 'done' && t.type === 'admission') base.claim = (n + i) % 2 === 0 ? { paymentId: `pay_mock${15000 + n}`, amount: 15000 + n } : undefined;
        if (t.type === 'admission' && !base.claim) base.status = 'partly';
        return base;
      });
      const out = await plan.submitEod(u, { tasks: eod }, { now: at(day, '18:20') });
      await verification.verifyMany(out.toVerify);
      if (p.team === 'Content' && p.key !== 'chandra') {
        for (const t of out.tasks.filter((x) => x.leadApproval && x.leadApproval.status === 'pending' && (n % 4 !== 0))) {
          await verification.leadDecision(users.chandra, t._id, { decision: n % 6 === 0 ? 'reject' : 'approve', note: n % 6 === 0 ? 'Add two more examples' : null });
        }
      }
    }
  }

  const weeks = [...new Set(days.map(weekKeyOf))];
  for (const w of weeks) {
    for (const k of ['vishwa', 'bhagya']) await OpsWeeklyCheck.updateOne({ userId: users[k]._id, weekKey: w }, { $set: { checks: { demoPass: k === 'vishwa', sprintGoalHit: true } } }, { upsert: true });
    for (const k of ['navya', 'naveen', 'chandra']) await OpsWeeklyCheck.updateOne({ userId: users[k]._id, weekKey: w }, { $set: { checks: { contentOnSchedule: k !== 'naveen' } } }, { upsert: true });
    await scores.computeAll('week', w);
  }
  await scores.computeAll('month', today.slice(0, 7));

  console.log(`\nDemo ready: ${PEOPLE.length} people, ${days.length} working days (${days[0]} to ${today}).`);
  console.log(`Log in as admin@${DOMAIN} (admin portal), chandra@${DOMAIN} (manager portal) or vishwa@${DOMAIN} (employee portal) with OPS_DEMO_PASSWORD.`);
  await mongoose.disconnect();
};

if (require.main === module) {
  main().catch(async (err) => {
    console.error('Demo seed failed:', err.message);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
  });
}

module.exports = { safeTarget };

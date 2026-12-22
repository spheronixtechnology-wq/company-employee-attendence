/**
 * Starts the API with a temporary in-memory database and sample accounts, for manual testing.
 * Nothing is saved, and no real database, Supabase or Slack is used. Stop it with Ctrl+C.
 *
 *   cd apps/api && npm run test:manual
 *
 * The browser tests in /e2e use it too. They set TEST_MANAGER_MFA_SECRET so the manager and admin can log in without a phone.
 */
const fs = require('fs');
const path = require('path');
const { MongoMemoryReplSet } = require('mongodb-memory-server');

const PASSWORD = 'Test@1234';

/**
 * Optional real tools (only when started by scripts/start-test-servers.cmd, which sets USE_LOCAL_TEST_ENV=1;
 * the browser tests never read these files):
 *   apps/api/local-test.env              LIVE_TOOLS=jira,github,slack plus their keys (copy local-test.env.example)
 *   apps/api/scripts/local-test-team.json  real team names, teams, Jira account IDs and GitHub usernames
 * Both are ignored by git. The database is still temporary.
 */
const USE_LOCAL = process.env.USE_LOCAL_TEST_ENV === '1';
const LOCAL_ENV_FILE = path.join(__dirname, '..', 'local-test.env');
const TEAM_FILE = path.join(__dirname, 'local-test-team.json');
const localEnv = USE_LOCAL && fs.existsSync(LOCAL_ENV_FILE) ? require('dotenv').parse(fs.readFileSync(LOCAL_ENV_FILE)) : {};
const LIVE_TOOLS = String(localEnv.LIVE_TOOLS || '')
  .split(',')
  .map((t) => t.trim().toLowerCase())
  .filter(Boolean);
const realTeam = USE_LOCAL && fs.existsSync(TEAM_FILE) ? JSON.parse(fs.readFileSync(TEAM_FILE, 'utf8')) : null;

// Set before anything loads .env, so real settings can never be picked up.
Object.assign(process.env, {
  NODE_ENV: 'local-test', // not "development": that would switch the CORS check off
  PORT: process.env.PORT || '5000',
  JWT_SECRET: 'local-test-only',
  COOKIE_SECRET: 'local-test-only',
  OFFICE_QR_SECRET: 'local-test-only',
  COOKIE_DOMAIN: '',
  CORS_ORIGINS: '',
  SUPABASE_URL: '',
  SUPABASE_SECRET_KEY: '',
  SLACK_BOT_TOKEN: '',
  SLACK_WEBHOOK_URL: '',
  SUPABASE_BUCKET_NAME: '',
});

// Keys for the real tools: only tool keys are taken from local-test.env, never a database or login secret.
const TOOL_KEY = /^(JIRA|GITHUB|SLACK|RAZORPAY|CALLS|LMS)_[A-Z_]+$/;
for (const [k, v] of Object.entries(localEnv)) if (TOOL_KEY.test(k)) process.env[k] = v;
process.env.SLACK_WEBHOOK_URL = ''; // the webhook would post to a real channel
if (LIVE_TOOLS.includes('slack') && !/@/.test(process.env.SLACK_REDIRECT_TO_EMAIL || '')) {
  console.error('Slack is live but SLACK_REDIRECT_TO_EMAIL is not set in local-test.env. Set it to your own Slack email so nobody else gets test messages.');
  process.exit(1);
}

const seed = async () => {
  const User = require('../src/models/User');
  const Team = require('../src/models/Team');
  const Attendance = require('../src/models/Attendance');
  const LeaveType = require('../src/models/LeaveType');
  const OfficeLocation = require('../src/models/OfficeLocation');
  const RegisteredDevice = require('../src/models/RegisteredDevice');
  const opsSettings = require('../src/services/opsSettings.service');
  const { getTodayDateString } = require('../src/utils/dateUtils');

  const add = (name, email, role, teamId = null) => User.create({ name, email, role, teamId, passwordHash: PASSWORD });
  const admin = await add('Test Admin', 'admin@test.local', 'admin');
  if (process.env.TEST_MANAGER_MFA_SECRET) {
    admin.mfaEnabled = true;
    admin.mfaSecret = process.env.TEST_MANAGER_MFA_SECRET;
    await admin.save();
  }
  // Signs in for the first time in the browser tests: sets up two-step login, then a new password.
  const newAdmin = await add('New Admin', 'new.admin@test.local', 'admin');
  await User.updateOne({ _id: newAdmin._id }, { forcePasswordChange: true });
  const manager = await add('Test Manager', 'manager@test.local', 'manager');
  const team = await Team.create({ name: 'Test Team', leadUserId: manager._id });
  manager.teamId = team._id;
  if (process.env.TEST_MANAGER_MFA_SECRET) {
    manager.mfaEnabled = true;
    manager.mfaSecret = process.env.TEST_MANAGER_MFA_SECRET;
  }
  await manager.save();
  const employee = await add('Test Employee', 'employee@test.local', 'employee', team._id);
  const second = await add('Second Employee', 'employee2@test.local', 'employee', team._id);
  await add('New Employee', 'new.employee@test.local', 'employee', team._id); // has not read the privacy notice yet

  await LeaveType.create({ name: 'Casual Leave', code: 'CL', annualQuota: 12 });

  // Second Employee can check in from this computer with "Office WiFi", if the browser's location is at the office.
  await OfficeLocation.create({ officeName: 'Test Office', latitude: 12.9716, longitude: 77.5946, radiusMeters: 200, wifiSsid: 'Test WiFi', allowedIps: ['127.0.0.1'] });
  await RegisteredDevice.create({ userId: second._id, deviceLabel: 'Test computer' });

  // Ops Portal switched on, with made-up Jira, GitHub, Slack and so on. Every day counts as a working day.
  await opsSettings.seedDefaults();
  await opsSettings.setMany(
    {
      'modules.dailyPlan': true,
      'modules.verification': true,
      'modules.scoring': true,
      'modules.testing': true,
      'schedule.workingDays': [0, 1, 2, 3, 4, 5, 6],
      ...Object.fromEntries(['jira', 'github', 'calls', 'razorpay', 'lms', 'slack'].map((n) => [`integrations.${n}.mode`, LIVE_TOOLS.includes(n) ? 'live' : 'mock'])),
    },
    { user: admin, reason: 'test server' },
  );

  // One merged, approved, green pull request that is on staging, so a release can be prepared.
  const OpsPullRequest = require('../src/models/OpsPullRequest');
  const OpsPipelineRun = require('../src/models/OpsPipelineRun');
  const repo = await opsSettings.get('releases.opsPortalRepo');
  const ago = (hours) => new Date(Date.now() - hours * 3600000);
  await OpsPullRequest.create({ repo, number: 12, title: 'SPX-40: sample change', url: null, author: 'sample-dev', branch: 'SPX-40-sample', headSha: 'sample-head', mergeSha: 'abc1234sample', keys: ['SPX-40'], state: 'merged', openedAt: ago(30), mergedAt: ago(3), reviews: [{ user: 'sample-reviewer', state: 'approved', at: ago(4) }] });
  await OpsPipelineRun.create([
    { repo, runId: 1, kind: 'ci', branch: 'SPX-40-sample', sha: 'sample-head', conclusion: 'success', startedAt: ago(29), finishedAt: ago(28.9) },
    { repo, runId: 2, kind: 'staging', branch: 'main', sha: 'abc1234sample', conclusion: 'success', startedAt: ago(2.9), finishedAt: ago(2.8) },
  ]);

  // Already checked in, because a real check-in needs a registered phone and location.
  await Attendance.create({ userId: employee._id, teamId: team._id, date: getTodayDateString(), checkInTime: new Date(Date.now() - 60 * 60 * 1000), status: 'present' });

  if (realTeam) await seedRealTeam({ User, Team, Attendance, getTodayDateString });
};

/** The real team from local-test-team.json, with test logins, all checked in already. */
const seedRealTeam = async ({ User, Team, Attendance, getTodayDateString }) => {
  const teams = {};
  for (const t of realTeam.teams || []) teams[t.name] = await Team.create({ name: t.name });
  for (const p of realTeam.people || []) {
    const user = await User.create({
      name: p.name,
      email: p.email,
      role: p.role || 'employee',
      teamId: teams[p.team] ? teams[p.team]._id : null,
      passwordHash: PASSWORD,
      jiraAccountId: p.jiraAccountId || null,
      githubUsername: p.githubUsername || null,
      callsAgentId: p.callsAgentId || null,
    });
    if (['manager', 'admin'].includes(user.role) && process.env.TEST_MANAGER_MFA_SECRET) {
      user.mfaEnabled = true;
      user.mfaSecret = process.env.TEST_MANAGER_MFA_SECRET;
      await user.save();
    }
    const lead = (realTeam.teams || []).find((t) => t.lead === p.email);
    if (lead) await Team.updateOne({ _id: teams[lead.name]._id }, { leadUserId: user._id });
    if (user.role !== 'admin' && teams[p.team]) {
      await Attendance.create({ userId: user._id, teamId: teams[p.team]._id, date: getTodayDateString(), checkInTime: new Date(Date.now() - 2 * 60 * 60 * 1000), status: 'present' });
    }
  }
};

(async () => {
  const db = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  process.env.MONGODB_URI = db.getUri('local_test');

  // Keep uploaded documents out of Supabase.
  const storage = require('../src/services/storage/storageService');
  storage.uploadFile = async (buffer, key) => key;
  storage.deleteFile = async () => {};
  storage.getSignedUrl = async () => 'about:blank';

  const mongoose = require('mongoose');
  await mongoose.connect(process.env.MONGODB_URI);
  await seed();

  require('../server');
  // Written past console.log on purpose: the log filter would hide the sample addresses.
  process.stdout.write(`
Sample accounts (password for all: ${PASSWORD})
  admin@test.local       Admin portal     http://localhost:3000
  manager@test.local     Manager portal   http://localhost:3001   (asks to set up an authenticator app)
  employee@test.local    Employee portal  https://localhost:3002  (already checked in)
  employee2@test.local   not checked in, no log yet
${realTeam ? `\nReal team from local-test-team.json (same password):\n${(realTeam.people || []).map((p) => `  ${p.email.padEnd(24)} ${p.role || 'employee'}, ${p.team || 'no team'}`).join('\n')}\n` : ''}
Tools on real data: ${LIVE_TOOLS.length ? LIVE_TOOLS.join(', ') : 'none (all sample data)'}${LIVE_TOOLS.includes('slack') ? `\nEvery Slack message goes only to ${process.env.SLACK_REDIRECT_TO_EMAIL}` : ''}
`);
})().catch((err) => {
  console.error('Could not start the test server:', err);
  process.exit(1);
});

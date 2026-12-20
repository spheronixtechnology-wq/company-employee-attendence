/**
 * Starts the API with a temporary in-memory database and sample accounts, for manual testing.
 * Nothing is saved, and no real database, Supabase or Slack is used. Stop it with Ctrl+C.
 *
 *   cd apps/api && npm run test:manual
 *
 * The browser tests in /e2e use it too. They set TEST_MANAGER_MFA_SECRET so the manager can log in without a phone.
 */
const { MongoMemoryReplSet } = require('mongodb-memory-server');

const PASSWORD = 'Test@1234';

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
      ...Object.fromEntries(['jira', 'github', 'calls', 'razorpay', 'lms', 'slack'].map((n) => [`integrations.${n}.mode`, 'mock'])),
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
  console.log(`
Sample accounts (password for all: ${PASSWORD})
  admin@test.local       Admin portal     http://localhost:3000
  manager@test.local     Manager portal   http://localhost:3001   (asks to set up an authenticator app)
  employee@test.local    Employee portal  https://localhost:3002  (already checked in)
  employee2@test.local   not checked in, no log yet
`);
})().catch((err) => {
  console.error('Could not start the test server:', err);
  process.exit(1);
});

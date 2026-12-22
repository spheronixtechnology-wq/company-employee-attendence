/**
 * Is this system ready for real people? It only looks, and changes nothing.
 *
 *   node src/scripts/production_check.js
 *
 * Run it where the environment of the server is set. It never prints the value of a setting.
 * Ends with code 1 when something must be fixed first.
 */
const mongoose = require('mongoose');
const User = require('../models/User');
const OfficeLocation = require('../models/OfficeLocation');
const Holiday = require('../models/Holiday');
const { companyHours } = require('../services/workCalendar.service');
const { currentIndex, findDuplicates } = require('./attendance_unique_index');
const { find: incompleteNames } = require('./full_names');
const { connectToTarget, runScript } = require('./lib/targetDb');

const MUST = 'FIX FIRST';
const SHOULD = 'Look at';
const OK = 'ok';

/** Settings of the server. @returns {Array<[level, text]>} */
const checkEnv = (env = process.env) => {
  const out = [];
  const add = (good, level, okText, badText) => out.push(good ? [OK, okText] : [level, badText]);
  add(env.NODE_ENV === 'production', MUST, 'NODE_ENV is production', 'NODE_ENV is not "production": cookies and error messages are not safe enough');
  add((env.JWT_SECRET || '').length >= 32, MUST, 'JWT_SECRET is long enough', 'JWT_SECRET is missing or shorter than 32 characters');
  add(!!env.MFA_ENCRYPTION_KEY, SHOULD, 'Authenticator secrets are encrypted', 'MFA_ENCRYPTION_KEY is empty: authenticator secrets are saved unencrypted (step 6 of the deployment guide)');
  add(!!env.INTEGRATION_KEY_PEPPERS, SHOULD, 'INTEGRATION_KEY_PEPPERS is set', 'INTEGRATION_KEY_PEPPERS is empty: HR connector keys depend on JWT_SECRET');
  const urls = ['FRONTEND_ADMIN_URL', 'FRONTEND_MANAGER_URL', 'FRONTEND_EMPLOYEE_URL'];
  const badUrls = urls.filter((k) => !/^https:\/\//.test(env[k] || ''));
  add(!badUrls.length, SHOULD, 'The addresses of the websites are set', `${badUrls.join(', ')} should be set to an https address`);
  add(!!env.SMTP_HOST, SHOULD, 'Email is set up', 'SMTP_HOST is empty: invitations and password links are not sent');
  add(!!env.ALERT_SLACK_WEBHOOK_URL, SHOULD, 'Crash alerts are set up', 'ALERT_SLACK_WEBHOOK_URL is empty: nobody is told when the server stops');
  add(!env.APP_ENV, MUST, 'APP_ENV is empty', `APP_ENV is set: this server runs as ${env.APP_ENV === 'staging' ? 'staging' : 'something other than production'}`);
  return out;
};

/** The data. @returns {Promise<Array<[level, text]>>} */
const checkData = async ({ year = new Date().getFullYear() } = {}) => {
  const out = [];
  const add = (good, level, okText, badText) => out.push(good ? [OK, okText] : [level, badText]);

  const hello = await mongoose.connection.db.admin().command({ hello: 1 }).catch(() => ({}));
  add(!!(hello.setName || hello.msg === 'isdbgrid'), MUST, 'The database supports transactions', 'The database is not a replica set: approvals and key changes need transactions');

  const index = await currentIndex();
  const twice = index?.unique ? 0 : (await findDuplicates()).length;
  add(!!index?.unique, twice ? MUST : SHOULD, 'One attendance record per person per day is enforced', `One record per person per day is not enforced yet${twice ? `, and ${twice} day(s) have more than one` : ''} (attendance_unique_index.js)`);

  const people = await User.find({ isActive: true, deletedAt: null }).select('email role teamId mfaEnabled forcePasswordChange').lean();
  const admins = people.filter((p) => p.role === 'admin');
  const withoutMfa = people.filter((p) => ['admin', 'manager'].includes(p.role) && !p.mfaEnabled).length;
  const samples = people.filter((p) => /@(test|demo\.spheronix)\.local$|@example\.(com|org|net)$/i.test(p.email)).length;
  const noTeam = people.filter((p) => p.role === 'employee' && !p.teamId).length;
  add(admins.length >= 2, MUST, `${admins.length} admins`, `${admins.length} admin(s): have at least two, so one can help the other after losing a phone`);
  add(!withoutMfa, SHOULD, 'All admins and managers use two-step login', `${withoutMfa} admin(s) or manager(s) have not set up two-step login yet`);
  add(!samples, MUST, 'No sample accounts', `${samples} active sample account(s) (test.local, demo or example addresses). Deactivate them`);
  add(!noTeam, SHOULD, 'Everyone has a team', `${noTeam} employee(s) without a team: only admins can approve their requests`);

  const hours = await companyHours();
  add(!!hours.startTime, SHOULD, `Office start time ${hours.startTime}`, 'No office start time: nobody is ever marked late');
  add(!!(await OfficeLocation.exists({ isActive: { $ne: false } })), MUST, 'An office location is set', 'No office location: check-in cannot be checked');
  for (const y of [year, year + 1]) {
    const n = await Holiday.countDocuments({ date: { $regex: `^${y}-` } });
    add(n > 0, SHOULD, `${n} holidays in ${y}`, `No holidays in ${y} yet: only the national days are free`);
  }
  const names = (await incompleteNames()).length;
  add(!names, SHOULD, 'Names are complete', `${names} person(s) show without their last name (full_names.js)`);
  return out;
};

module.exports = { checkEnv, checkData, MUST, SHOULD, OK };

if (require.main === module) {
  runScript(async (args) => {
    const env = checkEnv(); // before the connection, so a missing database address is no reason to stay silent
    await connectToTarget({ args, writes: false });
    const rows = [...env, ...(await checkData())];
    for (const level of [MUST, SHOULD, OK]) for (const [l, text] of rows) if (l === level) console.log(`${l.padEnd(10)} ${text}`);
    const must = rows.filter(([l]) => l === MUST).length;
    console.log(`\n${must ? `${must} point(s) must be fixed before real people use this system.` : 'Nothing stands in the way in the settings and data that this can see.'} Nothing was changed.`);
    if (must) process.exitCode = 1;
  });
}

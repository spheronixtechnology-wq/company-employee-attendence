/**
 * Creates the first admin account in an empty system.
 *
 *   SEED_ADMIN_PASSWORD='...' npm run seed -- --confirm-db=<database name>
 *
 * - Refuses to run without SEED_ADMIN_PASSWORD, and never prints it.
 * - Never changes an account that already exists, so it is safe to run again.
 *   A forgotten password is reset with "Forgot password" on the login page.
 */
const User = require('../models/User');
const { passwordProblem } = require('../services/password.service');
const { connectToTarget, runScript } = require('./lib/targetDb');

const createFirstAdmin = async ({ email, name, password }) => {
  if (!password) throw new Error('Set SEED_ADMIN_PASSWORD first. There is no default password.');
  const problem = passwordProblem(password);
  if (problem) throw new Error(`SEED_ADMIN_PASSWORD: ${problem}`);
  if (password.length < 12) throw new Error('SEED_ADMIN_PASSWORD must be at least 12 characters for an admin.');

  const address = String(email || '').trim().toLowerCase();
  if (!address) throw new Error('Set SEED_ADMIN_EMAIL first.');
  if (await User.exists({ email: address })) return { created: false, email: address };

  await User.create({ email: address, name: name || 'Super Admin', role: 'admin', passwordHash: password, isActive: true, forcePasswordChange: true });
  return { created: true, email: address };
};

module.exports = { createFirstAdmin };

if (require.main === module) {
  runScript(async (args) => {
    if (!process.env.SEED_ADMIN_PASSWORD) throw new Error('Set SEED_ADMIN_PASSWORD first. There is no default password.');
    await connectToTarget({ args, writes: true });
    const { created, email } = await createFirstAdmin({
      email: process.env.SEED_ADMIN_EMAIL,
      name: process.env.SEED_ADMIN_NAME,
      password: process.env.SEED_ADMIN_PASSWORD,
    });
    console.log(created ? `Admin account ${email} was created. The password must be changed at first login.` : `${email} already exists. Nothing was changed.`);
  });
}

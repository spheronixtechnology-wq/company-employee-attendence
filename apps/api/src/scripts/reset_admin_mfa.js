/**
 * Last resort when the only admin has lost both their phone and their recovery codes.
 * Other admins and managers can be reset from the Manager permissions screen instead.
 *
 *   node src/scripts/reset_admin_mfa.js --email=<admin email> --confirm-db=<database name>
 *
 * The admin sets up a new authenticator at the next login. The password stays the same.
 */
const User = require('../models/User');
const authService = require('../services/auth.service');
const { writeAuditLog } = require('../services/audit.service');
const { connectToTarget, runScript } = require('./lib/targetDb');

const resetAdminMfa = async (email) => {
  const admin = await User.findOne({ email: String(email || '').trim().toLowerCase(), role: 'admin' });
  if (!admin) throw new Error('No admin has this email.');
  await authService.resetMfa(admin);
  await writeAuditLog({
    action: 'MFA_RESET',
    performedBy: admin,
    targetCollection: 'users',
    targetId: admin._id,
    targetUserId: admin._id,
    reason: 'Reset from the server with reset_admin_mfa.js',
  });
};

module.exports = { resetAdminMfa };

if (require.main === module) {
  runScript(async (args) => {
    await connectToTarget({ args, writes: true });
    await resetAdminMfa(args.email);
    console.log('Done. All their sessions were ended. They set up a new authenticator at the next login.');
  });
}

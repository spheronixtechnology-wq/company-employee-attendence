const User = require('../../models/User');
const { getManagedTeams } = require('../../services/teamAccess.service');

/** Turns "09:30" on a date into the exact moment in India, wherever the server runs. */
const istMoment = (date, time) => {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time || '')) return null;
  const d = new Date(`${date}T${time}:00.000+05:30`);
  return Number.isNaN(d.getTime()) ? null : d;
};

/**
 * Helper to verify that manager has authority over an employee.
 */
const verifyManagerMemberAuthority = async (managerUser, memberId) => {
  if (!memberId) {
    return { authorized: false, status: 400, message: 'Invalid employee ID.' };
  }
  const member = await User.findById(memberId).select('teamId role name').lean();
  if (!member) {
    return { authorized: false, status: 404, message: 'Employee not found.' };
  }
  if (managerUser.role === 'admin') {
    return { authorized: true, member };
  }
  const teams = await getManagedTeams(managerUser);
  const teamIds = teams.map((t) => t._id.toString());
  if (!member.teamId || !teamIds.includes(member.teamId.toString())) {
    return { authorized: false, status: 403, message: 'You do not have permission to view this employee profile.' };
  }
  return { authorized: true, member };
};

module.exports = {
  istMoment,
  verifyManagerMemberAuthority,
};

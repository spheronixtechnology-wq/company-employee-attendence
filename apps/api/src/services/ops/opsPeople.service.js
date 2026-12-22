'use strict';

/**
 * Who takes part in the Ops Portal and who may see whom.
 *   admin    -> everyone
 *   manager  -> (team lead) members of the teams they lead, never themselves
 *   employee -> only themselves
 * Deactivated people (isActive false or deletedAt set) drop out of new plans and reminders,
 * but their history stays and is still shown in reports.
 */
const User = require('../../models/User');
const Team = require('../../models/Team');
const ManagerPermission = require('../../models/ManagerPermission');
const { OpsError } = require('./opsErrors');

const ACTIVE = { isActive: true, deletedAt: null };
const PARTICIPANT_ROLES = ['employee', 'manager'];

const idStr = (x) => String((x && x._id) || x);

/** Teams a team lead manages (same rule as the existing manager portal). */
const managedTeamIds = async (user) => {
  const perm = await ManagerPermission.findOne({ userId: user._id }).lean();
  if (perm && perm.permissions && perm.permissions.canViewAllDepartments) {
    return (await Team.find({ isActive: true }).select('_id').lean()).map((t) => t._id);
  }
  const ownTeam = user.teamId && (user.teamId._id || user.teamId);
  const or = [{ leadUserId: user._id }];
  if (ownTeam) or.push({ _id: ownTeam });
  return (await Team.find({ $or: or, isActive: true }).select('_id').lean()).map((t) => t._id);
};

/**
 * Users the viewer may see. includeInactive keeps leavers for history views.
 * @returns {Promise<Array>} lean users with teamId populated (name)
 */
const visibleUsers = async (viewer, { includeInactive = false } = {}) => {
  const base = includeInactive ? { deletedAt: null } : { ...ACTIVE };
  let query;
  if (viewer.role === 'admin') {
    query = { ...base, role: { $in: PARTICIPANT_ROLES } };
  } else if (viewer.role === 'manager') {
    const teamIds = await managedTeamIds(viewer);
    query = { ...base, role: { $in: PARTICIPANT_ROLES }, teamId: { $in: teamIds }, _id: { $ne: viewer._id } };
  } else {
    query = { _id: viewer._id };
  }
  return User.find(query)
    .select('name email role teamId shiftId designation isActive jiraAccountId githubUsername callsAgentId employeeId')
    .populate('teamId', 'name leadUserId')
    .sort({ name: 1 })
    .lean();
};

const assertCanSee = async (viewer, targetUserId) => {
  if (viewer.role === 'admin') return;
  if (idStr(viewer._id) === idStr(targetUserId)) {
    if (viewer.role === 'employee') return;
    throw new OpsError('Team leads cannot review their own work. Ask the admin.', 403);
  }
  const ids = (await visibleUsers(viewer, { includeInactive: true })).map((u) => idStr(u._id));
  if (!ids.includes(idStr(targetUserId))) throw new OpsError('This person is not in your team.', 403);
};

/** Score sheet for a person: per-user override, then team map, then a guess from the team name. */
const roleFor = (user, settings) => {
  const byUser = settings['scoring.userRoles'] || {};
  if (user.email && byUser[user.email.toLowerCase()]) return byUser[user.email.toLowerCase()];
  if (user.email && byUser[user.email]) return byUser[user.email];
  const teamName = (user.teamId && user.teamId.name) || '';
  const byTeam = settings['scoring.teamRoles'] || {};
  const hit = Object.keys(byTeam).find((k) => k.toLowerCase() === teamName.toLowerCase());
  if (hit) return byTeam[hit];
  if (/market|sales|admission/i.test(teamName)) return 'marketing';
  if (/content/i.test(teamName)) return 'content';
  return 'technical';
};

/** Does this person fill in a daily plan and EOD report? No when their role is in plan.boardOnlyRoles. */
const usesPlan = (user, settings) => !(settings['plan.boardOnlyRoles'] || []).includes(roleFor(user, settings));

/** Fewest tasks in a plan: marketing plans one task (today's targets), everyone else plan.minTasks. */
const minTasksFor = (user, settings) => (roleFor(user, settings) === 'marketing' ? 1 : settings['plan.minTasks']);

module.exports = { visibleUsers, assertCanSee, roleFor, usesPlan, minTasksFor, managedTeamIds, PARTICIPANT_ROLES, idStr };

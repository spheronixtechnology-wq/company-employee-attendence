const Team = require('../models/Team');
const User = require('../models/User');
const { can, idsWithPermission } = require('./managerPermission.service');

/**
 * The teams a manager may act on: teams they lead and the team they belong to,
 * or every active team when an admin gave them "See all departments".
 */
const getManagedTeams = async (user) => {
  const userId = user._id || user;
  if (user._id && (await can(user, 'canViewAllDepartments'))) return Team.find({ isActive: true }).lean();

  let teamId = user.teamId?._id || user.teamId;
  if (!teamId && user._id) teamId = (await User.findById(userId).select('teamId').lean())?.teamId;
  const conditions = [{ leadUserId: userId }];
  if (teamId) conditions.push({ _id: teamId });
  return Team.find({ $or: conditions, isActive: true }).lean();
};

/**
 * Teams a report may cover: null (all teams) for an admin who asks for none, otherwise a list of ids.
 * A manager who asks for a team of someone else gets an empty list.
 */
const teamsForReport = async (user, askedTeamId) => {
  const asked = askedTeamId ? String(askedTeamId) : null;
  if (asked && !/^[a-f\d]{24}$/i.test(asked)) return [];
  if (user.role === 'admin') return asked ? [asked] : null;
  const teams = (await getManagedTeams(user)).map((t) => String(t._id));
  return asked ? teams.filter((t) => t === asked) : teams;
};

/** The other way round: ids of the managers who may act on this team. Same rule as getManagedTeams. */
const getManagerIdsOfTeam = async (teamId) => {
  if (!teamId) return [];
  const team = await Team.findOne({ _id: teamId, isActive: true }).select('leadUserId').lean();
  if (!team) return [];
  const managers = await User.find({ role: 'manager', isActive: true, deletedAt: null }).select('teamId').lean();
  const seesEveryone = new Set((await idsWithPermission(managers.map((m) => m._id), 'canViewAllDepartments')).map(String));
  return managers
    .filter((m) => String(m._id) === String(team.leadUserId) || String(m.teamId) === String(teamId) || seesEveryone.has(String(m._id)))
    .map((m) => m._id);
};

/** Ids of the employees in these teams. */
const getTeamMemberIds = async (teamIds, excludeUserId = null) => {
  const ids = Array.isArray(teamIds) ? teamIds : (teamIds ? [teamIds] : []);
  if (!ids.length) return [];
  const query = { teamId: { $in: ids }, role: { $in: ['employee'] }, deletedAt: null };
  if (excludeUserId) query._id = { $ne: excludeUserId };
  return (await User.find(query).select('_id').lean()).map((m) => m._id);
};

/** Ids of every employee this manager may act on. */
const getManagedMemberIds = async (user) => getTeamMemberIds((await getManagedTeams(user)).map((t) => t._id));

/** May this admin or manager act on this employee? */
const managesEmployee = async (user, employeeId) => {
  if (user.role === 'admin') return true;
  if (!employeeId) return false;
  return (await getManagedMemberIds(user)).some((id) => String(id) === String(employeeId));
};

module.exports = { getManagedTeams, teamsForReport, getManagerIdsOfTeam, getTeamMemberIds, getManagedMemberIds, managesEmployee };

const { success, badRequest } = require('../../utils/response');
const User = require('../../models/User');
const Team = require('../../models/Team');

const getTeams = async (req, res) => {
  try {
    const teams = await Team.find().populate('leadUserId', 'name email role').lean();
    const teamIds = teams.map(t => t._id);
    const members = await User.find({ teamId: { $in: teamIds }, isActive: true })
      .select('name email role designation teamId')
      .lean();

    const enriched = teams.map(t => {
      const teamMembers = members.filter(m => m.teamId?.toString() === t._id.toString());
      return {
        ...t,
        membersCount: teamMembers.length,
        members: teamMembers,
      };
    });

    return success(res, 'Teams fetched successfully', { teams: enriched });
  } catch (error) {
    console.error('Error fetching teams:', error);
    return badRequest(res, 'Failed to fetch teams');
  }
};

const createTeam = async (req, res) => {
  try {
    const { name, description, leadUserId } = req.body;
    if (!name) return badRequest(res, 'Team name is required.');

    const existing = await Team.findOne({ name });
    if (existing) return badRequest(res, 'A team with this name already exists.');

    const team = new Team({ name, description: description || null, leadUserId: leadUserId || null });
    await team.save();
    return success(res, 'Team created successfully', { team });
  } catch (error) {
    console.error('Error creating team:', error);
    return badRequest(res, 'Failed to create team');
  }
};

const updateTeam = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { name, description, leadUserId, isActive } = req.body;

    const team = await Team.findById(id);
    if (!team) return badRequest(res, 'Team not found.');

    if (name !== undefined) team.name = name;
    if (description !== undefined) team.description = description;
    if (leadUserId !== undefined) {
      team.leadUserId = leadUserId && leadUserId.trim() !== '' ? leadUserId : null;
      if (team.leadUserId) {
        await User.findByIdAndUpdate(team.leadUserId, { teamId: team._id });
      }
    }
    if (isActive !== undefined) team.isActive = isActive;

    await team.save();
    return success(res, 'Team updated successfully', { team });
  } catch (error) {
    return next(error); // known problems keep their message; anything else is logged and answered generally
  }
};

const deleteTeam = async (req, res) => {
  try {
    const { id } = req.params;
    const team = await Team.findByIdAndDelete(id);
    if (!team) return badRequest(res, 'Team not found.');

    // Unassign this team from all users
    await User.updateMany({ teamId: id }, { $unset: { teamId: 1 } });

    return success(res, 'Team deleted successfully', { team });
  } catch (error) {
    console.error('Error deleting team:', error);
    return badRequest(res, 'Failed to delete team');
  }
};

module.exports = {
  getTeams,
  createTeam,
  updateTeam,
  deleteTeam,
};

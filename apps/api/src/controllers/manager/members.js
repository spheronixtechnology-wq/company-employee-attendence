const User = require('../../models/User');
const Attendance = require('../../models/Attendance');
const DailyLog = require('../../models/DailyLog');
const employeeProfileService = require('../../services/employeeProfile.service');
const { writeAuditLog } = require('../../services/audit.service');
const { getManagedTeams } = require('../../services/teamAccess.service');
const { passwordProblem } = require('../../services/password.service');
const { getClientIp } = require('../../utils/ipUtils');
const { success, badRequest, forbidden, notFound } = require('../../utils/response');
const { getTodayDateString } = require('../../utils/dateUtils');
const { verifyManagerMemberAuthority } = require('./shared');
const { nameFields } = require('../../utils/personName');
const { personalHours } = require('../../services/workCalendar.service');

/**
 * GET /manager/team/members
 * Returns all active employees across the manager's assigned/led teams with live status.
 */
const getTeamMembers = async (req, res) => {
  try {
    const teams = await getManagedTeams(req.user);
    if (!teams || teams.length === 0) {
      return success(res, 'No team assigned', { teams: [], members: [] });
    }

    const teamIds = teams.map(t => t._id);
    const members = await User.find({ teamId: { $in: teamIds }, role: 'employee', isActive: true, deletedAt: null })
      .select('name email phone designation avatarUrl teamId createdAt')
      .populate('teamId', 'name')
      .sort({ name: 1 })
      .lean();

    const targetDate = req.query.date || getTodayDateString();
    const memberIds = members.map(m => m._id);

    const attendances = await Attendance.find({ userId: { $in: memberIds }, date: targetDate }).lean();
    const attMap = new Map(attendances.map(a => [a.userId.toString(), a]));

    const dailyLogs = await DailyLog.find({ userId: { $in: memberIds }, logDate: targetDate })
      .select('userId checkInTime checkOutTime hoursSpent')
      .lean();
    const logMap = new Map(dailyLogs.map(l => [l.userId.toString(), l]));

    const enrichedMembers = members.map(member => {
      const att = attMap.get(member._id.toString());
      const dLog = logMap.get(member._id.toString());
      let currentStatus = 'not_checked_in';
      if (att) {
        if (att.checkOutTime) {
          currentStatus = 'checked_out';
        } else if (att.activeBreak?.startedAt) {
          currentStatus = 'on_break';
        } else if (att.checkInTime) {
          currentStatus = 'checked_in';
        }
      }
      return {
        ...member,
        currentStatus,
        checkInTime: att?.checkInTime || (dLog?.checkInTime ? `${targetDate}T${dLog.checkInTime}:00` : null),
        checkOutTime: att?.checkOutTime || (dLog?.checkOutTime ? `${targetDate}T${dLog.checkOutTime}:00` : null),
        totalWorkMinutes: att?.actualWorkMinutes || att?.totalDurationMinutes || (dLog?.hoursSpent ? Math.round(dLog.hoursSpent * 60) : 0),
        dailyLogSubmitted: Boolean(dLog || att?.dailyLogSubmitted),
        todayAttendance: att || null,
      };
    });

    return success(res, 'Team members fetched successfully', {
      teams: teams.map(t => ({ id: t._id, name: t.name, description: t.description })),
      members: enrichedMembers,
      selectedDate: targetDate,
    });
  } catch (error) {
    console.error('getTeamMembers error:', error);
    return badRequest(res, 'Failed to fetch team members');
  }
};

// ── Manager Creating Employees ─────────────────────────────
const createTeamMember = async (req, res) => {
  try {
    const { 
      name, middleName, lastName, dob, gender,
      email, companyEmail, mobileNumber, currentAddress, 
      emergencyContactName, emergencyContactNumber, emergencyContactRelation,
      department, designation, jobType, dateOfJoining, workLocation, 
      country, officeBranch, teamShift, shiftId, teamId, password
    } = req.body;

    if (!name || !lastName || !email || !mobileNumber || !currentAddress || 
        !emergencyContactName || !emergencyContactNumber || !emergencyContactRelation ||
        !department || !designation || !jobType || !dateOfJoining || 
        !workLocation || !country || !officeBranch || !password) {
      return badRequest(res, 'Missing required fields.');
    }

    const weak = passwordProblem(password);
    if (weak) return badRequest(res, weak);

    const existingUser = await User.findOne({ email: String(email).trim().toLowerCase() });
    if (existingUser) return badRequest(res, 'User with this email already exists.');

    const teams = await getManagedTeams(req.user);
    if (!teams || teams.length === 0) return forbidden(res, 'You do not manage any teams.');
    
    const validTeamIds = teams.map(t => t._id.toString());
    
    let assignedTeamId = null;
    if (validTeamIds.length === 1) {
      assignedTeamId = validTeamIds[0];
    } else {
      if (Array.isArray(teamId)) {
        const filtered = teamId.filter(id => validTeamIds.includes(id));
        if (filtered.length === 0) return forbidden(res, 'You are not authorized to add members to these teams.');
        assignedTeamId = filtered[0]; // employees can only be assigned to one primary team
      } else {
        if (!validTeamIds.includes(teamId)) return forbidden(res, 'You are not authorized to add members to this team.');
        assignedTeamId = teamId;
      }
    }

    const hours = await personalHours({ shiftId, teamShift, by: req.user });

    const user = new User({
      ...nameFields({ name, middleName, lastName }), dob, gender,
      email, companyEmail, phone: mobileNumber, currentAddress,
      emergencyContactName, emergencyContactNumber, emergencyContactRelation,
      department, designation, jobType, joinedDate: dateOfJoining,
      workLocation, country, officeBranch, ...hours,
      passwordHash: password,
      role: 'employee',
      teamId: assignedTeamId,
      reportingManager: req.user._id,
      forcePasswordChange: true
    });
    
    await user.save();
    // Ops Portal: link their Jira account by email now, so they can be assigned tickets at once
    await require('../../services/ops/opsJiraLink.service').linkNewPerson(user);
    return success(res, 'Team member created successfully', { user: user.toSafeObject() });
  } catch (error) {
    if (error.statusCode && error.statusCode < 500) return res.status(error.statusCode).json({ success: false, message: error.message });
    console.error('createTeamMember error:', error);
    return badRequest(res, 'Failed to create team member');
  }
};

/**
 * GET /manager/team/members/:id/profile
 * Returns 360° employee performance profile scoped to selected period.
 */
const getMemberProfile = async (req, res) => {
  try {
    const authCheck = await verifyManagerMemberAuthority(req.user, req.params.id);
    if (!authCheck.authorized) {
      return res.status(authCheck.status).json({ success: false, message: authCheck.message });
    }
    const profile = await employeeProfileService.getEmployeeProfile(req.params.id, req.query);
    if (!profile) {
      return notFound(res, 'Employee profile could not be loaded.');
    }
    return success(res, 'Employee profile fetched successfully', profile);
  } catch (err) {
    console.error('getMemberProfile error:', err);
    return badRequest(res, 'Failed to fetch employee profile');
  }
};

/**
 * GET /manager/team/members/:id/attendance
 * Returns paginated attendance records for member with optional date range.
 */
const getMemberAttendanceHistory = async (req, res) => {
  try {
    const authCheck = await verifyManagerMemberAuthority(req.user, req.params.id);
    if (!authCheck.authorized) {
      return res.status(authCheck.status).json({ success: false, message: authCheck.message });
    }
    const result = await employeeProfileService.getPaginatedAttendance(req.params.id, req.query);
    return success(res, 'Attendance history fetched successfully', result);
  } catch (err) {
    console.error('getMemberAttendanceHistory error:', err);
    return badRequest(res, 'Failed to fetch attendance history');
  }
};

/**
 * GET /manager/team/members/:id/daily-logs
 * Returns paginated daily work logs for member with optional date range.
 */
const getMemberDailyLogs = async (req, res) => {
  try {
    const authCheck = await verifyManagerMemberAuthority(req.user, req.params.id);
    if (!authCheck.authorized) {
      return res.status(authCheck.status).json({ success: false, message: authCheck.message });
    }
    const result = await employeeProfileService.getPaginatedDailyLogs(req.params.id, req.query);
    return success(res, 'Daily logs fetched successfully', result);
  } catch (err) {
    console.error('getMemberDailyLogs error:', err);
    return badRequest(res, 'Failed to fetch daily logs');
  }
};

/**
 * GET /manager/team/members/:id/overtime
 * Returns paginated overtime records for member with optional date range.
 */
const getMemberOvertimeHistory = async (req, res) => {
  try {
    const authCheck = await verifyManagerMemberAuthority(req.user, req.params.id);
    if (!authCheck.authorized) {
      return res.status(authCheck.status).json({ success: false, message: authCheck.message });
    }
    const result = await employeeProfileService.getPaginatedOvertime(req.params.id, req.query);
    return success(res, 'Overtime history fetched successfully', result);
  } catch (err) {
    console.error('getMemberOvertimeHistory error:', err);
    return badRequest(res, 'Failed to fetch overtime history');
  }
};

const deleteTeamMember = async (req, res) => {
  try {
    const memberId = req.params.id;
    const authCheck = await verifyManagerMemberAuthority(req.user, memberId);
    if (!authCheck.authorized) {
      return res.status(authCheck.status).json({ success: false, message: authCheck.message });
    }

    const user = await User.findById(memberId);
    if (!user) {
      return badRequest(res, 'Member not found');
    }

    user.isActive = false;
    user.deletedAt = new Date();
    await user.save();

    await writeAuditLog({
      action: 'DELETE_TEAM_MEMBER',
      performedBy: req.user,
      targetCollection: 'users',
      targetId: memberId,
      targetUserId: memberId,
      metadata: { name: user.name, email: user.email },
      ipAddress: getClientIp(req),
    });

    return success(res, 'Team member archived successfully');
  } catch (error) {
    console.error('Error deleting team member:', error);
    return badRequest(res, 'Failed to archive team member');
  }
};

module.exports = {
  getTeamMembers,
  createTeamMember,
  deleteTeamMember,
  getMemberProfile,
  getMemberAttendanceHistory,
  getMemberDailyLogs,
  getMemberOvertimeHistory,
};

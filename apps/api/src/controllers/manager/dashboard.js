const Attendance = require('../../models/Attendance');
const DailyLog = require('../../models/DailyLog');
const LeaveRequest = require('../../models/LeaveRequest');
const DeviceRequest = require('../../models/DeviceRequest');
const LocationRequest = require('../../models/LocationRequest');
const AttendanceMethodSetting = require('../../models/AttendanceMethodSetting');
const { getManagedTeams, getTeamMemberIds } = require('../../services/teamAccess.service');
const { success, badRequest } = require('../../utils/response');
const { getTodayDateString } = require('../../utils/dateUtils');

// --- Endpoints ---

const getStatus = async (req, res) => {
  res.status(200).json({ success: true, message: 'Manager controller is running' });
};

const getDashboard = async (req, res) => {
  try {
    const teams = await getManagedTeams(req.user);
    if (!teams || teams.length === 0) {
      return success(res, 'No team assigned', {
        teamTotal: 0,
        checkedIn: 0,
        onLeave: 0,
        notCheckedIn: 0,
        missingDailyLogs: 0,
        pendingLeaveRequests: 0,
        pendingDeviceRequests: 0,
        pendingLocationRequests: 0,
        teams: [],
      });
    }

    const teamIds = teams.map(t => t._id);
    const memberIds = await getTeamMemberIds(teamIds);
    if (memberIds.length === 0) {
      return success(res, 'Team is empty', {
        teamTotal: 0,
        checkedIn: 0,
        onLeave: 0,
        notCheckedIn: 0,
        missingDailyLogs: 0,
        pendingLeaveRequests: 0,
        pendingDeviceRequests: 0,
        pendingLocationRequests: 0,
        teams,
      });
    }

    const targetDate = req.query.date || getTodayDateString();
    const totalMembers = memberIds.length;
    
    const checkedInCount = await Attendance.countDocuments({
      userId: { $in: memberIds },
      date: targetDate,
      checkInTime: { $ne: null }
    });

    const onLeaveCount = await LeaveRequest.countDocuments({
      userId: { $in: memberIds },
      status: 'approved',
      startDate: { $lte: targetDate },
      endDate: { $gte: targetDate }
    });

    const loggedUsers = await DailyLog.distinct('userId', { logDate: targetDate, userId: { $in: memberIds } });
    const missingDailyLogs = Math.max(0, checkedInCount - loggedUsers.length);

    const pendingLeaveRequests = await LeaveRequest.countDocuments({ userId: { $in: memberIds }, status: 'pending' });
    const pendingDeviceRequests = await DeviceRequest.countDocuments({ userId: { $in: memberIds }, status: 'pending' });
    const pendingLocationRequests = await LocationRequest.countDocuments({ userId: { $in: memberIds }, status: 'pending' });

    const activeSetting = await AttendanceMethodSetting.findOne().sort({ createdAt: -1 }).lean();
    const activeAttendanceMethod = activeSetting?.method || 'qr_code';

    return success(res, 'Dashboard fetched', {
      selectedDate: targetDate,
      activeAttendanceMethod,
      teamTotal: totalMembers,
      checkedIn: checkedInCount,
      onLeave: onLeaveCount,
      notCheckedIn: Math.max(0, totalMembers - checkedInCount - onLeaveCount),
      missingDailyLogs,
      pendingLeaveRequests,
      pendingDeviceRequests,
      pendingLocationRequests,
      teams,
    });
  } catch (error) {
    console.error('getDashboard error:', error);
    return badRequest(res, 'Failed to fetch dashboard');
  }
};

/**
 * GET /manager/notifications/unread-count
 * Count of pending items requiring manager attention (badge in sidebar for Device Requests).
 */
const getUnreadNotificationCount = async (req, res) => {
  try {
    const teams = await getManagedTeams(req.user);
    if (!teams || teams.length === 0) return success(res, 'Unread notification count fetched', { count: 0 });

    const memberIds = await getTeamMemberIds(teams.map(t => t._id));
    const count = await DeviceRequest.countDocuments({
      userId: { $in: memberIds },
      status: 'pending'
    });

    return success(res, 'Unread notification count fetched', { count });
  } catch (error) {
    console.error('getUnreadNotificationCount error:', error);
    return badRequest(res, 'Failed to fetch unread count');
  }
};

module.exports = {
  getStatus,
  getDashboard,
  getUnreadNotificationCount,
};

const User = require('../../models/User');
const Attendance = require('../../models/Attendance');
const ManualAttendanceRequest = require('../../models/ManualAttendanceRequest');
const { writeAuditLog } = require('../../services/audit.service');
const { createNotification } = require('../../services/notification.service');
const sessionReactivationService = require('../../services/sessionReactivation.service');
const { getManagedTeams } = require('../../services/teamAccess.service');
const { emitToUser } = require('../../socket');
const { tellAbout } = require('../../services/liveNotices.service');
const { success, badRequest, forbidden, notFound } = require('../../utils/response');
const { getTodayDateString } = require('../../utils/dateUtils');
const { istMoment } = require('./shared');

const getTeamAttendance = async (req, res) => {
  try {
    const date = req.query.date || getTodayDateString();
    const teams = await getManagedTeams(req.user);
    if (!teams || teams.length === 0) return success(res, 'Fetched attendance', { attendance: [] });

    const teamIds = teams.map(t => t._id);
    const members = await User.find({ teamId: { $in: teamIds }, role: 'employee', isActive: true, deletedAt: null })
      .select('name designation email avatarUrl phone teamId')
      .populate('teamId', 'name')
      .sort({ name: 1 });

    const memberIds = members.map(m => m._id);
    const [attendanceRecords, manualRequests] = await Promise.all([
      Attendance.find({ userId: { $in: memberIds }, date })
        .populate({
          path: 'userId',
          select: 'name designation email avatarUrl phone teamId',
          populate: { path: 'teamId', select: 'name' }
        })
        .sort({ 'userId.name': 1 }),
      ManualAttendanceRequest.find({ userId: { $in: memberIds }, requestDate: date }).lean(),
    ]);

    const manualRequestMap = new Map();
    for (const mr of manualRequests) {
      manualRequestMap.set(mr.userId.toString(), mr);
    }

    const attendanceMap = new Map();
    for (const record of attendanceRecords) {
      if (record.userId?._id) {
        attendanceMap.set(record.userId._id.toString(), record);
      }
    }

    // Merge team members so un-checked-in employees are still visible in roster
    const fullAttendance = members.map(member => {
      const existing = attendanceMap.get(member._id.toString());
      const manualReq = manualRequestMap.get(member._id.toString()) || null;

      if (existing) {
        const obj = existing.toObject ? existing.toObject() : { ...existing };
        obj.manualRequest = manualReq;
        return obj;
      }
      return {
        _id: `roster-${member._id}`,
        userId: member,
        date,
        checkInTime: null,
        checkOutTime: null,
        totalWorkMinutes: 0,
        totalBreakMinutes: 0,
        status: manualReq && manualReq.status === 'pending' ? 'manual_pending' : 'not_checked_in',
        breaks: [],
        manualRequest: manualReq,
      };
    });

    return success(res, 'Fetched attendance', { attendance: fullAttendance });
  } catch (error) {
    console.error('getTeamAttendance error:', error);
    return badRequest(res, 'Failed to fetch team attendance');
  }
};

/**
 * POST /manager/team/manual-attendance/:id/decision
 * Body: { action: 'approve' | 'reject', decisionNote?: string }
 */
const handleManualAttendanceDecision = async (req, res) => {
  try {
    const { id } = req.params;
    const { action, decisionNote } = req.body;

    if (!['approve', 'reject'].includes(action)) {
      return badRequest(res, 'Action must be "approve" or "reject"');
    }

    const request = await ManualAttendanceRequest.findById(id).populate('userId');
    if (!request) {
      return notFound(res, 'Manual attendance request not found');
    }
    if (!request.userId) {
      return badRequest(res, 'Employee not found (may have been deleted)');
    }

    if (request.status !== 'pending') {
      return badRequest(res, `Request has already been ${request.status}`);
    }

    // Permission check: ensure manager manages this employee's team (unless admin)
    if (req.user.role !== 'admin') {
      const teams = await getManagedTeams(req.user);
      const managedTeamIds = teams.map(t => t._id.toString());
      const userTeamId = request.userId?.teamId?.toString() || request.teamId?.toString();
      if (!userTeamId || !managedTeamIds.includes(userTeamId)) {
        return forbidden(res, 'You do not have permission to manage this employee');
      }
    }

    const newStatus = action === 'approve' ? 'approved' : 'rejected';
    const decided = { status: newStatus, decidedBy: req.user._id, decidedAt: new Date(), decisionNote: decisionNote || null };
    const claimed = await ManualAttendanceRequest.findOneAndUpdate({ _id: id, status: 'pending' }, { $set: decided });
    if (!claimed) return badRequest(res, 'Request has already been decided');
    Object.assign(request, decided);

    // Now update or create the Attendance record for this user & requestDate
    let attendance = await Attendance.findOne({ userId: request.userId._id, date: request.requestDate });

    if (action === 'approve') {
      const now = new Date();
      const todayStr = getTodayDateString();
      const isToday = request.requestDate === todayStr;

      if (!attendance) {
        attendance = new Attendance({
          userId: request.userId._id,
          date: request.requestDate,
        });
      }

      attendance.status = 'present';
      attendance.checkInMethod = 'manual';
      // Set check-in time: if already set keep it; if today, now; if past, standard shift start 09:30
      if (!attendance.checkInTime) {
        attendance.checkInTime = isToday ? now : istMoment(request.requestDate, '09:30');
      }
      attendance.updatedAt = now;
      await attendance.save();

      await writeAuditLog({
        performedBy: req.user,
        action: 'ATTENDANCE_MANUAL_APPROVED',
        targetCollection: 'ManualAttendanceRequest',
        targetId: request._id,
        targetUserId: request.userId._id,
        teamId: request.teamId,
        metadata: { requestDate: request.requestDate, decisionNote },
      });

      await createNotification({
        userId: request.userId._id,
        type: 'general',
        title: 'Manual Attendance Approved ✅',
        message: `Your manual attendance request for ${request.requestDate} has been approved.`,
        relatedId: request._id,
      });
    } else {
      // action === 'reject'
      if (attendance && attendance.status === 'manual_pending') {
        attendance.status = 'absent';
        attendance.updatedAt = new Date();
        await attendance.save();
      }

      await writeAuditLog({
        performedBy: req.user,
        action: 'ATTENDANCE_MANUAL_REJECTED',
        targetCollection: 'ManualAttendanceRequest',
        targetId: request._id,
        targetUserId: request.userId._id,
        teamId: request.teamId,
        metadata: { requestDate: request.requestDate, decisionNote },
      });

      await createNotification({
        userId: request.userId._id,
        type: 'general',
        title: 'Manual Attendance Rejected ❌',
        message: `Your manual attendance request for ${request.requestDate} was rejected.` + (decisionNote ? ` Reason: ${decisionNote}` : ''),
        relatedId: request._id,
      });
    }

    // Real-time socket updates
    await tellAbout(request.userId, 'attendance:update', {
      date: request.requestDate,
      userId: request.userId._id,
      status: action === 'approve' ? 'present' : 'absent',
    });
    emitToUser(request.userId._id, 'notification:new', {
      title: `Manual Attendance ${action === 'approve' ? 'Approved ✅' : 'Rejected ❌'}`,
    });

    return success(res, `Manual attendance request ${action}d successfully`, {
      request,
      attendance,
    });
  } catch (error) {
    console.error('handleManualAttendanceDecision error:', error);
    return badRequest(res, 'Failed to process manual attendance decision');
  }
};

const getSessionReactivations = async (req, res) => {
  try {
    const teams = await getManagedTeams(req.user);
    const teamIds = teams.map((t) => t._id);
    const { date, search } = req.query;

    const data = await sessionReactivationService.getSessionReactivations({
      date,
      teamIds,
      search,
    });

    return success(res, 'Session reactivations fetched successfully', data);
  } catch (error) {
    console.error('manager.getSessionReactivations error:', error);
    return badRequest(res, 'Failed to fetch session reactivations');
  }
};

const handleSessionReactivationDecision = async (req, res, next) => {
  try {
    const { id } = req.params;
    let { action, decision, notes } = req.body;
    action = action || decision || (req.path.includes('approve') ? 'approve' : (req.path.includes('reject') ? 'reject' : null));

    if (!['approve', 'reject'].includes(action)) {
      return badRequest(res, "Action must be either 'approve' or 'reject'");
    }

    // Verify manager manages this employee's team
    const attendance = await Attendance.findById(id).populate('userId', 'teamId');
    if (!attendance) {
      return notFound(res, 'Attendance record not found');
    }

    const managedTeams = await getManagedTeams(req.user);
    const managedTeamIds = new Set(managedTeams.map((t) => t._id.toString()));
    const employeeTeamId = attendance.userId?.teamId?.toString();

    if (!employeeTeamId || !managedTeamIds.has(employeeTeamId)) {
      return forbidden(res, 'You are not authorized to review attendance for this employee');
    }

    const reviewerUser = req.user;
    const ipAddress = req.ip || req.connection?.remoteAddress;

    let result;
    if (action === 'approve') {
      result = await sessionReactivationService.approveSessionReactivation({
        attendanceId: id,
        reviewerUser,
        notes,
        ipAddress,
      });
    } else {
      result = await sessionReactivationService.rejectSessionReactivation({
        attendanceId: id,
        reviewerUser,
        notes,
        ipAddress,
      });
    }

    if (!result.success) {
      return res.status(result.statusCode || 400).json(result);
    }

    return success(res, result.message, result);
  } catch (error) {
    return next(error); // known problems keep their message; anything else is logged and answered generally
  }
};

module.exports = {
  getTeamAttendance,
  handleManualAttendanceDecision,
  getSessionReactivations,
  handleSessionReactivationDecision,
};

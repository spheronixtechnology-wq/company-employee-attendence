const { success, badRequest } = require('../../utils/response');
const User = require('../../models/User');
const Team = require('../../models/Team');
const DeviceRequest = require('../../models/DeviceRequest');
const { getOnlineUserIds } = require('../../socket');
const AttendanceMethodSetting = require('../../models/AttendanceMethodSetting');
const Attendance = require('../../models/Attendance');
const DailyLog = require('../../models/DailyLog');
const LeaveRequest = require('../../models/LeaveRequest');
const LocationRequest = require('../../models/LocationRequest');
const ManualAttendanceRequest = require('../../models/ManualAttendanceRequest');
const employeeProfileService = require('../../services/employeeProfile.service');
const { getTodayDateString } = require('../../utils/dateUtils');

const getStatus = (req, res) => {
  return success(res, 'Admin portal backend is active');
};

const getDashboard = async (req, res) => {
  try {
    const { date, viewMode = 'Day', startDate, endDate } = req.query;
    const todayStr = getTodayDateString();
    const targetDate = date || todayStr;

    const validUserIds = await User.distinct('_id', { deletedAt: null });
    const totalStaff = await User.countDocuments({ role: { $in: ['employee', 'manager'] }, isActive: true, deletedAt: null });

    let isRange = false;
    let rangeStart = targetDate;
    let rangeEnd = targetDate;

    if (viewMode === 'Week' || viewMode === 'Month') {
      isRange = true;
      rangeStart = startDate || targetDate;
      rangeEnd = endDate || targetDate;
    }

    const [
      activeMethodDoc,
      pendingDeviceApprovals,
      pendingLeaveRequests,
      pendingLocationRequests,
    ] = await Promise.all([
      AttendanceMethodSetting.findOne({ isActive: true }).lean(),
      DeviceRequest.countDocuments({ userId: { $in: validUserIds }, status: 'pending' }),
      LeaveRequest.countDocuments({ status: 'pending' }),
      LocationRequest.countDocuments({ status: 'pending' }),
    ]);

    let checkedInCount = 0;
    let onLeaveCount = 0;
    let missingDailyLogs = 0;

    if (!isRange) {
      // Single day analysis
      const [checkedInUsers, onLeaveUsers, loggedUserIds] = await Promise.all([
        Attendance.distinct('userId', {
          date: targetDate,
          checkInTime: { $ne: null },
        }),
        LeaveRequest.distinct('userId', {
          status: 'approved',
          startDate: { $lte: targetDate },
          endDate: { $gte: targetDate },
        }),
        DailyLog.distinct('userId', { logDate: targetDate }),
      ]);

      const checkedInSet = new Set(checkedInUsers.map(id => id.toString()));
      if (targetDate === todayStr) {
        const onlineUserIds = getOnlineUserIds();
        if (onlineUserIds.length > 0) {
          const onlineManagers = await User.find({ _id: { $in: onlineUserIds }, role: 'manager' }).select('_id').lean();
          onlineManagers.forEach(m => checkedInSet.add(m._id.toString()));
        }
      }
      const combinedCheckedInUsers = Array.from(checkedInSet);

      const attendanceOnLeave = await Attendance.distinct('userId', {
        date: targetDate,
        status: 'on_leave',
      });
      const combinedOnLeaveSet = new Set([
        ...onLeaveUsers.map((id) => id.toString()),
        ...attendanceOnLeave.map((id) => id.toString()),
      ]);

      checkedInCount = combinedCheckedInUsers.length;
      onLeaveCount = combinedOnLeaveSet.size;

      const loggedSet = new Set(loggedUserIds.map((id) => id.toString()));
      missingDailyLogs = combinedCheckedInUsers.filter((id) => !loggedSet.has(id.toString())).length;
    } else {
      // Range analysis (Week or Month)
      const [distinctCheckedIn, distinctOnLeave, distinctLogged] = await Promise.all([
        Attendance.distinct('userId', {
          date: { $gte: rangeStart, $lte: rangeEnd },
          checkInTime: { $ne: null },
        }),
        LeaveRequest.distinct('userId', {
          status: 'approved',
          startDate: { $lte: rangeEnd },
          endDate: { $gte: rangeStart },
        }),
        DailyLog.distinct('userId', {
          logDate: { $gte: rangeStart, $lte: rangeEnd },
        }),
      ]);

      const distinctCheckedInSet = new Set(distinctCheckedIn.map(id => id.toString()));
      if (todayStr >= rangeStart && todayStr <= rangeEnd) {
        const onlineUserIds = getOnlineUserIds();
        if (onlineUserIds.length > 0) {
          const onlineManagers = await User.find({ _id: { $in: onlineUserIds }, role: 'manager' }).select('_id').lean();
          onlineManagers.forEach(m => distinctCheckedInSet.add(m._id.toString()));
        }
      }
      const combinedDistinctCheckedIn = Array.from(distinctCheckedInSet);

      checkedInCount = combinedDistinctCheckedIn.length;
      onLeaveCount = distinctOnLeave.length;

      const loggedSet = new Set(distinctLogged.map((id) => id.toString()));
      missingDailyLogs = combinedDistinctCheckedIn.filter((id) => !loggedSet.has(id.toString())).length;
    }

    const absentCount = Math.max(0, totalStaff - checkedInCount - onLeaveCount);

    // Build 14-day historical trend data ending at targetDate
    const baseDate = new Date(targetDate + 'T12:00:00Z');
    const trendDates = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(baseDate);
      d.setDate(d.getDate() - i);
      const iso = d.toISOString().split('T')[0];
      trendDates.push(iso);
    }

    const attendanceTrendAgg = await Attendance.aggregate([
      {
        $match: {
          date: { $in: trendDates },
          checkInTime: { $ne: null },
        },
      },
      {
        $group: {
          _id: '$date',
          present: { $sum: 1 },
        },
      },
    ]);

    const trendMap = new Map(attendanceTrendAgg.map((t) => [t._id, t.present]));

    const trendData = trendDates.map((dateStr) => {
      const d = new Date(dateStr + 'T12:00:00Z');
      const dayName = d.toLocaleDateString('en-US', {
        weekday: 'short',
        month: 'numeric',
        day: 'numeric',
      });
      return {
        date: dayName,
        rawDate: dateStr,
        present: trendMap.get(dateStr) || 0,
        capacity: totalStaff,
      };
    });

    return success(res, 'Dashboard data retrieved', {
      activeAttendanceMethod: activeMethodDoc?.method || 'qr_code',
      totalStaff,
      totalEmployees: totalStaff,
      checkedInToday: checkedInCount,
      absentToday: absentCount,
      onLeaveToday: onLeaveCount,
      pendingLeaveRequests,
      pendingLocationRequests,
      pendingManualAttendanceRequests: 0,
      pendingDeviceApprovals,
      missingDailyLogs,
      selectedDate: targetDate,
      viewMode,
      dateRange: isRange ? { startDate: rangeStart, endDate: rangeEnd } : null,
      trendData,
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Dashboard fetch failed', error: err.message });
  }
};

/**
 * GET /api/admin/attendance
 * Returns company-wide attendance records for a given date, with optional team filter.
 */
const getAttendance = async (req, res) => {
  try {
    const date = req.query.date || getTodayDateString();
    const query = { role: { $in: ['employee', 'manager'] }, isActive: true };
    if (req.query.role && req.query.role !== 'all') {
      query.role = req.query.role;
    }
    if (req.query.teamId && req.query.teamId !== 'all') {
      query.teamId = req.query.teamId;
    }

    const [members, teams] = await Promise.all([
      User.find(query)
        .select('name designation email avatarUrl phone teamId role')
        .populate('teamId', 'name')
        .sort({ name: 1 })
        .lean(),
      Team.find({ isActive: true }).select('name').sort({ name: 1 }).lean(),
    ]);

    const memberIds = members.map((m) => m._id);
    const [attendanceRecords, manualRequests, dailyLogs] = await Promise.all([
      Attendance.find({ userId: { $in: memberIds }, date })
        .populate('userId', 'name designation email avatarUrl phone teamId role')
        .lean(),
      ManualAttendanceRequest.find({ userId: { $in: memberIds }, requestDate: date }).lean(),
      DailyLog.find({ userId: { $in: memberIds }, logDate: date })
        .select('userId logDate hoursSpent taskTitle projectName description blockers checkInTime checkOutTime isEdited editedBy editedAt status submittedAt createdBy createdByRole submissionType ticketId campaignName platform outputSummary githubLink researchLinks document.fileName document.fileSize document.mimeType document.storageProvider')
        .lean(),
    ]);

    const manualRequestMap = new Map();
    for (const mr of manualRequests) {
      if (mr.userId) {
        manualRequestMap.set(mr.userId.toString(), mr);
      }
    }

    const dailyLogMap = new Map();
    for (const dl of dailyLogs) {
      if (dl.userId) {
        dailyLogMap.set(dl.userId.toString(), dl);
      }
    }

    const attendanceMap = new Map();
    for (const record of attendanceRecords) {
      if (record.userId?._id) {
        attendanceMap.set(record.userId._id.toString(), record);
      }
    }

    const todayStr = getTodayDateString();
    const onlineUsers = new Set(getOnlineUserIds());

    const fullAttendance = members.map((member) => {
      const existing = attendanceMap.get(member._id.toString());
      const manualReq = manualRequestMap.get(member._id.toString()) || null;
      let dailyLog = dailyLogMap.get(member._id.toString()) || null;
      
      if (dailyLog && dailyLog.document && !dailyLog.documentName) {
        dailyLog = {
          ...dailyLog,
          documentName: dailyLog.document.fileName,
          documentSize: dailyLog.document.fileSize,
          documentMimeType: dailyLog.document.mimeType
        };
      }
      
      const dailyLogSubmitted = Boolean(dailyLog);
      
      const isOnlineManager = member.role === 'manager' && date === todayStr && onlineUsers.has(member._id.toString());

      if (existing) {
        const enrichedExisting = employeeProfileService.enrichAttendanceRecord(existing);
        
        let calculatedHoursSpent = dailyLog?.hoursSpent || 0;
        const netMins = enrichedExisting.actualWorkMinutes ?? (enrichedExisting.totalDurationMinutes ? Math.max(0, enrichedExisting.totalDurationMinutes - (enrichedExisting.totalBreakMinutes || 0)) : null);
        if (netMins !== null && netMins !== undefined && netMins > 0) {
          calculatedHoursSpent = Math.round((netMins / 60) * 10) / 10;
        }

        return {
          ...enrichedExisting,
          manualRequest: manualReq,
          dailyLogSubmitted,
          dailyLog,
          hoursSpent: calculatedHoursSpent,
          status: isOnlineManager && enrichedExisting.status !== 'present' ? 'present' : enrichedExisting.status,
          checkInTime: isOnlineManager && !enrichedExisting.checkInTime ? new Date() : enrichedExisting.checkInTime,
        };
      }
      return {
        _id: `roster-${member._id}`,
        userId: member,
        date,
        checkInTime: isOnlineManager ? new Date() : null,
        checkOutTime: null,
        totalWorkMinutes: 0,
        totalBreakMinutes: 0,
        status: isOnlineManager ? 'present' : (manualReq && manualReq.status === 'pending' ? 'manual_pending' : 'not_checked_in'),
        breaks: [],
        manualRequest: manualReq,
        dailyLogSubmitted,
        dailyLog,
        hoursSpent: dailyLog?.hoursSpent || 0,
      };
    });

    const monthPrefix = date.slice(0, 7);
    const activeDatesInMonth = await Attendance.distinct('date', {
      date: { $regex: `^${monthPrefix}` },
      checkInTime: { $ne: null },
    });

    return success(res, 'Fetched attendance records', {
      attendance: fullAttendance,
      teams,
      activeDatesInMonth,
    });
  } catch (error) {
    console.error('admin getAttendance error:', error);
    return badRequest(res, 'Failed to fetch attendance records');
  }
};

module.exports = {
  getStatus,
  getDashboard,
  getAttendance,
};

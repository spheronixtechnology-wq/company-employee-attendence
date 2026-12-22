const Attendance = require('../../models/Attendance');
const DailyLog = require('../../models/DailyLog');
const LeaveRequest = require('../../models/LeaveRequest');
const Notification = require('../../models/Notification');
const LeaveBalance = require('../../models/LeaveBalance');
const OfficeLocation = require('../../models/OfficeLocation');
const { success, badRequest } = require('../../utils/response');
const { getTodayDateString, getCurrentYear, calcAttendanceMetrics, finalizeAttendanceCheckout, autoCloseTimeFor } = require('../../utils/dateUtils');
const { officeOfAttendance } = require('../../utils/officeDistance');
const leaveService = require('../../services/leave.service');
const authService = require('../../services/auth.service');
const checkInPolicy = require('../../services/checkInPolicy.service');
const { computeDeviceStatus } = require('./shared');

const getStatus = async (req, res) => {
  res.status(200).json({ success: true, message: 'Employee controller is running' });
};

const getDashboard = async (req, res) => {
  try {
    const userId = req.user._id;
    const today = getTodayDateString();
    
    let attendanceRecord = await Attendance.findOne({ userId, date: today });

    // Just-in-Time Auto Checkout: If current time is past 18:30 IST and today's session is still open, auto-checkout immediately
    if (attendanceRecord && attendanceRecord.checkInTime && !attendanceRecord.checkOutTime) {
      const currentIstTime = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(new Date());

      if (currentIstTime >= '18:30') {
        const shiftEndLimit = autoCloseTimeFor(attendanceRecord);
        finalizeAttendanceCheckout(attendanceRecord, shiftEndLimit);
        attendanceRecord.status = 'present';
        attendanceRecord.autoCheckedOut = true;
        attendanceRecord.autoCheckoutReason = 'SHIFT_END_AUTO_CHECKOUT';
        attendanceRecord.autoCheckoutAt = shiftEndLimit;
        attendanceRecord.reactivationStatus = null;
        await attendanceRecord.save();
      }
    }
    
    // Compute work minutes and duration metrics using unified interval union
    let totalWorkMinutes = 0;
    let totalDurationMinutes = 0;
    let totalBreakMinutes = 0;
    let activeBreak = null;

    if (attendanceRecord && attendanceRecord.checkInTime) {
      if (attendanceRecord.breaks && attendanceRecord.breaks.length > 0 && !attendanceRecord.checkOutTime) {
        const lastBreak = attendanceRecord.breaks[attendanceRecord.breaks.length - 1];
        if (!lastBreak.endedAt) {
          activeBreak = lastBreak;
        }
      }

      const metrics = calcAttendanceMetrics({
        checkInTime: attendanceRecord.checkInTime,
        checkOutTime: attendanceRecord.checkOutTime || null,
        breaks: attendanceRecord.breaks || [],
        activeBreak,
        referenceTime: new Date(),
      });

      totalDurationMinutes = metrics.totalDurationMinutes;
      totalBreakMinutes = metrics.totalBreakMinutes;
      totalWorkMinutes = metrics.actualWorkMinutes;
    }
    
    const formattedAttendance = attendanceRecord ? {
      ...attendanceRecord.toObject(),
      totalWorkMinutes,
      totalDurationMinutes,
      totalBreakMinutes,
      completedBreakMinutes: totalBreakMinutes,
      actualWorkMinutes: totalWorkMinutes,
      checkInMethod: attendanceRecord.checkInMethod || 'qr_code',
    } : null;

    const dailyLogCount = await DailyLog.countDocuments({ userId, logDate: today });
    const dailyLogSubmitted = dailyLogCount > 0;

    const pendingLeaves = await LeaveRequest.countDocuments({ userId, status: 'pending' });
    const unreadNotifications = await Notification.countDocuments({ userId, isRead: false });

    let leaveBalances = await LeaveBalance.find({ userId, year: getCurrentYear() }).populate('leaveTypeId');
    if (!leaveBalances || leaveBalances.length === 0) {
      await leaveService.initializeLeaveBalances(userId);
      leaveBalances = await LeaveBalance.find({ userId, year: getCurrentYear() }).populate('leaveTypeId');
    }

    const { main: activeMethod, allowed: allowedMethods, heartbeatMonitoringEnabled } = await checkInPolicy.getPolicy();

    const { deviceStatus, pendingRequest } = await computeDeviceStatus(userId);

    // The phone checks people out when they leave this office, so it must be the one they are working at
    const activeOffice = officeOfAttendance(await OfficeLocation.find({ status: 'active' }).lean(), attendanceRecord);
    const officeRadius = activeOffice?.radiusMeters || 100;

    const userPayload = await authService.buildUserPayload(req.user);

    return success(res, 'Dashboard data fetched', {
      user: userPayload,
      attendance: {
        attendance: formattedAttendance,
        activeBreak,
        completedBreakMinutes: totalBreakMinutes,
        breaks: attendanceRecord?.breaks || []
      },
      teamName: req.user.teamId?.name || null,
      dailyLogSubmitted,
      activeMethod,
      managerDefaultMethod: activeMethod,
      allowedMethods,
      heartbeatMonitoringEnabled,
      officeRadius,
      officeLocation: activeOffice ? {
        id: activeOffice._id,
        officeName: activeOffice.officeName,
        latitude: activeOffice.latitude,
        longitude: activeOffice.longitude,
        radiusMeters: activeOffice.radiusMeters,
      } : null,
      deviceStatus,
      pendingLeaves,
      unreadNotifications,
      leaveBalances
    });
  } catch (error) {
    console.error('Error fetching dashboard:', error);
    return badRequest(res, 'Failed to load dashboard data');
  }
};

/**
 * Get employee notifications
 */
const getMyNotifications = async (req, res) => {
  try {
    const notifications = await Notification.find({ userId: req.user._id })
      .sort({ createdAt: -1 })
      .limit(50);
    return success(res, 'Notifications fetched successfully', { notifications });
  } catch (error) {
    console.error('Error fetching notifications:', error);
    return badRequest(res, 'Failed to fetch notifications');
  }
};

module.exports = {
  getStatus,
  getDashboard,
  getMyNotifications,
};

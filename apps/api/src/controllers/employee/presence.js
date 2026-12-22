const Attendance = require('../../models/Attendance');
const DailyLog = require('../../models/DailyLog');
const { success, badRequest } = require('../../utils/response');
const { getTodayDateString, finalizeAttendanceCheckout } = require('../../utils/dateUtils');
const { tellManagersOf, tellAbout, notifyManagersOf } = require('../../services/liveNotices.service');
const { createNotification } = require('../../services/notification.service');
const { writeAuditLog } = require('../../services/audit.service');
const oneAtATime = require('../../middleware/oneAtATime');
const geofenceSessionService = require('../../services/geofenceSession.service');

const recordPresencePing = async (req, res) => {
  try {
    const userId = req.user._id;
    const { lat, lng, accuracy } = req.body;
    const today = getTodayDateString();

    // Update heartbeat on attendance record
    const attendance = await Attendance.findOneAndUpdate(
      { userId, date: today, checkInTime: { $ne: null }, checkOutTime: null },
      { $set: { lastHeartbeatAt: new Date(), heartbeatStatus: 'HEALTHY' } },
      { new: true }
    );

    if (!attendance) {
      return badRequest(res, 'No active attendance session found to ping.');
    }

    // Approved work from home or on duty: there is no office to stay near, so the position is not used or saved.
    if (attendance.checkInMethod === 'remote') return success(res, 'Ping recorded successfully', { geofenceStatus: 'REMOTE', currentAlertLevel: 0, isOutOfBounds: false });

    // Delegate entirely to geofence session service (backend owns all state)
    const result = await geofenceSessionService.processLocationUpdate({
      employeeId:   userId,
      attendanceId: attendance._id,
      lat:      lat      ?? null,
      lng:      lng      ?? null,
      accuracy: accuracy ?? 0,
    });

    // Keep isOutOfBounds for any legacy frontend consumers
    result.isOutOfBounds = result.currentAlertLevel > 0 &&
      (result.geofenceStatus === 'OUTSIDE' || result.geofenceStatus === 'RETURNING');

    if (result.radius !== undefined && result.officeRadius === undefined) {
      result.officeRadius = result.radius;
    }

    return success(res, 'Ping recorded successfully', result);
  } catch (error) {
    console.error('recordPresencePing error:', error);
    return badRequest(res, 'Failed to record ping');
  }
};

/**
 * GET /api/employee/attendance/geofence/session
 * Returns the currently ACTIVE geofence session for the employee.
 * Used by the client on page load / app start to restore alert state without
 * restarting the alert sequence.
 */
const getGeofenceSession = async (req, res) => {
  try {
    const userId = req.user._id;
    const today  = getTodayDateString();

    const attendance = await Attendance.findOne({
      userId,
      date: today,
      checkInTime:  { $ne: null },
      checkOutTime: null,
    });

    if (!attendance) {
      return success(res, 'No active attendance', { hasActiveSession: false });
    }

    const payload = await geofenceSessionService.getSessionRestorePayload(
      userId,
      attendance._id
    );

    if (payload?.radius !== undefined && payload.officeRadius === undefined) {
      payload.officeRadius = payload.radius;
    }

    return success(res, 'Geofence session state fetched', payload);
  } catch (error) {
    console.error('getGeofenceSession error:', error);
    return badRequest(res, 'Failed to fetch geofence session');
  }
};

/**
 * POST /api/employee/attendance/geofence/auto-checkout
 * The phone or the website reports that the person left the office. The report is checked first
 * (geofenceSession.service checkDeparture). A report that is not true is answered with
 * autoCheckedOut: false and status 200, because phones repeat a failed request until it succeeds.
 *
 * Leaving can't wait for the daily log, unlike a normal check-out: the day would stay open while
 * nobody is there. So the person is reminded, and the managers see that the log is missing.
 */
const geofenceAutoCheckout = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const today = getTodayDateString();
    const attendance = await Attendance.findOne({ userId, date: today, checkInTime: { $ne: null }, checkOutTime: null });
    if (!attendance) return success(res, 'Attendance is already checked out.', { autoCheckedOut: true, alreadyClosed: true });

    if (attendance.checkInMethod === 'remote') return success(res, 'You are still checked in.', { autoCheckedOut: false, reason: 'You work elsewhere today, with approval.' });

    const departure = await geofenceSessionService.checkDeparture({ attendance, ...req.body });
    if (!departure.ok) return success(res, 'You are still checked in.', { autoCheckedOut: false, reason: departure.reason });

    const checkOutTime = new Date();
    finalizeAttendanceCheckout(attendance, checkOutTime);
    attendance.status = 'present'; // User mandate: auto checkouts must be present
    attendance.checkOutTime = checkOutTime;
    attendance.autoCheckedOut = true;
    attendance.autoCheckoutAt = checkOutTime;
    attendance.autoCheckoutReason = 'STRICT_GEOFENCE_EXIT';
    await attendance.save();
    await geofenceSessionService.markAutoCheckedOut(attendance._id).catch((err) => console.error('[geofenceAutoCheckout] Could not close the warning:', err.message));

    const dailyLogMissing = !(await DailyLog.exists({ userId, logDate: today }));
    await writeAuditLog({
      action: 'AUTO_CHECKOUT_LEFT_OFFICE',
      performedBy: null,
      targetCollection: 'Attendance',
      targetId: attendance._id,
      targetUserId: userId,
      teamId: req.user.teamId?._id || req.user.teamId || null,
      metadata: { distanceMeters: departure.distanceMeters, dailyLogMissing },
    });
    await notifyManagersOf(req.user, {
      title: `${req.user.name} left the office`,
      message: `Checked out automatically after leaving the office.${dailyLogMissing ? ' The daily log is missing.' : ''}`,
      relatedId: attendance._id,
    }, { adminsToo: false });
    if (dailyLogMissing) {
      await createNotification({ userId, type: 'daily_log_reminder', title: 'Your daily log is missing', message: 'You were checked out because you left the office. Please submit your daily log for today.' });
    }
    await tellAbout(req.user, 'attendance:update', { type: 'auto_checkout', userId, userName: req.user.name, reason: 'STRICT_GEOFENCE_EXIT' });

    return success(res, 'Strict auto-checkout completed', { autoCheckedOut: true, checkOutTime: checkOutTime.toISOString() });
  } catch (error) {
    return next(error);
  }
};

const submitOutOfBoundsReason = async (req, res) => {
  try {
    const userId = req.user._id;
    const { reason } = req.body;
    if (!reason || !reason.trim()) {
      return badRequest(res, 'A detailed explanation is required.');
    }
    const today = getTodayDateString();

    const attendance = await Attendance.findOne({ userId, date: today });
    if (!attendance) {
      return badRequest(res, 'No attendance record found for today.');
    }

    const now = new Date();
    const shiftEnd = new Date(`${today}T18:30:00.000+05:30`);
    if (now >= shiftEnd) {
      return badRequest(res, 'Reactivation requests are closed after 6:30 PM IST. The workday has concluded.');
    }

    if (attendance.status === 'present' && !attendance.checkOutTime) {
      return badRequest(res, 'Your session is currently active and checked in.');
    }

    if (attendance.reactivationStatus === 'pending') {
      return badRequest(res, 'Your explanation is already submitted and pending manager review.');
    }

    const requestedAt = new Date();
    attendance.outOfBoundsReason = reason.trim();
    attendance.reactivationStatus = 'pending';
    attendance.reactivationRequestedAt = requestedAt;
    await attendance.save();

    await tellManagersOf(req.user, 'reactivation:requested', { attendanceId: attendance._id, userId, userName: req.user.name, requestedAt });

    return success(res, 'Reason submitted successfully. Your reactivation request is pending manager review.', {
      reactivationStatus: 'pending',
      reactivationRequestedAt: requestedAt,
      outOfBoundsReason: attendance.outOfBoundsReason,
    });
  } catch (error) {
    console.error('submitOutOfBoundsReason error:', error);
    return badRequest(res, 'Failed to submit reason');
  }
};

module.exports = {
  recordPresencePing,
  getGeofenceSession,
  geofenceAutoCheckout: oneAtATime(geofenceAutoCheckout),
  submitOutOfBoundsReason,
};

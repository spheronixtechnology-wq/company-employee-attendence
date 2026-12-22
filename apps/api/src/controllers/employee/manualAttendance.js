const Attendance = require('../../models/Attendance');
const ManualAttendanceRequest = require('../../models/ManualAttendanceRequest');
const User = require('../../models/User');
const { success, badRequest } = require('../../utils/response');
const { getTodayDateString } = require('../../utils/dateUtils');
const { AppError } = require('../../utils/appError');
const { tellManagersOf, notifyManagersOf } = require('../../services/liveNotices.service');
const oneAtATime = require('../../middleware/oneAtATime');

const requestManualAttendance = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const { requestDate, reason } = req.body;

    if (!requestDate) {
      return badRequest(res, 'Request date is required');
    }

    const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
    if (!dateRegex.test(requestDate)) {
      return badRequest(res, 'Invalid date format. Expected YYYY-MM-DD');
    }

    if (!reason || !reason.trim() || reason.trim().length < 3) {
      return badRequest(res, 'Reason is required and must be at least 3 characters');
    }
    if (requestDate > getTodayDateString()) {
      throw new AppError(400, 'Manual attendance can be asked for today or a day that has passed, not a day to come.');
    }

    const existingPending = await ManualAttendanceRequest.findOne({
      userId,
      requestDate,
      status: 'pending',
    });
    if (existingPending) {
      return badRequest(res, 'You already have a pending manual attendance request for this date.');
    }

    const existingAttendance = await Attendance.findOne({ userId, date: requestDate });
    if (existingAttendance && existingAttendance.status === 'present') {
      return badRequest(res, 'Attendance is already recorded as present for this date.');
    }

    const user = await User.findById(userId).populate('teamId');
    const teamId = user?.teamId?._id || user?.teamId || null;

    const request = await ManualAttendanceRequest.create({
      userId,
      teamId,
      requestDate,
      reason: reason.trim(),
      status: 'pending',
    });

    // A day with no record, or marked absent with no check-in, waits for the decision. A day
    // already on leave, half a day or with a check-in keeps what it has until the manager decides.
    await Attendance.updateOne(
      { userId, date: requestDate },
      { $setOnInsert: { userId, date: requestDate, status: 'manual_pending', checkInMethod: 'manual' } },
      { upsert: true }
    );
    await Attendance.updateOne(
      { userId, date: requestDate, status: 'absent', checkInTime: null },
      { $set: { status: 'manual_pending', checkInMethod: 'manual' } }
    );

    await notifyManagersOf(user, {
      type: 'manual_attendance_submitted',
      title: 'Manual Attendance Request',
      message: `${user.name} submitted a manual attendance request for ${requestDate}.`,
      relatedId: request._id,
    });
    await tellManagersOf(user, 'attendance:manual_request_created', { requestId: request._id, userId, userName: user.name, requestDate });

    return success(res, 'Manual attendance request submitted successfully', { request });
  } catch (error) {
    return next(error); // known problems keep their message; anything else is logged and answered generally
  }
};

const getMyManualAttendanceRequests = async (req, res) => {
  try {
    const userId = req.user._id;
    const requests = await ManualAttendanceRequest.find({ userId })
      .populate('decidedBy', 'name')
      .sort({ createdAt: -1 });

    return success(res, 'Manual attendance requests fetched', { requests });
  } catch (error) {
    console.error('getMyManualAttendanceRequests error:', error);
    return badRequest(res, 'Failed to fetch manual attendance requests');
  }
};

module.exports = {
  requestManualAttendance: oneAtATime(requestManualAttendance),
  getMyManualAttendanceRequests,
};

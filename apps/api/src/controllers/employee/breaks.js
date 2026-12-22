const Attendance = require('../../models/Attendance');
const { success, badRequest } = require('../../utils/response');
const { getTodayDateString } = require('../../utils/dateUtils');
const { tellAbout } = require('../../services/liveNotices.service');
const oneAtATime = require('../../middleware/oneAtATime');

const startBreak = async (req, res) => {
  try {
    const userId = req.user._id;
    const today = getTodayDateString();
    const { breakType } = req.body;

    const attendance = await Attendance.findOne({ userId, date: today });
    if (!attendance || !attendance.checkInTime) {
      return badRequest(res, 'You must be checked in to start a break.');
    }
    if (attendance.checkOutTime) {
      return badRequest(res, 'You have already checked out for today.');
    }

    const hasActiveBreak = attendance.breaks.some(b => !b.endedAt);
    if (hasActiveBreak) {
      return badRequest(res, 'You are already on an active break.');
    }

    attendance.breaks.push({
      type: ['personal', 'meal', 'other'].includes(breakType) ? breakType : 'personal',
      startedAt: new Date()
    });

    attendance.updatedAt = new Date();
    await attendance.save();

    const teamId = req.user.teamId?._id || req.user.teamId;
    const activeBreak = attendance.breaks[attendance.breaks.length - 1];
    await tellAbout(req.user, 'break:update', {
      type: 'start',
      userId: req.user._id,
      userName: req.user.name,
      teamId,
      activeBreak,
    });

    return success(res, 'Break started successfully');
  } catch (error) {
    console.error('Start break error:', error);
    return badRequest(res, 'Failed to start break');
  }
};

const endBreak = async (req, res) => {
  try {
    const userId = req.user._id;
    const today = getTodayDateString();

    const attendance = await Attendance.findOne({ userId, date: today });
    if (!attendance) {
      return badRequest(res, 'No attendance record found.');
    }

    const activeBreakIndex = attendance.breaks.findIndex(b => !b.endedAt);
    if (activeBreakIndex === -1) {
      return badRequest(res, 'No active break to end.');
    }

    const now = new Date();
    attendance.breaks[activeBreakIndex].endedAt = now;
    
    // Compute duration in minutes
    const breakDurationMs = now - attendance.breaks[activeBreakIndex].startedAt;
    const breakDurationMinutes = Math.floor(breakDurationMs / 60000);
    attendance.completedBreakMinutes = (attendance.completedBreakMinutes || 0) + breakDurationMinutes;
    attendance.totalBreakMinutes = attendance.completedBreakMinutes;

    attendance.updatedAt = now;
    await attendance.save();

    const teamId = req.user.teamId?._id || req.user.teamId;
    await tellAbout(req.user, 'break:update', {
      type: 'end',
      userId: req.user._id,
      userName: req.user.name,
      teamId,
      activeBreak: null,
    });

    return success(res, 'Break ended successfully');
  } catch (error) {
    console.error('End break error:', error);
    return badRequest(res, 'Failed to end break');
  }
};

module.exports = {
  startBreak: oneAtATime(startBreak),
  endBreak: oneAtATime(endBreak),
};

const Attendance = require('../../models/Attendance');
const DailyLog = require('../../models/DailyLog');
const { success, badRequest } = require('../../utils/response');
const { getTodayDateString } = require('../../utils/dateUtils');
const dailyLogService = require('../../services/dailyLog.service');
const storageService = require('../../services/storage/storageService');
const { emitToUser } = require('../../socket');

const getDailyLog = async (req, res) => {
  try {
    const userId = req.user._id;
    
    // Fetch the last 30 daily logs
    const logs = await DailyLog.find({ userId })
      .sort({ logDate: -1 })
      .limit(30)
      .select('userId teamId logDate hoursSpent taskTitle projectName description blockers checkInTime checkOutTime isEdited editedBy editedAt status submittedAt createdBy createdByRole submissionType ticketId campaignName platform outputSummary githubLink researchLinks document.fileName document.fileSize document.mimeType document.storageProvider document.storageKey')
      .lean();
      
    // Inject signed URLs for any logs with Supabase documents
    const expiresIn = parseInt(process.env.SUPABASE_SIGNED_URL_EXPIRES, 10) || 300;
    for (let log of logs) {
      if (log.document && log.document.storageKey) {
        const signedUrl = await storageService.getSignedUrl(log.document.storageKey, expiresIn);
        log.documentUrl = signedUrl;
        log.attachmentUrl = signedUrl; // for backwards compatibility
      }
    }

    // Get the current streak
    const dailyLogService = require('../../services/dailyLog.service');
    const streak = await dailyLogService.getDailyLogStreak(userId);

    return success(res, 'Daily logs fetched', { logs, streak });
  } catch (error) {
    console.error('Fetch daily logs error:', error);
    return badRequest(res, 'Failed to fetch daily logs');
  }
};

const submitDailyLog = async (req, res, next) => {
  try {
    const userId = req.user._id;
    const today = getTodayDateString();
    const logData = { ...(req.body || {}) };

    // Auto-compute hoursSpent if omitted, falsy, or not a number
    if (!logData.hoursSpent || isNaN(Number(logData.hoursSpent))) {
      const attendance = await Attendance.findOne({ userId, date: today });
      let computedHours = 1;
      if (attendance && attendance.checkInTime) {
        const completedBreaks = attendance.completedBreakMinutes || 0;
        const grossMinutes = Math.max(0, Math.floor((Date.now() - new Date(attendance.checkInTime).getTime()) / 60000));
        const netMinutes = Math.max(0, grossMinutes - completedBreaks);
        computedHours = Math.max(0.5, +(netMinutes / 60).toFixed(1));
      }
      logData.hoursSpent = computedHours;
    } else {
      logData.hoursSpent = Math.max(0.5, Number(logData.hoursSpent));
    }

    const log = await dailyLogService.submitDailyLog({
      user: req.user,
      logData,
      file: req.file,
    });

    // Real-time synchronization across web & mobile portals
    try {
      emitToUser(userId, 'attendance:update', {
        dailyLogSubmitted: true,
        todayLog: log,
      });
    } catch (socketErr) {
      console.warn('Socket notification error on submitDailyLog:', socketErr.message);
    }

    return success(res, 'Daily log submitted successfully', { log });
  } catch (error) {
    return next(error); // known problems keep their message; anything else is logged and answered generally
  }
};

module.exports = {
  getDailyLog,
  submitDailyLog,
};

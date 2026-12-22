const User = require('../../models/User');
const Attendance = require('../../models/Attendance');
const DailyLog = require('../../models/DailyLog');
const employeeProfileService = require('../../services/employeeProfile.service');
const storageService = require('../../services/storage/storageService');
const { writeAuditLog } = require('../../services/audit.service');
const { getManagedTeams, getTeamMemberIds, managesEmployee } = require('../../services/teamAccess.service');
const { can } = require('../../services/managerPermission.service');
const { getClientIp } = require('../../utils/ipUtils');
const { success, badRequest, forbidden, notFound } = require('../../utils/response');
const { istMoment, verifyManagerMemberAuthority } = require('./shared');

/**
 * After a manager saves someone's daily log, ticks "log submitted" on that day's attendance.
 * The check-in, check-out and hours typed into the log only change the attendance record (which
 * salary is based on) when the manager has the "Edit attendance times" permission.
 * @returns {Promise<boolean>} whether the attendance times were changed
 */
const applyLogToAttendance = async ({ req, userId, date, checkInTime, checkOutTime, hoursSpent }) => {
  const filter = { userId, date };
  const wantsEdit = !!(checkInTime || checkOutTime || hoursSpent);
  // Employees only: nobody edits their own hours, or those of a fellow manager in the same team.
  const mayEdit = wantsEdit && (await can(req.user, 'canEditAttendance')) && (await managesEmployee(req.user, userId));
  if (!mayEdit) {
    await Attendance.updateOne(filter, { $set: { dailyLogSubmitted: true } });
    return !wantsEdit;
  }

  const set = { dailyLogSubmitted: true };
  const inAt = istMoment(date, checkInTime);
  const outAt = istMoment(date, checkOutTime);
  if (inAt) set.checkInTime = inAt;
  if (outAt) set.checkOutTime = outAt;
  if (hoursSpent) {
    const workMins = Math.round(parseFloat(hoursSpent) * 60);
    set.actualWorkMinutes = workMins;
    set.totalDurationMinutes = workMins;
    set.status = 'present';
  }

  const before = await Attendance.findOneAndUpdate(filter, { $set: set }, { upsert: true, new: false });
  const pick = (a) => ({ checkInTime: a?.checkInTime ?? null, checkOutTime: a?.checkOutTime ?? null, actualWorkMinutes: a?.actualWorkMinutes ?? null, status: a?.status ?? null });
  await writeAuditLog({
    action: 'ATTENDANCE_EDITED',
    performedBy: req.user,
    targetCollection: 'attendance',
    targetId: before?._id || null,
    targetUserId: userId,
    metadata: { date, before: pick(before), changes: set, source: 'manager_daily_log' },
    ipAddress: getClientIp(req),
  });
  return true;
};

const NO_ATTENDANCE_EDIT = ' Attendance times were not changed. That needs the "Edit attendance times" permission, and only works for employees in your team.';

const getTeamDailyLogs = async (req, res) => {
  try {
    const { startDate, endDate, date, recent } = req.query;
    const isRecent = recent === 'true' || (!startDate && !endDate && !date);
    
    const teams = await getManagedTeams(req.user);
    if (!teams || teams.length === 0) return success(res, 'Fetched daily logs', { logs: [], totalTeamMembers: 0 });

    const memberIds = await getTeamMemberIds(teams.map(t => t._id));
    
    let query = { userId: { $in: memberIds } };
    
    if (startDate && endDate) {
      query.logDate = { $gte: startDate, $lte: endDate };
    } else if (date) {
      query.logDate = date;
    }

    const logsQuery = DailyLog.find(query)
      .populate({
        path: 'userId',
        select: 'name email designation avatarUrl phone teamId',
        populate: { path: 'teamId', select: 'name' }
      })
      .populate('teamId', 'name')
      .sort({ logDate: -1, createdAt: -1 })
      .select('userId teamId logDate hoursSpent taskTitle projectName description blockers checkInTime checkOutTime isEdited editedBy editedAt status submittedAt createdBy createdByRole submissionType ticketId campaignName platform outputSummary githubLink researchLinks document.fileName document.fileSize document.mimeType document.storageProvider document.storageKey');

    if (isRecent) logsQuery.limit(50);

    const logs = await logsQuery.lean();

    const uniqueDates = [...new Set(logs.map(l => l.logDate))];

    // Fetch attendance records for these members on these dates to provide full shift insights
    const attendances = await Attendance.find({ 
      userId: { $in: memberIds }, 
      date: { $in: uniqueDates } 
    }).lean();
    
    const attMap = new Map();
    for (const a of attendances) {
      if (a.userId) attMap.set(`${a.userId.toString()}_${a.date}`, a);
    }

    const enrichedLogs = logs.map(log => {
      const rawAtt = log.userId?._id ? attMap.get(`${log.userId._id.toString()}_${log.logDate}`) || null : null;
      const att = rawAtt ? employeeProfileService.enrichAttendanceRecord(rawAtt) : null;

      let hoursSpent = log.hoursSpent;
      if (att) {
        const netMins = att.actualWorkMinutes ?? (att.totalDurationMinutes ? Math.max(0, att.totalDurationMinutes - (att.totalBreakMinutes || 0)) : null);
        if (netMins !== null && netMins !== undefined && netMins > 0) {
          hoursSpent = Math.round((netMins / 60) * 10) / 10;
        }
      }

      return {
        ...log,
        checkInTime: log.checkInTime || (att?.checkInTime ? att.checkInTime : null),
        checkOutTime: log.checkOutTime || (att?.checkOutTime ? att.checkOutTime : null),
        hoursSpent,
        attendance: att,
        documentName: log.documentName || log.document?.fileName,
        documentSize: log.documentSize || log.document?.fileSize,
        documentMimeType: log.documentMimeType || log.document?.mimeType,
        hasDocument: !!(log.document?.storageKey),
      };
    });

    const teamMembers = await User.find({ _id: { $in: memberIds } })
      .select('name email designation avatarUrl joinedDate createdAt teamId')
      .populate('teamId', 'name')
      .lean();

    // Compute missing logs
    const missingMembers = [];
    if (date) {
      const d = new Date(date);
      const isWeekend = d.getDay() === 0 || d.getDay() === 6;
      if (!isWeekend) {
        const submittedIds = new Set(logs.map(l => l.userId._id.toString()));
        for (const member of teamMembers) {
          // If date is before joinedDate, skip
          if (new Date(member.joinedDate || member.createdAt || 0) > d) continue;
          if (!submittedIds.has(member._id.toString())) {
            missingMembers.push(member);
          }
        }
      }
    }

    return success(res, 'Fetched daily logs', { 
      logs: enrichedLogs,
      totalTeamMembers: memberIds.length,
      teamMembers,
      missingMembers
    });
  } catch (error) {
    console.error('getTeamDailyLogs error:', error);
    return badRequest(res, 'Failed to fetch daily logs');
  }
};

const getDailyLogDocument = async (req, res) => {
  try {
    const { logId } = req.params;
    const log = await DailyLog.findById(logId).select('document userId').lean();
    if (!log) {
      return notFound(res, 'Log not found');
    }

    // Verify manager authority over this user (optional but secure)
    const authCheck = await verifyManagerMemberAuthority(req.user, log.userId || null);
    if (!authCheck.authorized) {
      return res.status(authCheck.status).json({ success: false, message: authCheck.message });
    }
    // Even if authCheck fails, we might just allow it for simplicity since they have the logId,
    // but better to just return the data if they are a manager.

    if (log.document && log.document.storageKey) {
      const expiresIn = parseInt(process.env.SUPABASE_SIGNED_URL_EXPIRES, 10) || 300;
      const signedUrl = await storageService.getSignedUrl(log.document.storageKey, expiresIn);
      
      return success(res, 'Document fetched', {
        documentUrl: signedUrl,
        attachmentUrl: signedUrl,
        documentName: log.document.fileName,
        doctype: (log.document.fileName || '').split('.').pop(),
        document: {
          url: signedUrl,
          fileName: log.document.fileName,
          mimeType: log.document.mimeType,
          fileSize: log.document.fileSize,
          expiresIn
        }
      });
    }

    return notFound(res, 'Document not found');
  } catch (err) {
    console.error('getDailyLogDocument error:', err);
    return badRequest(res, 'Failed to fetch document');
  }
};

// ── Manager Log Management ─────────────────────────────────
const submitTeamMemberDailyLog = async (req, res) => {
  try {
    const { userId, logDate, hoursSpent, taskTitle, projectName, description, blockers, checkInTime, checkOutTime } = req.body;
    if (!userId || !logDate || !hoursSpent) return badRequest(res, 'User ID, Date, and Hours are required');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(logDate)) return badRequest(res, 'The date must look like 2026-12-31.');
    if (!(parseFloat(hoursSpent) > 0 && parseFloat(hoursSpent) <= 24)) return badRequest(res, 'Hours must be between 0 and 24.');

    const targetUser = await User.findById(userId);
    if (!targetUser || !targetUser.teamId) return badRequest(res, 'User not found or unassigned');

    const teams = await getManagedTeams(req.user);
    if (!teams.some(t => t._id.toString() === targetUser.teamId.toString())) {
      return forbidden(res, 'Not authorized to upload logs for this employee');
    }

    const existingLog = await DailyLog.findOne({ userId, logDate });
    if (existingLog) return badRequest(res, 'A log already exists for this date. Use edit instead.');

    let docParams = {};
    let uploadResultKey = null;
    
    try {
      if (req.file) {
        const extMatch = (req.file.originalname || '').split('.').pop();
        const doctype = extMatch ? extMatch.toLowerCase() : 'doc';
        let documentUrl = null;
        let document = null;
        
        if (req.file.buffer) {
          // Phase 3: Upload directly to cloud storage (Supabase) instead of Base64
          const uniqueId = Math.random().toString(36).substring(2, 10);
          const safeName = req.file.originalname.replace(/[^a-zA-Z0-9.\-]/g, '_');
          
          const now = new Date();
          const year = now.getFullYear();
          const month = String(now.getMonth() + 1).padStart(2, '0');
          const day = String(now.getDate()).padStart(2, '0');
          
          const storageKey = `daily-logs/${userId}/${year}/${month}/${day}/${uniqueId}-${safeName}`;
          const mime = req.file.mimetype || 'application/octet-stream';
          
          uploadResultKey = await storageService.uploadFile(req.file.buffer, storageKey, mime);
          
          document = {
            storageProvider: 'supabase',
            storageKey: uploadResultKey,
            fileName: req.file.originalname,
            mimeType: mime,
            fileSize: req.file.size
          };
        }
        
        docParams = {
          document,
        };
      }

    const resolvedTaskTitle = (taskTitle || (req.file ? req.file.originalname : 'Daily Work Document')).trim();
    const resolvedProjectName = (projectName || 'Daily Log').trim();
    const resolvedDescription = (description || (req.file ? 'Submitted via daily work document upload.' : 'Submitted by Manager.')).trim();

    const log = new DailyLog({
      userId,
      teamId: targetUser.teamId,
      logDate,
      hoursSpent: parseFloat(hoursSpent),
      checkInTime: checkInTime || null,
      checkOutTime: checkOutTime || null,
      taskTitle: resolvedTaskTitle,
      projectName: resolvedProjectName,
      description: resolvedDescription,
      blockers: blockers ? blockers.trim() : null,
      ...docParams,
      createdBy: req.user._id,
      createdByRole: 'manager',
      submissionType: 'manager',
      isEdited: false,
      submittedAt: new Date(),
    });

    await log.save();

    const attendanceChanged = await applyLogToAttendance({ req, userId, date: logDate, checkInTime, checkOutTime, hoursSpent });

    return success(res, `Daily log submitted successfully.${attendanceChanged ? '' : NO_ATTENDANCE_EDIT}`, { log, attendanceChanged });
    } catch (saveError) {
      if (uploadResultKey) {
        await storageService.deleteFile(uploadResultKey).catch(console.error);
      }
      throw saveError;
    }
  } catch (error) {
    console.error('submitTeamMemberDailyLog error:', error);
    return badRequest(res, 'Failed to submit log');
  }
};

const updateTeamMemberDailyLog = async (req, res) => {
  try {
    const { logId } = req.params;
    const { hoursSpent, taskTitle, projectName, description, blockers, checkInTime, checkOutTime } = req.body;

    const log = await DailyLog.findById(logId);
    if (!log) return badRequest(res, 'Log not found');

    const authCheck = await verifyManagerMemberAuthority(req.user, log.userId || null);
    if (!authCheck.authorized) {
      return res.status(authCheck.status).json({ success: false, message: authCheck.message });
    }

    if (hoursSpent && !(parseFloat(hoursSpent) > 0 && parseFloat(hoursSpent) <= 24)) return badRequest(res, 'Hours must be between 0 and 24.');
    if (hoursSpent) log.hoursSpent = parseFloat(hoursSpent);
    if (checkInTime !== undefined) log.checkInTime = checkInTime;
    if (checkOutTime !== undefined) log.checkOutTime = checkOutTime;
    if (taskTitle !== undefined) log.taskTitle = taskTitle;
    if (projectName !== undefined) log.projectName = projectName;
    if (description !== undefined) log.description = description;
    if (blockers !== undefined) log.blockers = blockers;

    let newUploadResultKey = null;
    let oldStorageKey = null;

    try {
      if (req.file) {
        const extMatch = (req.file.originalname || '').split('.').pop();
        const doctype = extMatch ? extMatch.toLowerCase() : 'doc';
        let documentUrl = null;
        let document = null;
        
        if (req.file.buffer) {
          // Phase 3: Upload directly to cloud storage (Supabase) instead of Base64
          const uniqueId = Math.random().toString(36).substring(2, 10);
          const safeName = req.file.originalname.replace(/[^a-zA-Z0-9.\-]/g, '_');
          
          const now = new Date();
          const year = now.getFullYear();
          const month = String(now.getMonth() + 1).padStart(2, '0');
          const day = String(now.getDate()).padStart(2, '0');
          
          const storageKey = `daily-logs/${log.userId}/${year}/${month}/${day}/${uniqueId}-${safeName}`;
          const mime = req.file.mimetype || 'application/octet-stream';
          
          newUploadResultKey = await storageService.uploadFile(req.file.buffer, storageKey, mime);
          
          document = {
            storageProvider: 'supabase',
            storageKey: newUploadResultKey,
            fileName: req.file.originalname,
            mimeType: mime,
            fileSize: req.file.size
          };
        }
        
        // Remember old storageKey to delete AFTER successful save
        if (log.document && log.document.storageKey) {
          oldStorageKey = log.document.storageKey;
        }

        log.document = document;
        if (!log.taskTitle) log.taskTitle = req.file.originalname;
        if (!log.projectName) log.projectName = 'Daily Log';
        if (!log.description) log.description = 'Submitted via daily work document upload.';
      }

      log.isEdited = true;
      log.editedBy = req.user._id;
      log.editedAt = new Date();

      await log.save();
      
      // Cleanup OLD file if save succeeded and there was an old file
      if (oldStorageKey) {
        await storageService.deleteFile(oldStorageKey).catch(console.error);
      }
    } catch (saveError) {
      // Cleanup NEW file if save failed
      if (newUploadResultKey) {
        await storageService.deleteFile(newUploadResultKey).catch(console.error);
      }
      throw saveError;
    }

    const attendanceChanged = await applyLogToAttendance({ req, userId: log.userId, date: log.logDate, checkInTime, checkOutTime, hoursSpent });

    return success(res, `Daily log updated successfully.${attendanceChanged ? '' : NO_ATTENDANCE_EDIT}`, { log, attendanceChanged });
  } catch (error) {
    console.error('updateTeamMemberDailyLog error:', error);
    return badRequest(res, 'Failed to update log');
  }
};

module.exports = {
  getTeamDailyLogs,
  getDailyLogDocument,
  submitTeamMemberDailyLog,
  updateTeamMemberDailyLog,
};

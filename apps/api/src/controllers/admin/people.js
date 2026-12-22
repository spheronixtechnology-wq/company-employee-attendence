const { success, badRequest, error } = require('../../utils/response');
const User = require('../../models/User');
const Team = require('../../models/Team');
const { getOnlineUserIds, disconnectUser } = require('../../socket');
const Attendance = require('../../models/Attendance');
const DailyLog = require('../../models/DailyLog');
const LeaveRequest = require('../../models/LeaveRequest');
const employeeProfileService = require('../../services/employeeProfile.service');
const { writeAuditLog } = require('../../services/audit.service');
const { getClientIp } = require('../../utils/ipUtils');
const { getTodayDateString } = require('../../utils/dateUtils');
const authService = require('../../services/auth.service');
const { passwordProblem, cancelOpenLinks } = require('../../services/password.service');
const { escapeRegex } = require('../../utils/text');
const { nameFields, renameFields } = require('../../utils/personName');
const { personalHours } = require('../../services/workCalendar.service');

const getEmployees = async (req, res) => {
  try {
    const { search, role, teamId } = req.query;
    const query = { deletedAt: null };
    
    // Filter by role if specified, otherwise return all employees and managers
    if (role && role !== 'all') {
      query.role = role;
    } else {
      query.role = { $in: ['employee', 'manager'] };
    }

    if (teamId && teamId !== 'all') {
      query.teamId = teamId;
    }

    if (search) {
      const text = escapeRegex(search); // typed text is searched for as it is, never run as a pattern
      query.$or = [
        { name: { $regex: text, $options: 'i' } },
        { email: { $regex: text, $options: 'i' } },
        { employeeId: { $regex: text, $options: 'i' } }
      ];
    }
    
    const employees = await User.find(query).populate('teamId', 'name description').sort({ name: 1 }).lean();
    const today = getTodayDateString();
    const empIds = employees.map(e => e._id);

    const [todayAttendances, todayLeaves] = await Promise.all([
      Attendance.find({ userId: { $in: empIds }, date: today }).lean(),
      LeaveRequest.find({
        userId: { $in: empIds },
        status: 'approved',
        startDate: { $lte: today },
        endDate: { $gte: today },
      }).lean(),
    ]);

    const attMap = new Map(todayAttendances.map(a => [a.userId.toString(), a]));
    const leaveSet = new Set(todayLeaves.map(l => l.userId.toString()));
    const onlineUsers = new Set(getOnlineUserIds());

    const enrichedEmployees = employees.map(e => {
      const safe = { ...e };
      delete safe.passwordHash;
      delete safe.mfaSecret;
      delete safe.mfaPendingSecret;

      const att = attMap.get(e._id.toString());
      const onLeave = leaveSet.has(e._id.toString());
      const isOnline = onlineUsers.has(e._id.toString());

      let currentStatus = 'not_checked_in';
      if (onLeave) {
        currentStatus = 'on_leave';
      } else if (att) {
        if (att.autoCheckedOut) {
          currentStatus = 'auto_checked_out';
        } else if (att.checkOutTime) {
          currentStatus = 'checked_out';
        } else if (att.activeBreak?.startedAt) {
          currentStatus = 'on_break';
        } else if (att.checkInTime) {
          currentStatus = 'working';
        }
      }

      // If the user is a manager and is currently logged in, force their status to 'working' 
      // (because they don't have a manual check-in button anymore)
      if (e.role === 'manager' && isOnline && currentStatus === 'not_checked_in') {
        currentStatus = 'working';
      }

      return {
        ...safe,
        currentStatus,
        todayAttendance: att ? {
          _id: att._id,
          checkInTime: att.checkInTime,
          checkOutTime: att.checkOutTime,
          checkInMethod: att.checkInMethod || 'qr_code',
          status: att.status,
          totalBreakMinutes: att.completedBreakMinutes || att.totalBreakMinutes || 0,
          autoCheckedOut: att.autoCheckedOut,
          autoCheckoutReason: att.autoCheckoutReason,
          autoCheckoutAt: att.autoCheckoutAt,
          outOfBoundsReason: att.outOfBoundsReason,
          reactivationStatus: att.reactivationStatus,
          reactivationRequestedAt: att.reactivationRequestedAt,
          reactivatedAt: att.reactivatedAt,
        } : null,
      };
    });
    
    return success(res, 'Employees fetched successfully', { employees: enrichedEmployees });
  } catch (error) {
    console.error('Error fetching employees:', error);
    return badRequest(res, 'Failed to fetch employees');
  }
};

const createUser = async (req, res, next) => {
  try {
    const { 
      name, middleName, lastName, dob, gender,
      email, companyEmail, mobileNumber, phone, currentAddress, 
      emergencyContactName, emergencyContactNumber, emergencyContactRelation,
      department, designation, jobType, dateOfJoining, workLocation, 
      country, officeBranch, teamShift, shiftId, teamId, role,
      employeeId, sendInvite
    } = req.body;
    let { password } = req.body;
    // "Send invitation" lets the person choose their own password from an email link.
    // A random placeholder password is stored until then, so nobody knows it.
    const inviteByEmail = sendInvite === true || sendInvite === 'true';
    if (inviteByEmail && !password) {
      password = `${require('crypto').randomBytes(18).toString('base64url')}#1a`;
    }
    
    // Support both `mobileNumber` (from EmployeeCreationModal) and legacy `phone`
    const finalPhone = mobileNumber || phone || null;

    if (!name || !email || !password) {
      return badRequest(res, 'Name, email and a password (or "send invitation") are required.');
    }

    const weak = passwordProblem(password);
    if (weak) return badRequest(res, weak);

    const existingUser = await User.findOne({ email: String(email).trim().toLowerCase() });
    if (existingUser) {
      return badRequest(res, 'User with this email already exists.');
    }

    let trimmedEmployeeId = null;
    if (employeeId && String(employeeId).trim() !== '') {
      trimmedEmployeeId = String(employeeId).trim();
      const existingWithId = await User.findOne({ employeeId: trimmedEmployeeId });
      if (existingWithId) {
        return badRequest(res, `Employee ID "${trimmedEmployeeId}" is already assigned to another user.`);
      }
    }
    
    let primaryTeamId = null;
    let assignedTeamIds = [];

    if (Array.isArray(teamId)) {
      assignedTeamIds = teamId.filter(id => id && String(id).trim() !== '');
      if (assignedTeamIds.length > 0) primaryTeamId = assignedTeamIds[0];
    } else {
      primaryTeamId = teamId && String(teamId).trim() !== '' ? teamId : null;
      if (primaryTeamId) assignedTeamIds = [primaryTeamId];
    }

    const hours = await personalHours({ shiftId, teamShift, by: req.user });

    const user = new User({
      ...nameFields({ name, middleName, lastName }), dob, gender,
      email, companyEmail, phone: finalPhone, currentAddress,
      emergencyContactName, emergencyContactNumber, emergencyContactRelation,
      department, designation, jobType, joinedDate: dateOfJoining,
      workLocation, country, officeBranch, ...hours,
      passwordHash: password,
      role: role || 'employee',
      teamId: primaryTeamId,
      ...(trimmedEmployeeId ? { employeeId: trimmedEmployeeId } : {}),
      forcePasswordChange: true
    });
    
    await user.save();
    // Ops Portal: link their Jira account by email now, so they can be assigned tickets at once
    await require('../../services/ops/opsJiraLink.service').linkNewPerson(user);

    // If manager is assigned to a team, keep Team.leadUserId in sync
    if (user.role === 'manager' && assignedTeamIds.length > 0) {
      await Team.updateMany({ _id: { $in: assignedTeamIds } }, { leadUserId: user._id });
    }

    let invite = null;
    if (inviteByEmail) {
      try {
        invite = await require('../../services/password.service').sendInvitation({ user, invitedBy: req.user });
      } catch (mailErr) {
        console.error('[Invite] Could not send invitation email:', mailErr.message);
        invite = { sent: false, error: 'The account was created, but the invitation email could not be sent. Use "Resend invite" once email works.' };
      }
    }

    return success(res, inviteByEmail && invite?.sent ? 'User created and invitation emailed' : 'User created successfully', { user: user.toSafeObject(), invite });
  } catch (error) {
    return next(error); // known problems keep their message; anything else is logged and answered generally
  }
};

const updateUser = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { name, email, employeeId, password, role, teamId, designation, phone, isActive } = req.body;
    const { jiraAccountId, githubUsername, callsAgentId } = req.body; // Ops Portal ids (optional)

    const user = await User.findById(id).select('+passwordHash');
    if (!user) return badRequest(res, 'User not found.');

    if (name !== undefined && name !== user.name) user.set(renameFields(user, name));
    if (email !== undefined) user.email = email;
    if (role !== undefined) user.role = role;
    
    if (employeeId !== undefined) {
      const trimmedId = employeeId ? String(employeeId).trim() : null;
      if (trimmedId) {
        const existingEmp = await User.findOne({ employeeId: trimmedId, _id: { $ne: id } });
        if (existingEmp) {
          return badRequest(res, `Employee ID "${trimmedId}" is already assigned to another user.`);
        }
        user.employeeId = trimmedId;
      } else {
        user.employeeId = null;
      }
    }
    
    let assignedTeamIds = [];
    if (teamId !== undefined) {
      let primaryTeamId = null;
      if (Array.isArray(teamId)) {
        assignedTeamIds = teamId.filter(id => id && String(id).trim() !== '');
        if (assignedTeamIds.length > 0) primaryTeamId = assignedTeamIds[0];
      } else {
        primaryTeamId = teamId && String(teamId).trim() !== '' ? teamId : null;
        if (primaryTeamId) assignedTeamIds = [primaryTeamId];
      }
      user.teamId = primaryTeamId;
    }
    if (designation !== undefined) user.designation = designation || null;
    if (phone !== undefined) user.phone = phone || null;
    if (jiraAccountId !== undefined) user.jiraAccountId = String(jiraAccountId || '').trim() || null;
    if (githubUsername !== undefined) user.githubUsername = String(githubUsername || '').trim() || null;
    if (callsAgentId !== undefined) user.callsAgentId = String(callsAgentId || '').trim() || null;
    if (isActive !== undefined) user.isActive = isActive;
    const newPassword = typeof password === 'string' && password.trim() !== '';
    if (newPassword) {
      const weak = passwordProblem(password);
      if (weak) return badRequest(res, weak);
      user.passwordHash = password;
      // The admin knows this password, so the person should pick their own next.
      if (String(user._id) !== String(req.user._id)) user.forcePasswordChange = true;
    }

    // A new password, a different role or a switched-off account ends every open session.
    const changes = ['name', 'email', 'role', 'isActive', 'employeeId', 'teamId'].filter((f) => user.isModified(f));
    const endSessions = newPassword || user.isModified('role') || (user.isModified('isActive') && !user.isActive);
    if (endSessions) user.tokenVersion = (user.tokenVersion || 0) + 1;
    const emailChanged = user.isModified('email') || user.isModified('companyEmail');

    await user.save();
    // Ops Portal: a new email may now match a Jira account (an ID that is already saved is kept)
    if (emailChanged && !user.jiraAccountId) await require('../../services/ops/opsJiraLink.service').linkNewPerson(user);
    if (endSessions) disconnectUser(user._id);
    // Reset links already sent, perhaps to the old address, must not open the account any more.
    if (endSessions || changes.includes('email')) await cancelOpenLinks(user._id);
    await writeAuditLog({
      action: 'USER_UPDATED',
      performedBy: req.user,
      targetCollection: 'users',
      targetId: user._id,
      targetUserId: user._id,
      metadata: { changes, passwordReset: newPassword, role: user.role, isActive: user.isActive },
      ipAddress: getClientIp(req),
    });

    // If manager is assigned to a team, keep Team.leadUserId
    if (teamId !== undefined && (role === 'manager' || user.role === 'manager') && assignedTeamIds.length > 0) {
      // Remove this user from being lead of ANY team first, to avoid stale leads
      await Team.updateMany({ leadUserId: user._id }, { $unset: { leadUserId: 1 } });
      // Assign this user as lead of the selected teams
      await Team.updateMany({ _id: { $in: assignedTeamIds } }, { leadUserId: user._id });
    } else if (teamId !== undefined && user.role === 'manager' && user.teamId) {
      // Fallback for single team case if assignedTeamIds is empty
      await Team.findByIdAndUpdate(user.teamId, { leadUserId: user._id });
    }

    return success(res, 'User updated successfully', { user: user.toSafeObject() });
  } catch (error) {
    return next(error); // known problems keep their message; anything else is logged and answered generally
  }
};

/**
 * POST /api/admin/managers/:id/reset-mfa
 * Admin resets a manager's MFA configuration.
 * The old MFA secret is permanently invalidated and session tokens are revoked.
 * On next login, the manager will receive a brand new secret and QR code.
 */
const resetManagerMfa = async (req, res, next) => {
  try {
    const { id } = req.params;
    const manager = await User.findById(id);
    if (!manager || !['manager', 'admin'].includes(manager.role)) {
      return badRequest(res, 'Manager or admin not found.');
    }
    if (String(manager._id) === String(req.user._id)) {
      return badRequest(res, 'You cannot reset your own MFA. Use a recovery code, or ask another admin.');
    }

    await authService.resetMfa(manager); // removes the old secret and ends all their sessions
    disconnectUser(manager._id);
    await writeAuditLog({
      action: 'MFA_RESET',
      performedBy: req.user,
      targetCollection: 'users',
      targetId: manager._id,
      targetUserId: manager._id,
      metadata: { role: manager.role },
      ipAddress: getClientIp(req),
    });

    return success(res, `MFA for ${manager.name} has been reset. The previous MFA secret is invalidated and they will be prompted to scan a fresh QR code upon next login.`);
  } catch (error) {
    return next(error); // known problems keep their message; anything else is logged and answered generally
  }
};

/**
 * GET /api/admin/employees/:id/profile
 * Admin 360° employee profile view.
 */
const getEmployeeProfile = async (req, res) => {
  try {
    const profile = await employeeProfileService.getEmployeeProfile(req.params.id, req.query);
    if (!profile) {
      return badRequest(res, 'Employee not found');
    }
    return success(res, 'Employee profile fetched successfully', profile);
  } catch (err) {
    console.error('admin getEmployeeProfile error:', err);
    return badRequest(res, 'Failed to fetch employee profile');
  }
};

/**
 * GET /api/admin/employees/:id/attendance
 */
const getEmployeeAttendanceHistory = async (req, res) => {
  try {
    const result = await employeeProfileService.getPaginatedAttendance(req.params.id, req.query);
    return success(res, 'Attendance history fetched successfully', result);
  } catch (err) {
    console.error('admin getEmployeeAttendanceHistory error:', err);
    return badRequest(res, 'Failed to fetch attendance history');
  }
};

/**
 * GET /api/admin/employees/:id/daily-logs
 */
const getEmployeeDailyLogs = async (req, res) => {
  try {
    const result = await employeeProfileService.getPaginatedDailyLogs(req.params.id, req.query);
    return success(res, 'Daily logs fetched successfully', result);
  } catch (err) {
    console.error('admin getEmployeeDailyLogs error:', err);
    return badRequest(res, 'Failed to fetch daily logs');
  }
};

const getDailyLogDocument = async (req, res) => {
  try {
    const { logId } = req.params;
    const log = await DailyLog.findById(logId).select('document').lean();
    if (!log) {
      return res.status(404).json({ success: false, message: 'Log not found' });
    }

    if (log.document && log.document.storageKey) {
      const storageService = require('../../services/storage/storageService');
      const expiresIn = parseInt(process.env.SUPABASE_SIGNED_URL_EXPIRES, 10) || 300;
      const signedUrl = await storageService.getSignedUrl(log.document.storageKey, expiresIn);
      
      return success(res, 'Document fetched', {
        documentUrl: signedUrl,
        attachmentUrl: signedUrl,
        documentName: log.document.fileName,
        doctype: (log.document.fileName || '').split('.').pop(),
      });
    }

    return res.status(404).json({ success: false, message: 'Document not found' });
  } catch (err) {
    console.error('getDailyLogDocument error:', err);
    return badRequest(res, 'Failed to fetch document');
  }
};

/**
 * GET /api/admin/employees/:id/overtime
 */
const getEmployeeOvertimeHistory = async (req, res) => {
  try {
    const result = await employeeProfileService.getPaginatedOvertime(req.params.id, req.query);
    return success(res, 'Overtime history fetched successfully', result);
  } catch (err) {
    console.error('admin getEmployeeOvertimeHistory error:', err);
    return badRequest(res, 'Failed to fetch overtime history');
  }
};

const deleteUser = async (req, res) => {
  try {
    const userId = req.params.id;
    if (req.user._id.toString() === userId) {
      return badRequest(res, "You cannot delete your own account");
    }

    const user = await User.findById(userId);
    if (!user) {
      return badRequest(res, 'User not found');
    }

    user.isActive = false;
    user.deletedAt = new Date();
    await user.save();

    await writeAuditLog({
      action: 'DELETE_USER',
      performedBy: req.user,
      targetCollection: 'users',
      targetId: userId,
      targetUserId: userId,
      metadata: { name: user.name, email: user.email, role: user.role },
      ipAddress: getClientIp(req),
    });

    return success(res, 'User archived successfully');
  } catch (error) {
    console.error('Error deleting user:', error);
    return badRequest(res, 'Failed to archive user');
  }
};

/** POST /api/admin/users/:id/send-invite — email a fresh "set your password" link. */
const resendInvite = async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user || !user.isActive) return badRequest(res, 'User not found or inactive.');
    const result = await require('../../services/password.service').sendInvitation({ user, invitedBy: req.user });
    if (!result.sent) return success(res, 'Email is not set up yet, so the link was written to the server log instead.', { invite: result });
    return success(res, `Invitation sent to ${user.email}`, { invite: result });
  } catch (err) {
    console.error('Error sending invite:', err);
    return error(res, `Could not send the invitation: ${err.message}`, 502);
  }
};

module.exports = {
  getEmployees,
  createUser,
  updateUser,
  deleteUser,
  resendInvite,
  resetManagerMfa,
  getEmployeeProfile,
  getEmployeeAttendanceHistory,
  getEmployeeDailyLogs,
  getDailyLogDocument,
  getEmployeeOvertimeHistory,
};

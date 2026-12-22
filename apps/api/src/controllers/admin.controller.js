// D:\Employee Dashboard\attendance-system\apps\api\src\controllers\admin.controller.js

const { success, badRequest, error } = require('../utils/response');
const User = require('../models/User');
const Team = require('../models/Team');
const OfficeLocation = require('../models/OfficeLocation');
const DeviceRequest = require('../models/DeviceRequest');
const RegisteredDevice = require('../models/RegisteredDevice');
const Notification = require('../models/Notification');
const { createNotification } = require('../services/notification.service');
const { emitToUser, emitToManagers, emitToAdmins, emitToEmployees, emitToDeviceRequest, emitToAll, getOnlineUserIds, disconnectUser } = require('../socket');
const { tellManagersOf } = require('../services/liveNotices.service');
const AttendanceMethodSetting = require('../models/AttendanceMethodSetting');
const BiometricCredential = require('../models/BiometricCredential');
const ManagerPermission = require('../models/ManagerPermission');
const Attendance = require('../models/Attendance');
const DailyLog = require('../models/DailyLog');
const LeaveRequest = require('../models/LeaveRequest');
const LocationRequest = require('../models/LocationRequest');
const ManualAttendanceRequest = require('../models/ManualAttendanceRequest');
const LeaveType = require('../models/LeaveType');
const leaveService = require('../services/leave.service');
const employeeProfileService = require('../services/employeeProfile.service');
const { writeAuditLog } = require('../services/audit.service');
const { getClientIp, getActiveLocalInterfaces } = require('../utils/ipUtils');
const { formatDeviceLabel } = require('../utils/deviceUtils');
const { getTodayDateString } = require('../utils/dateUtils');
const sessionReactivationService = require('../services/sessionReactivation.service');
const authService = require('../services/auth.service');
const { passwordProblem, cancelOpenLinks } = require('../services/password.service');
const { resolve: resolvePermissions } = require('../services/managerPermission.service');
const { MANAGER_PERMISSIONS, PERMISSION_KEYS } = require('../config/managerPermissions');
const { METHODS } = require('../services/checkInPolicy.service');
const { escapeRegex } = require('../utils/text');
const ipaddr = require('ipaddr.js');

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

const getTeams = async (req, res) => {
  try {
    const teams = await Team.find().populate('leadUserId', 'name email role').lean();
    const teamIds = teams.map(t => t._id);
    const members = await User.find({ teamId: { $in: teamIds }, isActive: true })
      .select('name email role designation teamId')
      .lean();

    const enriched = teams.map(t => {
      const teamMembers = members.filter(m => m.teamId?.toString() === t._id.toString());
      return {
        ...t,
        membersCount: teamMembers.length,
        members: teamMembers,
      };
    });

    return success(res, 'Teams fetched successfully', { teams: enriched });
  } catch (error) {
    console.error('Error fetching teams:', error);
    return badRequest(res, 'Failed to fetch teams');
  }
};

const createTeam = async (req, res) => {
  try {
    const { name, description, leadUserId } = req.body;
    if (!name) return badRequest(res, 'Team name is required.');

    const existing = await Team.findOne({ name });
    if (existing) return badRequest(res, 'A team with this name already exists.');

    const team = new Team({ name, description: description || null, leadUserId: leadUserId || null });
    await team.save();
    return success(res, 'Team created successfully', { team });
  } catch (error) {
    console.error('Error creating team:', error);
    return badRequest(res, 'Failed to create team');
  }
};

const createUser = async (req, res, next) => {
  try {
    const { 
      name, middleName, lastName, dob, gender,
      email, companyEmail, mobileNumber, phone, currentAddress, 
      emergencyContactName, emergencyContactNumber, emergencyContactRelation,
      department, designation, jobType, dateOfJoining, workLocation, 
      country, officeBranch, teamShift, teamId, role,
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

    const user = new User({
      name, middleName, lastName, dob, gender,
      email, companyEmail, phone: finalPhone, currentAddress,
      emergencyContactName, emergencyContactNumber, emergencyContactRelation,
      department, designation, jobType, joinedDate: dateOfJoining,
      workLocation, country, officeBranch, teamShift,
      passwordHash: password,
      role: role || 'employee',
      teamId: primaryTeamId,
      ...(trimmedEmployeeId ? { employeeId: trimmedEmployeeId } : {}),
      forcePasswordChange: true
    });
    
    await user.save();

    // If manager is assigned to a team, keep Team.leadUserId in sync
    if (user.role === 'manager' && assignedTeamIds.length > 0) {
      await Team.updateMany({ _id: { $in: assignedTeamIds } }, { leadUserId: user._id });
    }

    let invite = null;
    if (inviteByEmail) {
      try {
        invite = await require('../services/password.service').sendInvitation({ user, invitedBy: req.user });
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

    if (name !== undefined) user.name = name;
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

    await user.save();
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

const updateTeam = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { name, description, leadUserId, isActive } = req.body;

    const team = await Team.findById(id);
    if (!team) return badRequest(res, 'Team not found.');

    if (name !== undefined) team.name = name;
    if (description !== undefined) team.description = description;
    if (leadUserId !== undefined) {
      team.leadUserId = leadUserId && leadUserId.trim() !== '' ? leadUserId : null;
      if (team.leadUserId) {
        await User.findByIdAndUpdate(team.leadUserId, { teamId: team._id });
      }
    }
    if (isActive !== undefined) team.isActive = isActive;

    await team.save();
    return success(res, 'Team updated successfully', { team });
  } catch (error) {
    return next(error); // known problems keep their message; anything else is logged and answered generally
  }
};

const deleteTeam = async (req, res) => {
  try {
    const { id } = req.params;
    const team = await Team.findByIdAndDelete(id);
    if (!team) return badRequest(res, 'Team not found.');

    // Unassign this team from all users
    await User.updateMany({ teamId: id }, { $unset: { teamId: 1 } });

    return success(res, 'Team deleted successfully', { team });
  } catch (error) {
    console.error('Error deleting team:', error);
    return badRequest(res, 'Failed to delete team');
  }
};

const getOfficeLocations = async (req, res) => {
  try {
    const locations = await OfficeLocation.find().sort({ createdAt: -1 }).lean();
    return success(res, 'Office locations fetched', { locations });
  } catch (error) {
    console.error('Error fetching office locations:', error);
    return badRequest(res, 'Failed to fetch office locations');
  }
};

/** Managers and admins see the whole office; employees only learn that something changed. */
const announceOffice = (location) => {
  emitToAll('attendance-setting:updated');
  emitToManagers('office-location:updated', { location });
  emitToAdmins('office-location:updated', { location });
  emitToEmployees('office-location:updated', {});
};

const createOfficeLocation = async (req, res, next) => {
  try {
    const { officeName, latitude, longitude, radiusMeters, status, wifiSsid, allowedIps } = req.body;
    
    if (!officeName || latitude == null || longitude == null || radiusMeters == null) {
      return badRequest(res, 'Name, latitude, longitude, and radius are required.');
    }

    let normalizedAllowedIps = [];
    if (Array.isArray(allowedIps)) {
      normalizedAllowedIps = allowedIps.map((ip) => String(ip).trim()).filter(Boolean);
    } else if (typeof allowedIps === 'string') {
      normalizedAllowedIps = allowedIps.split(',').map((ip) => ip.trim()).filter(Boolean);
    }

    const newLocation = new OfficeLocation({
      officeName,
      latitude,
      longitude,
      radiusMeters,
      wifiSsid: wifiSsid ? wifiSsid.trim() : null,
      allowedIps: normalizedAllowedIps,
      status: status || 'active',
      createdBy: req.user._id,
    });

    await newLocation.save();
    announceOffice(newLocation);
    return success(res, 'Office location created', { location: newLocation });
  } catch (error) {
    return next(error); // known problems keep their message; anything else is logged and answered generally
  }
};

const updateOfficeLocation = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { officeName, latitude, longitude, radiusMeters, status, wifiSsid, allowedIps } = req.body;
    
    const location = await OfficeLocation.findById(id);
    if (!location) return badRequest(res, 'Office location not found');

    if (officeName !== undefined) location.officeName = officeName;
    if (latitude !== undefined) location.latitude = latitude;
    if (longitude !== undefined) location.longitude = longitude;
    if (radiusMeters !== undefined) location.radiusMeters = radiusMeters;
    if (status !== undefined) location.status = status;
    if (wifiSsid !== undefined) location.wifiSsid = wifiSsid ? wifiSsid.trim() : null;

    if (allowedIps !== undefined) {
      if (Array.isArray(allowedIps)) {
        location.allowedIps = allowedIps.map((ip) => String(ip).trim()).filter(Boolean);
      } else if (typeof allowedIps === 'string') {
        location.allowedIps = allowedIps.split(',').map((ip) => ip.trim()).filter(Boolean);
      }
    }

    location.updatedBy = req.user._id;

    await location.save();
    announceOffice(location);
    return success(res, 'Office location updated', { location });
  } catch (error) {
    return next(error); // known problems keep their message; anything else is logged and answered generally
  }
};

const fetchEgressIpv4 = () => {
  return new Promise((resolve) => {
    const https = require('https');
    const req = https.get('https://api4.ipify.org', { timeout: 3000 }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => resolve(data.trim() || null));
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
};

const fetchEgressIpv6 = () => {
  return new Promise((resolve) => {
    const https = require('https');
    const req = https.get('https://api6.ipify.org', { timeout: 3000 }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => resolve(data.trim() || null));
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
};

const { execSync } = require('child_process');

const getConnectedSsid = () => {
  if (process.platform !== 'win32') return null;
  try {
    const out = execSync('netsh wlan show interfaces', { encoding: 'utf8', timeout: 2000 });
    const match = out.match(/^\s*SSID\s*:\s*(.+)$/m);
    return match ? match[1].trim() : null;
  } catch (e) {
    return null;
  }
};

/**
 * Suggests what to allow for the office Wi-Fi. The server's own addresses only help when it runs inside
 * the office. A server elsewhere must suggest the address of the person looking: allowing its own
 * would lock the office out, or let everybody in when a proxy makes visitors look like the server.
 */
const isSameNetwork = (address) => {
  if (!ipaddr.isValid(address)) return false;
  const range = ipaddr.process(address).range();
  if (range === 'loopback') return process.env.NODE_ENV !== 'production'; // in production this is a proxy, not a person
  return ['private', 'uniqueLocal', 'linkLocal'].includes(range);
};

const getCurrentIp = async (req, res) => {
  try {
    const connectionIp = getClientIp(req);
    const inOffice = isSameNetwork(connectionIp);
    const isV6 = ipaddr.isValid(connectionIp) && ipaddr.process(connectionIp).kind() === 'ipv6';
    const [publicIpv4, publicIpv6] = inOffice
      ? await Promise.all([fetchEgressIpv4(), fetchEgressIpv6()])
      : [isV6 ? null : connectionIp, isV6 ? connectionIp : null];

    let ipv6Subnet = null;
    if (publicIpv6) {
      try {
        const parsed = ipaddr.IPv6.parse(publicIpv6);
        const normalizedParts = [...parsed.parts.slice(0, 4), 0, 0, 0, 0];
        ipv6Subnet = new ipaddr.IPv6(normalizedParts).toString() + '/64';
      } catch (e) {
        console.error('Failed to parse IPv6 subnet:', e);
      }
    }

    const localInterfaces = inOffice ? getActiveLocalInterfaces() : [];
    const primaryLocal =
      localInterfaces.find((i) => i.adapterName.toLowerCase().includes('wi-fi') || i.adapterName.toLowerCase().includes('wifi')) ||
      localInterfaces[0] ||
      null;

    const detectedSsid = inOffice ? getConnectedSsid() : null;
    const requiredIps = [];
    if (ipv6Subnet) requiredIps.push(ipv6Subnet);
    if (publicIpv4 && !requiredIps.includes(publicIpv4)) requiredIps.push(publicIpv4);
    if (primaryLocal?.subnet && !requiredIps.includes(primaryLocal.subnet)) requiredIps.push(primaryLocal.subnet);

    return success(res, 'Current network IP addresses detected', {
      ip: connectionIp,
      clientIp: connectionIp,
      publicIp: publicIpv4 || publicIpv6 || connectionIp,
      publicIpv4: publicIpv4 || null,
      publicIpv6: publicIpv6 || null,
      ipv6Subnet: ipv6Subnet || null,
      localWifi: primaryLocal || null,
      localInterfaces,
      connectionIp,
      wifiSsid: detectedSsid || null,
      requiredIps,
    });
  } catch (error) {
    console.error('Error detecting current IP:', error);
    return badRequest(res, 'Failed to detect current IP');
  }
};

const deleteOfficeLocation = async (req, res) => {
  try {
    const { id } = req.params;
    const location = await OfficeLocation.findByIdAndDelete(id);
    if (!location) return badRequest(res, 'Office location not found');
    
    return success(res, 'Office location deleted', { location });
  } catch (error) {
    console.error('Error deleting office location:', error);
    return badRequest(res, 'Failed to delete office location');
  }
};

/**
 * GET /api/admin/device-requests
 * Returns all company device requests, filtered by status, formatted with labels and counts.
 */
const getDeviceRequests = async (req, res) => {
  try {
    const validUserIds = await User.distinct('_id');
    const status = req.query.status || 'all';

    const baseQuery = { userId: { $in: validUserIds } };
    const query = { ...baseQuery };
    if (status !== 'all') {
      query.status = status;
    }

    const [rawRequests, counts] = await Promise.all([
      DeviceRequest.find(query)
        .populate({
          path: 'userId',
          select: 'name email role designation teamId avatarUrl',
          populate: { path: 'teamId', select: 'name' },
        })
        .sort({ createdAt: -1 })
        .lean(),
      (async () => {
        const [all, pending, approved, rejected] = await Promise.all([
          DeviceRequest.countDocuments(baseQuery),
          DeviceRequest.countDocuments({ ...baseQuery, status: 'pending' }),
          DeviceRequest.countDocuments({ ...baseQuery, status: 'approved' }),
          DeviceRequest.countDocuments({ ...baseQuery, status: 'rejected' }),
        ]);
        return { all, pending, approved, rejected };
      })(),
    ]);

    const requests = rawRequests.map((r) => ({
      ...r,
      requestedDeviceLabel: formatDeviceLabel(r.requestedDeviceLabel),
    }));

    // Mark notifications for device requests as read for this admin
    if (req.user?._id) {
      await Notification.updateMany(
        { userId: req.user._id, isRead: false, type: { $in: ['device_request', 'new_device_request', 'device_request_submitted'] } },
        { $set: { isRead: true } }
      );
    }

    return success(res, 'Fetched device requests', { requests, counts });
  } catch (error) {
    console.error('getDeviceRequests error:', error);
    return badRequest(res, 'Failed to fetch device requests');
  }
};

/**
 * PATCH /api/admin/device-requests/:id/decision
 * Admin approves or rejects any employee device replacement request.
 */
const handleDeviceRequestDecision = async (req, res) => {
  try {
    const { id } = req.params;
    const { action, decisionNote, approvedUntil } = req.body;

    if (!['approve', 'reject'].includes(action)) {
      return badRequest(res, 'Action must be approve or reject');
    }

    const request = await DeviceRequest.findById(id);
    if (!request) return badRequest(res, 'Device request not found');

    const newStatus = action === 'approve' ? 'approved' : 'rejected';
    // Only a request that is still pending can be decided, and only once.
    const decided = { status: newStatus, decisionNote: decisionNote || null };
    if (action === 'approve' && approvedUntil) decided.requestedUntil = approvedUntil;
    const claimed = await DeviceRequest.findOneAndUpdate({ _id: id, status: 'pending' }, { $set: decided }, { new: true });
    if (!claimed) return badRequest(res, `This request has already been ${request.status === 'pending' ? 'decided' : request.status}.`);
    request.set(claimed.toObject());

    if (action === 'approve') {
      // Revoke all previous devices
      await RegisteredDevice.updateMany({ userId: request.userId }, { isActive: false, status: 'REVOKED' });

      // Invalidate all previous biometric credentials tied to revoked devices
      await BiometricCredential.updateMany({ userId: request.userId }, { isActive: false });

      // Create new active device
      const newDevice = new RegisteredDevice({
        userId: request.userId,
        status: 'ACTIVE',
        isActive: true,
        temporaryUntil: request.requestedUntil || null,
        deviceLabel: formatDeviceLabel(request.requestedDeviceLabel) || null,
        userAgent: request.userAgent || null,
        deviceFingerprint: request.deviceFingerprint || null,
        ipAddress: request.ipAddress || null,
        lastSeenIp: request.ipAddress || null,
        lastSeenAt: new Date(),
      });
      await newDevice.save();

      // Invalidate old device sessions immediately
      await User.findByIdAndUpdate(request.userId, { $inc: { tokenVersion: 1 } });
    }

    await createNotification({
      userId: request.userId,
      type: action === 'approve' ? 'device_approved' : 'device_rejected',
      title: 'Device Request ' + (action === 'approve' ? 'Approved by Admin ✅' : 'Rejected by Admin ❌'),
      message: `Your device request has been ${action}d by Admin.` + (decisionNote ? ` Note: ${decisionNote}` : ''),
      relatedId: request._id,
    });

    // Mark notifications related to this request as read
    await Notification.updateMany(
      { relatedId: request._id, isRead: false },
      { $set: { isRead: true } }
    );

    // Tell the person, the managers who may act on them, admins, and the sign-in page that is waiting
    emitToUser(request.userId, 'device:request_resolved', {
      requestId: request._id,
      action,
      status: newStatus,
      decisionNote,
      userId: request.userId,
    });
    await tellManagersOf(await User.findById(request.userId).select('teamId').lean(), 'device:request_resolved', {
      requestId: request._id,
      action,
      status: newStatus,
      userId: request.userId,
    });
    emitToDeviceRequest(request._id, 'device:request_resolved', {
      requestId: request._id,
      action,
      status: newStatus,
      decisionNote,
      userId: request.userId,
    });

    return success(res, `Device request ${action}d successfully`, { request });
  } catch (error) {
    console.error('admin handleDeviceRequestDecision error:', error);
    return badRequest(res, 'Failed to handle device request decision');
  }
};

const getActiveAttendanceMethod = async (req, res) => {
  try {
    const setting = await AttendanceMethodSetting.getActiveSetting();
    return success(res, 'Active attendance method fetched', {
      activeMethod: setting.activeMethod || 'qr_code',
      allowedMethods: setting.allowedMethods || ['biometric', 'wifi_ip', 'qr_code'],
      heartbeatMonitoringEnabled: setting.heartbeatMonitoringEnabled === true,
      heartbeatTimeoutMinutes: setting.heartbeatTimeoutMinutes || 8,
      heartbeatMonitoringStartedAt: setting.heartbeatMonitoringStartedAt || null,
    });
  } catch (error) {
    console.error('getActiveAttendanceMethod error:', error);
    return badRequest(res, 'Failed to fetch active attendance method');
  }
};

const switchAttendanceMethod = async (req, res) => {
  try {
    const method = req.body.method || req.body.activeMethod;
    const { reason } = req.body;
    if (!method || !METHODS.includes(method)) {
      return badRequest(res, `Invalid method. Must be one of: ${METHODS.join(', ')}`);
    }
    // Optional: the backup methods employees may use when the main one fails. An empty list means none.
    const fallbacks = req.body.allowedMethods;
    if (fallbacks !== undefined && (!Array.isArray(fallbacks) || !fallbacks.every((m) => METHODS.includes(m)))) {
      return badRequest(res, `Backup methods must be a list of: ${METHODS.join(', ')}`);
    }
    if (typeof reason !== 'string' || !reason.trim()) {
      return badRequest(res, 'Reason is required when switching attendance method');
    }
    if (reason.trim().length > 300) {
      return badRequest(res, 'Reason cannot exceed 300 characters');
    }

    const now = new Date();
    const setting = await AttendanceMethodSetting.findOneAndUpdate(
      {},
      {
        $set: {
          activeMethod: method,
          ...(fallbacks !== undefined && { allowedMethods: [...new Set([method, ...fallbacks])] }),
          changedBy: req.user._id,
          reason: reason.trim(),
          changedAt: now,
        },
      },
      { new: true, upsert: true, runValidators: true }
    );

    await writeAuditLog({
      action: 'ATTENDANCE_METHOD_SWITCHED',
      performedBy: req.user,
      targetCollection: 'AttendanceMethodSetting',
      targetId: setting._id,
      reason: reason.trim(),
      metadata: { newMethod: method, allowedMethods: setting.allowedMethods },
      ipAddress: getClientIp(req),
    });

    const payload = {
      activeMethod: setting.activeMethod,
      allowedMethods: setting.allowedMethods,
      heartbeatMonitoringEnabled: setting.heartbeatMonitoringEnabled === true,
      heartbeatTimeoutMinutes: setting.heartbeatTimeoutMinutes,
      heartbeatMonitoringStartedAt: setting.heartbeatMonitoringStartedAt,
    };

    emitToAll('attendance-setting:updated', payload);

    return success(res, 'Attendance method switched successfully', { activeMethod: method, allowedMethods: setting.allowedMethods });
  } catch (error) {
    console.error('switchAttendanceMethod error:', error);
    return badRequest(res, 'Failed to switch attendance method');
  }
};

const toggleHeartbeatMonitoring = async (req, res) => {
  try {
    const { enabled, timeoutMinutes, reason } = req.body;
    if (typeof enabled !== 'boolean') {
      return badRequest(res, 'Field "enabled" must be a boolean');
    }

    const now = new Date();
    const update = {
      heartbeatMonitoringEnabled: enabled,
      heartbeatMonitoringStartedAt: enabled ? now : null,
      changedBy: req.user._id,
      changedAt: now,
      reason: (reason && reason.trim()) || `Heartbeat presence monitoring ${enabled ? 'enabled' : 'disabled'} by ${req.user.name || 'Management'}`,
    };

    if (typeof timeoutMinutes === 'number' && timeoutMinutes >= 1 && timeoutMinutes <= 60) {
      update.heartbeatTimeoutMinutes = timeoutMinutes;
    }

    const setting = await AttendanceMethodSetting.findOneAndUpdate(
      {},
      { $set: update },
      { new: true, upsert: true, runValidators: true }
    );

    // One-time batch update when turning OFF:
    // Set active sessions for today to NOT_MONITORED once (prevents cron updateMany overhead)
    if (!enabled) {
      const today = getTodayDateString('Asia/Kolkata');
      await Attendance.updateMany(
        { date: today, checkOutTime: null },
        { $set: { heartbeatStatus: 'NOT_MONITORED' } }
      );
    }

    await writeAuditLog({
      action: enabled ? 'HEARTBEAT_MONITORING_ENABLED' : 'HEARTBEAT_MONITORING_DISABLED',
      performedBy: req.user,
      targetCollection: 'AttendanceMethodSetting',
      targetId: setting._id,
      reason: setting.reason,
      metadata: {
        enabled,
        timeoutMinutes: setting.heartbeatTimeoutMinutes,
        startedAt: setting.heartbeatMonitoringStartedAt,
      },
      ipAddress: getClientIp(req),
    });

    const payload = {
      activeMethod: setting.activeMethod,
      allowedMethods: setting.allowedMethods,
      heartbeatMonitoringEnabled: setting.heartbeatMonitoringEnabled === true,
      heartbeatTimeoutMinutes: setting.heartbeatTimeoutMinutes,
      heartbeatMonitoringStartedAt: setting.heartbeatMonitoringStartedAt,
    };

    emitToAll('attendance-setting:updated', payload);

    return success(res, `Heartbeat presence monitoring ${enabled ? 'enabled' : 'disabled'} successfully`, payload);
  } catch (error) {
    console.error('toggleHeartbeatMonitoring error:', error);
    return badRequest(res, 'Failed to update heartbeat monitoring setting');
  }
};

const getManagerPermissions = async (req, res) => {
  try {
    const managers = await User.find({ role: 'manager' }).select('name email role teamId mfaEnabled').lean();
    const admins = await User.find({ role: 'admin', deletedAt: null }).select('name email mfaEnabled').lean();
    const permissions = await ManagerPermission.find({
      userId: { $in: managers.map(m => m._id) },
    }).lean();

    const permMap = {};
    permissions.forEach(p => {
      permMap[p.userId.toString()] = p.permissions || {};
    });

    const result = managers.map(m => ({
      _id: m._id,
      name: m.name,
      email: m.email,
      role: m.role,
      mfaEnabled: !!m.mfaEnabled,
      permissions: resolvePermissions(permMap[m._id.toString()]),
    }));

    return success(res, 'Manager permissions retrieved', {
      managers: result,
      definitions: MANAGER_PERMISSIONS, // the screen draws its switches from this list
      admins: admins.map((a) => ({ _id: a._id, name: a.name, email: a.email, mfaEnabled: !!a.mfaEnabled })),
    });
  } catch (error) {
    console.error('getManagerPermissions error:', error);
    return badRequest(res, 'Failed to fetch manager permissions');
  }
};

const updateManagerPermission = async (req, res) => {
  try {
    const { userId } = req.params;
    const { permissions } = req.body;

    if (!permissions || typeof permissions !== 'object') {
      return badRequest(res, 'Permissions object required');
    }

    const manager = await User.findById(userId);
    if (!manager || manager.role !== 'manager') {
      return badRequest(res, 'Manager not found');
    }

    // Only known names with a real true or false are saved. Anything left out keeps its value.
    const changes = Object.entries(permissions).filter(([key, value]) => PERMISSION_KEYS.includes(key) && typeof value === 'boolean');
    if (!changes.length) return badRequest(res, 'No valid permissions were sent');

    const before = resolvePermissions((await ManagerPermission.findOne({ userId }).lean())?.permissions);
    const updated = await ManagerPermission.findOneAndUpdate(
      { userId },
      { $set: Object.fromEntries(changes.map(([key, value]) => [`permissions.${key}`, value])) },
      { upsert: true, new: true }
    ).lean();
    const after = resolvePermissions(updated.permissions);

    await writeAuditLog({
      action: 'MANAGER_PERMISSIONS_UPDATED',
      performedBy: req.user,
      targetCollection: 'managerpermissions',
      targetId: updated._id,
      targetUserId: manager._id,
      metadata: { changed: Object.fromEntries(PERMISSION_KEYS.filter((k) => before[k] !== after[k]).map((k) => [k, { from: before[k], to: after[k] }])) },
      ipAddress: getClientIp(req),
    });

    return success(res, 'Manager permissions updated successfully', { managerId: userId, permissions: after });
  } catch (error) {
    console.error('updateManagerPermission error:', error);
    return badRequest(res, 'Failed to update manager permissions');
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

/**
 * GET /api/admin/leave-requests
 * Returns all company leave requests with optional status and team filters.
 */
const getLeaveRequests = async (req, res) => {
  try {
    const status = req.query.status || 'pending';
    const baseQuery = {};

    if (req.query.teamId && req.query.teamId !== 'all') {
      const teamUsers = await User.find({ teamId: req.query.teamId }).select('_id').lean();
      baseQuery.userId = { $in: teamUsers.map((u) => u._id) };
    }

    const query = { ...baseQuery };
    if (status !== 'all') {
      query.status = status;
    }

    const [requests, teams, pendingCount, approvedCount, rejectedCount, totalCount] = await Promise.all([
      LeaveRequest.find(query)
        .populate({
          path: 'userId',
          select: 'name email designation avatarUrl teamId',
          populate: { path: 'teamId', select: 'name' },
        })
        .populate('leaveTypeId', 'name code')
        .sort({ createdAt: -1 })
        .lean(),
      Team.find({ isActive: true }).select('name').sort({ name: 1 }).lean(),
      LeaveRequest.countDocuments({ ...baseQuery, status: 'pending' }),
      LeaveRequest.countDocuments({ ...baseQuery, status: 'approved' }),
      LeaveRequest.countDocuments({ ...baseQuery, status: 'rejected' }),
      LeaveRequest.countDocuments(baseQuery),
    ]);

    const counts = {
      total: totalCount,
      pending: pendingCount,
      approved: approvedCount,
      rejected: rejectedCount,
    };

    return success(res, 'Fetched leave requests', { requests, teams, counts });
  } catch (error) {
    console.error('admin getLeaveRequests error:', error);
    return badRequest(res, 'Failed to fetch leave requests');
  }
};

/**
 * POST /api/admin/leave/:id/decision
 * Admin approves or rejects a leave request.
 */
const handleLeaveDecision = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { decision, decisionNote } = req.body;

    if (!['approved', 'rejected'].includes(decision)) {
      return badRequest(res, 'Decision must be approved or rejected');
    }

    const leave = await LeaveRequest.findById(id);
    if (!leave) return badRequest(res, 'Leave request not found');

    const updatedLeave = await leaveService.makeLeaveDecision({
      leaveId: id,
      decidedBy: req.user,
      decision,
      decisionNote,
    });

    return success(res, `Leave request ${decision}`, { leave: updatedLeave });
  } catch (error) {
    return next(error);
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
      const storageService = require('../services/storage/storageService');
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

const getSessionReactivations = async (req, res) => {
  try {
    const { date, search } = req.query;
    const data = await sessionReactivationService.getSessionReactivations({
      date,
      teamIds: null,
      search,
    });
    return success(res, 'Session reactivations fetched successfully', data);
  } catch (error) {
    console.error('admin.getSessionReactivations error:', error);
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


/** POST /api/admin/users/:id/send-invite — email a fresh "set your password" link. */
const resendInvite = async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user || !user.isActive) return badRequest(res, 'User not found or inactive.');
    const result = await require('../services/password.service').sendInvitation({ user, invitedBy: req.user });
    if (!result.sent) return success(res, 'Email is not set up yet, so the link was written to the server log instead.', { invite: result });
    return success(res, `Invitation sent to ${user.email}`, { invite: result });
  } catch (err) {
    console.error('Error sending invite:', err);
    return error(res, `Could not send the invitation: ${err.message}`, 502);
  }
};

/** GET /api/admin/email/status — is SMTP configured and can we log in? */
const getEmailStatus = async (req, res) => {
  const emailService = require('../services/email.service');
  const check = await emailService.verifyConnection();
  return success(res, check.message, { configured: emailService.isConfigured(), ...check, from: process.env.MAIL_FROM || null });
};

/** POST /api/admin/email/test — send a test email to the signed-in admin. */
const sendTestEmail = async (req, res) => {
  try {
    const result = await require('../services/email.service').sendEmail({
      to: req.user.email,
      subject: 'Test email from the attendance app',
      paragraphs: ['If you can read this, email sending works. Password reset links and invitations will arrive the same way.'],
    });
    return success(res, result.sent ? `Test email sent to ${req.user.email}` : 'Email is not set up (SMTP_HOST missing); the message was written to the server log.', result);
  } catch (err) {
    return error(res, `Sending failed: ${err.message}`, 502);
  }
};

module.exports = {
  resendInvite,
  getEmailStatus,
  sendTestEmail,
  getStatus,
  getDashboard,
  getEmployees,
  getTeams,
  createTeam,
  updateTeam,
  deleteTeam,
  createUser,
  updateUser,
  deleteUser,
  getOfficeLocations,
  createOfficeLocation,
  updateOfficeLocation,
  deleteOfficeLocation,
  getDeviceRequests,
  handleDeviceRequestDecision,
  getActiveAttendanceMethod,
  switchAttendanceMethod,
  toggleHeartbeatMonitoring,
  getCurrentIp,
  getManagerPermissions,
  updateManagerPermission,
  getAttendance,
  getLeaveRequests,
  handleLeaveDecision,
  resetManagerMfa,
  getEmployeeProfile,
  getEmployeeAttendanceHistory,
  getEmployeeDailyLogs,
  getDailyLogDocument,
  getEmployeeOvertimeHistory,
  getSessionReactivations,
  handleSessionReactivationDecision,
};

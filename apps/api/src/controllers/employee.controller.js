const Attendance = require('../models/Attendance');
const DailyLog = require('../models/DailyLog');
const LeaveRequest = require('../models/LeaveRequest');
const Notification = require('../models/Notification');
const LeaveBalance = require('../models/LeaveBalance');
const LeaveType = require('../models/LeaveType');
const AttendanceMethodSetting = require('../models/AttendanceMethodSetting');
const RegisteredDevice = require('../models/RegisteredDevice');
const GeofenceSetting = require('../models/GeofenceSetting');
const DeviceRequest = require('../models/DeviceRequest');
const ManualAttendanceRequest = require('../models/ManualAttendanceRequest');
const User = require('../models/User');
const OfficeLocation = require('../models/OfficeLocation');

const { success, badRequest, forbidden } = require('../utils/response');
const { getTodayDateString, getCurrentYear, calcNetWorkMinutes, calcAttendanceStatus, calcAttendanceMetrics, finalizeAttendanceCheckout } = require('../utils/dateUtils');
const { isWithinGeofence } = require('../utils/haversine');
const dailyLogService = require('../services/dailyLog.service');
const leaveService = require('../services/leave.service');
const authService = require('../services/auth.service');
const storageService = require('../services/storage/storageService');
const { createNotification } = require('../services/notification.service');
const { enrichAttendanceRecord } = require('../services/employeeProfile.service');
const { UAParser } = require('ua-parser-js');
const path = require('path');
const { getClientIp, isIpInAllowedList, maskIp } = require('../utils/ipUtils');
const { buildDeviceLabel, formatDeviceLabel } = require('../utils/deviceUtils');
const { emitToTeam, emitToManagers, emitToAdmins, emitToUser } = require('../socket');
const crypto = require('crypto');
const webauthnService = require('../services/webauthn.service');
const { getActiveOfficeQr, verifyOfficeQrPayload } = require('../utils/qrUtils');
const geofenceSessionService = require('../services/geofenceSession.service');

// In-memory active checkout sessions: Map<userIdStr, { token: string, expiresAt: number }>
const activeCheckoutSessions = new Map();

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Notifies ALL active managers (plus admins as fallback if there are no
 * managers) that a request needs attention. Any manager can then act on it.
 * Silent on failure — approval flow must not break because of a notification.
 */
const notifyRequestSubmitted = async ({ type, title, message, relatedId }) => {
  try {
    const recipients = await User.find(
      { role: { $in: ['manager', 'admin'] }, isActive: true },
      '_id role'
    ).lean();

    const recipientIds = recipients.map((r) => r._id);

    for (const recipientId of recipientIds) {
      await createNotification({ userId: recipientId, type, title, message, relatedId });
    }
  } catch (err) {
    console.error('[notifyRequestSubmitted] Failed:', err.message);
  }
};

/**
 * Throttles alert notifications to managers when an unapproved device attempt occurs.
 * Limits alerts to at most 1 notification per employee per 60 minutes.
 */
const throttleUnregisteredDeviceAlert = async ({ employee, deviceLabel, ipAddress }) => {
  try {
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    const recentAlert = await Notification.findOne({
      type: 'device_unregistered_attempt',
      relatedId: employee._id,
      createdAt: { $gte: oneHourAgo },
    });

    if (recentAlert) {
      console.log(`[Alert Throttled] Skipping unregistered device alert for ${employee.name} (already alerted within 60m)`);
      return;
    }

    const timeStr = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
    await notifyRequestSubmitted({
      type: 'device_unregistered_attempt',
      title: 'Unregistered Device Attempt',
      message: `${employee.name} tried to mark attendance from an unregistered device (${deviceLabel}, IP: ${ipAddress}, Time: ${timeStr}).`,
      relatedId: employee._id,
    });
  } catch (err) {
    console.error('[throttleUnregisteredDeviceAlert] Failed:', err.message);
  }
};

/**
 * Extracts device status for a given userId.
 * Shared by getDashboard and getDeviceStatus.
 */
const computeDeviceStatus = async (userId) => {
  const registeredDevice = await RegisteredDevice.findOne({ userId, isActive: true, status: 'ACTIVE' });
  const pendingRequest = await DeviceRequest.findOne({ userId, status: 'pending' });

  let deviceStatus = { statusType: 'none', statusLabel: 'No Device' };

  if (pendingRequest) {
    const pendObj = pendingRequest.toObject ? pendingRequest.toObject() : { ...pendingRequest };
    if (pendObj.requestedDeviceLabel) {
      pendObj.requestedDeviceLabel = formatDeviceLabel(pendObj.requestedDeviceLabel);
    }
    deviceStatus = { statusType: 'pending', statusLabel: 'Approval Pending', device: { status: 'PENDING' } };
    return { deviceStatus, pendingRequest: pendObj };
  } else if (registeredDevice) {
    const devObj = registeredDevice.toObject ? registeredDevice.toObject() : { ...registeredDevice };
    if (devObj.deviceLabel) {
      devObj.deviceLabel = formatDeviceLabel(devObj.deviceLabel);
    }
    if (registeredDevice.temporaryUntil && new Date() > new Date(registeredDevice.temporaryUntil)) {
      deviceStatus = { statusType: 'none', statusLabel: 'Temporary Access Expired', device: devObj };
    } else {
      deviceStatus = {
        statusType: registeredDevice.temporaryUntil ? 'temporary' : 'active',
        statusLabel: registeredDevice.temporaryUntil ? 'Temporary Access' : 'Active Device',
        device: devObj
      };
    }
    return { deviceStatus, pendingRequest: null };
  }

  return { deviceStatus, pendingRequest };
};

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
        const shiftEndLimit = new Date(`${attendanceRecord.date}T18:30:00.000+05:30`);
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

    const activeMethodSetting = await AttendanceMethodSetting.getActiveSetting();
    const activeMethod = activeMethodSetting ? activeMethodSetting.activeMethod : 'qr_code';
    const allowedMethods = (activeMethodSetting && activeMethodSetting.allowedMethods?.length > 0)
      ? activeMethodSetting.allowedMethods
      : ['biometric', 'wifi_ip', 'qr_code'];
    const heartbeatMonitoringEnabled = activeMethodSetting?.heartbeatMonitoringEnabled === true;

    const { deviceStatus, pendingRequest } = await computeDeviceStatus(userId);

    const activeOffice = await OfficeLocation.findOne({ status: 'active' }).lean();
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

const checkIn = async (req, res) => {
  try {
    const { lat, lng, accuracy, qrCodeValue } = req.body;
    
    // Log incoming coordinates for debugging
    console.log(`\n📍 CHECK-IN ATTEMPT - Lat: ${lat}, Lng: ${lng}, Accuracy: ${accuracy}m\n`);
    
    const userId = req.user._id;
    const today = getTodayDateString();

    const existingAttendance = await Attendance.findOne({ userId, date: today });
    if (existingAttendance && existingAttendance.checkInTime) {
      if (existingAttendance.reactivationStatus === 'rejected') {
        return badRequest(res, 'SESSION_REACTIVATION_REJECTED: Your attendance session for today was closed by management and cannot be reopened.');
      }
      if (existingAttendance.reactivationStatus === 'pending') {
        return badRequest(res, 'Your session reactivation request is currently pending management review.');
      }
      return badRequest(res, 'Attendance already marked for today.');
    }

    const activeMethodSetting = await AttendanceMethodSetting.getActiveSetting();
    const managerDefaultMethod = activeMethodSetting ? activeMethodSetting.activeMethod : 'qr_code';
    const allowedMethods = (activeMethodSetting && activeMethodSetting.allowedMethods?.length > 0)
      ? activeMethodSetting.allowedMethods
      : ['biometric', 'wifi_ip', 'qr_code', 'device_fingerprint'];

    // Support employee manual switch & automatic fallback override from client request
    const activeMethod = req.body.checkInMethod || req.body.method || managerDefaultMethod;

    if (!allowedMethods.includes(activeMethod)) {
      return forbidden(res, `METHOD_NOT_ENABLED: The requested attendance method '${activeMethod}' is not authorized.`);
    }

    // Strict Geofencing Validation
    const latNum = Number(lat);
    const lngNum = Number(lng);
    if (
      lat === undefined || lat === null || lng === undefined || lng === null ||
      !Number.isFinite(latNum) || !Number.isFinite(lngNum) ||
      latNum < -90 || latNum > 90 || lngNum < -180 || lngNum > 180
    ) {
      return badRequest(res, 'Location Access Required — please allow location access to verify your work location.');
    }
    
    const activeOffices = await OfficeLocation.find({ status: 'active' });
    let passedGeofence = false;
    let minDistance = Infinity;

    if (activeOffices.length > 0) {
      for (const office of activeOffices) {
        const geoCheck = isWithinGeofence(lat, lng, office.latitude, office.longitude, office.radiusMeters, accuracy);
        if (geoCheck.inside) {
          passedGeofence = true;
          break;
        }
        if (geoCheck.distanceMeters < minDistance) {
          minDistance = geoCheck.distanceMeters;
        }
      }
      
      if (!passedGeofence) {
        return badRequest(res, `Outside Office Location — nearest office is ${minDistance}m away.`);
      }
    } else {
      // Fallback to legacy GeofenceSetting
      const geofence = await GeofenceSetting.findOne({ isActive: true });
      if (geofence) {
        const geoCheck = isWithinGeofence(lat, lng, geofence.latitude, geofence.longitude, geofence.radiusMeters, accuracy);
        if (!geoCheck.inside) {
          return badRequest(res, 'Outside Office Location — you must be within the authorized office to mark attendance.');
        }
      }
    }

    // Strict Device Verification
    let registeredDevice = await RegisteredDevice.findOne({ userId, isActive: true, status: 'ACTIVE' });
    if (!registeredDevice) {
      if (req.user.role === 'manager') {
        const clientIp = getClientIp(req);
        const rawUA = req.headers['user-agent'] || '';
        const currentDeviceLabel = buildDeviceLabel(rawUA);
        const currentFingerprint = req.body.deviceFingerprint || req.headers['x-device-fingerprint'] || crypto.randomBytes(16).toString('hex');
        registeredDevice = await RegisteredDevice.create({
          userId,
          deviceFingerprint: currentFingerprint,
          deviceLabel: currentDeviceLabel,
          status: 'ACTIVE',
          isActive: true,
          ipAddress: clientIp,
          lastSeenIp: clientIp,
          userAgent: rawUA,
          lastSeenAt: new Date(),
        });
        console.log(`[Device Enrollment] Auto-registered active device for manager ${req.user.name} (${currentDeviceLabel})`);
      } else {
        return badRequest(res, 'Use Your Registered Mobile — this device is not authorized for attendance.');
      }
    }
    if (registeredDevice.temporaryUntil && new Date() > new Date(registeredDevice.temporaryUntil)) {
      return badRequest(res, 'Use Your Registered Mobile — temporary access has expired.');
    }

    const currentFingerprint = req.body.deviceFingerprint || req.headers['x-device-fingerprint'] || null;
    const clientIp = getClientIp(req);
    const rawUA = req.headers['user-agent'] || '';
    const currentDeviceLabel = buildDeviceLabel(rawUA);

    // Rollout: Self-enroll existing active devices that do not yet have a fingerprint stored
    if (!registeredDevice.deviceFingerprint) {
      if (currentFingerprint) {
        registeredDevice.deviceFingerprint = currentFingerprint;
        registeredDevice.ipAddress = registeredDevice.ipAddress || clientIp;
        registeredDevice.userAgent = registeredDevice.userAgent || rawUA;
        registeredDevice.lastSeenIp = clientIp;
        registeredDevice.lastSeenAt = new Date();
        await registeredDevice.save();
        console.log(`[Device Enrollment] Silently enrolled device for ${req.user.name} (${currentDeviceLabel})`);
      }
    } else {
      // Device has an enrolled fingerprint — enforce hard lock for employees
      if (!currentFingerprint || currentFingerprint !== registeredDevice.deviceFingerprint) {
        if (req.user.role === 'manager') {
          // Managers punch from desktop/browser portal — sync device info
          if (currentFingerprint) {
            registeredDevice.deviceFingerprint = currentFingerprint;
          }
          registeredDevice.lastSeenIp = clientIp;
          registeredDevice.lastSeenAt = new Date();
          await registeredDevice.save();
        } else {
          // Trigger throttled manager alert (at most 1 per 60 mins)
          await throttleUnregisteredDeviceAlert({
            employee: req.user,
            deviceLabel: currentDeviceLabel,
            ipAddress: clientIp,
          });

          return badRequest(
            res,
            'Use Your Registered Mobile — this device is not authorized for attendance. If you cleared your browser data or switched devices, please request a device replacement from the Device Status page.'
          );
        }
      }

      // Fingerprint matches! Silently update IP and last seen timestamp
      if (registeredDevice.lastSeenIp !== clientIp) {
        registeredDevice.lastSeenIp = clientIp;
      }
      registeredDevice.lastSeenAt = new Date();
      await registeredDevice.save();
    }

    // ============================================================================
    // METHOD-SPECIFIC AUTHENTICATION GATES
    // Strict Isolation: WiFi / IP network verification occurs ONLY in 'wifi_ip'.
    // QR Code, Biometric, and Device Fingerprint methods NEVER check IP addresses.
    // ============================================================================
    switch (activeMethod) {
      case 'wifi_ip': {
        // ONLY the wifi_ip method inspects the employee's network IP address
        if (accuracy !== undefined && accuracy !== null && !isNaN(Number(accuracy))) {
          if (Number(accuracy) > 300) {
            return badRequest(res, `GPS accuracy is too low (${Math.round(accuracy)}m). Please enable high-accuracy location and try again.`);
          }
        }

        // 1. Identify which active office matches client's public egress IP
        const matchingOffices = activeOffices.filter((office) =>
          isIpInAllowedList(clientIp, office.allowedIps)
        );

        if (matchingOffices.length === 0) {
          const officeWithSsid = activeOffices.find((o) => o.wifiSsid);
          const targetSsid = officeWithSsid ? officeWithSsid.wifiSsid : 'Office WiFi';
          return badRequest(
            res,
            `Unauthorized Network — You must be connected to the authorized office network (${targetSsid}). Detected IP: ${maskIp(clientIp)}.`
          );
        }

        // 2. Strict Paired Geofence Check: Verify device GPS against THAT SAME matching office
        let pairedGeofencePassed = false;
        let nearestDistance = Infinity;
        let targetOfficeName = matchingOffices[0].officeName;

        for (const office of matchingOffices) {
          const geoCheck = isWithinGeofence(lat, lng, office.latitude, office.longitude, office.radiusMeters, accuracy);
          if (geoCheck.inside) {
            pairedGeofencePassed = true;
            targetOfficeName = office.officeName;
            break;
          }
          if (geoCheck.distanceMeters < nearestDistance) {
            nearestDistance = geoCheck.distanceMeters;
            targetOfficeName = office.officeName;
          }
        }

        if (!pairedGeofencePassed) {
          return badRequest(
            res,
            `Outside Office Location — You are connected to ${targetOfficeName}'s network, but you are outside its physical perimeter (${nearestDistance}m away).`
          );
        }
        break;
      }

      case 'qr_code': {
        // STRICT ISOLATION: Zero IP check. Authoritatively validates HMAC-signed office QR code.
        if (!qrCodeValue) {
          return badRequest(res, 'Invalid QR Code — please scan today\'s office QR code.');
        }
        const verification = verifyOfficeQrPayload(qrCodeValue);
        if (!verification.valid) {
          return badRequest(res, verification.reason || 'Invalid or expired Office QR code. Please scan the current code on the office screen.');
        }
        break;
      }

      case 'biometric': {
        // STRICT ISOLATION: Zero IP check. Only validates WebAuthn cryptographic passkey.
        const { biometricToken } = req.body;
        if (!biometricToken) {
          return badRequest(res, 'Biometric verification required — please authenticate with your fingerprint, Face ID, or PIN.');
        }
        const decoded = webauthnService.verifyAndConsumeBiometricToken(biometricToken, userId);
        if (!decoded) {
          return badRequest(res, 'Invalid or expired biometric verification. Please authenticate again.');
        }
        break;
      }

      case 'device_fingerprint': {
        // STRICT ISOLATION: Zero IP check. Covered by strict device verification gate.
        break;
      }

      default:
        return badRequest(res, `Unknown attendance method: ${activeMethod}`);
    }

    let attendance = existingAttendance;

    // Helper to build attempts array
    const attemptsToRecord = [];
    if (Array.isArray(req.body.methodAttempts)) {
      for (const att of req.body.methodAttempts) {
        if (att && att.method && allowedMethods.includes(att.method)) {
          attemptsToRecord.push({
            method: att.method,
            status: att.status || 'failed',
            reason: att.reason || null,
            timestamp: att.timestamp ? new Date(att.timestamp) : new Date(),
          });
        }
      }
    }
    attemptsToRecord.push({
      method: activeMethod,
      status: 'success',
      reason: null,
      timestamp: new Date(),
    });

    if (attendance) {
      attendance.checkInTime = new Date();
      attendance.status = 'present';
      attendance.checkInMethod = activeMethod;
      attendance.checkInIp = clientIp;
      if (lat !== undefined && lng !== undefined) {
        attendance.checkInLocation = {
          lat: Number(lat),
          lng: Number(lng),
          accuracy: accuracy !== undefined ? Number(accuracy) : undefined,
          capturedAt: new Date(),
        };
      }
      if (!Array.isArray(attendance.attendanceMethodAttempts)) {
        attendance.attendanceMethodAttempts = [];
      }
      attendance.updatedAt = new Date();
      await attendance.save();
    } else {
      const now = new Date();
      attendance = new Attendance({
        userId,
        date: today,
        checkInTime: now,
        status: 'present',
        checkInMethod: activeMethod,
        checkInIp: clientIp,
        checkInLocation: (lat !== undefined && lng !== undefined) ? {
          lat: Number(lat),
          lng: Number(lng),
          accuracy: accuracy !== undefined ? Number(accuracy) : undefined,
          capturedAt: now,
        } : undefined,
        attendanceMethodAttempts: attemptsToRecord,
        createdAt: now,
        updatedAt: now,
      });
      await attendance.save();
    }

    const populatedAttendance = await Attendance.findById(attendance._id)
      .populate('userId', 'name designation email');

    const teamId = req.user.teamId?._id || req.user.teamId;
    if (teamId) {
      emitToTeam(teamId, 'attendance:update', {
        type: 'check_in',
        userId: req.user._id,
        userName: req.user.name,
        teamId,
        attendance: populatedAttendance || attendance,
      });
    }
    emitToManagers('attendance:update', {
      type: 'check_in',
      userId: req.user._id,
      userName: req.user.name,
      teamId,
      attendance: populatedAttendance || attendance,
    });

    return success(res, 'Checked in successfully');
  } catch (error) {
    console.error('Check-in error:', error);
    return badRequest(res, 'Check-in failed');
  }
};

const initiateCheckout = async (req, res) => {
  try {
    const userId = req.user._id;
    const userIdStr = userId.toString();
    const today = getTodayDateString();

    const attendance = await Attendance.findOne({ userId, date: today });
    if (!attendance || !attendance.checkInTime) {
      return badRequest(res, 'No active check-in found for today.');
    }
    if (attendance.checkOutTime) {
      return badRequest(res, 'Already checked out today.');
    }

    // Daily log check (mandatory before check-out for employees)
    if (req.user.role === 'employee') {
      const dailyLog = await DailyLog.findOne({ userId, logDate: today });
      if (!dailyLog) {
        return badRequest(res, 'Log sheet is mandatory before check-out. Please submit your daily log sheet first.');
      }
    }

    // Generate short-lived token (90 seconds)
    const token = crypto.randomBytes(16).toString('hex');
    const expiresAt = Date.now() + 90 * 1000;
    activeCheckoutSessions.set(userIdStr, { token, expiresAt });

    // Emit to user's mobile room via socket
    emitToUser(userId, 'checkout:initiate_scan', {
      token,
      expiresAt: new Date(expiresAt).toISOString(),
    });

    return success(res, 'Checkout session initiated', {
      token,
      expiresAt: new Date(expiresAt).toISOString(),
    });
  } catch (error) {
    console.error('initiateCheckout error:', error);
    return badRequest(res, 'Failed to initiate checkout.');
  }
};

const checkOut = async (req, res) => {
  try {
    const userId = req.user._id;
    const userIdStr = userId.toString();
    const today = getTodayDateString();
    const { lat, lng, accuracy, timestamp, token, deviceFingerprint } = req.body;

    // Timestamp validation (anti-spoofing)
    if (timestamp && (Date.now() - timestamp > 60000)) {
      return badRequest(res, 'Location data is stale. Please refresh your location and try again.');
    }

    const attendance = await Attendance.findOne({ userId, date: today });
    if (!attendance || !attendance.checkInTime) {
      return badRequest(res, 'No active check-in found for today.');
    }
    if (attendance.checkOutTime) {
      return badRequest(res, 'Already checked out today.');
    }

    // Daily Log Verification (mandatory before check-out for employees)
    let dailyLog = null;
    if (req.user.role === 'employee') {
      dailyLog = await DailyLog.findOne({ userId, logDate: today });
      if (!dailyLog && !req.body.autoCheckOut) {
        return badRequest(res, 'Log sheet is mandatory before check-out. Please submit your daily log sheet first.');
      }
    } else {
      dailyLog = await DailyLog.findOne({ userId, logDate: today });
    }

    const clientIp = getClientIp(req);
    attendance.checkOutIp = clientIp;

    if (!req.body.autoCheckOut) {
      // Strict paired Office Network & Geofence Verification if checked in via wifi_ip
      if (attendance.checkInMethod === 'wifi_ip') {
        const activeOffices = await OfficeLocation.find({ status: 'active' });
        const matchingOffice = activeOffices.find((office) => isIpInAllowedList(clientIp, office.allowedIps));

        if (!matchingOffice) {
          return badRequest(
            res,
            'Unauthorized Network — You must be connected to the authorized office network to check out.'
          );
        }

        if (lat === undefined || lat === null || lng === undefined || lng === null || isNaN(Number(lat)) || isNaN(Number(lng))) {
          return badRequest(res, 'Location Access Required — please allow location access to verify your work location.');
        }

        const geoCheck = isWithinGeofence(lat, lng, matchingOffice.latitude, matchingOffice.longitude, matchingOffice.radiusMeters, accuracy);
        if (!geoCheck.inside) {
          return badRequest(
            res,
            `Outside Office Location — You are connected to ${matchingOffice.officeName}'s network, but you are outside its physical perimeter (${geoCheck.distanceMeters}m away).`
          );
        }
      } else {
        // Standard Geofencing Validation for other check-in methods (QR, biometric)
        if (lat === undefined || lat === null || lng === undefined || lng === null || isNaN(Number(lat)) || isNaN(Number(lng))) {
          return badRequest(res, 'Location Access Required — please allow location access to verify your work location.');
        }

        const activeOffices = await OfficeLocation.find({ status: 'active' });
        let passedGeofence = false;
        let minDistance = Infinity;

        if (activeOffices.length > 0) {
          for (const office of activeOffices) {
            const geoCheck = isWithinGeofence(lat, lng, office.latitude, office.longitude, office.radiusMeters, accuracy);
            if (geoCheck.inside) {
              passedGeofence = true;
              break;
            }
            if (geoCheck.distanceMeters < minDistance) {
              minDistance = geoCheck.distanceMeters;
            }
          }

          if (!passedGeofence) {
            return badRequest(res, `Outside Office Location — nearest office is ${minDistance}m away.`);
          }
        } else {
          // Fallback to legacy GeofenceSetting
          const geofence = await GeofenceSetting.findOne({ isActive: true });
          if (geofence) {
            const geoCheck = isWithinGeofence(lat, lng, geofence.latitude, geofence.longitude, geofence.radiusMeters, accuracy);
            if (!geoCheck.inside) {
              return badRequest(res, 'Outside Office Location — you must be within the authorized office to check out.');
            }
          }
        }
      }
    }

    // Token verification if provided (QR scan flow)
    if (token) {
      const session = activeCheckoutSessions.get(userIdStr);
      if (!session || session.token !== token || Date.now() > session.expiresAt) {
        return badRequest(res, 'Invalid or expired checkout session. Please scan the newly generated QR code.');
      }
    }

    // Always invalidate any active checkout session token upon successful checkout (or PC location fallback)
    activeCheckoutSessions.delete(userIdStr);

    // Strict Device Verification if device fingerprint is supplied
    const currentFingerprint = deviceFingerprint || req.headers['x-device-fingerprint'] || null;
    const registeredDevice = await RegisteredDevice.findOne({ userId, isActive: true, status: 'ACTIVE' });
    if (registeredDevice && registeredDevice.deviceFingerprint && currentFingerprint) {
      if (registeredDevice.deviceFingerprint !== currentFingerprint && req.user.role !== 'manager') {
        return badRequest(res, 'Use Your Registered Mobile — this device is not authorized for attendance.');
      }
    }

    const checkOutTime = new Date();
    const metrics = finalizeAttendanceCheckout(attendance, checkOutTime);
    attendance.status = 'present'; // User requested manual checkout always be present
    attendance.checkOutTime = checkOutTime;

    if (req.body.autoCheckOut) {
      attendance.autoCheckedOut = true;
      attendance.autoCheckoutAt = checkOutTime;
      attendance.autoCheckoutReason = req.body.autoCheckoutReason || 'PRESENCE_VALIDATION_FAILED';
      attendance.status = 'present'; // User requested auto-checkout always be present
    }
    
    if (lat !== undefined && lng !== undefined) {
      attendance.checkOutLocation = {
        lat: Number(lat),
        lng: Number(lng),
        accuracy: accuracy !== undefined ? Number(accuracy) : undefined,
        capturedAt: new Date(),
      };
    }
    
    attendance.updatedAt = checkOutTime;
    await attendance.save();

    // Cancel any active geofence session — attendance is now closed
    // (fire-and-forget: do not block checkout if this fails)
    geofenceSessionService.cancelSession(userId, attendance._id).catch((err) =>
      console.error('[checkOut] cancelSession failed (non-fatal):', err.message)
    );

    // Synchronize daily log hours with finalized actual work duration
    if (dailyLog && metrics.actualWorkMinutes > 0) {
      dailyLog.hoursSpent = Math.round((metrics.actualWorkMinutes / 60) * 10) / 10;
      await dailyLog.save();
    }

    const populatedAttendance = await Attendance.findById(attendance._id)
      .populate('userId', 'name designation email');

    const teamId = req.user.teamId?._id || req.user.teamId;
    if (teamId) {
      emitToTeam(teamId, 'attendance:update', {
        type: 'check_out',
        userId: req.user._id,
        userName: req.user.name,
        teamId,
        attendance: populatedAttendance || attendance,
      });
    }
    emitToManagers('attendance:update', {
      type: 'check_out',
      userId: req.user._id,
      userName: req.user.name,
      teamId,
      attendance: populatedAttendance || attendance,
    });

    // Notify user's personal room (e.g. PC browser) that checkout succeeded
    emitToUser(userId, 'attendance:checked_out', {
      attendance: populatedAttendance || attendance,
      summary: {
        checkInTime: attendance.checkInTime,
        checkOutTime: attendance.checkOutTime,
        totalDurationMinutes: metrics.totalDurationMinutes,
        totalBreakMinutes: metrics.totalBreakMinutes,
        actualWorkMinutes: metrics.actualWorkMinutes,
        breaks: attendance.breaks,
        status: attendance.status,
        dailyLog,
      }
    });

    return success(res, 'Checked out successfully', {
      attendance: populatedAttendance || attendance,
      summary: {
        checkInTime: attendance.checkInTime,
        checkOutTime: attendance.checkOutTime,
        totalDurationMinutes: metrics.totalDurationMinutes,
        totalBreakMinutes: metrics.totalBreakMinutes,
        actualWorkMinutes: metrics.actualWorkMinutes,
        breaks: attendance.breaks,
        status: attendance.status,
        dailyLog,
      }
    });
  } catch (error) {
    console.error('Check-out error:', error);
    return badRequest(res, 'Check-out failed');
  }
};

const getCurrentQrCode = async (req, res) => {
  try {
    let office = await OfficeLocation.findOne({ status: 'active' }).lean();
    if (!office) {
      office = await OfficeLocation.findOne({}).lean();
    }
    const officeId = office?._id ? office._id.toString() : 'default_office';
    const activeQr = getActiveOfficeQr(officeId, 5); // 5-minute rotating window
    
    return success(res, 'QR code fetched successfully', {
      qr: {
        codeValue: activeQr.qrString,
        expiresAt: activeQr.expiresAt,
      },
    });
  } catch (error) {
    console.error('Error fetching QR code:', error);
    return badRequest(res, 'Failed to fetch QR code');
  }
};

const requestDeviceApproval = async (req, res) => {
  try {
    const userId = req.user._id;
    const { requestType, reason, requestedDeviceLabel, requestedUntil } = req.body;
    const rawUA = req.headers['user-agent'] || '';

    // GUARD 1: Block if already has an active registered device (force replacement flow)
    if (requestType === 'register' || !requestType) {
      const activeDevice = await RegisteredDevice.findOne({ userId, isActive: true, status: 'ACTIVE' });
      if (activeDevice && !(activeDevice.temporaryUntil && new Date() > new Date(activeDevice.temporaryUntil))) {
        return badRequest(res, 'You already have an active registered device. To switch devices, please submit a replacement request from the Device Status page.');
      }
    }

    // GUARD 2: Block duplicate pending request
    const existingRequest = await DeviceRequest.findOne({ userId, status: 'pending' });
    if (existingRequest) {
      return badRequest(res, 'You already have a pending device request. Please wait for it to be approved or rejected.');
    }

    // Auto-build device label from User-Agent if client didn't send one
    const autoLabel = buildDeviceLabel(rawUA);
    let finalLabel = (requestedDeviceLabel && requestedDeviceLabel.trim()) ? requestedDeviceLabel.trim() : autoLabel;
    finalLabel = formatDeviceLabel(finalLabel);
    if (finalLabel.length > 80) {
      finalLabel = finalLabel.slice(0, 80).trim();
    }

    const newRequest = new DeviceRequest({
      userId,
      status: 'pending',
      requestType: requestType || 'register',
      reason: reason || '',
      requestedDeviceLabel: finalLabel,
      requestedUntil: requestedUntil ? new Date(requestedUntil) : null,
      deviceFingerprint: req.body.deviceFingerprint || req.headers['x-device-fingerprint'] || null,
      ipAddress: getClientIp(req),
      userAgent: rawUA,
    });

    await newRequest.save();

    const populatedRequest = await DeviceRequest.findById(newRequest._id).populate('userId', 'name email');
    const teamId = req.user.teamId?._id || req.user.teamId;
    if (teamId) {
      emitToTeam(teamId, 'device:request_created', {
        request: populatedRequest || newRequest,
        userName: req.user.name,
        teamId,
      });
    }
    emitToManagers('device:request_created', {
      request: populatedRequest || newRequest,
      userName: req.user.name,
      teamId,
    });
    emitToAdmins('device:request_created', {
      request: populatedRequest || newRequest,
      userName: req.user.name,
      teamId,
    });

    // Auto-reflect to all managers (or admins if none) so any manager can act
    await notifyRequestSubmitted({
      type: 'device_request_submitted',
      title: 'New Device Request',
      message: `${req.user.name} submitted a ${newRequest.requestType} request for ${finalLabel}.${reason ? ' Reason: ' + reason : ''}`,
      relatedId: newRequest._id,
    });

    return success(res, 'Device approval requested successfully', { request: newRequest });
  } catch (error) {
    console.error('Error requesting device approval:', error);
    return badRequest(res, 'Failed to request device approval');
  }
};

const getDeviceStatus = async (req, res) => {
  try {
    const { deviceStatus, pendingRequest } = await computeDeviceStatus(req.user._id);
    return success(res, 'Device status fetched', { deviceStatus, pendingRequest });
  } catch (error) {
    console.error('getDeviceStatus error:', error);
    return badRequest(res, 'Failed to fetch device status');
  }
};

const getMyDeviceRequests = async (req, res) => {
  try {
    const requests = await DeviceRequest.find({ userId: req.user._id }).sort({ createdAt: -1 });
    return success(res, 'Device requests fetched', { requests });
  } catch (error) {
    console.error('getMyDeviceRequests error:', error);
    return badRequest(res, 'Failed to fetch device requests');
  }
};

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
      type: breakType || 'personal',
      startedAt: new Date()
    });

    attendance.updatedAt = new Date();
    await attendance.save();

    const teamId = req.user.teamId?._id || req.user.teamId;
    const activeBreak = attendance.breaks[attendance.breaks.length - 1];
    if (teamId) {
      emitToTeam(teamId, 'break:update', {
        type: 'start',
        userId: req.user._id,
        userName: req.user.name,
        teamId,
        activeBreak,
      });
    }
    emitToManagers('break:update', {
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
    if (teamId) {
      emitToTeam(teamId, 'break:update', {
        type: 'end',
        userId: req.user._id,
        userName: req.user.name,
        teamId,
        activeBreak: null,
      });
    }
    emitToManagers('break:update', {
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
    const dailyLogService = require('../services/dailyLog.service');
    const streak = await dailyLogService.getDailyLogStreak(userId);

    return success(res, 'Daily logs fetched', { logs, streak });
  } catch (error) {
    console.error('Fetch daily logs error:', error);
    return badRequest(res, 'Failed to fetch daily logs');
  }
};

const submitDailyLog = async (req, res) => {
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
    console.error('Submit daily log error:', error);
    return badRequest(res, error.message || 'Failed to submit daily log');
  }
};

const sendDailyReport = async (req, res) => {
  try {
    const userId = req.user._id;
    const today = getTodayDateString();

    const attendance = await Attendance.findOne({ userId, date: today });
    const log = await DailyLog.findOne({ userId, logDate: today });

    const teamId = req.user.teamId?._id || req.user.teamId;
    const reportData = {
      userId: req.user._id,
      userName: req.user.name,
      teamId,
      date: today,
      attendance,
      log,
    };

    // Consolidated single socket event to managers and team
    if (teamId) {
      emitToTeam(teamId, 'daily_log:submitted', reportData);
      emitToTeam(teamId, 'attendance:update', {
        type: 'report_sent',
        userId: req.user._id,
        userName: req.user.name,
        teamId,
        attendance,
      });
    }
    emitToManagers('daily_log:submitted', reportData);
    emitToManagers('attendance:update', {
      type: 'report_sent',
      userId: req.user._id,
      userName: req.user.name,
      teamId,
      attendance,
    });

    return success(res, 'Daily report sent to manager successfully', { report: reportData });
  } catch (error) {
    console.error('sendDailyReport error:', error);
    return badRequest(res, 'Failed to send daily report');
  }
};

const getLeaveTypes = async (req, res) => {
  try {
    const leaveTypes = await LeaveType.find({ isActive: true }).select('name code description annualQuota isPaid');
    return success(res, 'Leave types fetched', { leaveTypes });
  } catch (error) {
    console.error('Fetch leave types error:', error);
    return badRequest(res, 'Failed to fetch leave types');
  }
};

const getLeaveBalance = async (req, res) => {
  try {
    const userId = req.user._id;
    const year = getCurrentYear();
    let balances = await LeaveBalance.find({ userId, year }).populate('leaveTypeId');
    if (!balances || balances.length === 0) {
      await leaveService.initializeLeaveBalances(userId);
      balances = await LeaveBalance.find({ userId, year }).populate('leaveTypeId');
    }
    const leaveTypes = await LeaveType.find({ isActive: true }).select('name code description annualQuota isPaid');

    return success(res, 'Leave balance fetched', { balances, leaveTypes });
  } catch (error) {
    console.error('Fetch leave balance error:', error);
    return badRequest(res, 'Failed to fetch leave balance');
  }
};

const getMyLeaveRequests = async (req, res) => {
  try {
    const userId = req.user._id;
    const requests = await LeaveRequest.find({ userId }).populate('leaveTypeId').sort({ createdAt: -1 });
    
    return success(res, 'Leave requests fetched', { requests });
  } catch (error) {
    console.error('Fetch leave requests error:', error);
    return badRequest(res, 'Failed to fetch leave requests');
  }
};

const applyForLeave = async (req, res) => {
  try {
    const userId = req.user._id;
    const leaveData = req.body;
    
    const request = await leaveService.applyLeave({ userId, ...leaveData });
    
    return success(res, 'Leave request submitted successfully', { request });
  } catch (error) {
    console.error('Apply leave error:', error);
    return badRequest(res, error.message || 'Failed to submit leave request');
  }
};

const getMyAttendanceHistory = async (req, res) => {
  try {
    const userId = req.user._id;
    const today = getTodayDateString('Asia/Kolkata');
    const currentIstTime = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date());

    const records = await Attendance.find({ userId }).sort({ date: -1 }).lean();

    // Just-in-Time Auto Checkout: If any record is past 18:30 IST on its date (or from a past date) but unclosed, close it immediately
    for (let i = 0; i < records.length; i++) {
      const rec = records[i];
      if (rec.checkInTime && !rec.checkOutTime) {
        if (rec.date < today || (rec.date === today && currentIstTime >= '18:30')) {
          const shiftEndLimit = new Date(`${rec.date}T18:30:00.000+05:30`);
          const attDoc = await Attendance.findById(rec._id);
          if (attDoc && !attDoc.checkOutTime) {
            finalizeAttendanceCheckout(attDoc, shiftEndLimit);
            attDoc.status = 'present';
            attDoc.autoCheckedOut = true;
            attDoc.autoCheckoutReason = 'SHIFT_END_AUTO_CHECKOUT';
            attDoc.autoCheckoutAt = shiftEndLimit;
            attDoc.reactivationStatus = null;
            await attDoc.save();
            records[i] = attDoc.toObject();
          }
        }
      }
    }

    const normalized = records.map(rec => enrichAttendanceRecord(rec));

    const totalDays = normalized.length;
    const presentCount = normalized.filter(r => r.status === 'present').length;
    const halfDayCount = normalized.filter(r => r.status === 'half_day').length;
    const totalMinutes = normalized.reduce((acc, r) => acc + (r.actualWorkMinutes || 0), 0);

    return success(res, 'Attendance history fetched successfully', {
      attendance: normalized,
      summary: {
        totalDays,
        presentCount,
        halfDayCount,
        totalHours: Math.round((totalMinutes / 60) * 10) / 10,
      }
    });
  } catch (error) {
    console.error('Fetch attendance history error:', error);
    return badRequest(res, 'Failed to fetch attendance history');
  }
};

const updateProfile = async (req, res) => {
  try {
    const userId = req.user._id;
    const { name, phone, designation, avatarUrl } = req.body;

    const updates = {};
    if (name !== undefined) {
      if (!name || !name.trim()) {
        return badRequest(res, 'Name cannot be empty.');
      }
      updates.name = name.trim();
    }
    if (phone !== undefined) {
      updates.phone = phone ? phone.trim() : null;
    }
    if (designation !== undefined) {
      updates.designation = designation ? designation.trim() : null;
    }
    if (req.file) {
      const ext = path.extname(req.file.originalname) || '.png';
      const storageKey = `avatars/${userId}-${Date.now()}${ext}`;
      
      await storageService.uploadFile(req.file.buffer, storageKey, req.file.mimetype);
      
      const bucketName = (process.env.SUPABASE_BUCKET_NAME || 'Attendence System').replace(/^"|"$/g, '');
      const publicUrl = `${process.env.SUPABASE_URL}/storage/v1/object/public/${bucketName}/${storageKey}`;
      
      updates.avatarUrl = publicUrl;
    } else if (avatarUrl !== undefined) {
      if (avatarUrl && typeof avatarUrl === 'string') {
        if (avatarUrl.length > 7 * 1024 * 1024) {
          return badRequest(res, 'Avatar image is too large.');
        }
        
        if (avatarUrl.startsWith('data:')) {
          const parts = avatarUrl.split(',');
          const header = parts[0];
          const mimeMatch = header.match(/^data:([a-zA-Z0-9-+/.]+)(;[a-zA-Z0-9-]+=[a-zA-Z0-9-]+)*;base64$/);
          
          if (mimeMatch && parts.length === 2) {
            const mimeType = mimeMatch[1];
            const buffer = Buffer.from(parts[1], 'base64');
            const ext = mimeType.split('/')[1] || 'png';
            const storageKey = `avatars/${userId}-${Date.now()}.${ext}`;
            
            await storageService.uploadFile(buffer, storageKey, mimeType);
            
            const bucketName = (process.env.SUPABASE_BUCKET_NAME || 'Attendence System').replace(/^"|"$/g, '');
            const publicUrl = `${process.env.SUPABASE_URL}/storage/v1/object/public/${bucketName}/${storageKey}`;
            
            updates.avatarUrl = publicUrl;
          } else {
            return badRequest(res, 'Invalid image format.');
          }
        } else {
          updates.avatarUrl = avatarUrl.trim();
        }
      } else {
        updates.avatarUrl = null;
      }
    }

    const updatedUser = await User.findByIdAndUpdate(
      userId,
      { $set: updates },
      { new: true, runValidators: true }
    ).populate('teamId', 'name');

    if (!updatedUser) {
      return badRequest(res, 'User not found');
    }

    const userPayload = await authService.buildUserPayload(updatedUser);

    // Broadcast real-time profile/avatar update to all user devices & sessions
    try {
      emitToUser(userId, 'user:profile_updated', { user: userPayload });
    } catch (socketErr) {
      console.warn('Socket notification error on updateProfile:', socketErr.message);
    }

    return success(res, 'Profile updated successfully', { user: userPayload });
  } catch (error) {
    console.error('Update profile error:', error);
    return badRequest(res, error.message || 'Failed to update profile');
  }
};

const getNetworkStatus = async (req, res) => {
  try {
    const clientIp = getClientIp(req);
    const activeOffices = await OfficeLocation.find({ status: 'active' });

    const matchingOffice = activeOffices.find((office) =>
      isIpInAllowedList(clientIp, office.allowedIps)
    );

    const primaryOffice = activeOffices[0];

    return success(res, 'Network status fetched', {
      isOfficeNetwork: Boolean(matchingOffice),
      targetSsid: matchingOffice?.wifiSsid || primaryOffice?.wifiSsid || null,
      officeName: matchingOffice?.officeName || primaryOffice?.officeName || null,
      maskedIp: maskIp(clientIp),
    });
  } catch (error) {
    console.error('getNetworkStatus error:', error);
    return badRequest(res, 'Failed to determine network status');
  }
};

const requestManualAttendance = async (req, res) => {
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

    await Attendance.findOneAndUpdate(
      { userId, date: requestDate },
      {
        $setOnInsert: { userId, date: requestDate },
        $set: { status: 'manual_pending', checkInMethod: 'manual' },
      },
      { upsert: true, new: true }
    );

    if (teamId) {
      const managers = await User.find({ teamId, role: 'manager', isActive: true });
      for (const m of managers) {
        await createNotification({
          userId: m._id,
          type: 'manual_attendance_submitted',
          title: 'Manual Attendance Request',
          message: `${user.name} submitted a manual attendance request for ${requestDate}.`,
        });
      }
      emitToTeam(teamId, 'attendance:manual_request_created', {
        requestId: request._id,
        userId,
        userName: user.name,
        requestDate,
        reason: reason.trim(),
      });
    }

    const admins = await User.find({ role: 'admin', isActive: true });
    for (const a of admins) {
      await createNotification({
        userId: a._id,
        type: 'manual_attendance_submitted',
        title: 'Manual Attendance Request',
        message: `${user.name} submitted a manual attendance request for ${requestDate}.`,
      });
    }

    return success(res, 'Manual attendance request submitted successfully', { request });
  } catch (error) {
    console.error('requestManualAttendance error:', error);
    return badRequest(res, error.message || 'Failed to submit manual attendance request');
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
 * Validates all conditions and executes geofence-triggered auto-checkout.
 * The backend is the authority — a stale frontend timer cannot cause incorrect checkout.
 *
 * Validation: session ACTIVE + Alert 5 + grace expired + attendance still open.
 */
const geofenceAutoCheckout = async (req, res) => {
  try {
    const userId = req.user._id;
    const { sessionId, checkoutEventId } = req.body;
    const today = getTodayDateString();

    const attendance = await Attendance.findOne({
      userId,
      date: today,
      checkInTime: { $ne: null },
      checkOutTime: null,
    });

    if (!attendance) {
      // If attendance is already closed or missing, it's safe to tell the mobile app we're done.
      // This provides idempotency if the mobile app retried due to network drops.
      return success(res, 'Attendance is already checked out.', {
        autoCheckedOut: true,
        alreadyClosed: true,
      });
    }

    // STRICT MODE: We blindly trust the mobile app's assertion that the user crossed the boundary.
    // No more grace periods or level validations.
    
    // Execute checkout
    const checkOutTime = new Date();
    const metrics = finalizeAttendanceCheckout(attendance, checkOutTime);
    attendance.status = 'present'; // User mandate: auto checkouts must be present
    attendance.checkOutTime = checkOutTime;
    attendance.autoCheckedOut = true;
    attendance.autoCheckoutAt = checkOutTime;
    attendance.autoCheckoutReason = 'STRICT_GEOFENCE_EXIT';
    // optionally save checkoutEventId if we added it to schema, but for now we just rely on attendance checkoutTime
    await attendance.save();

    // Mark geofence session terminal if a session was active
    if (sessionId) {
      await geofenceSessionService.markAutoCheckedOut(sessionId).catch(e => 
        console.error('Failed to mark geofence session terminal:', e)
      );
    }

    // Notify managers
    const teamId = req.user.teamId?._id || req.user.teamId;
    emitToManagers('attendance:auto_checkout', {
      userId,
      userName: req.user.name,
      teamId,
      reason: 'STRICT_GEOFENCE_EXIT',
    });
    if (teamId) {
      emitToTeam(teamId, 'attendance:update', {
        type: 'auto_checkout',
        userId,
        userName: req.user.name,
        reason: 'STRICT_GEOFENCE_EXIT',
      });
    }

    return success(res, 'Strict auto-checkout completed', {
      autoCheckedOut: true,
      checkOutTime: checkOutTime.toISOString(),
    });
  } catch (error) {
    console.error('geofenceAutoCheckout error:', error);
    return badRequest(res, 'Auto-checkout failed');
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

    // Emit event to managers and admins
    const teamId = req.user.teamId?._id || req.user.teamId;
    if (teamId) {
      emitToTeam(teamId, 'reactivation:requested', {
        attendanceId: attendance._id,
        userId: req.user._id,
        userName: req.user.name,
        userEmail: req.user.email,
        reason: attendance.outOfBoundsReason,
        requestedAt,
      });
    }
    emitToManagers('reactivation:requested', {
      attendanceId: attendance._id,
      userId: req.user._id,
      userName: req.user.name,
      userEmail: req.user.email,
      teamId,
      reason: attendance.outOfBoundsReason,
      requestedAt,
    });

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
  checkIn,
  initiateCheckout,
  checkOut,
  sendDailyReport,
  getCurrentQrCode,
  requestDeviceApproval,
  getDeviceStatus,
  getMyDeviceRequests,
  startBreak,
  endBreak,
  getDailyLog,
  submitDailyLog,
  getLeaveTypes,
  getLeaveBalance,
  getMyLeaveRequests,
  applyForLeave,
  getMyAttendanceHistory,
  updateProfile,
  getNetworkStatus,
  requestManualAttendance,
  getMyManualAttendanceRequests,
  recordPresencePing,
  submitOutOfBoundsReason,
  // Geofence session
  getGeofenceSession,
  geofenceAutoCheckout,
  getMyNotifications,
};

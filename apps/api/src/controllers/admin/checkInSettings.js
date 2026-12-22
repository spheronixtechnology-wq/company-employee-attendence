const { success, badRequest } = require('../../utils/response');
const { emitToAll } = require('../../socket');
const AttendanceMethodSetting = require('../../models/AttendanceMethodSetting');
const Attendance = require('../../models/Attendance');
const { writeAuditLog } = require('../../services/audit.service');
const { getClientIp } = require('../../utils/ipUtils');
const { getTodayDateString } = require('../../utils/dateUtils');
const { METHODS } = require('../../services/checkInPolicy.service');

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

module.exports = {
  getActiveAttendanceMethod,
  switchAttendanceMethod,
  toggleHeartbeatMonitoring,
};

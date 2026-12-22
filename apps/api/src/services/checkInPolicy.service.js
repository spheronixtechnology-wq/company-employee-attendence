const AttendanceMethodSetting = require('../models/AttendanceMethodSetting');

const METHODS = ['qr_code', 'wifi_ip', 'device_fingerprint', 'biometric'];
const DEFAULT_FALLBACKS = ['biometric', 'wifi_ip', 'qr_code'];
const MAX_ATTEMPTS = 10;

/**
 * The company's check-in policy: one main method, plus the backup methods management allows when
 * the main one fails. The server decides; what the phone asks for is only ever a request.
 */
const getPolicy = async () => {
  const setting = await AttendanceMethodSetting.getActiveSetting();
  const main = setting.activeMethod || 'qr_code';
  const saved = Array.isArray(setting.allowedMethods) && setting.allowedMethods.length ? setting.allowedMethods : DEFAULT_FALLBACKS;
  const allowed = [...new Set([main, ...saved])].filter((m) => METHODS.includes(m));
  return { main, allowed, heartbeatMonitoringEnabled: setting.heartbeatMonitoringEnabled === true };
};

/** Which method applies to this request. `allowed` is false when management has not enabled it. */
const chooseMethod = (policy, requested) => {
  const method = requested === undefined || requested === null || requested === '' ? policy.main : requested;
  return { method, allowed: policy.allowed.includes(method), isFallback: method !== policy.main };
};

/**
 * Failed tries reported by the phone, kept for the record only. They can never claim a success,
 * choose their own time or grow without limit.
 */
const reportedAttempts = (attempts, policy) =>
  (Array.isArray(attempts) ? attempts : [])
    .filter((a) => a && policy.allowed.includes(a.method))
    .slice(0, MAX_ATTEMPTS)
    .map((a) => ({
      method: a.method,
      status: 'failed',
      reason: typeof a.reason === 'string' ? a.reason.slice(0, 200) : null,
      timestamp: new Date(),
    }));

module.exports = { METHODS, getPolicy, chooseMethod, reportedAttempts };

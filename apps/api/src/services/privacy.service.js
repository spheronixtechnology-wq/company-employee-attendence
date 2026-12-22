const { AnnouncementRead } = require('../models/Announcement');
const Attendance = require('../models/Attendance');
const DailyLog = require('../models/DailyLog');
const DeviceRequest = require('../models/DeviceRequest');
const GeofenceAlertEvent = require('../models/GeofenceAlertEvent');
const LeaveBalance = require('../models/LeaveBalance');
const LeaveRequest = require('../models/LeaveRequest');
const ManualAttendanceRequest = require('../models/ManualAttendanceRequest');
const { Onboarding } = require('../models/Onboarding');
const OpsDailyPlan = require('../models/OpsDailyPlan');
const OpsScore = require('../models/OpsScore');
const OpsTask = require('../models/OpsTask');
const Overtime = require('../models/Overtime');
const PrivacyAcknowledgement = require('../models/PrivacyAcknowledgement');
const PrivacyRequest = require('../models/PrivacyRequest');
const PrivacySetting = require('../models/PrivacySetting');
const RegisteredDevice = require('../models/RegisteredDevice');
const RemoteWorkRequest = require('../models/RemoteWorkRequest');
const User = require('../models/User');
const { NOTICE_VERSION, buildNotice } = require('../config/privacyNotice');
const { writeAuditLog } = require('./audit.service');
const { getBusinessDateString } = require('../utils/dateUtils');

const getSettings = async () => {
  const saved = await PrivacySetting.findById('company').lean();
  return { contact: saved?.contact || '', locationRetentionDays: saved?.locationRetentionDays || null };
};

/** The notice, and whether this person has read the current version. */
const noticeFor = async (userId) => {
  const [settings, read] = await Promise.all([getSettings(), PrivacyAcknowledgement.findOne({ userId, version: NOTICE_VERSION }).lean()]);
  return { notice: buildNotice({ company: process.env.COMPANY_NAME || 'Spheronix Technology', ...settings }), readAt: read?.readAt || null };
};

/** Records that the person read the notice. Safe to send twice; the first time counts. */
const acknowledge = async (userId) => {
  try {
    await PrivacyAcknowledgement.updateOne({ userId, version: NOTICE_VERSION }, { $setOnInsert: { readAt: new Date() } }, { upsert: true });
  } catch (err) {
    if (err.code !== 11000) throw err; // two taps at the same moment: the other one saved it
  }
};

// ── My data ──────────────────────────────────────────────────────────────────

/**
 * Everything the app holds about one person, as they may see it. Left out: passwords and
 * sign-in secrets, the ID that ties the account to a phone, and internal ids.
 */
const exportFor = async (userId) => {
  const mine = { userId };
  const clean = '-_id -__v -userId';
  const [profile, attendance, leave, balances, overtime, logs, manual, devices, deviceRequests, alerts, requests, notices, plans, scores, onboarding, remoteWork, announcements] = await Promise.all([
    User.findById(userId)
      .select('name firstName middleName lastName dob gender email companyEmail phone currentAddress emergencyContactName emergencyContactNumber emergencyContactRelation employeeId role designation department jobType workLocation country officeBranch joinedDate isActive createdAt teamId reportingManager -_id')
      .populate('teamId', 'name -_id')
      .populate('reportingManager', 'name -_id')
      .lean(),
    Attendance.find(mine).select(clean).sort({ date: 1 }).lean(),
    LeaveRequest.find(mine).select(clean).populate('leaveTypeId', 'name -_id').sort({ startDate: 1 }).lean(),
    LeaveBalance.find(mine).select(clean).populate('leaveTypeId', 'name -_id').lean(),
    Overtime.find(mine).select(clean).sort({ date: 1 }).lean(),
    DailyLog.find(mine).select(`${clean} -document.storageKey`).sort({ logDate: 1 }).lean(),
    ManualAttendanceRequest.find(mine).select(clean).lean(),
    RegisteredDevice.find(mine).select(`${clean} -deviceFingerprint`).lean(),
    DeviceRequest.find(mine).select(`${clean} -deviceFingerprint`).lean(),
    GeofenceAlertEvent.find({ employeeId: userId }).select('alertLevel distance accuracy sentAt -_id').lean(),
    PrivacyRequest.find(mine).select(clean).lean(),
    PrivacyAcknowledgement.find(mine).select('version readAt -_id').lean(),
    OpsDailyPlan.find(mine).select('-__v -userId').sort({ day: 1 }).lean(),
    OpsScore.find(mine).select(clean).lean(),
    Onboarding.findOne(mine).select('done finishedAt -_id').lean(),
    RemoteWorkRequest.find(mine).select(clean).sort({ startDate: 1 }).lean(),
    AnnouncementRead.find(mine).select('announcementId readAt confirmedAt -_id').populate('announcementId', 'title -_id').lean(),
  ]);
  const tasks = await OpsTask.find({ planId: { $in: plans.map((p) => p._id) } }).select('-_id -__v -userId').lean();
  return {
    madeOn: new Date().toISOString(),
    profile,
    attendance,
    leaveRequests: leave,
    leaveBalances: balances,
    workElsewhereRequests: remoteWork,
    overtime,
    dailyLogs: logs,
    manualAttendanceRequests: manual,
    devices,
    deviceRequests,
    awayFromOfficeAlerts: alerts,
    dailyPlans: plans.map(({ _id, ...plan }) => ({ ...plan, tasks: tasks.filter((t) => String(t.planId) === String(_id)).map(({ planId: _plan, ...task }) => task) })),
    scores,
    onboarding: onboarding && { stepsDone: Object.values(onboarding.done || {}).map((d) => d.at), finishedAt: onboarding.finishedAt },
    announcementsRead: announcements.map((a) => ({ title: a.announcementId?.title || null, readAt: a.readAt, confirmedAt: a.confirmedAt })),
    privacyRequests: requests,
    privacyNoticesRead: notices,
  };
};

// ── Retention ────────────────────────────────────────────────────────────────

const daysAgo = (days) => {
  const d = new Date(`${getBusinessDateString()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
};

const oldLocations = (days) => ({
  date: { $lt: daysAgo(days) },
  $or: [
    { 'checkInLocation.lat': { $exists: true } },
    { 'checkOutLocation.lat': { $exists: true } },
    { checkInIp: { $type: 'string' } },
    { checkOutIp: { $type: 'string' } },
  ],
});

/** How many records a retention period would change. Changes nothing. */
const previewRetention = async (days) => ({ before: daysAgo(days), records: await Attendance.countDocuments(oldLocations(days)) });

/**
 * Removes positions and internet addresses from old attendance records. Times, hours and status stay.
 * Writes straight to the collection so `updatedAt` stays the same: payroll and HRMS sync by that
 * date, and would otherwise fetch years of records again.
 */
const applyRetention = async () => {
  const { locationRetentionDays: days } = await getSettings();
  if (!days) return { records: 0 };
  const result = await Attendance.collection.updateMany(oldLocations(days), {
    $unset: { checkInLocation: '', checkOutLocation: '' },
    $set: { checkInIp: null, checkOutIp: null },
  });
  if (result.modifiedCount) {
    await writeAuditLog({
      action: 'LOCATION_DATA_EXPIRED',
      performedBy: { _id: null, role: 'system', name: 'System' },
      targetCollection: 'attendance',
      metadata: { records: result.modifiedCount, before: daysAgo(days), days },
    });
  }
  return { records: result.modifiedCount };
};

const saveSettings = async ({ contact, locationRetentionDays, by, ip }) => {
  const before = await getSettings();
  const after = { contact, locationRetentionDays };
  await PrivacySetting.updateOne({ _id: 'company' }, { $set: after }, { upsert: true, runValidators: true });
  await writeAuditLog({ action: 'PRIVACY_SETTINGS_UPDATED', performedBy: by, targetCollection: 'privacy_settings', metadata: { before, after }, ipAddress: ip });
  return after;
};

module.exports = { getSettings, saveSettings, noticeFor, acknowledge, exportFor, previewRetention, applyRetention };

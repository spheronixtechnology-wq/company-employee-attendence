const Attendance = require('../models/Attendance');
const LeaveRequest = require('../models/LeaveRequest');
const LeaveBalance = require('../models/LeaveBalance');
const LeaveType = require('../models/LeaveType');
const User = require('../models/User');
const { writeAuditLog } = require('./audit.service');
const { createNotification } = require('./notification.service');
const { leaveFractionFor } = require('./attendanceAbsence.service');
const { getCurrentYear, getTodayDateString } = require('../utils/dateUtils');
const { AppError } = require('../utils/appError');
const settings = require('./opsSettings.service');

const { emitToUser } = require('../socket');
const { tellManagersOf, notifyManagersOf } = require('./liveNotices.service');

/**
 * Keeps already-written attendance rows in step with a leave decision (dates up to today only).
 * - approved: unpunched `absent` rows in range become `leave`
 * - reversed: `leave` rows written for THIS leave go back to `absent`, so an overlapping
 *   leave's rows are never touched
 */
const syncAttendanceForLeave = async (leave, approved) => {
  const today = getTodayDateString('Asia/Kolkata');
  const userId = leave.userId?._id || leave.userId;
  const date = { $gte: leave.startDate, $lte: leave.endDate < today ? leave.endDate : today };

  if (approved) {
    const leaveType = await LeaveType.findById(leave.leaveTypeId).select('name').lean();
    return Attendance.updateMany(
      { userId, date, status: 'absent', checkInTime: null },
      {
        $set: {
          status: 'leave',
          leaveRequestId: leave._id,
          leaveTypeName: leaveType?.name || null,
          leaveFraction: leaveFractionFor(leave),
        },
      }
    );
  }

  return Attendance.updateMany(
    { userId, date, status: 'leave', checkInTime: null, leaveRequestId: leave._id },
    { $set: { status: 'absent', leaveRequestId: null, leaveTypeName: null, leaveFraction: null } }
  );
};

/** Tells the person how it was decided, and their managers and admins that it was. */
const announceDecision = async (leaveId, person, status, note) => {
  emitToUser(person._id, 'leave:request_resolved', { leaveId, status, decision: status, decisionNote: note || null });
  await tellManagersOf(person, 'leave:request_resolved', { leaveId, status, userId: person._id });
};

/** A leave counts in the year it starts: its days come off that year's balance. */
const yearOf = (leave) => Number(String(leave.startDate).slice(0, 4));

/** Adds (or with a negative number gives back) the days of this leave on its year's balance. */
const changeUsed = (leave, days) =>
  LeaveBalance.updateOne({ userId: leave.userId?._id || leave.userId, leaveTypeId: leave.leaveTypeId?._id || leave.leaveTypeId, year: yearOf(leave) }, { $inc: { used: days } });

/** The year's quota for this person: their team's number if it has one, otherwise the leave type's. */
const quotaFor = (user, type) => {
  const teamQuotas = user?.teamId?.leaveQuotas || {};
  return teamQuotas[type.code] != null ? teamQuotas[type.code] : type.annualQuota;
};

/**
 * Days allowed and used in the year of this leave. A later year has no balance row yet, so it is
 * worked out: that year's quota (earned up to the leave's month, for monthly accrual) minus leave
 * already approved for it. Days carried over are only known once this year ends.
 */
const balanceForYear = async ({ user, type, year, startDate }) => {
  const userId = user._id;
  const current = getCurrentYear();
  let row = await LeaveBalance.findOne({ userId, leaveTypeId: type._id, year });
  if (!row && year === current) {
    await initializeLeaveBalances(userId);
    row = await LeaveBalance.findOne({ userId, leaveTypeId: type._id, year });
  }
  if (row) return { allocated: row.allocated, used: row.used };
  if (year < current) return null;
  const { earnedSoFar, approvedDaysIn } = require('./leaveRules.service');
  const quota = type.isCompOff ? 0 : quotaFor(user, type);
  return { allocated: earnedSoFar(type, quota, { year, today: startDate }), used: await approvedDaysIn(userId, type._id, year) };
};

const addDays = (date, n) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** The days this leave takes. A leave on days off only is refused: nothing needs to be asked for. */
const leaveDaysFor = async (user, startDate, endDate) => {
  const { leaveDays } = require('./leaveRules.service');
  const counted = await leaveDays(user, startDate, endDate);
  if (!counted.days) throw new AppError(400, startDate === endDate ? 'This day is already a day off, so no leave is needed.' : 'These days are already days off, so no leave is needed.');
  return counted;
};

/**
 * Employee applies for leave.
 */
const applyLeave = async (paramsOrUserId, maybeLeaveData) => {
  const params = typeof paramsOrUserId === 'object' && paramsOrUserId !== null && !paramsOrUserId._bsontype
    ? paramsOrUserId
    : { userId: paramsOrUserId, ...(maybeLeaveData || {}) };
  const { userId, leaveTypeId, startDate, endDate, reason } = params;

  // Validate leave type exists
  const leaveType = await LeaveType.findById(leaveTypeId);
  if (!leaveType || !leaveType.isActive) {
    throw { statusCode: 404, message: 'Leave type not found or inactive.' };
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(startDate)) || !/^\d{4}-\d{2}-\d{2}$/.test(String(endDate)) || endDate < startDate) {
    throw new AppError(400, 'The leave needs a start and end date, and cannot end before it starts.');
  }
  const user = await User.findById(userId).populate('teamId');
  const maxPast = await settings.get('attendance.leaveMaxPastDays');
  if (startDate < addDays(getTodayDateString('Asia/Kolkata'), -maxPast)) {
    throw new AppError(400, `Leave can be asked for up to ${maxPast} day(s) back. For older days, please ask HR.`);
  }
  const { days: totalDays } = await leaveDaysFor(user, startDate, endDate);

  // Check the balance of the year the leave starts in
  const year = Number(startDate.slice(0, 4));
  const balance = await balanceForYear({ user, type: leaveType, year, startDate });
  if (!balance) {
    throw new AppError(400, `There is no leave balance for ${year}. Contact admin.`);
  }

  // Unpaid leave has no limit; everything else (including comp-off) needs enough balance.
  const unlimited = leaveType.code === 'UL' || leaveType.isPaid === false;
  if (!unlimited && balance.used + totalDays > balance.allocated) {
    const available = Math.max(0, balance.allocated - balance.used);
    throw new AppError(400, year === getCurrentYear()
      ? `Insufficient leave balance. Available: ${available} day(s).`
      : `Insufficient leave balance for ${year}. Available: ${available} day(s), not counting days carried over from ${year - 1}.`);
  }

  // Check for overlapping leave requests
  const overlap = await LeaveRequest.findOne({
    userId,
    status: { $in: ['pending', 'approved'] },
    $or: [
      { startDate: { $lte: endDate }, endDate: { $gte: startDate } },
    ],
  });

  if (overlap) {
    throw { statusCode: 400, message: 'You already have a pending or approved leave overlapping these dates.' };
  }

  const request = await LeaveRequest.create({
    userId,
    teamId: user.teamId?._id,
    leaveTypeId,
    startDate,
    endDate,
    totalDays,
    reason,
    status: 'pending',
  });

  await notifyManagersOf(user, {
    type: 'leave_applied',
    title: 'New Leave Request',
    message: `${user.name} has applied for ${totalDays} day(s) of ${leaveType.name} leave.`,
    relatedId: request._id,
  }, { adminsToo: false });
  await tellManagersOf(user, 'leave:request_created', { leaveId: request._id, userId, userName: user.name, startDate, endDate });

  return request;
};

/** The person takes back a request that nobody has decided yet. No days were taken, so none go back. */
const cancelLeave = async ({ leaveId, user }) => {
  const leave = await LeaveRequest.findOneAndUpdate({ _id: leaveId, userId: user._id, status: 'pending' }, { $set: { status: 'cancelled', decidedAt: new Date() } }, { new: true });
  if (!leave) {
    if (!(await LeaveRequest.exists({ _id: leaveId, userId: user._id }))) throw new AppError(404, 'Leave request not found.');
    throw new AppError(409, 'This request was already decided. Ask your manager or HR to change it.');
  }
  await writeAuditLog({ action: 'LEAVE_CANCELLED', performedBy: user, targetCollection: 'leave_requests', targetId: leave._id, targetUserId: user._id, metadata: { startDate: leave.startDate, endDate: leave.endDate, totalDays: leave.totalDays } });
  await notifyManagersOf(user, {
    type: 'leave_cancelled',
    title: 'Leave Request Cancelled',
    message: `${user.name} took back the leave request for ${leave.startDate === leave.endDate ? leave.startDate : `${leave.startDate} to ${leave.endDate}`}.`,
    relatedId: leave._id,
  }, { adminsToo: false });
  await tellManagersOf(user, 'leave:request_cancelled', { leaveId: leave._id, userId: user._id });
  return leave;
};

/**
 * Manager or Admin makes a decision on a leave request.
 * Manager can only act on own team's pending requests (not their own).
 */
const makeLeaveDecision = async ({ leaveId, decidedBy, decision, decisionNote }) => {
  const leave = await LeaveRequest.findById(leaveId).populate('userId', 'name teamId');

  if (!leave) throw { statusCode: 404, message: 'Leave request not found.' };
  if (leave.status !== 'pending') {
    throw { statusCode: 400, message: `Leave request is already ${leave.status}.` };
  }

  // Manager cannot approve own leave
  if (decidedBy.role === 'manager' && String(leave.userId?._id || leave.userId) === String(decidedBy._id)) {
    throw { statusCode: 403, message: 'You cannot approve your own leave request.' };
  }

  // Decided in one atomic step, so two clicks at the same moment can't take the days off twice.
  const decided = { status: decision, decidedBy: decidedBy._id, decidedAt: new Date(), decisionNote: decisionNote || null };
  const claimed = await LeaveRequest.findOneAndUpdate({ _id: leaveId, status: 'pending' }, { $set: decided });
  if (!claimed) throw { statusCode: 400, message: 'Leave request has already been decided.' };
  leave.set(decided);

  // If approved, deduct from the balance of its year. When that row doesn't exist yet, it counts
  // this leave when it is made (leaveRules.service.js: openingBalance).
  if (decision === 'approved') {
    await changeUsed(leave, leave.totalDays);
    await syncAttendanceForLeave(leave, true);
  }

  // Notify employee
  await createNotification({
    userId: leave.userId,
    type: decision === 'approved' ? 'leave_approved' : 'leave_rejected',
    title: `Leave ${decision === 'approved' ? 'Approved' : 'Rejected'}`,
    message: `Your leave request (${leave.startDate} to ${leave.endDate}) has been ${decision}.${decisionNote ? ' Note: ' + decisionNote : ''}`,
    relatedId: leave._id,
  });

  await writeAuditLog({
    action: decision === 'approved' ? 'LEAVE_APPROVED' : 'LEAVE_REJECTED',
    performedBy: decidedBy,
    targetCollection: 'leave_requests',
    targetId: leave._id,
    targetUserId: leave.userId,
    metadata: { decision, totalDays: leave.totalDays },
  });
  await announceDecision(leave._id, leave.userId, decision, decisionNote);

  return leave;
};

/**
 * Admin overrides a manager's leave decision.
 */
const overrideLeaveDecision = async ({ leaveId, adminUser, newDecision, overrideReason }) => {
  if (!['approved', 'rejected'].includes(newDecision)) throw new AppError(400, 'The new decision must be approved or rejected.');
  const found = await LeaveRequest.findById(leaveId);
  if (!found) throw new AppError(404, 'Leave request not found.');
  const previousStatus = found.status;
  if (previousStatus === 'cancelled') throw new AppError(400, 'The person took this request back, so there is nothing to decide.');
  if (previousStatus === newDecision) throw new AppError(400, `Leave request is already ${newDecision}.`);

  // Changed in one step that only works while the status is still the one read above, so two
  // clicks at the same moment can't give the days back (or take them) twice.
  const overridden = { status: newDecision, overriddenBy: adminUser._id, overrideReason, overriddenAt: new Date() };
  const leave = await LeaveRequest.findOneAndUpdate({ _id: leaveId, status: previousStatus }, { $set: overridden }, { new: true });
  if (!leave) throw new AppError(409, 'This leave request was changed meanwhile. Please reload it.');

  if (previousStatus === 'approved') await changeUsed(leave, -leave.totalDays);
  if (newDecision === 'approved') await changeUsed(leave, leave.totalDays);

  if (previousStatus !== 'approved' && newDecision === 'approved') {
    await syncAttendanceForLeave(leave, true);
  } else if (previousStatus === 'approved' && newDecision !== 'approved') {
    await syncAttendanceForLeave(leave, false);
  }

  await createNotification({
    userId: leave.userId,
    type: 'leave_overridden',
    title: 'Leave Decision Updated by Admin',
    message: `Your leave request has been overridden to "${newDecision}" by Admin. Reason: ${overrideReason}`,
    relatedId: leave._id,
  });

  await writeAuditLog({
    action: 'LEAVE_DECISION_OVERRIDDEN',
    performedBy: adminUser,
    targetCollection: 'leave_requests',
    targetId: leave._id,
    targetUserId: leave.userId,
    reason: overrideReason,
    metadata: { previousStatus, newDecision },
  });
  await announceDecision(leave._id, await User.findById(leave.userId).select('teamId').lean(), newDecision, overrideReason);

  return leave;
};

/**
 * Initialize leave balances for a new user (all active leave types for current year).
 */
const initializeLeaveBalances = async (userId, currentYear = getCurrentYear()) => {
  const leaveTypes = await LeaveType.find({ isActive: true });
  
  // Fetch user to get their team's configured quotas
  const user = await User.findById(userId).populate('teamId');

  const { openingBalance } = require('./leaveRules.service');
  const existing = new Set(
    (await LeaveBalance.find({ userId, year: currentYear }).select('leaveTypeId').lean()).map((b) => String(b.leaveTypeId)),
  );

  const balanceOps = [];
  for (const lt of leaveTypes) {
    if (existing.has(String(lt._id))) continue; // never overwrite a balance that already exists
    const quota = quotaFor(user, lt);
    // Adds last year's carry-forward and applies monthly accrual / comp-off rules
    const opening = await openingBalance({ userId, type: lt, quota, year: currentYear });
    balanceOps.push({
      updateOne: {
        filter: { userId, leaveTypeId: lt._id, year: currentYear },
        update: { $setOnInsert: { userId, leaveTypeId: lt._id, year: currentYear, ...opening } },
        upsert: true,
      },
    });
  }

  if (balanceOps.length > 0) {
    await LeaveBalance.bulkWrite(balanceOps);
  }
};

module.exports = { applyLeave, cancelLeave, makeLeaveDecision, overrideLeaveDecision, initializeLeaveBalances, syncAttendanceForLeave };

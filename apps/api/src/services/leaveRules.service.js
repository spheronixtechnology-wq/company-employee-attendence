const LeaveBalance = require('../models/LeaveBalance');
const LeaveType = require('../models/LeaveType');
const CompOffGrant = require('../models/CompOffGrant');
const Attendance = require('../models/Attendance');
const LeaveRequest = require('../models/LeaveRequest');
const User = require('../models/User');
const { writeAuditLog } = require('./audit.service');
const { createNotification } = require('./notification.service');
const { isNonWorkingDay } = require('../config/holidays');
const calendar = require('./workCalendar.service');
const settings = require('./opsSettings.service');
const { AppError } = require('../utils/appError');

const { rulesForUser } = calendar;
const { getBusinessDateString } = require('../utils/dateUtils');

/**
 * Leave rules on top of the yearly quota:
 *  - monthly accrual: quota / 12 earned on the 1st of each month (rounded to ½ day)
 *  - carry-forward: unused days move into next year, up to carryForwardMax
 *  - comp-off: days earned by working on a holiday or weekly off, which expire
 *
 * Every balance keeps allocated = carriedForward + earned + extra, so the existing apply/approve
 * code (which only looks at allocated and used) keeps working unchanged.
 */
const roundHalf = (n) => Math.round(n * 2) / 2;

/** Days earned so far in `year` (the current month counts as earned). */
const earnedSoFar = (type, entitlement, { year, today = getBusinessDateString() }) => {
  if (type.isCompOff) return 0;
  if (type.accrual !== 'monthly') return entitlement;
  const [ty, tm] = today.split('-').map(Number);
  const months = ty > year ? 12 : ty < year ? 0 : tm;
  return roundHalf((entitlement / 12) * months);
};

/** Unused days of last year that may move into `year`. */
const carryFrom = async (userId, type, year) => {
  if (!type.carryForwardMax || type.isCompOff) return 0;
  const prev = await LeaveBalance.findOne({ userId, leaveTypeId: type._id, year: year - 1 }).lean();
  if (!prev) return 0;
  return Math.min(type.carryForwardMax, Math.max(0, (prev.allocated || 0) - (prev.used || 0)));
};

/**
 * Days of approved leave of this type that start in this year. A leave counts in the year it starts.
 * A balance row that does not exist yet starts with these as used: leave for January is often
 * approved in December, before the January row is made.
 */
const approvedDaysIn = async (userId, leaveTypeId, year) => {
  const leaves = await LeaveRequest.find({ userId, leaveTypeId, status: 'approved', startDate: { $gte: `${year}-01-01`, $lte: `${year}-12-31` } })
    .select('totalDays')
    .lean();
  return leaves.reduce((sum, l) => sum + (l.totalDays || 0), 0);
};

const MAX_LEAVE_DAYS = 366;

/**
 * How many days a leave takes from the balance. Weekends of the person's own shift and holidays
 * are free, unless the company counts them (setting attendance.leaveCountsDaysOff). Payroll skips
 * the same days, so both always agree by default.
 */
const leaveDays = async (user, startDate, endDate) => {
  const rules = (await calendar.rulesForUsers([user])).get(String(user._id));
  const all = [];
  for (let d = new Date(`${startDate}T00:00:00Z`); all.length <= MAX_LEAVE_DAYS && d.toISOString().slice(0, 10) <= endDate; d.setUTCDate(d.getUTCDate() + 1)) all.push(d.toISOString().slice(0, 10));
  if (all.length > MAX_LEAVE_DAYS) throw new AppError(400, 'One request can be for one year at most.');
  const daysOff = all.filter((d) => !calendar.isWorkingDayFor(d, rules));
  const countsDaysOff = await settings.get('attendance.leaveCountsDaysOff');
  const working = all.length - daysOff.length;
  return { days: working && countsDaysOff ? all.length : working, daysOff, countsDaysOff };
};

/** Starting values for a brand-new balance row (used by initializeLeaveBalances). */
const openingBalance = async ({ userId, type, quota, year }) => {
  const entitlement = type.isCompOff ? 0 : quota;
  const carriedForward = await carryFrom(userId, type, year);
  const earned = earnedSoFar(type, entitlement, { year });
  const used = await approvedDaysIn(userId, type._id, year);
  return { entitlement, carriedForward, extra: 0, allocated: carriedForward + earned, used };
};

/** Recomputes allocated for every balance of a monthly-accrual type (run on the 1st of each month). */
const recalcAccruals = async ({ year = Number(getBusinessDateString().slice(0, 4)) } = {}) => {
  const types = await LeaveType.find({ accrual: 'monthly', isCompOff: { $ne: true } }).lean();
  let updated = 0;
  for (const type of types) {
    const rows = await LeaveBalance.find({ leaveTypeId: type._id, year }).lean();
    for (const b of rows) {
      const entitlement = b.entitlement ?? b.allocated;
      const allocated = (b.carriedForward || 0) + earnedSoFar(type, entitlement, { year }) + (b.extra || 0);
      if (allocated !== b.allocated || b.entitlement == null) {
        await LeaveBalance.updateOne({ _id: b._id }, { $set: { allocated, entitlement } });
        updated += 1;
      }
    }
  }
  return { updated };
};

/**
 * Gives a comp-off for a day the person worked on a holiday or their weekly off.
 * @returns {Promise<{ ok: boolean, status?: number, message: string, grant?: object }>}
 */
const grantCompOff = async ({ userId, workedDate, days = 1, note = null, grantedBy, ip = null }) => {
  const type = await LeaveType.findOne({ isCompOff: true, isActive: true }).lean();
  if (!type) return { ok: false, status: 400, message: 'There is no active comp-off leave type. Turn one on under Leave rules first.' };
  if (![0.5, 1].includes(Number(days))) return { ok: false, status: 400, message: 'A comp-off is ½ or 1 day.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(workedDate || '')) return { ok: false, status: 400, message: 'Worked date must be YYYY-MM-DD.' };

  const user = await User.findById(userId).select('name').lean();
  if (!user) return { ok: false, status: 404, message: 'Person not found.' };
  const rules = await rulesForUser(userId);
  if (!isNonWorkingDay(workedDate, { workingDays: rules?.workingDays }).isNonWorkingDay) {
    return { ok: false, status: 400, message: `${workedDate} was a normal working day for ${user.name}, so it does not earn a comp-off.` };
  }
  const att = await Attendance.findOne({ userId, date: workedDate, checkInTime: { $ne: null } }).lean();
  if (!att) return { ok: false, status: 400, message: `${user.name} has no check-in on ${workedDate}.` };
  if (await CompOffGrant.exists({ userId, workedDate })) return { ok: false, status: 400, message: `A comp-off for ${workedDate} was already given.` };

  const year = Number(getBusinessDateString().slice(0, 4));
  let expiresOn = null;
  if (type.compOffValidDays > 0) {
    const d = new Date(`${workedDate}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + type.compOffValidDays);
    expiresOn = d.toISOString().slice(0, 10);
  }
  const grant = await CompOffGrant.create({ userId, leaveTypeId: type._id, workedDate, days: Number(days), year, expiresOn, note, grantedBy: grantedBy._id });
  const alreadyUsed = await approvedDaysIn(userId, type._id, year);
  await LeaveBalance.updateOne(
    { userId, leaveTypeId: type._id, year },
    { $inc: { extra: Number(days), allocated: Number(days) }, $setOnInsert: { entitlement: 0, carriedForward: 0, used: alreadyUsed } },
    { upsert: true },
  );
  await writeAuditLog({ action: 'COMP_OFF_GRANTED', performedBy: grantedBy, targetCollection: 'leave_balances', targetUserId: userId, metadata: { workedDate, days, expiresOn }, ipAddress: ip });
  await createNotification({
    userId,
    type: 'comp_off_granted',
    title: 'Comp-off added',
    message: `You got ${days} day comp-off for working on ${workedDate}.${expiresOn ? ` Use it by ${expiresOn}.` : ''}`,
    relatedId: grant._id,
  });
  return { ok: true, message: `${days} day comp-off added for ${user.name}`, grant };
};

/** Daily: removes comp-off days that expired and were not used. */
const expireCompOffs = async ({ today = getBusinessDateString() } = {}) => {
  const due = await CompOffGrant.find({ expired: false, expiresOn: { $ne: null, $lt: today } });
  let removed = 0;
  for (const g of due) {
    const b = await LeaveBalance.findOne({ userId: g.userId, leaveTypeId: g.leaveTypeId, year: g.year });
    if (b) {
      // Only take away what is still unused.
      const unused = Math.max(0, b.allocated - b.used);
      const take = Math.min(g.days, unused, b.extra || 0);
      if (take > 0) {
        b.extra -= take;
        b.allocated -= take;
        await b.save();
        removed += take;
      }
    }
    g.expired = true;
    await g.save();
  }
  return { grants: due.length, removed };
};

module.exports = { earnedSoFar, carryFrom, approvedDaysIn, openingBalance, leaveDays, recalcAccruals, grantCompOff, expireCompOffs, roundHalf };

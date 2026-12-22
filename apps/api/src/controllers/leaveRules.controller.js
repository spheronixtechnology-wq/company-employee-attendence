const LeaveType = require('../models/LeaveType');
const { managesEmployee } = require('../services/teamAccess.service');
const CompOffGrant = require('../models/CompOffGrant');
const User = require('../models/User');
const rules = require('../services/leaveRules.service');
const settings = require('../services/opsSettings.service');
const { isPaidType } = require('../services/payroll.service');
const { writeAuditLog } = require('../services/audit.service');
const { getClientIp } = require('../utils/ipUtils');
const { success, badRequest, notFound, forbidden, error } = require('../utils/response');

const RULES = { countsDaysOff: 'attendance.leaveCountsDaysOff', maxPastDays: 'attendance.leaveMaxPastDays' };
const leaveRuleSettings = async () => {
  const all = await settings.getAll();
  return Object.fromEntries(Object.entries(RULES).map(([k, key]) => [k, all[key]]));
};

/** PUT /api/leave-rules/rules  { countsDaysOff?, maxPastDays? }. For new requests; decided ones keep their days. */
const updateRules = async (req, res, next) => {
  try {
    const changes = {};
    if (req.body?.countsDaysOff !== undefined) changes[RULES.countsDaysOff] = req.body.countsDaysOff === true;
    if (req.body?.maxPastDays !== undefined) changes[RULES.maxPastDays] = Number(req.body.maxPastDays);
    const result = await settings.setMany(changes, { user: req.user, reason: 'Changed on the Leave rules screen', ipAddress: getClientIp(req) });
    return success(res, result.changed.length ? 'Leave rules saved' : 'Nothing changed', { rules: await leaveRuleSettings() });
  } catch (err) {
    if (err.name === 'SettingsError') return error(res, err.message, err.status || 400);
    return next(err);
  }
};

/** GET /api/leave-rules/types — every leave type with its rules. */
const listTypes = async (req, res, next) => {
  try {
    const types = await LeaveType.find().sort({ code: 1 }).lean();
    return success(res, 'Leave types', { types: types.map((t) => ({ ...t, paid: isPaidType(t) })), rules: await leaveRuleSettings(), canEdit: req.user.role === 'admin' });
  } catch (err) {
    next(err);
  }
};

const readRules = (body) => {
  const out = {};
  const { annualQuota, accrual, carryForwardMax, isPaid, isCompOff, compOffValidDays, isActive, name } = body || {};
  if (name !== undefined) {
    if (!String(name).trim()) return { problem: 'Name cannot be empty.' };
    out.name = String(name).trim().slice(0, 50);
  }
  if (annualQuota !== undefined) {
    const n = Number(annualQuota);
    if (!(n >= 0 && n <= 365)) return { problem: 'Yearly days must be from 0 to 365.' };
    out.annualQuota = n;
  }
  if (accrual !== undefined) {
    if (!['yearly', 'monthly'].includes(accrual)) return { problem: 'Accrual must be yearly or monthly.' };
    out.accrual = accrual;
  }
  if (carryForwardMax !== undefined) {
    const n = Number(carryForwardMax);
    if (!(n >= 0 && n <= 365)) return { problem: 'Carry-forward must be from 0 to 365 days.' };
    out.carryForwardMax = n;
  }
  if (compOffValidDays !== undefined) {
    const n = Number(compOffValidDays);
    if (!(Number.isInteger(n) && n >= 0 && n <= 730)) return { problem: 'Comp-off validity must be 0–730 days.' };
    out.compOffValidDays = n;
  }
  if (isPaid !== undefined) out.isPaid = isPaid === null ? null : !!isPaid;
  if (isCompOff !== undefined) out.isCompOff = !!isCompOff;
  if (isActive !== undefined) out.isActive = !!isActive;
  return { data: out };
};

/** PATCH /api/leave-rules/types/:id (admin) */
const updateType = async (req, res, next) => {
  try {
    const type = await LeaveType.findById(req.params.id);
    if (!type) return notFound(res, 'Leave type not found.');
    const { problem, data } = readRules(req.body);
    if (problem) return badRequest(res, problem);
    const before = type.toObject();
    Object.assign(type, data);
    await type.save();
    await writeAuditLog({
      action: 'LEAVE_RULES_CHANGED',
      performedBy: req.user,
      targetCollection: 'leave_types',
      targetId: type._id,
      metadata: { code: type.code, before: Object.fromEntries(Object.keys(data).map((k) => [k, before[k]])), after: data },
      ipAddress: getClientIp(req),
    });
    if (data.accrual || data.annualQuota !== undefined) await rules.recalcAccruals();
    return success(res, `${type.name} rules saved. They apply to new balances and the next monthly update.`, { type });
  } catch (err) {
    next(err);
  }
};

/** POST /api/leave-rules/types (admin) — e.g. create the Comp-off type. */
const createType = async (req, res, next) => {
  try {
    const { code } = req.body || {};
    if (!code || !/^[A-Za-z]{1,10}$/.test(code)) return badRequest(res, 'Code must be 1–10 letters, e.g. CO.');
    if (!req.body?.name) return badRequest(res, 'Please give the leave type a name.');
    const { problem, data } = readRules({ annualQuota: 0, ...req.body });
    if (problem) return badRequest(res, problem);
    if (await LeaveType.exists({ $or: [{ code: code.toUpperCase() }, { name: data.name }] })) return badRequest(res, 'A leave type with that code or name already exists.');
    if (data.isCompOff && (await LeaveType.exists({ isCompOff: true, isActive: true }))) return badRequest(res, 'There is already an active comp-off type.');
    const type = await LeaveType.create({ ...data, code: code.toUpperCase() });
    await writeAuditLog({ action: 'LEAVE_TYPE_CREATED', performedBy: req.user, targetCollection: 'leave_types', targetId: type._id, metadata: { code: type.code, ...data }, ipAddress: getClientIp(req) });
    return success(res, `${type.name} created`, { type }, 201);
  } catch (err) {
    next(err);
  }
};

/** A manager may only give comp-offs to their own team. */
const mayManage = async (viewer, userId) => {
  if (viewer.role === 'admin') return true;
  const { getManagedTeams } = require('../services/teamAccess.service');
  const teams = (await getManagedTeams(viewer)).map((t) => String(t._id));
  const person = await User.findById(userId).select('teamId').lean();
  return !!person && teams.includes(String(person.teamId));
};

/** POST /api/leave-rules/comp-off  { userId, workedDate, days, note } */
const grantCompOff = async (req, res, next) => {
  try {
    const { userId, workedDate, days = 1, note = null } = req.body || {};
    if (!userId) return badRequest(res, 'Pick the person.');
    // Employees only: a manager can't give days off to themself or to a fellow manager. An admin does that.
    if (!(await managesEmployee(req.user, userId))) return forbidden(res, 'You can only give comp-offs to employees in your own team.');
    const result = await rules.grantCompOff({ userId, workedDate, days, note, grantedBy: req.user, ip: getClientIp(req) });
    if (!result.ok) return error(res, result.message, result.status || 400);
    return success(res, result.message, { grant: result.grant }, 201);
  } catch (err) {
    next(err);
  }
};

/** GET /api/leave-rules/comp-off?userId= — comp-offs given (own team for managers; own for employees). */
const listCompOffs = async (req, res, next) => {
  try {
    const q = {};
    if (req.user.role === 'employee') q.userId = req.user._id;
    else if (req.query.userId) {
      if (!(await mayManage(req.user, req.query.userId))) return forbidden(res, 'Not your team.');
      q.userId = req.query.userId;
    } else if (req.user.role === 'manager') {
      const { getManagedTeams } = require('../services/teamAccess.service');
      const teamIds = (await getManagedTeams(req.user)).map((t) => t._id);
      q.userId = { $in: (await User.find({ teamId: { $in: teamIds } }).select('_id').lean()).map((u) => u._id) };
    }
    const grants = await CompOffGrant.find(q).sort({ workedDate: -1 }).limit(200).populate('userId', 'name employeeId').populate('grantedBy', 'name').lean();
    return success(res, 'Comp-offs', { grants });
  } catch (err) {
    next(err);
  }
};

module.exports = { updateRules, listTypes, updateType, createType, grantCompOff, listCompOffs };

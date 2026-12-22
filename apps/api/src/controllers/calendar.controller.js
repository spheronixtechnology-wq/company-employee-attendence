const Holiday = require('../models/Holiday');
const Shift = require('../models/Shift');
const Team = require('../models/Team');
const User = require('../models/User');
const { can } = require('../services/managerPermission.service');
const settings = require('../services/opsSettings.service');
const calendar = require('../services/workCalendar.service');
const { writeAuditLog } = require('../services/audit.service');
const { FIXED_HOLIDAYS, FIXED_NAMES } = require('../config/holidays');
const { teamsForReport } = require('../services/teamAccess.service');
const { buildCalendar } = require('../services/teamCalendar.service');
const { getClientIp } = require('../utils/ipUtils');
const { success, badRequest, forbidden, notFound, error } = require('../utils/response');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const KINDS = ['national', 'festival', 'company', 'regional'];

const isRealDate = (d) => DATE_RE.test(d) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;

const validDays = (a) => Array.isArray(a) && a.length > 0 && a.every((d) => Number.isInteger(d) && d >= 0 && d <= 6) && new Set(a).size === a.length;

/** Admins always; managers only with the "Holidays & hours" permission (off by default). */
const canEdit = (user) => can(user, 'canManageCalendar');

const requireEditor = async (req, res) => {
  if (await canEdit(req.user)) return true;
  forbidden(res, 'You can view the calendar, but only an admin (or a manager given the "Holidays & hours" permission) can change it.');
  return false;
};

const audit = (req, action, metadata) =>
  writeAuditLog({ action, performedBy: req.user, targetCollection: 'calendar', metadata, ipAddress: getClientIp(req) });

const afterChange = () => calendar.refresh().catch((e) => console.error('[Calendar] refresh failed:', e.message));

// ── Holidays ─────────────────────────────────────────────────────────────────

/** GET /api/calendar/holidays?year=2027 — everyone signed in can see the holiday list. */
const listHolidays = async (req, res, next) => {
  try {
    const year = Number(req.query.year) || new Date().getFullYear();
    const rows = await Holiday.find({ date: { $regex: `^${year}-` } }).sort({ date: 1 }).lean();
    const saved = new Set(rows.map((r) => r.date));
    // Built-in national days are always holidays; show them too (not deletable).
    const builtIn = FIXED_HOLIDAYS.map((mmdd) => `${year}-${mmdd}`)
      .filter((d) => !saved.has(d))
      .map((d) => ({ _id: null, date: d, name: FIXED_NAMES[d.slice(5)] || 'National holiday', kind: 'national', builtIn: true }));
    const holidays = [...rows, ...builtIn].sort((a, b) => a.date.localeCompare(b.date));
    return success(res, 'Holidays', {
      year,
      holidays,
      canEdit: await canEdit(req.user),
      catalogYears: Object.keys(calendar.catalog).map(Number),
    });
  } catch (err) {
    next(err);
  }
};

/** POST /api/calendar/holidays  { date, name, kind } */
const addHoliday = async (req, res, next) => {
  try {
    if (!(await requireEditor(req, res))) return;
    const { date, name, kind = 'festival' } = req.body || {};
    if (!isRealDate(date)) return badRequest(res, 'Date must be a real date in YYYY-MM-DD format.');
    if (!name || !String(name).trim()) return badRequest(res, 'Please give the holiday a name.');
    if (!KINDS.includes(kind)) return badRequest(res, `Kind must be one of: ${KINDS.join(', ')}.`);
    if (await Holiday.exists({ date })) return badRequest(res, `${date} is already a holiday.`);
    const holiday = await Holiday.create({ date, name: String(name).trim().slice(0, 80), kind, createdBy: req.user._id });
    await audit(req, 'HOLIDAY_ADDED', { date, name: holiday.name, kind });
    await afterChange();
    return success(res, `${holiday.name} added`, { holiday }, 201);
  } catch (err) {
    next(err);
  }
};

/** PATCH /api/calendar/holidays/:id  { name?, kind?, date? } */
const updateHoliday = async (req, res, next) => {
  try {
    if (!(await requireEditor(req, res))) return;
    const holiday = await Holiday.findById(req.params.id);
    if (!holiday) return notFound(res, 'Holiday not found.');
    const before = holiday.toObject();
    const { name, kind, date } = req.body || {};
    if (date !== undefined) {
      if (!isRealDate(date)) return badRequest(res, 'Date must be a real date in YYYY-MM-DD format.');
      if (date !== holiday.date && (await Holiday.exists({ date }))) return badRequest(res, `${date} is already a holiday.`);
      holiday.date = date;
    }
    if (name !== undefined) {
      if (!String(name).trim()) return badRequest(res, 'Name cannot be empty.');
      holiday.name = String(name).trim().slice(0, 80);
    }
    if (kind !== undefined) {
      if (!KINDS.includes(kind)) return badRequest(res, `Kind must be one of: ${KINDS.join(', ')}.`);
      holiday.kind = kind;
    }
    await holiday.save();
    await audit(req, 'HOLIDAY_CHANGED', { before: { date: before.date, name: before.name, kind: before.kind }, after: { date: holiday.date, name: holiday.name, kind: holiday.kind } });
    await afterChange();
    return success(res, 'Holiday updated', { holiday });
  } catch (err) {
    next(err);
  }
};

/** DELETE /api/calendar/holidays/:id */
const deleteHoliday = async (req, res, next) => {
  try {
    if (!(await requireEditor(req, res))) return;
    const holiday = await Holiday.findByIdAndDelete(req.params.id);
    if (!holiday) return notFound(res, 'Holiday not found.');
    await audit(req, 'HOLIDAY_REMOVED', { date: holiday.date, name: holiday.name });
    await afterChange();
    return success(res, `${holiday.name} removed`, { id: req.params.id });
  } catch (err) {
    next(err);
  }
};

/** POST /api/calendar/holidays/import  { year, dates?: [] } — add the ready national list (or the ticked part of it). */
const importHolidays = async (req, res, next) => {
  try {
    if (!(await requireEditor(req, res))) return;
    const year = Number(req.body?.year);
    const list = calendar.catalog[year];
    if (!list) return badRequest(res, `There is no ready list for ${year} yet. Add the days one by one.`);
    const only = Array.isArray(req.body?.dates) ? new Set(req.body.dates) : null;
    let added = 0;
    for (const h of list) {
      if (only && !only.has(h.date)) continue;
      const r = await Holiday.updateOne({ date: h.date }, { $setOnInsert: { ...h, createdBy: req.user._id } }, { upsert: true });
      added += r.upsertedCount || 0;
    }
    await audit(req, 'HOLIDAYS_IMPORTED', { year, added });
    await afterChange();
    return success(res, added ? `${added} holidays added for ${year}` : `All ${year} holidays were already in the list`, { added });
  } catch (err) {
    next(err);
  }
};

/** GET /api/calendar/catalog/:year — the ready list, so the screen can show ticks before importing. */
const getCatalog = async (req, res) => {
  const year = Number(req.params.year);
  return success(res, 'Ready list', { year, holidays: calendar.catalog[year] || [] });
};

// ── Office hours ─────────────────────────────────────────────────────────────

/** GET /api/calendar/hours — company hours, shifts and which team uses which shift. */
const getHours = async (req, res, next) => {
  try {
    const [hours, shifts, teams] = await Promise.all([
      calendar.companyHours(),
      Shift.find().sort({ name: 1 }).lean(),
      Team.find({ isActive: true }).select('name shiftId').sort({ name: 1 }).lean(),
    ]);
    return success(res, 'Office hours', { hours, shifts, teams, canEdit: await canEdit(req.user) });
  } catch (err) {
    next(err);
  }
};

/** PUT /api/calendar/hours  { startTime, endTime, lateGraceMinutes, workingDays } */
const updateHours = async (req, res, next) => {
  try {
    if (!(await requireEditor(req, res))) return;
    const { startTime, endTime, lateGraceMinutes, workingDays } = req.body || {};
    const changes = {};
    if (startTime !== undefined) changes['attendance.officeStart'] = startTime || null;
    if (endTime !== undefined) changes['attendance.officeEnd'] = endTime || null;
    if (lateGraceMinutes !== undefined) changes['attendance.lateGraceMinutes'] = Number(lateGraceMinutes);
    if (workingDays !== undefined) changes['attendance.workingDays'] = workingDays;
    const result = await settings.setMany(changes, { user: req.user, reason: req.body?.reason || 'Changed on the Holidays & hours screen', ipAddress: getClientIp(req) });
    await afterChange();
    return success(res, result.changed.length ? 'Office hours saved' : 'Nothing changed', { changed: result.changed, hours: await calendar.companyHours() });
  } catch (err) {
    if (err.name === 'SettingsError') return error(res, err.message, err.status || 400);
    next(err);
  }
};

// ── Shifts ───────────────────────────────────────────────────────────────────

const readShiftBody = (body, partial = false) => {
  const out = {};
  const { name, startTime, endTime, lateGraceMinutes, workingDays, isActive } = body || {};
  if (name !== undefined || !partial) {
    if (!name || !String(name).trim()) return { problem: 'Please give the shift a name.' };
    out.name = String(name).trim().slice(0, 60);
  }
  if (startTime !== undefined || !partial) {
    if (!TIME_RE.test(startTime || '')) return { problem: 'Start time must be HH:MM (24-hour).' };
    out.startTime = startTime;
  }
  if (endTime !== undefined || !partial) {
    if (!TIME_RE.test(endTime || '')) return { problem: 'End time must be HH:MM (24-hour).' };
    out.endTime = endTime;
  }
  if (lateGraceMinutes !== undefined) {
    const n = Number(lateGraceMinutes);
    if (!Number.isInteger(n) || n < 0 || n > 120) return { problem: 'Late minutes must be a whole number from 0 to 120.' };
    out.lateGraceMinutes = n;
  }
  if (workingDays !== undefined || !partial) {
    if (!validDays(workingDays)) return { problem: 'Pick at least one working day.' };
    out.workingDays = [...workingDays].sort();
  }
  if (isActive !== undefined) out.isActive = !!isActive;
  return { data: out };
};

const createShift = async (req, res, next) => {
  try {
    if (!(await requireEditor(req, res))) return;
    const { problem, data } = readShiftBody(req.body);
    if (problem) return badRequest(res, problem);
    if (await Shift.exists({ name: data.name })) return badRequest(res, `A shift called "${data.name}" already exists.`);
    const shift = await Shift.create(data);
    await audit(req, 'SHIFT_CREATED', data);
    return success(res, `Shift "${shift.name}" created`, { shift }, 201);
  } catch (err) {
    next(err);
  }
};

const updateShift = async (req, res, next) => {
  try {
    if (!(await requireEditor(req, res))) return;
    const shift = await Shift.findById(req.params.id);
    if (!shift) return notFound(res, 'Shift not found.');
    const { problem, data } = readShiftBody(req.body, true);
    if (problem) return badRequest(res, problem);
    const before = shift.toObject();
    Object.assign(shift, data);
    await shift.save();
    await audit(req, 'SHIFT_CHANGED', { before, after: data });
    return success(res, 'Shift saved', { shift });
  } catch (err) {
    next(err);
  }
};

const deleteShift = async (req, res, next) => {
  try {
    if (!(await requireEditor(req, res))) return;
    const inUse = (await Team.countDocuments({ shiftId: req.params.id })) + (await User.countDocuments({ shiftId: req.params.id }));
    if (inUse) return badRequest(res, `This shift is used by ${inUse} team(s)/person(s). Move them to another shift first.`);
    const shift = await Shift.findByIdAndDelete(req.params.id);
    if (!shift) return notFound(res, 'Shift not found.');
    await audit(req, 'SHIFT_DELETED', { name: shift.name });
    return success(res, `Shift "${shift.name}" deleted`, { id: req.params.id });
  } catch (err) {
    next(err);
  }
};

/** PUT /api/calendar/teams/:teamId/shift  { shiftId | null } */
const setTeamShift = async (req, res, next) => {
  try {
    if (!(await requireEditor(req, res))) return;
    const { shiftId = null } = req.body || {};
    if (shiftId && !(await Shift.exists({ _id: shiftId }))) return badRequest(res, 'Shift not found.');
    const team = await Team.findByIdAndUpdate(req.params.teamId, { shiftId: shiftId || null }, { new: true }).select('name shiftId');
    if (!team) return notFound(res, 'Team not found.');
    await audit(req, 'TEAM_SHIFT_CHANGED', { team: team.name, shiftId });
    return success(res, 'Team hours saved', { team });
  } catch (err) {
    next(err);
  }
};

/** PUT /api/calendar/users/:userId/shift  { shiftId | null } — personal override. */
const setUserShift = async (req, res, next) => {
  try {
    if (!(await requireEditor(req, res))) return;
    const { shiftId = null } = req.body || {};
    if (shiftId && !(await Shift.exists({ _id: shiftId }))) return badRequest(res, 'Shift not found.');
    const user = await User.findByIdAndUpdate(req.params.userId, { shiftId: shiftId || null }, { new: true }).select('name shiftId');
    if (!user) return notFound(res, 'Person not found.');
    await audit(req, 'USER_SHIFT_CHANGED', { user: user.name, shiftId });
    return success(res, 'Personal hours saved', { user });
  } catch (err) {
    next(err);
  }
};

/** GET /api/calendar/me — my hours and the next holidays (for the employee website and phone app). */
const myCalendar = async (req, res, next) => {
  try {
    const rules = await calendar.rulesForUser(req.user._id);
    const today = new Date().toISOString().slice(0, 10);
    const upcoming = await Holiday.find({ date: { $gte: today } }).sort({ date: 1 }).limit(10).lean();
    return success(res, 'My calendar', { rules, upcoming });
  } catch (err) {
    next(err);
  }
};

/** GET /api/calendar/team?month=YYYY-MM&teamId=  Who is away. Admins see every team, managers their own. */
const teamCalendar = async (req, res, next) => {
  try {
    const teamIds = await teamsForReport(req.user, req.query.teamId);
    return success(res, 'Team calendar', await buildCalendar({ month: req.query.month, teamIds }));
  } catch (err) {
    return next(err);
  }
};

module.exports = {
  teamCalendar,
  listHolidays,
  addHoliday,
  updateHoliday,
  deleteHoliday,
  importHolidays,
  getCatalog,
  getHours,
  updateHours,
  createShift,
  updateShift,
  deleteShift,
  setTeamShift,
  setUserShift,
  myCalendar,
  canEdit,
};

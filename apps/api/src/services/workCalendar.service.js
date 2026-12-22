const mongoose = require('mongoose');
const Holiday = require('../models/Holiday');
const Shift = require('../models/Shift');
const User = require('../models/User');
const Team = require('../models/Team');
const settings = require('./opsSettings.service');
const { can } = require('./managerPermission.service');
const { AppError } = require('../utils/appError');
const { setCalendarData, isNonWorkingDay, registry } = require('../config/holidays');
const catalog = require('../data/indiaHolidays');

/**
 * The company's working calendar: holidays, office hours and shifts.
 * Holidays and the company working days are copied into config/holidays.js `registry` so the
 * existing synchronous checks (absence marking, Ops reminders) see them without a deploy.
 */
const REFRESH_MS = 5 * 60 * 1000;
let timer = null;

const refresh = async () => {
  const [rows, all] = await Promise.all([Holiday.find().select('date').lean(), settings.getAll()]);
  setCalendarData({ holidays: rows.map((r) => r.date), workingDays: all['attendance.workingDays'] });
  return { holidays: rows.length, workingDays: registry.workingDays };
};

/** First start of a server with no holidays for a catalog year: import that year's ready list. */
const seedCatalogIfEmpty = async () => {
  const imported = [];
  for (const [year, list] of Object.entries(catalog)) {
    const has = await Holiday.exists({ date: { $regex: `^${year}-` } });
    if (has) continue;
    for (const h of list) {
      await Holiday.updateOne({ date: h.date }, { $setOnInsert: h }, { upsert: true });
    }
    imported.push(Number(year));
  }
  return imported;
};

/** Called once at server start (not in tests). Never throws: the code lists still work. */
const start = async () => {
  try {
    const imported = await seedCatalogIfEmpty();
    if (imported.length) console.log(`[Calendar] Imported the ready holiday list for ${imported.join(', ')}.`);
    const r = await refresh();
    console.log(`[Calendar] ${r.holidays} holidays loaded; working days ${r.workingDays.join(',')}.`);
  } catch (err) {
    console.error('[Calendar] Could not load holidays from the database:', err.message);
  }
  if (!timer) {
    timer = setInterval(() => refresh().catch((e) => console.error('[Calendar] refresh failed:', e.message)), REFRESH_MS);
    if (timer.unref) timer.unref();
  }
};

/** Company office hours from the settings. */
const companyHours = async () => {
  const s = await settings.getAll();
  return {
    startTime: s['attendance.officeStart'],
    endTime: s['attendance.officeEnd'],
    lateGraceMinutes: s['attendance.lateGraceMinutes'],
    workingDays: s['attendance.workingDays'],
    timezone: s['schedule.timezone'] || 'Asia/Kolkata',
  };
};

/**
 * Rules for each person: personal shift > team shift > company hours.
 * @param {Array<{_id, shiftId?, teamId?}>} users
 * @returns {Promise<Map<string, {startTime, endTime, lateGraceMinutes, workingDays, shiftName}>>}
 */
const rulesForUsers = async (users) => {
  const idOf = (ref) => (ref ? String(ref._id || ref) : null); // the team may be an id or a loaded team
  const company = await companyHours();
  const teamIds = [...new Set(users.map((u) => idOf(u.teamId)).filter(Boolean))];
  const teams = teamIds.length ? await Team.find({ _id: { $in: teamIds } }).select('shiftId').lean() : [];
  const teamShift = new Map(teams.map((t) => [String(t._id), t.shiftId ? String(t.shiftId) : null]));
  const shiftIds = new Set([...users.map((u) => idOf(u.shiftId)), ...teamShift.values()].filter(Boolean));
  const shifts = shiftIds.size ? await Shift.find({ _id: { $in: [...shiftIds] }, isActive: true }).lean() : [];
  const shiftMap = new Map(shifts.map((s) => [String(s._id), s]));

  const out = new Map();
  for (const u of users) {
    const sid = idOf(u.shiftId) || teamShift.get(idOf(u.teamId)) || null;
    const shift = sid ? shiftMap.get(sid) : null;
    out.set(
      String(u._id),
      shift
        ? { startTime: shift.startTime, endTime: shift.endTime, lateGraceMinutes: shift.lateGraceMinutes || 0, workingDays: shift.workingDays, shiftName: shift.name }
        : { startTime: company.startTime, endTime: company.endTime, lateGraceMinutes: company.lateGraceMinutes || 0, workingDays: company.workingDays, shiftName: null },
    );
  }
  return out;
};

const rulesForUser = async (userId) => {
  const u = await User.findById(userId).select('_id teamId shiftId').lean();
  if (!u) return null;
  return (await rulesForUsers([u])).get(String(u._id));
};

/**
 * The hours chosen for a new person. An existing shift becomes their own shift; without one they
 * follow their team, then the company. Choosing one needs the same right as changing hours.
 * `teamShift` is only a label, kept for the HR connector.
 */
const personalHours = async ({ shiftId, teamShift, by }) => {
  if (!shiftId) return { shiftId: null, teamShift: String(teamShift || '').trim() || null };
  if (!(await can(by, 'canManageCalendar'))) throw new AppError(403, 'You need the "Edit holidays and hours" permission to choose a shift. Leave it on "Same as the team".');
  const shift = mongoose.isValidObjectId(shiftId) ? await Shift.findOne({ _id: shiftId, isActive: true }).lean() : null;
  if (!shift) throw new AppError(400, 'This shift does not exist any more. Choose another one.');
  return { shiftId: shift._id, teamShift: `${shift.name} (${shift.startTime} - ${shift.endTime})` };
};

/** Is this date a working day for this set of rules? */
const isWorkingDayFor = (date, rules) => !isNonWorkingDay(date, { workingDays: rules?.workingDays || registry.workingDays }).isNonWorkingDay;

/** 'HH:MM' -> minutes. */
const toMinutes = (hhmm) => {
  const [h, m] = String(hhmm).split(':').map(Number);
  return h * 60 + m;
};

/** Minutes late for a check-in time 'HH:MM' under these rules (0 when on time or no start time). */
const minutesLate = (checkInHHMM, rules) => {
  if (!rules?.startTime || !checkInHHMM) return 0;
  const late = toMinutes(checkInHHMM) - (toMinutes(rules.startTime) + (rules.lateGraceMinutes || 0));
  return late > 0 ? late : 0;
};

module.exports = { start, refresh, seedCatalogIfEmpty, companyHours, rulesForUsers, rulesForUser, personalHours, isWorkingDayFor, minutesLate, toMinutes, catalog };

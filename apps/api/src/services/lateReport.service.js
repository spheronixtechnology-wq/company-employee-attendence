const Attendance = require('../models/Attendance');
const Team = require('../models/Team');
const User = require('../models/User');
const { isHolidayDate } = require('../config/holidays');
const { hhmmIst } = require('./payroll.service');
const { rulesForUsers, minutesLate } = require('./workCalendar.service');
const { AppError } = require('../utils/appError');

const MAX_DAYS = 93;

/**
 * Who came late, how often and by how much. "Late" means the same as in the payroll export:
 * present on a working day, and in after the start time plus the allowed minutes of that
 * person's shift. The shift is the one the person has today, also for past days.
 */
const buildLateReport = async ({ from, to, teamIds }) => {
  if (to < from) throw new AppError(400, 'The last day cannot be before the first.');
  if ((new Date(to) - new Date(from)) / 86400000 >= MAX_DAYS) throw new AppError(400, `Choose at most ${MAX_DAYS} days.`);

  const users = await User.find({ role: { $in: ['employee', 'manager'] }, deletedAt: null, ...(teamIds && { teamId: { $in: teamIds } }) })
    .select('name employeeId teamId shiftId')
    .lean();
  const [records, teams, rules] = await Promise.all([
    Attendance.find({ userId: { $in: users.map((u) => u._id) }, date: { $gte: from, $lte: to }, status: { $in: ['present', 'incomplete'] }, checkInTime: { $ne: null } })
      .select('userId date checkInTime')
      .sort({ date: 1 })
      .lean(),
    Team.find().select('name').lean(),
    rulesForUsers(users),
  ]);
  const teamName = new Map(teams.map((t) => [String(t._id), t.name]));
  const byPerson = new Map(users.map((u) => [String(u._id), { user: u, rule: rules.get(String(u._id)), daysPresent: 0, late: [] }]));

  for (const a of records) {
    const p = byPerson.get(String(a.userId));
    const weekday = new Date(`${a.date}T12:00:00Z`).getUTCDay();
    if (isHolidayDate(a.date) || !p.rule.workingDays.includes(weekday)) continue; // came in on a free day
    p.daysPresent += 1;
    const checkIn = hhmmIst(a.checkInTime);
    const minutes = minutesLate(checkIn, p.rule);
    if (minutes > 0) p.late.push({ date: a.date, checkIn, minutes });
  }

  const people = [...byPerson.values()]
    .filter((p) => p.late.length)
    .map(({ user, rule, daysPresent, late }) => {
      const minutes = late.reduce((sum, d) => sum + d.minutes, 0);
      return {
        id: user._id, employeeId: user.employeeId || '', name: user.name, team: teamName.get(String(user.teamId)) || '',
        start: rule.startTime, allowedMinutes: rule.lateGraceMinutes, daysPresent, lateDays: late.length, totalMinutes: minutes, averageMinutes: Math.round(minutes / late.length), days: late,
      };
    })
    .sort((a, b) => b.lateDays - a.lateDays || b.totalMinutes - a.totalMinutes || a.name.localeCompare(b.name));
  // Nobody can be late without a start time, so say who was not checked instead of "nobody was late".
  const noStartTime = [...byPerson.values()].filter((p) => !p.rule.startTime).length;
  return { from, to, checked: users.length, noStartTime, people };
};

/** A cell for a CSV file. Text that a spreadsheet would run as a formula is made plain text. */
const cell = (value) => {
  const text = typeof value === 'string' && /^[=+\-@\t\r]/.test(value) ? `'${value}` : String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** One line per late day, with a byte order mark so Excel reads names in every script. */
const toCsv = ({ people }) => {
  const rows = [['Employee ID', 'Name', 'Team', 'Date', 'Start', 'Allowed minutes', 'Check-in', 'Minutes late']];
  for (const p of people) for (const d of p.days) rows.push([p.employeeId, p.name, p.team, d.date, p.start, p.allowedMinutes, d.checkIn, d.minutes]);
  return `\uFEFF${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
};

module.exports = { buildLateReport, toCsv };

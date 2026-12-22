const Holiday = require('../models/Holiday');
const LeaveRequest = require('../models/LeaveRequest');
const RemoteWorkRequest = require('../models/RemoteWorkRequest');
const Team = require('../models/Team');
const User = require('../models/User');
const { FIXED_NAMES, isHolidayDate } = require('../config/holidays');
const { daysOfMonth } = require('./payroll.service');
const { rulesForUsers } = require('./workCalendar.service');
const { AppError } = require('../utils/appError');

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * Who is away in a month: approved leave and leave still waiting, with holidays and weekly offs.
 * It gives the type of leave but not the reason, which stays with the request.
 * @param {{ month: string, teamIds: string[]|null }} opts null means every team
 */
const buildCalendar = async ({ month, teamIds }) => {
  if (typeof month !== 'string' || !MONTH.test(month)) throw new AppError(400, 'Month must look like 2026-12.');
  const days = daysOfMonth(month);
  const [first, last] = [days[0], days[days.length - 1]];

  const people = await User.find({ role: { $in: ['employee', 'manager'] }, isActive: true, deletedAt: null, ...(teamIds && { teamId: { $in: teamIds } }) })
    .select('name teamId shiftId')
    .sort({ name: 1 })
    .lean();
  const [remote, leaves, holidays, teams, rules] = await Promise.all([
    RemoteWorkRequest.find({ userId: { $in: people.map((p) => p._id) }, status: { $in: ['approved', 'pending'] }, startDate: { $lte: last }, endDate: { $gte: first } }).select('userId kind startDate endDate status').lean(),
    LeaveRequest.find({ userId: { $in: people.map((p) => p._id) }, status: { $in: ['approved', 'pending'] }, startDate: { $lte: last }, endDate: { $gte: first } })
      .select('userId leaveTypeId startDate endDate totalDays status')
      .populate('leaveTypeId', 'name')
      .lean(),
    Holiday.find({ date: { $gte: first, $lte: last } }).select('date name').lean(),
    Team.find({ _id: { $in: people.map((p) => p.teamId).filter(Boolean) } }).select('name').lean(),
    rulesForUsers(people),
  ]);
  const teamName = new Map(teams.map((t) => [String(t._id), t.name]));
  const holidayName = new Map(holidays.map((h) => [h.date, h.name]));

  return {
    month,
    days: days.map((date) => ({
      date,
      weekday: new Date(`${date}T12:00:00Z`).getUTCDay(),
      holiday: holidayName.get(date) || (isHolidayDate(date) ? FIXED_NAMES[date.slice(5)] || 'Holiday' : null),
    })),
    people: people.map((p) => ({
      id: p._id,
      name: p.name,
      team: teamName.get(String(p.teamId)) || null,
      workingDays: rules.get(String(p._id)).workingDays,
      remote: remote.filter((r) => String(r.userId) === String(p._id)).map((r) => ({ from: r.startDate, to: r.endDate, status: r.status, type: r.kind === 'home' ? 'Work from home' : 'On duty' })),
      away: leaves
        .filter((l) => String(l.userId) === String(p._id))
        .map((l) => ({ from: l.startDate, to: l.endDate, days: l.totalDays, status: l.status, type: l.leaveTypeId?.name || 'Leave' })),
    })),
  };
};

module.exports = { buildCalendar };

const Attendance = require('../models/Attendance');
const Overtime = require('../models/Overtime');
const Team = require('../models/Team');
const User = require('../models/User');
const { isHolidayDate } = require('../config/holidays');
const { daysOfMonth, hhmmIst } = require('./payroll.service');
const { minutesLate, rulesForUsers } = require('./workCalendar.service');
const { getTodayDateString } = require('../utils/dateUtils');
const { AppError } = require('../utils/appError');

const MONTHS = 6;
const HERE = ['present', 'half_day', 'incomplete'];
const back = (month, n) => {
  const d = new Date(`${month}-15T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - n);
  return d.toISOString().slice(0, 7);
};
const empty = () => ({ present: 0, absent: 0, leave: 0, late: 0, checked: 0, remote: 0, overtimeMinutes: 0 });
/** A share in whole percent, or null when there is nothing to divide by. */
const share = (part, whole) => (whole ? Math.round((part / whole) * 100) : null);
const withRates = (x) => ({ ...x, attendanceRate: share(x.present, x.present + x.absent), lateRate: share(x.late, x.checked) });

/**
 * HR figures from the attendance records: the chosen month and the five before it.
 *  - attendance rate: days present out of days present and absent. Leave and days off do not count.
 *  - late rate: late days out of present days of people who have a start time.
 * The rules are those of the late report and payroll, with today's shifts and holiday list.
 * @param {{ month: string, teamIds: string[]|null }} opts null means every team
 */
const buildAnalytics = async ({ month, teamIds }) => {
  if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new AppError(400, 'Month must look like 2026-12.');
  const months = Array.from({ length: MONTHS }, (_, i) => back(month, MONTHS - 1 - i));
  const today = getTodayDateString();
  const lastDay = daysOfMonth(month).pop();
  const range = { $gte: `${months[0]}-01`, $lte: lastDay < today ? lastDay : today };

  const users = await User.find({ role: 'employee', isActive: true, deletedAt: null, ...(teamIds && { teamId: { $in: teamIds } }) }).select('name teamId shiftId').sort({ name: 1 }).lean();
  const ids = users.map((u) => u._id);
  const [records, overtime, teams, rules] = await Promise.all([
    Attendance.find({ userId: { $in: ids }, date: range }).select('userId date status checkInTime checkInMethod').lean(),
    Overtime.find({ userId: { $in: ids }, date: range, status: 'completed_approved' }).select('userId date approvedMinutes').lean(),
    Team.find({ _id: { $in: users.map((u) => u.teamId).filter(Boolean) } }).select('name').lean(),
    rulesForUsers(users),
  ]);

  const byMonth = new Map(months.map((m) => [m, empty()]));
  const byPerson = new Map(users.map((u) => [String(u._id), empty()]));
  const heat = new Map(); // 'weekday hour' -> late arrivals of the chosen month
  for (const r of records) {
    const id = String(r.userId);
    const rule = rules.get(id);
    const weekday = new Date(`${r.date}T12:00:00Z`).getUTCDay();
    if (isHolidayDate(r.date) || !rule.workingDays.includes(weekday)) continue; // came in on a free day
    const inMonth = r.date.startsWith(month);
    const targets = [byMonth.get(r.date.slice(0, 7)), ...(inMonth ? [byPerson.get(id)] : [])];
    const add = (key) => targets.forEach((t) => { t[key] += 1; });
    if (r.status === 'absent') add('absent');
    else if (r.status === 'leave') add('leave');
    else if (r.checkInTime && HERE.includes(r.status)) {
      add('present');
      if (r.checkInMethod === 'remote') add('remote');
      if (rule.startTime) {
        add('checked');
        const at = hhmmIst(r.checkInTime);
        if (minutesLate(at, rule) > 0) {
          add('late');
          if (inMonth) heat.set(`${weekday} ${at.slice(0, 2)}`, (heat.get(`${weekday} ${at.slice(0, 2)}`) || 0) + 1);
        }
      }
    }
  }
  for (const o of overtime) {
    byMonth.get(o.date.slice(0, 7)).overtimeMinutes += o.approvedMinutes || 0;
    if (o.date.startsWith(month)) byPerson.get(String(o.userId)).overtimeMinutes += o.approvedMinutes || 0;
  }

  const teamName = new Map(teams.map((t) => [String(t._id), t.name]));
  const people = users.map((u) => withRates({ id: u._id, name: u.name, team: teamName.get(String(u.teamId)) || null, ...byPerson.get(String(u._id)) }));
  const perTeam = new Map();
  for (const p of people) {
    const t = perTeam.get(p.team) || { name: p.team || 'No team', people: 0, ...empty() };
    t.people += 1;
    for (const k of Object.keys(empty())) t[k] += p[k];
    perTeam.set(p.team, t);
  }
  return {
    month,
    people,
    noStartTime: [...rules.values()].filter((r) => !r.startTime).length,
    months: months.map((m) => withRates({ month: m, ...byMonth.get(m) })),
    teams: [...perTeam.values()].map(withRates).sort((a, b) => a.name.localeCompare(b.name)),
    lateTimes: [...heat].map(([k, count]) => ({ weekday: Number(k.split(' ')[0]), hour: Number(k.split(' ')[1]), count })),
  };
};

module.exports = { buildAnalytics };

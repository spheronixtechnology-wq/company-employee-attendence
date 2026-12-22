const ExcelJS = require('exceljs');
const Attendance = require('../models/Attendance');
const LeaveRequest = require('../models/LeaveRequest');
const LeaveType = require('../models/LeaveType');
const Overtime = require('../models/Overtime');
const User = require('../models/User');
const Team = require('../models/Team');
const { isHolidayDate } = require('../config/holidays');
const { rulesForUsers, minutesLate } = require('./workCalendar.service');
const { getBusinessDateString } = require('../utils/dateUtils');

/**
 * Monthly attendance summary for salary: one row per person with days present, leave,
 * loss-of-pay days and approved overtime. Used for the Excel download and the on-screen preview.
 *
 * Day rules:
 *   Payable days = days in the month (from joining date) − loss-of-pay days
 *   Loss of pay  = absent days + unpaid leave days + ½ for each half day
 *   Holidays and weekly offs are paid. Days still to come (or today) are "not yet".
 */
const UNPAID_CODES = ['UL', 'LOP', 'LWP'];
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const daysOfMonth = (month) => {
  const [y, m] = month.split('-').map(Number);
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
};

const hhmmIst = (date) => {
  if (!date) return null;
  const d = new Date(new Date(date).getTime() + 330 * 60000);
  return d.toISOString().slice(11, 16);
};

const isPaidType = (t) => (t?.isPaid === null || t?.isPaid === undefined ? !UNPAID_CODES.includes(String(t?.code || '').toUpperCase()) : t.isPaid);

/**
 * @param {{ month: string, userIds?: string[]|null, teamIds?: string[]|null }} opts
 */
const buildMonth = async ({ month, userIds = null, teamIds = null }) => {
  if (!MONTH_RE.test(month || '')) throw Object.assign(new Error('Month must be YYYY-MM.'), { status: 400 });
  const days = daysOfMonth(month);
  const first = days[0];
  const last = days[days.length - 1];
  const today = getBusinessDateString();

  const userQuery = { role: { $in: ['employee', 'manager'] }, deletedAt: null, joinedDate: { $lte: new Date(`${last}T23:59:59+05:30`) } };
  if (userIds) userQuery._id = { $in: userIds };
  if (teamIds) userQuery.teamId = { $in: teamIds };
  const users = await User.find(userQuery).select('name email employeeId teamId shiftId joinedDate isActive designation').sort({ name: 1 }).lean();
  const ids = users.map((u) => u._id);

  const [att, leaves, types, overtime, teams, rules] = await Promise.all([
    Attendance.find({ userId: { $in: ids }, date: { $gte: first, $lte: last } }).lean(),
    LeaveRequest.find({ userId: { $in: ids }, status: 'approved', startDate: { $lte: last }, endDate: { $gte: first } }).lean(),
    LeaveType.find().lean(),
    Overtime.find({ userId: { $in: ids }, status: 'completed_approved', date: { $gte: first, $lte: last } }).select('userId approvedMinutes').lean(),
    Team.find().select('name').lean(),
    rulesForUsers(users),
  ]);
  const typeBy = new Map(types.map((t) => [String(t._id), t]));
  const teamName = new Map(teams.map((t) => [String(t._id), t.name]));
  const attBy = new Map(att.map((a) => [`${a.userId}|${a.date}`, a]));
  const otBy = new Map();
  for (const o of overtime) otBy.set(String(o.userId), (otBy.get(String(o.userId)) || 0) + (o.approvedMinutes || 0));

  const leaveOn = (uid, day) => leaves.find((l) => String(l.userId) === uid && l.startDate <= day && l.endDate >= day);

  const rows = [];
  const grid = [];
  for (const u of users) {
    const uid = String(u._id);
    const r = rules.get(uid);
    const joined = u.joinedDate ? getBusinessDateString(new Date(u.joinedDate)) : first;
    const row = {
      employeeId: u.employeeId || '',
      name: u.name,
      email: u.email,
      team: teamName.get(String(u.teamId)) || '',
      hours: r?.shiftName || 'Office hours',
      daysInMonth: 0,
      workingDays: 0,
      holidays: 0,
      weeklyOffs: 0,
      present: 0,
      halfDays: 0,
      paidLeave: 0,
      unpaidLeave: 0,
      absent: 0,
      notYet: 0,
      lateDays: 0,
      workHours: 0,
      overtimeHours: Math.round(((otBy.get(uid) || 0) / 60) * 100) / 100,
      lossOfPayDays: 0,
      payableDays: 0,
      leaveByType: {},
    };
    const marks = {};
    for (const day of days) {
      if (day < joined) {
        marks[day] = '';
        continue;
      }
      row.daysInMonth += 1;
      const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
      const a = attBy.get(`${uid}|${day}`);
      const holiday = isHolidayDate(day);
      const off = !(r?.workingDays || [1, 2, 3, 4, 5]).includes(weekday);
      if (a?.actualWorkMinutes) row.workHours += a.actualWorkMinutes / 60;

      // Worked on a holiday / weekly off: shown as present, still a paid day.
      if (holiday || off) {
        if (a && ['present', 'half_day', 'incomplete'].includes(a.status)) {
          marks[day] = holiday ? 'H*' : 'WO*';
        } else {
          marks[day] = holiday ? 'H' : 'WO';
        }
        if (holiday) row.holidays += 1;
        else row.weeklyOffs += 1;
        continue;
      }
      row.workingDays += 1;

      const leave = leaveOn(uid, day);
      const status = a?.status || (leave ? 'leave' : null);
      if (status === 'leave') {
        const t = typeBy.get(String(leave?.leaveTypeId)) || types.find((x) => x.name === a?.leaveTypeName);
        const fraction = a?.leaveFraction || (leave && leave.startDate === leave.endDate && leave.totalDays === 0.5 ? 0.5 : 1);
        const code = t?.code || a?.leaveTypeName || 'Leave';
        row.leaveByType[code] = (row.leaveByType[code] || 0) + fraction;
        if (isPaidType(t)) row.paidLeave += fraction;
        else row.unpaidLeave += fraction;
        if (fraction === 0.5) row.present += 0.5; // the other half was worked
        marks[day] = fraction === 0.5 ? `½${code}` : code;
      } else if (status === 'present' || status === 'incomplete') {
        row.present += 1;
        if (minutesLate(hhmmIst(a.checkInTime), r) > 0) row.lateDays += 1;
        marks[day] = 'P';
      } else if (status === 'half_day') {
        row.halfDays += 1;
        marks[day] = 'HD';
      } else if (status === 'absent') {
        row.absent += 1;
        marks[day] = 'A';
      } else if (day >= today) {
        row.notYet += 1;
        marks[day] = '';
      } else if (status === 'manual_pending') {
        row.notYet += 1;
        marks[day] = '?';
      } else {
        // Past working day with no record at all (absence job didn't run): treat as absent.
        row.absent += 1;
        marks[day] = 'A';
      }
    }
    row.workHours = Math.round(row.workHours * 100) / 100;
    row.lossOfPayDays = row.absent + row.unpaidLeave + row.halfDays * 0.5;
    row.payableDays = row.daysInMonth - row.lossOfPayDays - row.notYet;
    rows.push(row);
    grid.push({ name: u.name, employeeId: u.employeeId || '', marks });
  }

  return { month, days, rows, grid, complete: last < today, leaveCodes: [...new Set(rows.flatMap((r) => Object.keys(r.leaveByType)))].sort() };
};

const COLUMNS = [
  ['employeeId', 'Employee ID', 12],
  ['name', 'Name', 24],
  ['email', 'Email', 28],
  ['team', 'Team', 16],
  ['hours', 'Hours / shift', 16],
  ['daysInMonth', 'Days in month', 9],
  ['workingDays', 'Working days', 9],
  ['holidays', 'Holidays', 9],
  ['weeklyOffs', 'Weekly offs', 9],
  ['present', 'Present', 9],
  ['halfDays', 'Half days', 9],
  ['paidLeave', 'Paid leave', 9],
  ['unpaidLeave', 'Unpaid leave', 9],
  ['absent', 'Absent', 9],
  ['lateDays', 'Late days', 9],
  ['workHours', 'Hours worked', 10],
  ['overtimeHours', 'Approved overtime (h)', 12],
  ['lossOfPayDays', 'Loss of pay days', 10],
  ['payableDays', 'Payable days', 10],
  ['notYet', 'Days not yet final', 10],
];

/** Excel workbook: Summary (for payroll), Day by day, and How to read. */
const toWorkbook = async (report, { company = process.env.COMPANY_NAME || 'Spheronix Technology' } = {}) => {
  const wb = new ExcelJS.Workbook();
  wb.creator = `${company} attendance app`;
  wb.created = new Date();

  const ws = wb.addWorksheet('Summary', { views: [{ state: 'frozen', xSplit: 2, ySplit: 1 }] });
  const leaveCols = report.leaveCodes.map((c) => [`leave:${c}`, `Leave ${c}`, 9]);
  const cols = [...COLUMNS.slice(0, 13), ...leaveCols, ...COLUMNS.slice(13)];
  ws.columns = cols.map(([key, header, width]) => ({ key, header, width }));
  for (const r of report.rows) {
    const flat = { ...r };
    for (const c of report.leaveCodes) flat[`leave:${c}`] = r.leaveByType[c] || 0;
    ws.addRow(flat);
  }
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
  ws.getRow(1).alignment = { wrapText: true, vertical: 'middle' };
  ws.getRow(1).height = 32;
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };

  const grid = wb.addWorksheet('Day by day', { views: [{ state: 'frozen', xSplit: 2, ySplit: 1 }] });
  grid.columns = [
    { key: 'employeeId', header: 'Employee ID', width: 12 },
    { key: 'name', header: 'Name', width: 24 },
    ...report.days.map((d) => ({ key: d, header: d.slice(8), width: 5 })),
  ];
  for (const g of report.grid) grid.addRow({ employeeId: g.employeeId, name: g.name, ...g.marks });
  grid.getRow(1).font = { bold: true };
  const colours = { A: 'FFFECACA', P: 'FFD1FAE5', HD: 'FFFEF3C7', H: 'FFE0E7FF', WO: 'FFF1F5F9' };
  grid.eachRow((row, n) => {
    if (n === 1) return;
    row.eachCell((cell, c) => {
      if (c < 3) return;
      const v = String(cell.value || '').replace('*', '');
      const fill = colours[v] || (v && !colours[v] ? 'FFE0F2FE' : null);
      if (fill) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } };
      cell.alignment = { horizontal: 'center' };
    });
  });

  const help = wb.addWorksheet('How to read');
  help.columns = [{ width: 22 }, { width: 90 }];
  [
    [`${company} — attendance for ${report.month}`, report.complete ? 'The month is over: these numbers are final.' : 'The month is not over: "Days not yet final" are not counted in payable days.'],
    ['Payable days', 'Days in the month (from the joining date) minus loss-of-pay days. Holidays, weekly offs and paid leave are paid.'],
    ['Loss of pay days', 'Absent days + unpaid leave + ½ for each half day.'],
    ['Unpaid leave', `Leave types marked unpaid on the leave settings (or with code ${UNPAID_CODES.join(', ')}).`],
    ['Approved overtime', 'Only overtime whose work was approved by the manager.'],
    ['P / A / HD', 'Present / Absent / Half day'],
    ['H / WO', 'Holiday / Weekly off. A * means the person worked that day.'],
    ['SL, CL, ...', 'Leave of that type. ½ means half a day of leave.'],
    ['?', 'Manual attendance request still waiting for approval.'],
  ].forEach((r) => help.addRow(r));
  help.getColumn(1).font = { bold: true };
  help.getColumn(2).alignment = { wrapText: true };

  return wb.xlsx.writeBuffer();
};

module.exports = { buildMonth, toWorkbook, daysOfMonth, hhmmIst, isPaidType };

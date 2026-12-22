/**
 * Approved leaves that took weekends or holidays from the balance, before leave counted working
 * days only. It only looks and never changes a balance: whether to give days back is for HR to decide.
 *
 *   node src/scripts/leave_days_report.js [--year=2026]
 */
const LeaveRequest = require('../models/LeaveRequest');
const calendar = require('../services/workCalendar.service');
const { leaveDays } = require('../services/leaveRules.service');
const { getCurrentYear } = require('../utils/dateUtils');
const { connectToTarget, runScript } = require('./lib/targetDb');

const find = async (year) => {
  await calendar.refresh();
  const leaves = await LeaveRequest.find({ status: 'approved', startDate: { $gte: `${year}-01-01`, $lte: `${year}-12-31` } })
    .populate('userId', 'name employeeId teamId shiftId')
    .populate('leaveTypeId', 'name')
    .sort({ startDate: 1 })
    .lean();
  const out = [];
  for (const l of leaves) {
    if (!l.userId) continue;
    const { days } = await leaveDays(l.userId, l.startDate, l.endDate);
    if (l.totalDays > days) out.push({ name: l.userId.name, employeeId: l.userId.employeeId, type: l.leaveTypeId?.name, from: l.startDate, to: l.endDate, taken: l.totalDays, working: days });
  }
  return out;
};

module.exports = { find };

if (require.main === module) {
  runScript(async (args) => {
    await connectToTarget({ args, writes: false });
    const rows = await find(Number(args.year) || getCurrentYear());
    console.log(`Leaves that took more than the working days: ${rows.length}`);
    for (const r of rows) console.log(`  ${r.employeeId || '-'}  ${r.name}  ${r.type}  ${r.from} to ${r.to}: took ${r.taken}, working days ${r.working}, difference ${r.taken - r.working}`);
    console.log('\nNothing was changed. The working days use today\'s shifts and holiday list.');
  });
}

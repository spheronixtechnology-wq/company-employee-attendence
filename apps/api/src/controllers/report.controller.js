const AuditLog = require('../models/AuditLog');
const User = require('../models/User');
const payroll = require('../services/payroll.service');
const { writeAuditLog } = require('../services/audit.service');
const { getClientIp } = require('../utils/ipUtils');
const { success, badRequest } = require('../utils/response');

/** Teams this person may report on: admins → all (or the one asked for), managers → their own teams. */
const teamScope = async (req) => {
  const asked = req.query.teamId || null;
  if (req.user.role === 'admin') return asked ? [asked] : null;
  const { getManagedTeams } = require('../services/teamAccess.service');
  const teams = (await getManagedTeams(req.user)).map((t) => String(t._id));
  if (asked) return teams.includes(String(asked)) ? [asked] : [];
  return teams;
};

/**
 * GET /api/reports/payroll?month=2027-01&format=xlsx|json&teamId=
 * Monthly attendance summary for salary (days present, leave, loss of pay, overtime).
 */
const payrollReport = async (req, res, next) => {
  try {
    const month = req.query.month;
    const teamIds = await teamScope(req);
    if (Array.isArray(teamIds) && teamIds.length === 0) return badRequest(res, 'You have no team to report on.');
    const report = await payroll.buildMonth({ month, teamIds });

    if (req.query.format === 'xlsx') {
      const buf = await payroll.toWorkbook(report);
      await writeAuditLog({
        action: 'PAYROLL_EXPORTED',
        performedBy: req.user,
        targetCollection: 'attendance',
        metadata: { month, teamIds, people: report.rows.length },
        ipAddress: getClientIp(req),
      });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="attendance-${month}.xlsx"`);
      return res.send(Buffer.from(buf));
    }
    return success(res, `Attendance for ${month}`, report);
  } catch (err) {
    if (err.status === 400) return badRequest(res, err.message);
    next(err);
  }
};

/**
 * GET /api/reports/audit?action=&userId=&targetUserId=&from=YYYY-MM-DD&to=YYYY-MM-DD&page=1
 * Who changed what, newest first (admins only). Read-only: audit entries can't be edited.
 */
const auditLog = async (req, res, next) => {
  try {
    const q = {};
    if (req.query.action) q.action = String(req.query.action);
    if (req.query.userId) q.performedBy = req.query.userId;
    if (req.query.targetUserId) q.targetUserId = req.query.targetUserId;
    if (req.query.from || req.query.to) {
      q.createdAt = {};
      if (req.query.from) q.createdAt.$gte = new Date(`${req.query.from}T00:00:00+05:30`);
      if (req.query.to) q.createdAt.$lte = new Date(`${req.query.to}T23:59:59+05:30`);
    }
    if (req.query.search) {
      const re = new RegExp(String(req.query.search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').slice(0, 60), 'i');
      const people = await User.find({ $or: [{ name: re }, { email: re }] }).select('_id').limit(50).lean();
      const ids = people.map((p) => p._id);
      q.$or = [{ action: re }, { reason: re }, { performedBy: { $in: ids } }, { targetUserId: { $in: ids } }];
    }
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(10, Number(req.query.limit) || 50));
    const [rows, total, actions] = await Promise.all([
      AuditLog.find(q)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate('performedBy', 'name email role')
        .populate('targetUserId', 'name email')
        .lean(),
      AuditLog.countDocuments(q),
      AuditLog.distinct('action'),
    ]);
    return success(res, 'Audit history', { rows, total, page, pages: Math.ceil(total / limit), actions: actions.sort() });
  } catch (err) {
    if (err.name === 'CastError') return badRequest(res, 'One of the filters is not valid.');
    next(err);
  }
};

module.exports = { payrollReport, auditLog };

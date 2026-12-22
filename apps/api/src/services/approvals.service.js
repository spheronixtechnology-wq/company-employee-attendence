const Attendance = require('../models/Attendance');
const DeviceRequest = require('../models/DeviceRequest');
const LeaveRequest = require('../models/LeaveRequest');
const ManualAttendanceRequest = require('../models/ManualAttendanceRequest');
const Overtime = require('../models/Overtime');
const RemoteWorkRequest = require('../models/RemoteWorkRequest');
const User = require('../models/User');
const { getEffectivePermissions } = require('./managerPermission.service');
const { getManagedMemberIds } = require('./teamAccess.service');
const { getTodayDateString } = require('../utils/dateUtils');
const { formatDeviceLabel } = require('../utils/deviceUtils');

/**
 * Everything that waits for a decision, in one list. It only reads: each decision still goes to
 * its own route, which checks the permission and the team again. So this list can't let anyone
 * do more than before.
 */
const PER_KIND = 200;

// The permission each kind needs (config/managerPermissions.js). Same keys as on the decision routes.
const KINDS = {
  leave: 'canApproveLeaves',
  remote: 'canApproveLeaves',
  manual: 'canApproveManualAttendance',
  overtime: 'canApproveOvertime',
  overtime_work: 'canApproveOvertime',
  reactivation: 'canReviewReactivations',
  device: 'canManageDeviceRequests',
};

const load = {
  leave: async (scope) =>
    (await LeaveRequest.find({ ...scope, status: 'pending' }).populate('leaveTypeId', 'name').sort({ createdAt: 1 }).limit(PER_KIND).lean()).map((r) => ({
      ...r, title: r.leaveTypeId?.name || 'Leave', from: r.startDate, to: r.endDate, days: r.totalDays, askedAt: r.createdAt,
    })),
  remote: async (scope) =>
    (await RemoteWorkRequest.find({ ...scope, status: 'pending' }).sort({ createdAt: 1 }).limit(PER_KIND).lean()).map((r) => ({
      ...r, title: r.kind === 'home' ? 'Work from home' : `On duty: ${r.place}`, from: r.startDate, to: r.endDate, askedAt: r.createdAt,
    })),
  manual: async (scope) =>
    (await ManualAttendanceRequest.find({ ...scope, status: 'pending' }).sort({ createdAt: 1 }).limit(PER_KIND).lean()).map((r) => ({
      ...r, title: 'Mark present by hand', from: r.requestDate, to: r.requestDate, askedAt: r.createdAt,
    })),
  overtime: async (scope) =>
    (await Overtime.find({ ...scope, status: 'permission_pending' }).sort({ createdAt: 1 }).limit(PER_KIND).lean()).map((r) => ({
      ...r, title: 'Permission for overtime', from: r.date, to: r.date, minutes: r.expectedDurationMinutes, startAt: r.requestedStartTime, endAt: r.requestedEndTime, askedAt: r.createdAt,
    })),
  overtime_work: async (scope) =>
    (await Overtime.find({ ...scope, status: 'work_verification_pending' }).sort({ workSubmittedAt: 1 }).limit(PER_KIND).lean()).map((r) => ({
      ...r, title: 'Overtime worked', from: r.date, to: r.date, minutes: r.recordedMinutes, startAt: r.actualStartTime, endAt: r.actualEndTime, reason: r.workDetails, askedAt: r.workSubmittedAt || r.updatedAt,
    })),
  // A closed day can only be reopened on the day itself, before 6:30 PM.
  reactivation: async (scope) =>
    (await Attendance.find({ ...scope, date: getTodayDateString(), reactivationStatus: 'pending' }).limit(PER_KIND).lean()).map((r) => ({
      ...r, title: 'Reopen a closed day', from: r.date, to: r.date, reason: r.outOfBoundsReason, askedAt: r.reactivationRequestedAt || r.autoCheckoutAt || r.updatedAt,
    })),
  device: async (scope) =>
    (await DeviceRequest.find({ ...scope, status: 'pending' }).sort({ createdAt: 1 }).limit(PER_KIND).lean()).map((r) => ({
      ...r, title: `Use ${formatDeviceLabel(r.requestedDeviceLabel) || 'another phone'}`, from: null, to: null, askedAt: r.createdAt,
    })),
};

/** For each leave request: who else in the same team already has approved leave on those days. */
const addClashes = async (items, people) => {
  const leaves = items.filter((i) => i.kind === 'leave');
  if (!leaves.length) return;
  const teams = [...new Set(leaves.map((i) => String(people.get(String(i.userId))?.teamId?._id || '')).filter(Boolean))];
  const mates = await User.find({ teamId: { $in: teams }, isActive: true, deletedAt: null }).select('name teamId').lean();
  const byId = new Map(mates.map((m) => [String(m._id), m]));
  const approved = await LeaveRequest.find({
    userId: { $in: mates.map((m) => m._id) },
    status: 'approved',
    startDate: { $lte: leaves.reduce((max, i) => (i.to > max ? i.to : max), '') },
    endDate: { $gte: leaves.reduce((min, i) => (i.from < min ? i.from : min), '9999') },
  }).select('userId startDate endDate').lean();
  for (const item of leaves) {
    const team = String(people.get(String(item.userId))?.teamId?._id || '');
    const names = approved
      .filter((l) => l.startDate <= item.to && l.endDate >= item.from && String(l.userId) !== String(item.userId))
      .map((l) => byId.get(String(l.userId)))
      .filter((m) => m && String(m.teamId) === team)
      .map((m) => m.name);
    item.alsoAway = [...new Set(names)];
  }
};

/** What this admin or manager has to decide, oldest first. */
const waitingFor = async (user) => {
  const isAdmin = user.role === 'admin';
  const [permissions, memberIds] = isAdmin ? [null, null] : await Promise.all([getEffectivePermissions(user._id), getManagedMemberIds(user)]);
  const scope = isAdmin ? {} : { userId: { $in: memberIds } };
  const kinds = Object.keys(KINDS).filter((k) => isAdmin || permissions[KINDS[k]] === true);

  const lists = await Promise.all(kinds.map(async (kind) => (await load[kind](scope)).map((r) => ({ ...r, kind }))));
  const found = lists.flat();
  const people = new Map(
    (await User.find({ _id: { $in: found.map((i) => i.userId) }, deletedAt: null }).select('name designation teamId').populate('teamId', 'name').lean()).map((p) => [String(p._id), p])
  );
  const items = found
    .filter((i) => people.has(String(i.userId)))
    .sort((a, b) => new Date(a.askedAt || 0) - new Date(b.askedAt || 0));
  await addClashes(items, people);

  return {
    kinds,
    counts: Object.fromEntries(kinds.map((k) => [k, items.filter((i) => i.kind === k).length])),
    total: items.length,
    items: items.map((i) => {
      const person = people.get(String(i.userId));
      return {
        id: i._id,
        kind: i.kind,
        person: { id: person._id, name: person.name, designation: person.designation || null, team: person.teamId?.name || null },
        title: i.title,
        reason: i.reason || null,
        from: i.from,
        to: i.to,
        days: i.days ?? null,
        minutes: i.minutes ?? null,
        startAt: i.startAt || null, // overtime: the time asked for, or really worked
        endAt: i.endAt || null,
        askedAt: i.askedAt || null,
        alsoAway: i.alsoAway || [],
        // Overtime is decided by the team's manager; admins can see that it waits.
        canDecide: !(isAdmin && i.kind.startsWith('overtime')),
      };
    }),
  };
};

module.exports = { waitingFor, KINDS };

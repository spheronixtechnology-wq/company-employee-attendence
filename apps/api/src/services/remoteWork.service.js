const Attendance = require('../models/Attendance');
const LeaveRequest = require('../models/LeaveRequest');
const RemoteWorkRequest = require('../models/RemoteWorkRequest');
const User = require('../models/User');
const { writeAuditLog } = require('./audit.service');
const { createNotification } = require('./notification.service');
const { emitToUser } = require('../socket');
const { tellAbout, tellManagersOf, notifyManagersOf } = require('./liveNotices.service');
const { managesEmployee } = require('./teamAccess.service');
const { leaveDays } = require('./leaveRules.service');
const { forBroadcast } = require('../utils/attendanceBroadcast');
const { getTodayDateString } = require('../utils/dateUtils');
const { AppError } = require('../utils/appError');

const MAX_DAYS = 60;
const NAMES = { home: 'work from home', duty: 'on duty' };
const period = (r) => (r.startDate === r.endDate ? r.startDate : `${r.startDate} to ${r.endDate}`);
const overlapping = (userId, from, to, statuses) => ({ userId, status: { $in: statuses }, startDate: { $lte: to }, endDate: { $gte: from } });

const ask = async (user, { kind, startDate, endDate, place, reason }) => {
  if (endDate < startDate) throw new AppError(400, 'The last day cannot be before the first day.');
  if (startDate < getTodayDateString()) throw new AppError(400, 'This day is over. For a day in the past, use a manual attendance request.');
  if (kind === 'duty' && !place) throw new AppError(400, 'Say where you will be on duty.');
  const { days, daysOff } = await leaveDays(user, startDate, endDate);
  if (!days) throw new AppError(400, 'These days are already days off.');
  if (days + daysOff.length > MAX_DAYS) throw new AppError(400, `One request can be for ${MAX_DAYS} days at most.`);
  if (await RemoteWorkRequest.exists(overlapping(user._id, startDate, endDate, ['pending', 'approved']))) throw new AppError(400, 'You already have a request for one of these days.');
  if (await LeaveRequest.exists(overlapping(user._id, startDate, endDate, ['approved']))) throw new AppError(400, 'You have approved leave on one of these days.');

  const request = await RemoteWorkRequest.create({ userId: user._id, kind, startDate, endDate, place: kind === 'duty' ? place : null, reason });
  await notifyManagersOf(user, { type: 'remote_work', title: 'Request to work elsewhere', message: `${user.name} asks for ${NAMES[kind]}: ${period(request)}.`, relatedId: request._id }, { adminsToo: false });
  await tellManagersOf(user, 'remote:request_created', { requestId: request._id });
  return request;
};

/** The person takes a request back: while it waits, or approved but not started yet. */
const cancel = async (user, id) => {
  const today = getTodayDateString();
  const request = await RemoteWorkRequest.findOneAndUpdate(
    { _id: id, userId: user._id, $or: [{ status: 'pending' }, { status: 'approved', startDate: { $gt: today } }] },
    { $set: { status: 'cancelled' } },
    { new: true }
  );
  if (!request) throw new AppError((await RemoteWorkRequest.exists({ _id: id, userId: user._id })) ? 409 : 404, 'This request cannot be cancelled any more.');
  await tellManagersOf(user, 'remote:resolved', { requestId: request._id });
  return request;
};

const decide = async ({ id, by, approve, note }) => {
  const request = await RemoteWorkRequest.findById(id).lean();
  if (!request) throw new AppError(404, 'Request not found.');
  if (String(request.userId) === String(by._id)) throw new AppError(403, 'You cannot decide your own request.');
  if (!(await managesEmployee(by, request.userId))) throw new AppError(403, 'This person is not in your team.');
  if (approve && request.endDate < getTodayDateString()) throw new AppError(400, 'These days are over.');
  // One step: only a request that still waits can be decided, so two clicks give one answer.
  const decided = await RemoteWorkRequest.findOneAndUpdate(
    { _id: id, status: 'pending' },
    { $set: { status: approve ? 'approved' : 'rejected', decidedBy: by._id, decidedAt: new Date(), decisionNote: note || null } },
    { new: true }
  );
  if (!decided) throw new AppError(400, 'Someone has already decided this request.');
  const person = await User.findById(decided.userId).select('name teamId').lean();
  await createNotification({
    userId: decided.userId,
    type: 'remote_work',
    title: approve ? 'Approved: working elsewhere' : 'Not approved: working elsewhere',
    message: `Your request (${NAMES[decided.kind]}, ${period(decided)}) was ${approve ? 'approved. On these days you can check in without being at the office.' : 'not approved.'}${note ? ` Note: ${note}` : ''}`,
    relatedId: decided._id,
  });
  await writeAuditLog({ action: approve ? 'REMOTE_WORK_APPROVED' : 'REMOTE_WORK_REJECTED', performedBy: by, targetCollection: 'remote_work', targetId: decided._id, targetUserId: decided.userId, metadata: { kind: decided.kind, startDate: decided.startDate, endDate: decided.endDate } });
  await tellManagersOf(person, 'remote:resolved', { requestId: decided._id });
  emitToUser(decided.userId, 'remote:resolved', { requestId: decided._id });
  return decided;
};

/** The approved request that covers this day, if there is one. */
const approvedFor = (userId, day) => RemoteWorkRequest.findOne(overlapping(userId, day, day, ['approved'])).lean();

const mine = async (user) => {
  const today = getTodayDateString();
  const [requests, attendance] = await Promise.all([
    RemoteWorkRequest.find({ userId: user._id }).sort({ startDate: -1 }).limit(50).lean(),
    Attendance.findOne({ userId: user._id, date: today }).select('checkInTime checkOutTime checkInMethod').lean(),
  ]);
  return {
    requests: requests.map((r) => ({ ...r, canCancel: r.status === 'pending' || (r.status === 'approved' && r.startDate > today) })),
    today: requests.find((r) => r.status === 'approved' && r.startDate <= today && r.endDate >= today) || null,
    checkedIn: Boolean(attendance?.checkInTime),
    checkedOut: Boolean(attendance?.checkOutTime),
    remoteDay: attendance?.checkInMethod === 'remote',
  };
};

/**
 * Check-in on an approved day. The approval takes the place of the office check, so no location is
 * asked for or saved. Everything else of the day stays the same: breaks, daily log, check-out.
 */
const checkIn = async (user, { ip } = {}) => {
  const today = getTodayDateString();
  const request = await approvedFor(user._id, today);
  if (!request) throw new AppError(403, 'You have no approval to work elsewhere today. Check in at the office, or ask your manager first.');
  let day = await Attendance.findOne({ userId: user._id, date: today });
  if (day?.checkInTime) throw new AppError(400, 'Attendance already marked for today.');
  day = day || new Attendance({ userId: user._id, date: today });
  day.set({ checkInTime: new Date(), status: 'present', checkInMethod: 'remote', remoteKind: request.kind, checkInIp: ip || null });
  try {
    await day.save();
  } catch (err) {
    if (err.code === 11000) throw new AppError(400, 'Attendance already marked for today.');
    throw err;
  }
  await tellAbout(user, 'attendance:update', { type: 'check_in', userId: user._id, userName: user.name, teamId: user.teamId?._id || user.teamId, attendance: forBroadcast(day) });
  return day;
};

module.exports = { ask, cancel, decide, mine, checkIn, approvedFor, NAMES };

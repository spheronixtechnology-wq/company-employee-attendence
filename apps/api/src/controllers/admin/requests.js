const { success, badRequest } = require('../../utils/response');
const User = require('../../models/User');
const Team = require('../../models/Team');
const DeviceRequest = require('../../models/DeviceRequest');
const RegisteredDevice = require('../../models/RegisteredDevice');
const Notification = require('../../models/Notification');
const { createNotification } = require('../../services/notification.service');
const { emitToUser, emitToDeviceRequest } = require('../../socket');
const { tellManagersOf } = require('../../services/liveNotices.service');
const BiometricCredential = require('../../models/BiometricCredential');
const LeaveRequest = require('../../models/LeaveRequest');
const leaveService = require('../../services/leave.service');
const { formatDeviceLabel } = require('../../utils/deviceUtils');
const sessionReactivationService = require('../../services/sessionReactivation.service');

/**
 * GET /api/admin/device-requests
 * Returns all company device requests, filtered by status, formatted with labels and counts.
 */
const getDeviceRequests = async (req, res) => {
  try {
    const validUserIds = await User.distinct('_id');
    const status = req.query.status || 'all';

    const baseQuery = { userId: { $in: validUserIds } };
    const query = { ...baseQuery };
    if (status !== 'all') {
      query.status = status;
    }

    const [rawRequests, counts] = await Promise.all([
      DeviceRequest.find(query)
        .populate({
          path: 'userId',
          select: 'name email role designation teamId avatarUrl',
          populate: { path: 'teamId', select: 'name' },
        })
        .sort({ createdAt: -1 })
        .lean(),
      (async () => {
        const [all, pending, approved, rejected] = await Promise.all([
          DeviceRequest.countDocuments(baseQuery),
          DeviceRequest.countDocuments({ ...baseQuery, status: 'pending' }),
          DeviceRequest.countDocuments({ ...baseQuery, status: 'approved' }),
          DeviceRequest.countDocuments({ ...baseQuery, status: 'rejected' }),
        ]);
        return { all, pending, approved, rejected };
      })(),
    ]);

    const requests = rawRequests.map((r) => ({
      ...r,
      requestedDeviceLabel: formatDeviceLabel(r.requestedDeviceLabel),
    }));

    // Mark notifications for device requests as read for this admin
    if (req.user?._id) {
      await Notification.updateMany(
        { userId: req.user._id, isRead: false, type: { $in: ['device_request', 'new_device_request', 'device_request_submitted'] } },
        { $set: { isRead: true } }
      );
    }

    return success(res, 'Fetched device requests', { requests, counts });
  } catch (error) {
    console.error('getDeviceRequests error:', error);
    return badRequest(res, 'Failed to fetch device requests');
  }
};

/**
 * PATCH /api/admin/device-requests/:id/decision
 * Admin approves or rejects any employee device replacement request.
 */
const handleDeviceRequestDecision = async (req, res) => {
  try {
    const { id } = req.params;
    const { action, decisionNote, approvedUntil } = req.body;

    if (!['approve', 'reject'].includes(action)) {
      return badRequest(res, 'Action must be approve or reject');
    }

    const request = await DeviceRequest.findById(id);
    if (!request) return badRequest(res, 'Device request not found');

    const newStatus = action === 'approve' ? 'approved' : 'rejected';
    // Only a request that is still pending can be decided, and only once.
    const decided = { status: newStatus, decisionNote: decisionNote || null };
    if (action === 'approve' && approvedUntil) decided.requestedUntil = approvedUntil;
    const claimed = await DeviceRequest.findOneAndUpdate({ _id: id, status: 'pending' }, { $set: decided }, { new: true });
    if (!claimed) return badRequest(res, `This request has already been ${request.status === 'pending' ? 'decided' : request.status}.`);
    request.set(claimed.toObject());

    if (action === 'approve') {
      // Revoke all previous devices
      await RegisteredDevice.updateMany({ userId: request.userId }, { isActive: false, status: 'REVOKED' });

      // Invalidate all previous biometric credentials tied to revoked devices
      await BiometricCredential.updateMany({ userId: request.userId }, { isActive: false });

      // Create new active device
      const newDevice = new RegisteredDevice({
        userId: request.userId,
        status: 'ACTIVE',
        isActive: true,
        temporaryUntil: request.requestedUntil || null,
        deviceLabel: formatDeviceLabel(request.requestedDeviceLabel) || null,
        userAgent: request.userAgent || null,
        deviceFingerprint: request.deviceFingerprint || null,
        ipAddress: request.ipAddress || null,
        lastSeenIp: request.ipAddress || null,
        lastSeenAt: new Date(),
      });
      await newDevice.save();

      // Invalidate old device sessions immediately
      await User.findByIdAndUpdate(request.userId, { $inc: { tokenVersion: 1 } });
    }

    await createNotification({
      userId: request.userId,
      type: action === 'approve' ? 'device_approved' : 'device_rejected',
      title: 'Device Request ' + (action === 'approve' ? 'Approved by Admin ✅' : 'Rejected by Admin ❌'),
      message: `Your device request has been ${action}d by Admin.` + (decisionNote ? ` Note: ${decisionNote}` : ''),
      relatedId: request._id,
    });

    // Mark notifications related to this request as read
    await Notification.updateMany(
      { relatedId: request._id, isRead: false },
      { $set: { isRead: true } }
    );

    // Tell the person, the managers who may act on them, admins, and the sign-in page that is waiting
    emitToUser(request.userId, 'device:request_resolved', {
      requestId: request._id,
      action,
      status: newStatus,
      decisionNote,
      userId: request.userId,
    });
    await tellManagersOf(await User.findById(request.userId).select('teamId').lean(), 'device:request_resolved', {
      requestId: request._id,
      action,
      status: newStatus,
      userId: request.userId,
    });
    emitToDeviceRequest(request._id, 'device:request_resolved', {
      requestId: request._id,
      action,
      status: newStatus,
      decisionNote,
      userId: request.userId,
    });

    return success(res, `Device request ${action}d successfully`, { request });
  } catch (error) {
    console.error('admin handleDeviceRequestDecision error:', error);
    return badRequest(res, 'Failed to handle device request decision');
  }
};

/**
 * GET /api/admin/leave-requests
 * Returns all company leave requests with optional status and team filters.
 */
const getLeaveRequests = async (req, res) => {
  try {
    const status = req.query.status || 'pending';
    const baseQuery = {};

    if (req.query.teamId && req.query.teamId !== 'all') {
      const teamUsers = await User.find({ teamId: req.query.teamId }).select('_id').lean();
      baseQuery.userId = { $in: teamUsers.map((u) => u._id) };
    }

    const query = { ...baseQuery };
    if (status !== 'all') {
      query.status = status;
    }

    const [requests, teams, pendingCount, approvedCount, rejectedCount, totalCount] = await Promise.all([
      LeaveRequest.find(query)
        .populate({
          path: 'userId',
          select: 'name email designation avatarUrl teamId',
          populate: { path: 'teamId', select: 'name' },
        })
        .populate('leaveTypeId', 'name code')
        .sort({ createdAt: -1 })
        .lean(),
      Team.find({ isActive: true }).select('name').sort({ name: 1 }).lean(),
      LeaveRequest.countDocuments({ ...baseQuery, status: 'pending' }),
      LeaveRequest.countDocuments({ ...baseQuery, status: 'approved' }),
      LeaveRequest.countDocuments({ ...baseQuery, status: 'rejected' }),
      LeaveRequest.countDocuments(baseQuery),
    ]);

    const counts = {
      total: totalCount,
      pending: pendingCount,
      approved: approvedCount,
      rejected: rejectedCount,
    };

    return success(res, 'Fetched leave requests', { requests, teams, counts });
  } catch (error) {
    console.error('admin getLeaveRequests error:', error);
    return badRequest(res, 'Failed to fetch leave requests');
  }
};

/**
 * POST /api/admin/leave/:id/decision
 * Admin approves or rejects a leave request.
 */
const handleLeaveDecision = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { decision, decisionNote } = req.body;

    if (!['approved', 'rejected'].includes(decision)) {
      return badRequest(res, 'Decision must be approved or rejected');
    }

    const leave = await LeaveRequest.findById(id);
    if (!leave) return badRequest(res, 'Leave request not found');

    const updatedLeave = await leaveService.makeLeaveDecision({
      leaveId: id,
      decidedBy: req.user,
      decision,
      decisionNote,
    });

    return success(res, `Leave request ${decision}`, { leave: updatedLeave });
  } catch (error) {
    return next(error);
  }
};

const getSessionReactivations = async (req, res) => {
  try {
    const { date, search } = req.query;
    const data = await sessionReactivationService.getSessionReactivations({
      date,
      teamIds: null,
      search,
    });
    return success(res, 'Session reactivations fetched successfully', data);
  } catch (error) {
    console.error('admin.getSessionReactivations error:', error);
    return badRequest(res, 'Failed to fetch session reactivations');
  }
};

const handleSessionReactivationDecision = async (req, res, next) => {
  try {
    const { id } = req.params;
    let { action, decision, notes } = req.body;
    action = action || decision || (req.path.includes('approve') ? 'approve' : (req.path.includes('reject') ? 'reject' : null));

    if (!['approve', 'reject'].includes(action)) {
      return badRequest(res, "Action must be either 'approve' or 'reject'");
    }

    const reviewerUser = req.user;
    const ipAddress = req.ip || req.connection?.remoteAddress;

    let result;
    if (action === 'approve') {
      result = await sessionReactivationService.approveSessionReactivation({
        attendanceId: id,
        reviewerUser,
        notes,
        ipAddress,
      });
    } else {
      result = await sessionReactivationService.rejectSessionReactivation({
        attendanceId: id,
        reviewerUser,
        notes,
        ipAddress,
      });
    }

    if (!result.success) {
      return res.status(result.statusCode || 400).json(result);
    }

    return success(res, result.message, result);
  } catch (error) {
    return next(error); // known problems keep their message; anything else is logged and answered generally
  }
};

module.exports = {
  getDeviceRequests,
  handleDeviceRequestDecision,
  getLeaveRequests,
  handleLeaveDecision,
  getSessionReactivations,
  handleSessionReactivationDecision,
};

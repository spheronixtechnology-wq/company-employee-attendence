const User = require('../../models/User');
const DeviceRequest = require('../../models/DeviceRequest');
const LocationRequest = require('../../models/LocationRequest');
const Notification = require('../../models/Notification');
const RegisteredDevice = require('../../models/RegisteredDevice');
const EmployeeLocation = require('../../models/EmployeeLocation');
const BiometricCredential = require('../../models/BiometricCredential');
const { createNotification } = require('../../services/notification.service');
const { getManagedTeams, getTeamMemberIds } = require('../../services/teamAccess.service');
const { emitToUser, emitToDeviceRequest } = require('../../socket');
const { tellManagersOf } = require('../../services/liveNotices.service');
const { success, badRequest, forbidden, notFound } = require('../../utils/response');
const { formatDeviceLabel } = require('../../utils/deviceUtils');

const getDeviceRequests = async (req, res) => {
  try {
    const status = req.query.status || 'pending';
    const teams = await getManagedTeams(req.user);
    if (!teams || teams.length === 0) {
      return success(res, 'Fetched device requests', {
        requests: [],
        counts: { all: 0, pending: 0, approved: 0, rejected: 0 }
      });
    }

    const memberIds = await getTeamMemberIds(teams.map(t => t._id));
    
    const baseQuery = { userId: { $in: memberIds } };
    const query = { ...baseQuery };
    if (status !== 'all') query.status = status;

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

    // Mark notifications for device requests as read for this manager
    await Notification.updateMany(
      { userId: req.user._id, isRead: false, type: { $in: ['device_request', 'new_device_request', 'device_request_submitted'] } },
      { $set: { isRead: true } }
    );

    return success(res, 'Fetched device requests', { requests, counts });
  } catch (error) {
    console.error('getDeviceRequests error:', error);
    return badRequest(res, 'Failed to fetch device requests');
  }
};

const handleDeviceRequestDecision = async (req, res) => {
  try {
    const { id } = req.params;
    const { action, decisionNote, approvedUntil } = req.body;

    if (!['approve', 'reject'].includes(action)) {
      return badRequest(res, 'Action must be approve or reject');
    }

    const request = await DeviceRequest.findById(id);
    if (!request) return notFound(res, 'Device request not found');

    const teams = await getManagedTeams(req.user);
    if (!teams || teams.length === 0) return forbidden(res, 'You do not manage any team');

    const memberIds = await getTeamMemberIds(teams.map(t => t._id));
    if (!memberIds.map(m => m.toString()).includes(request.userId.toString())) {
      return forbidden(res, 'This user is not in your team');
    }

    const newStatus = action === 'approve' ? 'approved' : 'rejected';
    // Only a request that is still pending can be decided, and only once.
    const decided = { status: newStatus, decisionNote };
    if (action === 'approve' && approvedUntil) decided.requestedUntil = approvedUntil;
    const claimed = await DeviceRequest.findOneAndUpdate({ _id: id, status: 'pending' }, { $set: decided }, { new: true });
    if (!claimed) return badRequest(res, `This request has already been ${request.status === 'pending' ? 'decided' : request.status}.`);
    request.set(claimed.toObject());

    if (action === 'approve') {
      // Deactivate existing device
      await RegisteredDevice.updateMany({ userId: request.userId }, { isActive: false, status: 'REVOKED' });

      // Invalidate all previous biometric credentials tied to revoked devices
      await BiometricCredential.updateMany({ userId: request.userId }, { isActive: false });
      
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
      title: 'Device Request ' + (action === 'approve' ? 'Approved ✅' : 'Rejected ❌'),
      message: `Your device request has been ${action}d.` + (decisionNote ? ` Note: ${decisionNote}` : ''),
      relatedId: request._id
    });

    // Mark manager notifications related to this request as read
    await Notification.updateMany(
      { relatedId: request._id, isRead: false },
      { $set: { isRead: true } }
    );

    // Real-time WebSocket emission to the employee, managers, admins, and guest login socket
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

    return success(res, `Device request ${action}d`, { request });
  } catch (error) {
    console.error('handleDeviceRequestDecision error:', error);
    return badRequest(res, 'Failed to handle device request decision');
  }
};

const getLocationRequests = async (req, res) => {
  try {
    const status = req.query.status || 'pending';
    const teams = await getManagedTeams(req.user);
    if (!teams || teams.length === 0) {
      return success(res, 'Fetched location requests', {
        requests: [],
        counts: { all: 0, pending: 0, approved: 0, rejected: 0 }
      });
    }

    const memberIds = await getTeamMemberIds(teams.map(t => t._id));
    
    const baseQuery = { userId: { $in: memberIds } };
    const query = { ...baseQuery };
    if (status !== 'all') query.status = status;

    const [requests, counts] = await Promise.all([
      LocationRequest.find(query)
        .populate({
          path: 'userId',
          select: 'name email role designation teamId avatarUrl',
          populate: { path: 'teamId', select: 'name' },
        })
        .populate('requestedLocationId', 'officeName address')
        .sort({ createdAt: -1 })
        .lean(),
      (async () => {
        const [all, pending, approved, rejected] = await Promise.all([
          LocationRequest.countDocuments(baseQuery),
          LocationRequest.countDocuments({ ...baseQuery, status: 'pending' }),
          LocationRequest.countDocuments({ ...baseQuery, status: 'approved' }),
          LocationRequest.countDocuments({ ...baseQuery, status: 'rejected' }),
        ]);
        return { all, pending, approved, rejected };
      })(),
    ]);

    return success(res, 'Fetched location requests', { requests, counts });
  } catch (error) {
    console.error('getLocationRequests error:', error);
    return badRequest(res, 'Failed to fetch location requests');
  }
};

const handleLocationRequestDecision = async (req, res) => {
  try {
    const { id } = req.params;
    const { action, decisionNote } = req.body;

    if (!['approve', 'reject'].includes(action)) {
      return badRequest(res, 'Action must be approve or reject');
    }

    const request = await LocationRequest.findById(id);
    if (!request) return notFound(res, 'Location request not found');

    const teams = await getManagedTeams(req.user);
    if (!teams || teams.length === 0) return forbidden(res, 'You do not manage any team');

    const memberIds = await getTeamMemberIds(teams.map(t => t._id));
    if (!memberIds.map(m => m.toString()).includes(request.userId.toString())) {
      return forbidden(res, 'This user is not in your team');
    }

    const newStatus = action === 'approve' ? 'approved' : 'rejected';
    const claimed = await LocationRequest.findOneAndUpdate({ _id: id, status: 'pending' }, { $set: { status: newStatus, decisionNote } }, { new: true });
    if (!claimed) return badRequest(res, `This request has already been ${request.status === 'pending' ? 'decided' : request.status}.`);
    request.set(claimed.toObject());

    if (action === 'approve') {
      await EmployeeLocation.updateMany({ userId: request.userId }, { isActive: false });
      
      const newLoc = new EmployeeLocation({
        userId: request.userId,
        officeLocationId: request.requestedLocationId,
        isActive: true,
        validUntil: request.requestedUntil || null
      });
      await newLoc.save();
    }

    await createNotification({
      userId: request.userId,
      type: 'general',
      title: 'Location Request ' + (action === 'approve' ? 'Approved ✅' : 'Rejected ❌'),
      message: `Your location request has been ${action}d.` + (decisionNote ? ` Note: ${decisionNote}` : ''),
      relatedId: request._id
    });

    // Real-time WebSocket emission to the employee
    emitToUser(request.userId, 'location:request_resolved', {
      requestId: request._id,
      action,
      status: newStatus,
      decisionNote,
      userId: request.userId,
    });

    return success(res, `Location request ${action}d`, { request });
  } catch (error) {
    console.error('handleLocationRequestDecision error:', error);
    return badRequest(res, 'Failed to handle location request decision');
  }
};

module.exports = {
  getDeviceRequests,
  handleDeviceRequestDecision,
  getLocationRequests,
  handleLocationRequestDecision,
};

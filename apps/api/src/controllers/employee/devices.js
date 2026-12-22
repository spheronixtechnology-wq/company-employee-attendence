const RegisteredDevice = require('../../models/RegisteredDevice');
const DeviceRequest = require('../../models/DeviceRequest');
const { success, badRequest } = require('../../utils/response');
const { getClientIp } = require('../../utils/ipUtils');
const { buildDeviceLabel, formatDeviceLabel } = require('../../utils/deviceUtils');
const { tellManagersOf, notifyManagersOf } = require('../../services/liveNotices.service');
const { computeDeviceStatus } = require('./shared');

const requestDeviceApproval = async (req, res) => {
  try {
    const userId = req.user._id;
    const { requestType, reason, requestedDeviceLabel, requestedUntil } = req.body;
    const rawUA = req.headers['user-agent'] || '';

    // GUARD 1: Block if already has an active registered device (force replacement flow)
    if (requestType === 'register' || !requestType) {
      const activeDevice = await RegisteredDevice.findOne({ userId, isActive: true, status: 'ACTIVE' });
      if (activeDevice && !(activeDevice.temporaryUntil && new Date() > new Date(activeDevice.temporaryUntil))) {
        return badRequest(res, 'You already have an active registered device. To switch devices, please submit a replacement request from the Device Status page.');
      }
    }

    // GUARD 2: Block duplicate pending request
    const existingRequest = await DeviceRequest.findOne({ userId, status: 'pending' });
    if (existingRequest) {
      return badRequest(res, 'You already have a pending device request. Please wait for it to be approved or rejected.');
    }

    // Auto-build device label from User-Agent if client didn't send one
    const autoLabel = buildDeviceLabel(rawUA);
    let finalLabel = (requestedDeviceLabel && requestedDeviceLabel.trim()) ? requestedDeviceLabel.trim() : autoLabel;
    finalLabel = formatDeviceLabel(finalLabel);
    if (finalLabel.length > 80) {
      finalLabel = finalLabel.slice(0, 80).trim();
    }

    const newRequest = new DeviceRequest({
      userId,
      status: 'pending',
      requestType: requestType || 'register',
      reason: reason || '',
      requestedDeviceLabel: finalLabel,
      requestedUntil: requestedUntil ? new Date(requestedUntil) : null,
      deviceFingerprint: req.body.deviceFingerprint || req.headers['x-device-fingerprint'] || null,
      ipAddress: getClientIp(req),
      userAgent: rawUA,
    });

    await newRequest.save();

    await tellManagersOf(req.user, 'device:request_created', { requestId: newRequest._id, userId, userName: req.user.name });
    await notifyManagersOf(req.user, {
      type: 'device_request_submitted',
      title: 'New Device Request',
      message: `${req.user.name} submitted a ${newRequest.requestType} request for ${finalLabel}.${reason ? ' Reason: ' + reason : ''}`,
      relatedId: newRequest._id,
    });

    return success(res, 'Device approval requested successfully', { request: newRequest });
  } catch (error) {
    console.error('Error requesting device approval:', error);
    return badRequest(res, 'Failed to request device approval');
  }
};

const getDeviceStatus = async (req, res) => {
  try {
    const { deviceStatus, pendingRequest } = await computeDeviceStatus(req.user._id);
    return success(res, 'Device status fetched', { deviceStatus, pendingRequest });
  } catch (error) {
    console.error('getDeviceStatus error:', error);
    return badRequest(res, 'Failed to fetch device status');
  }
};

const getMyDeviceRequests = async (req, res) => {
  try {
    const requests = await DeviceRequest.find({ userId: req.user._id }).sort({ createdAt: -1 });
    return success(res, 'Device requests fetched', { requests });
  } catch (error) {
    console.error('getMyDeviceRequests error:', error);
    return badRequest(res, 'Failed to fetch device requests');
  }
};

module.exports = {
  requestDeviceApproval,
  getDeviceStatus,
  getMyDeviceRequests,
};

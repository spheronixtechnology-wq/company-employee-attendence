const RegisteredDevice = require('../../models/RegisteredDevice');
const DeviceRequest = require('../../models/DeviceRequest');
const { formatDeviceLabel } = require('../../utils/deviceUtils');

/**
 * Extracts device status for a given userId.
 * Shared by getDashboard and getDeviceStatus.
 */
const computeDeviceStatus = async (userId) => {
  const registeredDevice = await RegisteredDevice.findOne({ userId, isActive: true, status: 'ACTIVE' });
  const pendingRequest = await DeviceRequest.findOne({ userId, status: 'pending' });

  let deviceStatus = { statusType: 'none', statusLabel: 'No Device' };

  if (pendingRequest) {
    const pendObj = pendingRequest.toObject ? pendingRequest.toObject() : { ...pendingRequest };
    if (pendObj.requestedDeviceLabel) {
      pendObj.requestedDeviceLabel = formatDeviceLabel(pendObj.requestedDeviceLabel);
    }
    deviceStatus = { statusType: 'pending', statusLabel: 'Approval Pending', device: { status: 'PENDING' } };
    return { deviceStatus, pendingRequest: pendObj };
  } else if (registeredDevice) {
    const devObj = registeredDevice.toObject ? registeredDevice.toObject() : { ...registeredDevice };
    if (devObj.deviceLabel) {
      devObj.deviceLabel = formatDeviceLabel(devObj.deviceLabel);
    }
    if (registeredDevice.temporaryUntil && new Date() > new Date(registeredDevice.temporaryUntil)) {
      deviceStatus = { statusType: 'none', statusLabel: 'Temporary Access Expired', device: devObj };
    } else {
      deviceStatus = {
        statusType: registeredDevice.temporaryUntil ? 'temporary' : 'active',
        statusLabel: registeredDevice.temporaryUntil ? 'Temporary Access' : 'Active Device',
        device: devObj
      };
    }
    return { deviceStatus, pendingRequest: null };
  }

  return { deviceStatus, pendingRequest };
};

module.exports = {
  computeDeviceStatus,
};

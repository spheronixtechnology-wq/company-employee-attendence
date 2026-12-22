const { success, badRequest } = require('../../utils/response');
const OfficeLocation = require('../../models/OfficeLocation');
const { emitToManagers, emitToAdmins, emitToEmployees, emitToAll } = require('../../socket');
const { getClientIp, getActiveLocalInterfaces } = require('../../utils/ipUtils');
const ipaddr = require('ipaddr.js');
const { execSync } = require('child_process');

const getOfficeLocations = async (req, res) => {
  try {
    const locations = await OfficeLocation.find().sort({ createdAt: -1 }).lean();
    return success(res, 'Office locations fetched', { locations });
  } catch (error) {
    console.error('Error fetching office locations:', error);
    return badRequest(res, 'Failed to fetch office locations');
  }
};

/** Managers and admins see the whole office; employees only learn that something changed. */
const announceOffice = (location) => {
  emitToAll('attendance-setting:updated');
  emitToManagers('office-location:updated', { location });
  emitToAdmins('office-location:updated', { location });
  emitToEmployees('office-location:updated', {});
};

const createOfficeLocation = async (req, res, next) => {
  try {
    const { officeName, latitude, longitude, radiusMeters, status, wifiSsid, allowedIps } = req.body;
    
    if (!officeName || latitude == null || longitude == null || radiusMeters == null) {
      return badRequest(res, 'Name, latitude, longitude, and radius are required.');
    }

    let normalizedAllowedIps = [];
    if (Array.isArray(allowedIps)) {
      normalizedAllowedIps = allowedIps.map((ip) => String(ip).trim()).filter(Boolean);
    } else if (typeof allowedIps === 'string') {
      normalizedAllowedIps = allowedIps.split(',').map((ip) => ip.trim()).filter(Boolean);
    }

    const newLocation = new OfficeLocation({
      officeName,
      latitude,
      longitude,
      radiusMeters,
      wifiSsid: wifiSsid ? wifiSsid.trim() : null,
      allowedIps: normalizedAllowedIps,
      status: status || 'active',
      createdBy: req.user._id,
    });

    await newLocation.save();
    announceOffice(newLocation);
    return success(res, 'Office location created', { location: newLocation });
  } catch (error) {
    return next(error); // known problems keep their message; anything else is logged and answered generally
  }
};

const updateOfficeLocation = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { officeName, latitude, longitude, radiusMeters, status, wifiSsid, allowedIps } = req.body;
    
    const location = await OfficeLocation.findById(id);
    if (!location) return badRequest(res, 'Office location not found');

    if (officeName !== undefined) location.officeName = officeName;
    if (latitude !== undefined) location.latitude = latitude;
    if (longitude !== undefined) location.longitude = longitude;
    if (radiusMeters !== undefined) location.radiusMeters = radiusMeters;
    if (status !== undefined) location.status = status;
    if (wifiSsid !== undefined) location.wifiSsid = wifiSsid ? wifiSsid.trim() : null;

    if (allowedIps !== undefined) {
      if (Array.isArray(allowedIps)) {
        location.allowedIps = allowedIps.map((ip) => String(ip).trim()).filter(Boolean);
      } else if (typeof allowedIps === 'string') {
        location.allowedIps = allowedIps.split(',').map((ip) => ip.trim()).filter(Boolean);
      }
    }

    location.updatedBy = req.user._id;

    await location.save();
    announceOffice(location);
    return success(res, 'Office location updated', { location });
  } catch (error) {
    return next(error); // known problems keep their message; anything else is logged and answered generally
  }
};

const fetchEgressIpv4 = () => {
  return new Promise((resolve) => {
    const https = require('https');
    const req = https.get('https://api4.ipify.org', { timeout: 3000 }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => resolve(data.trim() || null));
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
};

const fetchEgressIpv6 = () => {
  return new Promise((resolve) => {
    const https = require('https');
    const req = https.get('https://api6.ipify.org', { timeout: 3000 }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => resolve(data.trim() || null));
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
};

const getConnectedSsid = () => {
  if (process.platform !== 'win32') return null;
  try {
    const out = execSync('netsh wlan show interfaces', { encoding: 'utf8', timeout: 2000 });
    const match = out.match(/^\s*SSID\s*:\s*(.+)$/m);
    return match ? match[1].trim() : null;
  } catch (e) {
    return null;
  }
};

/**
 * Suggests what to allow for the office Wi-Fi. The server's own addresses only help when it runs inside
 * the office. A server elsewhere must suggest the address of the person looking: allowing its own
 * would lock the office out, or let everybody in when a proxy makes visitors look like the server.
 */
const isSameNetwork = (address) => {
  if (!ipaddr.isValid(address)) return false;
  const range = ipaddr.process(address).range();
  if (range === 'loopback') return process.env.NODE_ENV !== 'production'; // in production this is a proxy, not a person
  return ['private', 'uniqueLocal', 'linkLocal'].includes(range);
};

const getCurrentIp = async (req, res) => {
  try {
    const connectionIp = getClientIp(req);
    const inOffice = isSameNetwork(connectionIp);
    const isV6 = ipaddr.isValid(connectionIp) && ipaddr.process(connectionIp).kind() === 'ipv6';
    const [publicIpv4, publicIpv6] = inOffice
      ? await Promise.all([fetchEgressIpv4(), fetchEgressIpv6()])
      : [isV6 ? null : connectionIp, isV6 ? connectionIp : null];

    let ipv6Subnet = null;
    if (publicIpv6) {
      try {
        const parsed = ipaddr.IPv6.parse(publicIpv6);
        const normalizedParts = [...parsed.parts.slice(0, 4), 0, 0, 0, 0];
        ipv6Subnet = new ipaddr.IPv6(normalizedParts).toString() + '/64';
      } catch (e) {
        console.error('Failed to parse IPv6 subnet:', e);
      }
    }

    const localInterfaces = inOffice ? getActiveLocalInterfaces() : [];
    const primaryLocal =
      localInterfaces.find((i) => i.adapterName.toLowerCase().includes('wi-fi') || i.adapterName.toLowerCase().includes('wifi')) ||
      localInterfaces[0] ||
      null;

    const detectedSsid = inOffice ? getConnectedSsid() : null;
    const requiredIps = [];
    if (ipv6Subnet) requiredIps.push(ipv6Subnet);
    if (publicIpv4 && !requiredIps.includes(publicIpv4)) requiredIps.push(publicIpv4);
    if (primaryLocal?.subnet && !requiredIps.includes(primaryLocal.subnet)) requiredIps.push(primaryLocal.subnet);

    return success(res, 'Current network IP addresses detected', {
      ip: connectionIp,
      clientIp: connectionIp,
      publicIp: publicIpv4 || publicIpv6 || connectionIp,
      publicIpv4: publicIpv4 || null,
      publicIpv6: publicIpv6 || null,
      ipv6Subnet: ipv6Subnet || null,
      localWifi: primaryLocal || null,
      localInterfaces,
      connectionIp,
      wifiSsid: detectedSsid || null,
      requiredIps,
    });
  } catch (error) {
    console.error('Error detecting current IP:', error);
    return badRequest(res, 'Failed to detect current IP');
  }
};

const deleteOfficeLocation = async (req, res) => {
  try {
    const { id } = req.params;
    const location = await OfficeLocation.findByIdAndDelete(id);
    if (!location) return badRequest(res, 'Office location not found');
    
    return success(res, 'Office location deleted', { location });
  } catch (error) {
    console.error('Error deleting office location:', error);
    return badRequest(res, 'Failed to delete office location');
  }
};

module.exports = {
  getOfficeLocations,
  createOfficeLocation,
  updateOfficeLocation,
  deleteOfficeLocation,
  getCurrentIp,
};

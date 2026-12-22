const { success, badRequest } = require('../../utils/response');
const User = require('../../models/User');
const ManagerPermission = require('../../models/ManagerPermission');
const { writeAuditLog } = require('../../services/audit.service');
const { getClientIp } = require('../../utils/ipUtils');
const { resolve: resolvePermissions } = require('../../services/managerPermission.service');
const { MANAGER_PERMISSIONS, PERMISSION_KEYS } = require('../../config/managerPermissions');

const getManagerPermissions = async (req, res) => {
  try {
    const managers = await User.find({ role: 'manager' }).select('name email role teamId mfaEnabled').lean();
    const admins = await User.find({ role: 'admin', deletedAt: null }).select('name email mfaEnabled').lean();
    const permissions = await ManagerPermission.find({
      userId: { $in: managers.map(m => m._id) },
    }).lean();

    const permMap = {};
    permissions.forEach(p => {
      permMap[p.userId.toString()] = p.permissions || {};
    });

    const result = managers.map(m => ({
      _id: m._id,
      name: m.name,
      email: m.email,
      role: m.role,
      mfaEnabled: !!m.mfaEnabled,
      permissions: resolvePermissions(permMap[m._id.toString()]),
    }));

    return success(res, 'Manager permissions retrieved', {
      managers: result,
      definitions: MANAGER_PERMISSIONS, // the screen draws its switches from this list
      admins: admins.map((a) => ({ _id: a._id, name: a.name, email: a.email, mfaEnabled: !!a.mfaEnabled })),
    });
  } catch (error) {
    console.error('getManagerPermissions error:', error);
    return badRequest(res, 'Failed to fetch manager permissions');
  }
};

const updateManagerPermission = async (req, res) => {
  try {
    const { userId } = req.params;
    const { permissions } = req.body;

    if (!permissions || typeof permissions !== 'object') {
      return badRequest(res, 'Permissions object required');
    }

    const manager = await User.findById(userId);
    if (!manager || manager.role !== 'manager') {
      return badRequest(res, 'Manager not found');
    }

    // Only known names with a real true or false are saved. Anything left out keeps its value.
    const changes = Object.entries(permissions).filter(([key, value]) => PERMISSION_KEYS.includes(key) && typeof value === 'boolean');
    if (!changes.length) return badRequest(res, 'No valid permissions were sent');

    const before = resolvePermissions((await ManagerPermission.findOne({ userId }).lean())?.permissions);
    const updated = await ManagerPermission.findOneAndUpdate(
      { userId },
      { $set: Object.fromEntries(changes.map(([key, value]) => [`permissions.${key}`, value])) },
      { upsert: true, new: true }
    ).lean();
    const after = resolvePermissions(updated.permissions);

    await writeAuditLog({
      action: 'MANAGER_PERMISSIONS_UPDATED',
      performedBy: req.user,
      targetCollection: 'managerpermissions',
      targetId: updated._id,
      targetUserId: manager._id,
      metadata: { changed: Object.fromEntries(PERMISSION_KEYS.filter((k) => before[k] !== after[k]).map((k) => [k, { from: before[k], to: after[k] }])) },
      ipAddress: getClientIp(req),
    });

    return success(res, 'Manager permissions updated successfully', { managerId: userId, permissions: after });
  } catch (error) {
    console.error('updateManagerPermission error:', error);
    return badRequest(res, 'Failed to update manager permissions');
  }
};

module.exports = {
  getManagerPermissions,
  updateManagerPermission,
};

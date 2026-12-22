const { can } = require('../services/managerPermission.service');
const { MANAGER_PERMISSIONS } = require('../config/managerPermissions');
const { forbidden } = require('../utils/response');

/**
 * Lets admins through, and managers only with this permission. Use after authenticate.
 * If the check itself fails (for example the database is down) the request is refused.
 */
const requirePermission = (key) => {
  const permission = MANAGER_PERMISSIONS.find((p) => p.key === key);
  if (!permission) throw new Error(`Unknown manager permission: ${key}`); // fails at start-up, not in production traffic

  const middleware = async (req, res, next) => {
    try {
      if (await can(req.user, key)) return next();
      return forbidden(res, `You do not have the "${permission.label}" permission. Ask an admin to turn it on.`);
    } catch (err) {
      return next(err);
    }
  };
  middleware.permissionKey = key;
  return middleware;
};

module.exports = requirePermission;

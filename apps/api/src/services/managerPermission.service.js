const ManagerPermission = require('../models/ManagerPermission');
const { PERMISSION_KEYS, PERMISSION_DEFAULTS } = require('../config/managerPermissions');

/** Fills in the defaults for anything not saved yet. Only a real true or false counts. */
const resolve = (saved) =>
  Object.fromEntries(PERMISSION_KEYS.map((key) => [key, typeof saved?.[key] === 'boolean' ? saved[key] : PERMISSION_DEFAULTS[key]]));

const getEffectivePermissions = async (userId) => {
  const record = await ManagerPermission.findOne({ userId }).lean();
  return resolve(record?.permissions);
};

/** The ids, out of these managers, that have this permission. One query for any number of people. */
const idsWithPermission = async (userIds, key) => {
  const records = await ManagerPermission.find({ userId: { $in: userIds } }).lean();
  const saved = new Map(records.map((r) => [String(r.userId), r.permissions]));
  return userIds.filter((id) => resolve(saved.get(String(id)))[key] === true);
};

/**
 * May this person do this? Admins may do everything; employees nothing here.
 * Unknown permission names are refused, so a typo closes a door instead of opening it.
 */
const can = async (user, key) => {
  if (user?.role === 'admin') return true;
  if (user?.role !== 'manager' || !PERMISSION_KEYS.includes(key)) return false;
  return (await getEffectivePermissions(user._id))[key] === true;
};

module.exports = { resolve, getEffectivePermissions, idsWithPermission, can };

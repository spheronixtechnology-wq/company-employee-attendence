const mongoose = require('mongoose');
const { MANAGER_PERMISSIONS } = require('../config/managerPermissions');

const permissionFields = Object.fromEntries(MANAGER_PERMISSIONS.map((p) => [p.key, { type: Boolean, default: p.default }]));

const managerPermissionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true, // A manager should only have one permission record
    },
    permissions: {
      ...permissionFields,
      // Saved by older versions of the screen. No feature uses it yet, so it is not shown.
      canAddPerformanceNotes: { type: Boolean, default: true },
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model('ManagerPermission', managerPermissionSchema);

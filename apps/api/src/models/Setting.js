const mongoose = require('mongoose');

/**
 * Setting — one document per Ops Portal setting (see config/opsDefaults.js).
 * `version` counts admin changes (0 = seeded default, never edited).
 * Old values are kept in the AuditLog (metadata.changes), so any change can be rolled back.
 */
const settingSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, trim: true },
    value: { type: mongoose.Schema.Types.Mixed, default: null },
    version: { type: Number, default: 0 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

module.exports = mongoose.model('Setting', settingSchema);

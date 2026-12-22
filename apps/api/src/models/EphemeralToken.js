const mongoose = require('mongoose');

/**
 * Short-lived security state that must survive a restart and be shared by every API process:
 * WebAuthn challenges, checkout sessions, and "already used" markers for one-time codes.
 * The _id is the key, so MongoDB's built-in unique _id index makes single use atomic.
 * Expired rows are removed by the TTL index; readers also check expiresAt themselves, because
 * MongoDB only sweeps about once a minute.
 */
const schema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    data: { type: mongoose.Schema.Types.Mixed, default: null },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false }
);
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('EphemeralToken', schema);

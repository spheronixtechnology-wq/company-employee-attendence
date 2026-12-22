const mongoose = require('mongoose');

/**
 * One-time links for "forgot password" and "set your password" invitations.
 * Only a SHA-256 hash of the token is stored, so a database leak can't be used to reset passwords.
 * MongoDB deletes each record automatically once it expires (TTL index on expiresAt).
 */
const passwordTokenSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    purpose: { type: String, enum: ['reset', 'invite'], required: true },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
    requestedIp: { type: String, default: null },
  },
  { timestamps: true },
);

passwordTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('PasswordToken', passwordTokenSchema);

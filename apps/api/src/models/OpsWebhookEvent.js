const mongoose = require('mongoose');

/** Every webhook event is stored once by its id, so a resent event is ignored (idempotency). */
const schema = new mongoose.Schema(
  {
    source: { type: String, required: true },
    eventId: { type: String, required: true },
    type: { type: String, default: null },
    refId: { type: String, default: null },
    receivedAt: { type: Date, default: Date.now },
  },
  { timestamps: true, collection: 'opswebhookevents' },
);

schema.index({ source: 1, eventId: 1 }, { unique: true });

module.exports = mongoose.model('OpsWebhookEvent', schema);

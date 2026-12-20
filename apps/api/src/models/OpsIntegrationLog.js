const mongoose = require('mongoose');

/** Last run of each sync job per source, plus a short history. Never stores secrets. */
const schema = new mongoose.Schema(
  {
    source: { type: String, required: true },
    job: { type: String, required: true },
    lastSyncAt: { type: Date, default: null },
    status: { type: String, enum: ['ok', 'error', 'off', 'partial'], default: 'ok' },
    error: { type: String, default: null },
    stats: { type: mongoose.Schema.Types.Mixed, default: null },
    history: {
      type: [{ at: Date, status: String, error: String, stats: mongoose.Schema.Types.Mixed, _id: false }],
      default: [],
    },
  },
  { timestamps: true, collection: 'integrationlogs' },
);

schema.index({ source: 1, job: 1 }, { unique: true });

module.exports = mongoose.model('OpsIntegrationLog', schema);

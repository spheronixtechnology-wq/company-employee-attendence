const mongoose = require('mongoose');

const schema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    period: { type: String, enum: ['day', 'week', 'month'], required: true },
    periodKey: { type: String, required: true }, // 2026-12-21 | 2026-W52 | 2026-12
    role: { type: String, enum: ['technical', 'content', 'marketing'], required: true },
    parts: {
      attendance: { type: Number, default: null },
      output: { type: Number, default: null },
      quality: { type: Number, default: null },
      results: { type: Number, default: null },
    },
    weights: { type: mongoose.Schema.Types.Mixed, default: null },
    total: { type: Number, default: null },
    band: { type: String, enum: ['green', 'yellow', 'red', null], default: null },
    details: { type: mongoose.Schema.Types.Mixed, default: null },
    computedAt: { type: Date, default: Date.now },
  },
  { timestamps: true, collection: 'scores' },
);

schema.index({ userId: 1, period: 1, periodKey: 1 }, { unique: true });
schema.index({ period: 1, periodKey: 1 });

module.exports = mongoose.model('OpsScore', schema);

const mongoose = require('mongoose');

/** History of every verification result for a task: each system run and each human review. */
const schema = new mongoose.Schema(
  {
    taskId: { type: mongoose.Schema.Types.ObjectId, ref: 'OpsTask', required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    result: { type: String, enum: ['verified', 'review', 'flagged'], required: true },
    reason: { type: String, default: null },
    checks: { type: mongoose.Schema.Types.Mixed, default: [] },
    by: { type: String, enum: ['system', 'human'], default: 'system' },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'verifications' },
);

schema.index({ taskId: 1, createdAt: -1 });

module.exports = mongoose.model('OpsVerification', schema);

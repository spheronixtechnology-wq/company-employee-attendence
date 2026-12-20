const mongoose = require('mongoose');

/** Raw proof fetched from an outside tool. `refId` is the id in that tool (issue key, payment id, agent+day...). */
const schema = new mongoose.Schema(
  {
    taskId: { type: mongoose.Schema.Types.ObjectId, ref: 'OpsTask', default: null },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    source: { type: String, enum: ['jira', 'github', 'calls', 'razorpay', 'lms', 'upload'], required: true },
    refId: { type: String, required: true },
    day: { type: String, default: null },
    payload: { type: mongoose.Schema.Types.Mixed, default: null },
    fetchedAt: { type: Date, default: Date.now },
  },
  { timestamps: true, collection: 'evidence' },
);

schema.index({ source: 1, refId: 1, taskId: 1 }, { unique: true });
schema.index({ userId: 1, source: 1, day: 1 });

module.exports = mongoose.model('OpsEvidence', schema);

const mongoose = require('mongoose');

const check = new mongoose.Schema(
  { check: String, outcome: { type: String, enum: ['pass', 'fail', 'partial', 'manual', 'unavailable'] }, reason: String },
  { _id: false },
);

const comment = new mongoose.Schema(
  { by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, byName: String, text: { type: String, maxlength: 1000 }, at: Date },
  { _id: false },
);

/** A planned (or extra) piece of work, its EOD status, claims, proof and verification result. */
const schema = new mongoose.Schema(
  {
    planId: { type: mongoose.Schema.Types.ObjectId, ref: 'OpsDailyPlan', required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    teamId: { type: mongoose.Schema.Types.ObjectId, ref: 'Team', default: null },
    day: { type: String, required: true },
    order: { type: Number, default: 0 },
    unplanned: { type: Boolean, default: false }, // added at EOD, not in the morning plan

    title: { type: String, required: true, trim: true, maxlength: 200 },
    type: { type: String, required: true }, // a key from settings plan.taskTypes
    source: { type: String, enum: ['jira', 'manual'], default: 'manual' },
    jiraKey: { type: String, trim: true, uppercase: true, default: null },
    expectedProof: { type: String, trim: true, default: null, maxlength: 300 },
    estimateHours: { type: Number, default: null, min: 0, max: 24 },
    target: {
      calls: { type: Number, default: null },
      followUps: { type: Number, default: null },
      demoBookings: { type: Number, default: null },
    },

    status: { type: String, enum: ['planned', 'done', 'partly', 'blocked'], default: 'planned' },
    blockerReason: { type: String, trim: true, default: null, maxlength: 500 },
    note: { type: String, trim: true, default: null, maxlength: 1000 },
    claim: {
      calls: { type: Number, default: null },
      followUps: { type: Number, default: null },
      demoBookings: { type: Number, default: null },
      paymentId: { type: String, trim: true, default: null },
      amount: { type: Number, default: null }, // rupees
    },
    attachment: {
      key: { type: String, default: null },
      name: { type: String, default: null },
      size: { type: Number, default: null },
      mime: { type: String, default: null },
      uploadedAt: { type: Date, default: null },
    },

    blocker: {
      status: { type: String, enum: ['none', 'open', 'resolved'], default: 'none' },
      ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      resolvedAt: { type: Date, default: null },
    },

    leadApproval: {
      status: { type: String, enum: ['none', 'pending', 'approved', 'rejected'], default: 'none' },
      by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      at: { type: Date, default: null },
      note: { type: String, default: null, maxlength: 500 },
    },

    verification: {
      result: { type: String, enum: ['pending', 'verified', 'review', 'flagged', null], default: null },
      reason: { type: String, default: null },
      checks: { type: [check], default: [] },
      checkedAt: { type: Date, default: null },
      attempts: { type: Number, default: 0 },
      final: { type: Boolean, default: false }, // set by a human review; the system stops re-checking
      reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      reviewedAt: { type: Date, default: null },
      reviewNote: { type: String, default: null, maxlength: 500 },
    },

    comments: { type: [comment], default: [] },
  },
  { timestamps: true, collection: 'tasks' },
);

schema.index({ userId: 1, day: 1, order: 1 });
schema.index({ day: 1, teamId: 1 });
schema.index({ 'verification.result': 1, 'verification.final': 1, day: -1 });
schema.index({ 'claim.paymentId': 1 }, { sparse: true });
schema.index({ 'leadApproval.status': 1 });
schema.index({ 'blocker.status': 1 });

module.exports = mongoose.model('OpsTask', schema);

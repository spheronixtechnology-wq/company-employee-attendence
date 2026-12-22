const mongoose = require('mongoose');

/** Asking to work from home, or on duty somewhere else, for one or more days. */
const schema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    kind: { type: String, enum: ['home', 'duty'], required: true },
    startDate: { type: String, required: true }, // 'YYYY-MM-DD', India time
    endDate: { type: String, required: true },
    place: { type: String, default: null, trim: true, maxlength: 120 }, // on duty: where
    reason: { type: String, required: true, trim: true, maxlength: 500 },
    status: { type: String, enum: ['pending', 'approved', 'rejected', 'cancelled'], default: 'pending' },
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    decidedAt: { type: Date, default: null },
    decisionNote: { type: String, default: null, trim: true, maxlength: 300 },
  },
  { timestamps: true }
);
schema.index({ userId: 1, status: 1, startDate: 1 });
schema.index({ status: 1, createdAt: 1 });

module.exports = mongoose.model('RemoteWorkRequest', schema);

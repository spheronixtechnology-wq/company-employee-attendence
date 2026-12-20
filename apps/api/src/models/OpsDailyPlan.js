const mongoose = require('mongoose');

/** One plan per person per day. Tasks live in the OpsTask collection. */
const schema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    teamId: { type: mongoose.Schema.Types.ObjectId, ref: 'Team', default: null },
    day: { type: String, required: true }, // YYYY-MM-DD in the ops timezone
    submittedAt: { type: Date, default: null },
    late: { type: Boolean, default: false },
    editedAfterDeadline: { type: Boolean, default: false },
    eodSubmittedAt: { type: Date, default: null },
    eodLate: { type: Boolean, default: false },
    eodNote: { type: String, trim: true, default: null, maxlength: 2000 },
  },
  { timestamps: true, collection: 'dailyplans' },
);

schema.index({ userId: 1, day: 1 }, { unique: true });
schema.index({ day: 1, teamId: 1 });

module.exports = mongoose.model('OpsDailyPlan', schema);

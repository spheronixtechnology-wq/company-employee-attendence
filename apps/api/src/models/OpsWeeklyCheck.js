const mongoose = require('mongoose');

/** Yes/no items ticked by the admin or team lead for a person and week (demoPass, sprintGoalHit...). */
const schema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    weekKey: { type: String, required: true },
    checks: { type: mongoose.Schema.Types.Mixed, default: {} }, // { demoPass: true, sprintGoalHit: false }
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, collection: 'weeklychecks' },
);

schema.index({ userId: 1, weekKey: 1 }, { unique: true });

module.exports = mongoose.model('OpsWeeklyCheck', schema);

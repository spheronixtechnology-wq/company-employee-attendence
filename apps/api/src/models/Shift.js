const mongoose = require('mongoose');

/**
 * Working hours that differ from the company office hours, e.g. "Support night shift"
 * or "Sales — Monday to Saturday". Assigned to a team (Team.shiftId) or a person (User.shiftId).
 */
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const shiftSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true, trim: true, maxlength: 60 },
    startTime: { type: String, required: true, match: TIME },
    endTime: { type: String, required: true, match: TIME }, // may be earlier than start for night shifts
    lateGraceMinutes: { type: Number, default: 0, min: 0, max: 120 },
    workingDays: {
      type: [Number],
      default: [1, 2, 3, 4, 5],
      validate: {
        validator: (a) => Array.isArray(a) && a.length > 0 && a.every((d) => Number.isInteger(d) && d >= 0 && d <= 6) && new Set(a).size === a.length,
        message: 'Working days must be unique numbers from 0 (Sunday) to 6 (Saturday).',
      },
    },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);

module.exports = mongoose.model('Shift', shiftSchema);

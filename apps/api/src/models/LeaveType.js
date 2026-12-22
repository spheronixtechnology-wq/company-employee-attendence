const mongoose = require('mongoose');

const leaveTypeSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Leave type name is required'],
      unique: true,
      trim: true,
      maxlength: [50, 'Leave type name cannot exceed 50 characters'],
    },
    code: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
      maxlength: [10, 'Code cannot exceed 10 characters'],
      // e.g. SL, CL, EL, UL
    },
    annualQuota: {
      type: Number,
      required: true,
      min: [0, 'Annual quota cannot be negative'],
    },
    description: {
      type: String,
      trim: true,
      default: null,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    // Paid leave keeps the day payable; unpaid leave (e.g. UL / LOP) is a loss-of-pay day.
    // Empty = guessed from the code (UL, LOP and LWP are unpaid).
    isPaid: { type: Boolean, default: null },
    // ── Leave rules ───────────────────────────────────────────────────────────
    // yearly: the full annualQuota is given on 1 January (old behaviour).
    // monthly: annualQuota / 12 is added on the 1st of each month (accrual).
    accrual: { type: String, enum: ['yearly', 'monthly'], default: 'yearly' },
    // Unused days carried into next year, up to this many. 0 = nothing carries forward.
    carryForwardMax: { type: Number, default: 0, min: 0 },
    // Compensatory off: earned by working on a holiday or weekly off, not by quota.
    isCompOff: { type: Boolean, default: false },
    // Comp-off days expire this many days after they are earned (0 = never).
    compOffValidDays: { type: Number, default: 90, min: 0 },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model('LeaveType', leaveTypeSchema);

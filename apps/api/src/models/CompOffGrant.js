const mongoose = require('mongoose');

/** A comp-off earned by working on a holiday or weekly off. Expires after the leave type's valid days. */
const compOffGrantSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    leaveTypeId: { type: mongoose.Schema.Types.ObjectId, ref: 'LeaveType', required: true },
    workedDate: { type: String, required: true }, // YYYY-MM-DD the person worked
    days: { type: Number, enum: [0.5, 1], required: true },
    year: { type: Number, required: true }, // balance year it was added to
    expiresOn: { type: String, default: null }, // YYYY-MM-DD, null = never
    expired: { type: Boolean, default: false },
    note: { type: String, trim: true, maxlength: 300, default: null },
    grantedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);

compOffGrantSchema.index({ userId: 1, workedDate: 1 }, { unique: true });
compOffGrantSchema.index({ expired: 1, expiresOn: 1 });

module.exports = mongoose.model('CompOffGrant', compOffGrantSchema);

const mongoose = require('mongoose');

/**
 * A company holiday. Nobody is marked absent on these days.
 * Managed from the "Holidays & hours" screen (admin website; managers with permission).
 * Fixed national days (26 Jan, 15 Aug, 2 Oct, 25 Dec) are also built into config/holidays.js.
 */
const holidaySchema = new mongoose.Schema(
  {
    date: { type: String, required: true, unique: true, match: /^\d{4}-\d{2}-\d{2}$/ }, // YYYY-MM-DD (India time)
    name: { type: String, required: true, trim: true, maxlength: 80 },
    kind: { type: String, enum: ['national', 'festival', 'company', 'regional'], default: 'festival' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

module.exports = mongoose.model('Holiday', holidaySchema);

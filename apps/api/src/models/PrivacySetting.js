const mongoose = require('mongoose');

/** One document with the company's privacy choices. */
const schema = new mongoose.Schema(
  {
    _id: { type: String, default: 'company' },
    contact: { type: String, default: '', trim: true, maxlength: 200 },
    /** Days after which positions and internet addresses leave attendance records. null = never. */
    locationRetentionDays: { type: Number, default: null, min: 30, max: 3650 },
  },
  { timestamps: true }
);

module.exports = mongoose.model('PrivacySetting', schema);

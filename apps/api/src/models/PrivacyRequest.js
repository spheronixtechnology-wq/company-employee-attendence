const mongoose = require('mongoose');

/** A question or request about someone's own data. HR answers it; nothing is changed or deleted by itself. */
const schema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    kind: { type: String, enum: ['correction', 'deletion', 'question'], required: true },
    message: { type: String, required: true, trim: true, maxlength: 1000 },
    status: { type: String, enum: ['open', 'done', 'declined'], default: 'open' },
    answer: { type: String, default: null, trim: true, maxlength: 1000 },
    answeredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    answeredAt: { type: Date, default: null },
  },
  { timestamps: true }
);
schema.index({ status: 1, createdAt: -1 });
schema.index({ userId: 1, createdAt: -1 });

module.exports = mongoose.model('PrivacyRequest', schema);

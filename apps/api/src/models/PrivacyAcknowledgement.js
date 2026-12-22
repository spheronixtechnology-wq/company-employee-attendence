const mongoose = require('mongoose');

/** Shows which version of the privacy notice a person has read, and when. One per person and version. */
const schema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  version: { type: Number, required: true },
  readAt: { type: Date, default: Date.now },
});
schema.index({ userId: 1, version: 1 }, { unique: true });

module.exports = mongoose.model('PrivacyAcknowledgement', schema);

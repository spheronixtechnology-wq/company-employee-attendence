const mongoose = require('mongoose');

/** Follow-ups the system creates for the manager, e.g. a 1-on-1 after two red weeks. */
const schema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    kind: { type: String, enum: ['one_on_one'], required: true },
    key: { type: String, required: true }, // e.g. the week that triggered it
    reason: { type: String, default: null },
    status: { type: String, enum: ['open', 'done'], default: 'open' },
    doneBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    doneAt: { type: Date, default: null },
    note: { type: String, default: null, maxlength: 500 },
  },
  { timestamps: true, collection: 'opsreminders' },
);

schema.index({ userId: 1, kind: 1, key: 1 }, { unique: true });
schema.index({ status: 1 });

module.exports = mongoose.model('OpsReminder', schema);

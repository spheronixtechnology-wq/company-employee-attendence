const mongoose = require('mongoose');

/** One planned or finished production release of a project. */
const schema = new mongoose.Schema(
  {
    project: { type: String, required: true, trim: true, maxlength: 40 }, // names come from the releases.projects setting
    repo: { type: String, required: true },
    commit: { type: String, required: true }, // newest merged pull request when the list was last refreshed
    includesUntil: { type: Date, required: true }, // when that pull request was merged
    tickets: { type: [String], default: [] },
    pullRequests: { type: [Number], default: [] },
    status: { type: String, enum: ['preparing', 'started', 'released', 'rolled_back', 'cancelled'], default: 'preparing' },
    isOpen: { type: Boolean, default: true }, // preparing or started
    startedAt: { type: Date, default: null },
    releasedAt: { type: Date, default: null },
    lastError: { type: String, default: null },
    escapedBugs: { type: [{ bugKey: String, ticketKey: String, at: Date, _id: false }], default: [] }, // found in production
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'opsreleases' },
);

// At most one release per project is being prepared or is on its way.
schema.index({ project: 1 }, { unique: true, partialFilterExpression: { isOpen: true }, name: 'one_open_release' });
schema.index({ createdAt: -1 });

module.exports = mongoose.model('OpsRelease', schema);

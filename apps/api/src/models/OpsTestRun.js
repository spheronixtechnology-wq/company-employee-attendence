const mongoose = require('mongoose');

/** One pass through a list of checks on staging. Each check is copied in, so later edits do not change history. */
const result = new mongoose.Schema({
  code: { type: String, default: null },
  title: { type: String, required: true },
  steps: { type: [String], default: [] },
  expected: { type: String, default: '' },
  status: { type: String, enum: ['pending', 'pass', 'fail', 'blocked'], default: 'pending' },
  note: { type: String, default: null, maxlength: 1000 },
  bugKey: { type: String, default: null },
  by: { type: String, default: null },
  at: { type: Date, default: null },
});

const schema = new mongoose.Schema(
  {
    project: { type: String, required: true, trim: true, maxlength: 40 }, // names come from the releases.projects setting
    kind: { type: String, enum: ['ticket', 'regression'], required: true },
    jiraKey: { type: String, default: null },
    releaseId: { type: mongoose.Schema.Types.ObjectId, ref: 'OpsRelease', default: null },
    commit: { type: String, default: null }, // the version a regression run tested
    status: { type: String, enum: ['open', 'finished'], default: 'open' },
    passed: { type: Boolean, default: null },
    results: { type: [result], default: [] },
    startedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    finishedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    finishedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'opstestruns' },
);

schema.index({ jiraKey: 1, status: 1, finishedAt: -1 });
schema.index({ releaseId: 1, createdAt: -1 });
schema.index({ createdAt: -1 });

module.exports = mongoose.model('OpsTestRun', schema);

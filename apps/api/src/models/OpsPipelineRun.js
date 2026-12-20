const mongoose = require('mongoose');

/** One finished GitHub Actions run: a CI check, a staging deploy, a production release or a rollback. */
const schema = new mongoose.Schema(
  {
    repo: { type: String, required: true },
    runId: { type: Number, required: true },
    attempt: { type: Number, default: 1 },
    kind: { type: String, enum: ['ci', 'staging', 'release', 'rollback'], required: true },
    branch: { type: String, default: null },
    sha: { type: String, default: null },
    conclusion: { type: String, required: true }, // success, failure, cancelled, timed_out...
    startedAt: { type: Date, required: true },
    finishedAt: { type: Date, required: true },
    url: { type: String, default: null },
  },
  { timestamps: true, collection: 'opspipelineruns' },
);

schema.index({ repo: 1, runId: 1, attempt: 1 }, { unique: true });
schema.index({ kind: 1, startedAt: -1 });
schema.index({ repo: 1, sha: 1 });

module.exports = mongoose.model('OpsPipelineRun', schema);

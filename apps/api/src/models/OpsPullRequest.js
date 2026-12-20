const mongoose = require('mongoose');

/** One GitHub pull request, kept up to date by the GitHub webhook. CI results are in OpsPipelineRun. */
const review = new mongoose.Schema({ user: String, state: String, at: Date }, { _id: false });

const schema = new mongoose.Schema(
  {
    repo: { type: String, required: true },
    number: { type: Number, required: true },
    title: { type: String, default: '' },
    url: { type: String, default: null },
    author: { type: String, default: null },
    branch: { type: String, default: null },
    headSha: { type: String, default: null },
    keys: { type: [String], default: [] }, // Jira keys in the title or branch
    state: { type: String, enum: ['open', 'closed', 'merged'], default: 'open' },
    openedAt: { type: Date, default: null },
    mergedAt: { type: Date, default: null },
    mergeSha: { type: String, default: null }, // the commit on main
    reviews: { type: [review], default: [] }, // latest decision of each reviewer
    changedAt: { type: Date, default: null }, // GitHub's own time, so a late event cannot undo a newer one
  },
  { timestamps: true, collection: 'opspullrequests' },
);

schema.index({ repo: 1, number: 1 }, { unique: true });
schema.index({ keys: 1 });
schema.index({ mergedAt: -1 });

module.exports = mongoose.model('OpsPullRequest', schema);

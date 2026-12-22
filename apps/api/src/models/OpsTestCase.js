const mongoose = require('mongoose');

/** A manual check a tester can run. P1 cases make up the regression run before each release. */
const schema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true, maxlength: 20 },
    project: { type: String, required: true, trim: true, maxlength: 40 }, // names come from the releases.projects setting
    module: { type: String, required: true, trim: true, maxlength: 60 },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    preconditions: { type: String, trim: true, default: '', maxlength: 500 },
    steps: { type: [String], default: [] },
    expected: { type: String, trim: true, default: '', maxlength: 1000 },
    priority: { type: String, enum: ['P1', 'P2', 'P3'], default: 'P2' },
    isActive: { type: Boolean, default: true },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true, collection: 'opstestcases' },
);

schema.index({ project: 1, isActive: 1, code: 1 });

module.exports = mongoose.model('OpsTestCase', schema);

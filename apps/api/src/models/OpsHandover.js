const mongoose = require('mongoose');

/**
 * One button press on a My Day ticket card: Start, Send to testing, Passed or Failed.
 * Jira's own history shows the portal's account for every change, so this record (and the Jira
 * comment the portal adds) is what says who really did it. It also remembers the developer, so a
 * failed test goes back to them and their task still counts once handed to testing.
 */
const schema = new mongoose.Schema(
  {
    jiraKey: { type: String, required: true, uppercase: true, trim: true },
    // assignTester = the admin or a manager picked the tester for a ticket sent to the Testing team
    action: { type: String, enum: ['start', 'toTesting', 'pass', 'fail', 'assignTester'], required: true },
    toTeamId: { type: mongoose.Schema.Types.ObjectId, ref: 'Team', default: null },
    // toTesting sent to the team: true until a tester is assigned (or someone assigns it in Jira)
    waiting: { type: Boolean, default: false },
    byUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    byName: { type: String, default: null },
    toUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    toName: { type: String, default: null },
    developerUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    note: { type: String, trim: true, default: null, maxlength: 1000 },
    fromStatus: { type: String, default: null },
    toStatus: { type: String, default: null },
    // What reached Jira. 'partial' = the move worked but the reassign or the comment did not.
    outcome: { type: String, enum: ['ok', 'partial'], default: 'ok' },
    problem: { type: String, default: null, maxlength: 500 },
    teamId: { type: mongoose.Schema.Types.ObjectId, ref: 'Team', default: null },
  },
  { timestamps: true, collection: 'handovers' },
);

schema.index({ jiraKey: 1, createdAt: -1 });
schema.index({ byUserId: 1, action: 1, createdAt: -1 });
schema.index({ createdAt: -1 });
schema.index({ waiting: 1, createdAt: -1 });

module.exports = mongoose.model('OpsHandover', schema);

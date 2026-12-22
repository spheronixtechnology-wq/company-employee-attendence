const mongoose = require('mongoose');

/**
 * A message from the company. The text cannot be changed after it is published, so a confirmation
 * always belongs to exactly this text. For a new version: archive this one and publish another.
 */
const schema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 100 },
    body: { type: String, required: true, trim: true, maxlength: 5000 },
    teams: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Team' }], // empty: everyone
    mustConfirm: { type: Boolean, default: false }, // people press "I have read this and agree"
    from: { type: String, required: true }, // first and last day it shows, 'YYYY-MM-DD'
    to: { type: String, default: null },
    archivedAt: { type: Date, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);
schema.index({ archivedAt: 1, from: -1 });

/** Who has opened it, and who has confirmed it. */
const readSchema = new mongoose.Schema({
  announcementId: { type: mongoose.Schema.Types.ObjectId, ref: 'Announcement', required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  readAt: { type: Date, default: null },
  confirmedAt: { type: Date, default: null },
});
readSchema.index({ announcementId: 1, userId: 1 }, { unique: true });
readSchema.index({ userId: 1 });

module.exports = { Announcement: mongoose.model('Announcement', schema), AnnouncementRead: mongoose.model('AnnouncementRead', readSchema) };

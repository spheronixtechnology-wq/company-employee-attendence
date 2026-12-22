const mongoose = require('mongoose');

/** What HR ticked off for one new person. What the app can see by itself is not stored here. */
const onboardingSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    done: { type: Map, of: new mongoose.Schema({ by: mongoose.Schema.Types.ObjectId, at: Date }, { _id: false }), default: {} }, // by the key of the step
    finishedAt: { type: Date, default: null },
    finishedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

/** The company's own list of things to tick off. One document. */
const onboardingListSchema = new mongoose.Schema({
  _id: { type: String, default: 'company' },
  items: [{ _id: false, key: { type: String, required: true }, label: { type: String, required: true, maxlength: 100 } }],
});

module.exports = {
  Onboarding: mongoose.model('Onboarding', onboardingSchema),
  OnboardingList: mongoose.model('OnboardingList', onboardingListSchema),
};

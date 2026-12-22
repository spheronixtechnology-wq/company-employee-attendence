const ephemeralStore = require('../services/ephemeralStore');
const { getTodayDateString } = require('../utils/dateUtils');

const HOLD_MS = 30 * 1000; // only matters if the server stops halfway through a request

/**
 * Attendance actions of one person run one after another. Without this, a double tap (or the same
 * login on two phones) could read "not checked in yet" twice and save two records or two breaks.
 * The lock lives in the database, so it also works with several API processes.
 */
const oneAtATime = (handler, topic = 'attendance') => async (req, res, next) => {
  const key = `${topic}:${req.user._id}:${getTodayDateString()}`;
  try {
    if (!(await ephemeralStore.useOnce(key, HOLD_MS))) {
      return res.status(409).json({ success: false, message: `Your last ${topic} request is still being saved. Please wait a moment and try again.` });
    }
  } catch (err) {
    return next(err);
  }
  try {
    return await handler(req, res, next);
  } catch (err) {
    return next(err);
  } finally {
    await ephemeralStore.drop(key).catch((err) => console.error('[oneAtATime] Could not release the lock:', err.message));
  }
};

module.exports = oneAtATime;

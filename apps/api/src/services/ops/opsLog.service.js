'use strict';

const OpsIntegrationLog = require('../../models/OpsIntegrationLog');

/** Records one run of a job for a source. Keeps the last 20 runs. Never throws. */
const record = async (source, job, { status = 'ok', error = null, stats = null } = {}) => {
  try {
    const at = new Date();
    await OpsIntegrationLog.updateOne(
      { source, job },
      {
        $set: { lastSyncAt: at, status, error: error ? String(error).slice(0, 500) : null, stats },
        $push: { history: { $each: [{ at, status, error: error ? String(error).slice(0, 300) : null, stats }], $slice: -20 } },
      },
      { upsert: true },
    );
  } catch (err) {
    console.error('[ops] could not write integration log:', err.message);
  }
};

const list = () => OpsIntegrationLog.find().sort({ source: 1, job: 1 }).lean();

module.exports = { record, list };

'use strict';

const { ADAPTER_NAMES } = require('../config/opsDefaults');
const { assertContract, AdapterOffError } = require('./contracts');
const { createMocks } = require('./mock/createMocks');
const { notYetLive } = require('./live/notYetLive');

// Which phase builds each real connection. Replace the placeholder with the real file when built.
const LIVE_BUILDERS = {
  jira: () => notYetLive('jira', 'Phase 2'),
  github: () => notYetLive('github', 'Phase 2'),
  calls: () => notYetLive('calls', 'Phase 3'),
  razorpay: () => notYetLive('razorpay', 'Phase 3'),
  lms: () => notYetLive('lms', 'Phase 5'),
  slack: () => notYetLive('slack', 'Phase 1'),
};

let mocks = createMocks();
let modeReader = null;
const liveCache = new Map();

const readMode = async (name) => {
  const reader = modeReader || (async (n) => require('../services/opsSettings.service').get(`integrations.${n}.mode`));
  return reader(name);
};

/** Test hook: replace the mode lookup and/or reset mock data. */
const configure = ({ getMode = null, resetMocks = true } = {}) => {
  modeReader = getMode;
  if (resetMocks) mocks = createMocks();
  liveCache.clear();
};

/** The mock data store, so tests and the demo seeder can add fake Jira issues, payments, etc. */
const getMockState = () => mocks.state;

/**
 * Returns the adapter for `name` according to its mode in Settings.
 * off  -> throws AdapterOffError (callers skip that check)
 * mock -> in-memory fake data
 * live -> the real connection
 */
const getAdapter = async (name) => {
  if (!ADAPTER_NAMES.includes(name)) throw new Error(`Unknown adapter "${name}".`);
  const mode = await readMode(name);
  if (mode === 'mock') return assertContract(name, mocks.adapters[name]);
  if (mode === 'live') {
    if (!liveCache.has(name)) liveCache.set(name, assertContract(name, LIVE_BUILDERS[name]()));
    return liveCache.get(name);
  }
  throw new AdapterOffError(name);
};

module.exports = { getAdapter, getMockState, configure, LIVE_BUILDERS };

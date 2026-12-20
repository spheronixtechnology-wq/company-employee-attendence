'use strict';

const { ADAPTER_NAMES } = require('../config/opsDefaults');
const { assertContract, AdapterOffError } = require('./contracts');
const { createMocks } = require('./mock/createMocks');
const { safeMode } = require('../config/staging');

/** Real connections. Each reads its keys from .env at call time, so keys can be added without code changes. */
const LIVE_BUILDERS = {
  jira: () => require('./live/jira').createJira(),
  github: () => require('./live/github').createGithub(),
  calls: () => require('./live/calls').createCalls(),
  razorpay: () => require('./live/razorpay').createRazorpay(),
  lms: () => require('./live/lms').createLms(),
  slack: () => require('./live/slack').createSlack(),
};

const defaultFallback = () => process.env.NODE_ENV !== 'test';

let mocks = createMocks({ fallback: defaultFallback() });
let modeReader = null;
const liveCache = new Map();

const readMode = async (name) => {
  const reader = modeReader || (async (n) => require('../services/opsSettings.service').get(`integrations.${n}.mode`));
  return safeMode(name, await reader(name));
};

/** Test hook: replace the mode lookup and/or reset mock data. */
const configure = ({ getMode = null, resetMocks = true, fallback = defaultFallback() } = {}) => {
  modeReader = getMode;
  if (resetMocks) mocks = createMocks({ fallback });
  liveCache.clear();
};

const getMockState = () => mocks.state;

const getMode = (name) => readMode(name);

/**
 * Adapter for `name` according to its mode in Settings.
 * off -> throws AdapterOffError; mock -> fake data; live -> the real connection.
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

module.exports = { getAdapter, getMode, getMockState, configure, LIVE_BUILDERS };

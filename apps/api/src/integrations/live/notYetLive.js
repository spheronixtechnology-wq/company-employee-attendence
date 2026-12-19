'use strict';

const { CONTRACTS, AdapterError } = require('../contracts');

/**
 * Placeholder for a real connection that is built in a later phase. It satisfies the contract
 * so the registry can load it, but every call fails loudly with a clear message.
 */
const notYetLive = (name, phase) => {
  const impl = {};
  for (const method of CONTRACTS[name]) {
    impl[method] = async () => {
      throw new AdapterError(`The live ${name} connection is not built yet (planned for ${phase}). Set integrations.${name}.mode to "mock" or "off".`, {
        adapter: name,
        retryable: false,
      });
    };
  }
  return impl;
};

module.exports = { notYetLive };

module.exports = async () => {
  await globalThis.__REPL_SET__?.stop({ doCleanup: true, force: true });
};

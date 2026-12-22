/**
 * Sets the time the code sees, while timers and the database keep running normally.
 * Write times with their offset, e.g. at('2026-12-31T23:59:00+05:30').
 */
const at = (iso) =>
  jest.useFakeTimers({
    now: new Date(iso),
    doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
  });
const realTime = () => jest.useRealTimers();

module.exports = { at, realTime };

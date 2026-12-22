/**
 * How often the phone tells the server where it is. The phone itself checks every few seconds
 * whether the person left the office; the server only needs to know that the phone is still there.
 *
 * The background task and the on-screen watcher both report positions, so they share one schedule.
 */
export const PING_EVERY_MS = 60 * 1000;
export const PING_AGAIN_SOON_MS = 15 * 1000; // while an "outside the office" alert is open, or after a failed try

export function createPingSchedule(now = Date.now) {
  let last = null;
  let wait = PING_EVERY_MS;
  return {
    /** True when it is time to send. Asking counts as sending, so two watchers can't both send. */
    takeTurn() {
      const t = now();
      if (last !== null && t - last >= 0 && t - last < wait) return false;
      last = t;
      wait = PING_AGAIN_SOON_MS; // until the server answers
      return true;
    },
    /** Call with the answer of the server. */
    answered(result) {
      wait = (result?.currentAlertLevel ?? 0) > 0 ? PING_AGAIN_SOON_MS : PING_EVERY_MS;
    },
  };
}

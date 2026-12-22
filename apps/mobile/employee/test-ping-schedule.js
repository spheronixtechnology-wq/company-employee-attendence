/** How often the phone sends its position. Runs the real module with a pretend clock. */
const assert = require('assert');

(async () => {
  const { createPingSchedule } = await import('./src/services/pingSchedule.js');
  let time = 1_000_000;
  let schedule = createPingSchedule(() => time);

  /** Sends pings the way the app does: two watchers, each every 3 seconds. Returns how many were sent. */
  const run = (seconds, answer) => {
    let sent = 0;
    for (let s = 0; s < seconds; s += 3) {
      for (const watcher of ['background', 'screen']) {
        if (schedule.takeTurn()) {
          sent += 1;
          if (answer) schedule.answered(answer);
        }
        assert(watcher);
      }
      time += 3000;
    }
    return sent;
  };

  const quarter = run(15 * 60, { currentAlertLevel: 0 });
  assert.strictEqual(quarter, 15, `15 minutes at the office: expected 15 pings, got ${quarter}`);
  const alert = run(5 * 60, { currentAlertLevel: 2 });
  assert(alert >= 19 && alert <= 21, `5 minutes outside: expected about 20 pings, got ${alert}`);
  schedule = createPingSchedule(() => time);
  const offline = run(60, null);
  assert(offline >= 4 && offline <= 5, `1 minute without network: expected 4 tries, got ${offline}`);
  schedule = createPingSchedule(() => time);
  assert(schedule.takeTurn(), 'the first ping after check-in is sent at once');
  assert(!schedule.takeTurn(), 'the second watcher does not repeat it');
  time -= 60 * 60 * 1000; // the phone's clock was set back an hour
  assert(schedule.takeTurn(), 'a changed clock does not stop the pings');
  console.log('✅ Ping schedule: 1 a minute, faster during an alert, shared by both watchers');
})().catch((e) => {
  console.error('❌', e.message);
  process.exit(1);
});

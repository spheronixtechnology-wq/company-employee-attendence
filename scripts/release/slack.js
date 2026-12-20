#!/usr/bin/env node
/** Posts one line to Slack. Env: WEBHOOK. Does nothing without it, and never fails the job. */
const text = process.argv.slice(2).join(' ');
if (!process.env.WEBHOOK) {
  console.log(`No Slack webhook is set, so this was not sent: ${text}`);
} else {
  fetch(process.env.WEBHOOK, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(10000) })
    .then((r) => console.log(r.ok ? 'Sent to Slack' : `Slack answered ${r.status}`))
    .catch((err) => console.log(`Slack could not be reached: ${err.message}`));
}

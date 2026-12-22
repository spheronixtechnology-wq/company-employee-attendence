/** Runs the real GeofenceEngine.js with a pretend server and pretend phone storage. */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const read = (f) => fs.readFileSync(path.join(__dirname, 'src/geofence', f), 'utf8');
const load = (server, storage) => {
  const source = `${read('DistanceCalculator.js').replace(/export /g, '')}\n${read('GeofenceEngine.js').replace(/^import .*$/gm, '').replace(/export /g, '')}\nreturn new StrictGeofenceEngine();`;
  return new Function('AsyncStorage', 'api', 'setTimeout', 'console', source)(storage, server, () => {}, { error() {}, log() {} });
};
const setup = (answer) => {
  const kept = {};
  const calls = [];
  const storage = { setItem: async (k, v) => { kept[k] = v; }, getItem: async (k) => kept[k] ?? null, removeItem: async (k) => { delete kept[k]; } };
  const engine = load({ post: async (url, body) => { calls.push(body); return answer(); } }, storage);
  engine.setOfficeConfiguration(100, 12.9716, 77.5946, null);
  return { engine, kept, calls, leave: async () => { await engine.processValidLocation(12.9816, 77.5946); await new Promise(setImmediate); } };
};

(async () => {
  let t = setup(() => ({ status: 200, data: { data: { autoCheckedOut: true } } }));
  await t.engine.processValidLocation(12.9716, 77.5946);
  assert.strictEqual(t.calls.length, 0, 'at the office nothing is reported');
  await t.leave();
  assert.strictEqual(t.engine.mobileState, 'CHECKED_OUT');
  await t.leave();
  assert.strictEqual(t.calls.length, 1, 'leaving is reported once');
  t.engine.startWatching();
  assert.strictEqual(t.engine.mobileState, 'ACTIVE', 'the next session is watched again');

  t = setup(() => ({ status: 200, data: { data: { autoCheckedOut: false, reason: 'at_an_office' } } }));
  await t.leave();
  assert.strictEqual(t.engine.mobileState, 'ACTIVE', 'a refused report does not stop the day');
  assert.deepStrictEqual(t.kept, {}, 'and is not sent again later');
  await t.leave();
  assert.strictEqual(t.calls.length, 1, 'and is not repeated with every position');
  t.engine.quietUntil = 0;
  await t.leave();
  assert.strictEqual(t.calls.length, 2, 'but asked again after a while');

  t = setup(() => { throw new Error('no network'); });
  await t.leave();
  assert.strictEqual(t.engine.syncState, 'RETRYING');
  assert.strictEqual(Object.keys(t.kept).length, 1, 'without network the report is kept');
  t.engine.startWatching();
  assert.strictEqual(t.engine.mobileState, 'CHECKOUT_PENDING', 'and not forgotten');
  console.log('Passed: leaving the office on the phone');
})().catch((err) => { console.error(err); process.exit(1); });

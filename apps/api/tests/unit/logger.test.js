const { clean, install } = require('../../src/utils/logger');

const written = (fn, options) => {
  const lines = [];
  const real = { log: console.log, warn: console.warn, error: console.error };
  for (const m of Object.keys(real)) console[m] = (...a) => lines.push(a.join(' '));
  const undo = install(options);
  try {
    fn();
  } finally {
    undo();
    Object.assign(console, real);
  }
  return lines;
};

test('a database error does not carry the person into the log', () => {
  const err = Object.assign(new Error('E11000 duplicate key error collection: x.users index: email_1 dup key: { email: "asha.rao@company.in" }'), { code: 11000, keyValue: { email: 'asha.rao@company.in' } });
  const [line] = written(() => console.error('Could not save:', err), { json: true });
  expect(line).not.toMatch(/asha/);
  expect(JSON.parse(line)).toMatchObject({ level: 'error', message: expect.stringMatching(/Could not save: \(11000\) Error: E11000 duplicate key.*\[email\]/s) });
});

test('an error of another service does not carry its key', () => {
  const err = Object.assign(new Error('Request failed'), { config: { headers: { Authorization: 'Bearer abc123' } }, response: { data: 'x' } });
  expect(written(() => console.error(err), { json: true })[0]).not.toMatch(/abc123|Authorization/);
});

test('secrets, positions and addresses are replaced, whatever they are in', () => {
  const text = JSON.stringify(
    clean({
      user: { email: 'a@b.in', passwordHash: 'h', name: 'kept' }, place: [{ lat: 12.97, lng: 77.59 }], checkInLocation: { lat: 1 }, checkInIp: '1.2.3.4', refreshToken: 't0k', deep: 'mongodb+srv://root:pa55@host/db',
      url: '/reset?token=xyz789&x=1', key: 'shk_live_abc_def', jwt: 'eyJhbGciOi.eyJpZCI6.sig', note: 'Bearer qwerty',
    })
  );
  expect(text).not.toMatch(/a@b|"h"|12\.97|77\.59|1\.2\.3\.4|t0k|pa55|xyz789|live_abc|eyJ|qwerty/);
  expect(text).toMatch(/"name":"kept"/);
  expect(text).toMatch(/host\/db/);
});

test('ordinary lines, ids, dates and numbers stay readable', () => {
  const day = new Date('2026-12-21T00:00:00Z');
  expect(clean({ count: 3, ok: true, none: null, day })).toEqual({ count: 3, ok: true, none: null, day });
  expect(written(() => console.log('[CRON] Marked', 4, { absent: 2 }), { json: false })).toEqual(['[CRON] Marked 4 { absent: 2 }']);
});

test('something that points to itself does not stop the server', () => {
  const loop = { a: 1 };
  loop.self = loop;
  expect(() => written(() => console.log(loop), { json: true })).not.toThrow();
});


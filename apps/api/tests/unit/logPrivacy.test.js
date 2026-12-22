/**
 * Structural check: reads the source and refuses log lines that name a person, their email, their
 * position or their network address. It can't see data hidden inside an error object, so it is a
 * safety net next to the behavioural test in tests/privacy/locationData.api.test.js.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..');
const FOLDERS = ['api/src', 'admin/src', 'manager/src', 'employee/src', 'mobile/employee/src', 'shared-ui', 'ops-ui'];
const SKIP = [path.join('api', 'src', 'scripts'), path.join('api', 'src', 'migrations')]; // run by hand, against a database the operator names
const PRIVATE = /(\.email\b|\bemail\b[^'"`]*\)$|\.to\}|(user|req\.user|employee|person|userId\??)\.name\b|[Uu]serName|\blatitude\b|\blongitude\b|\bcoords\b|\.lat\b|\.lng\b|clientIp|ipAddress|\bphone\b(?=[,)}])|resetUrl|accessToken|tempToken)/;

const files = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (SKIP.some((s) => full.endsWith(s))) return [];
    if (e.isDirectory()) return files(full);
    return /\.(js|jsx)$/.test(e.name) ? [full] : [];
  });

/** Text of every console call in a file, with its line number. */
const logCalls = (source) =>
  [...source.matchAll(/console\.(log|info|warn|error|debug)\(/g)].map((m) => {
    let depth = 0;
    let end = m.index;
    for (let i = m.index; i < source.length; i += 1) {
      if (source[i] === '(') depth += 1;
      if (source[i] === ')' && (depth -= 1) === 0) {
        end = i + 1;
        break;
      }
    }
    return { line: source.slice(0, m.index).split('\n').length, text: source.slice(m.index, end) };
  });

test('no log line writes out who someone is or where they are', () => {
  const found = FOLDERS.flatMap((folder) =>
    files(path.join(ROOT, folder)).flatMap((file) =>
      logCalls(fs.readFileSync(file, 'utf8'))
        .filter((c) => PRIVATE.test(c.text))
        .map((c) => `${path.relative(ROOT, file)}:${c.line} ${c.text.slice(0, 120)}`)
    )
  );
  expect(found).toEqual([]);
});

test('the check itself notices the lines it is meant to catch', () => {
  const bad = ['console.log("x", user.email)', 'console.log(`hi ${user.name}`)', 'console.log(loc.coords.latitude)', 'console.log(clientIp)'];
  expect(bad.filter((b) => PRIVATE.test(b))).toEqual(bad);
});

const fs = require('fs');
const path = require('path');
const { PERMISSION_KEYS } = require('../../src/config/managerPermissions');

/*
 * Structural test: it reads the source, it does not call the API. It stops someone adding a switch to
 * the admin screen that nothing enforces. tests/security/permissions.api.test.js proves that the
 * checks really refuse people.
 */
const SRC = path.join(__dirname, '../../src');
const code = ['controllers', 'routes', 'services']
  .flatMap((folder) => fs.readdirSync(path.join(SRC, folder), { recursive: true }).map((file) => path.join(SRC, folder, String(file))))
  .filter((file) => file.endsWith('.js'))
  .map((file) => fs.readFileSync(file, 'utf8'))
  .join('\n');

test.each(PERMISSION_KEYS)('%s is checked somewhere in the API', (key) => {
  expect(code).toMatch(new RegExp(`['"]${key}['"]`));
});

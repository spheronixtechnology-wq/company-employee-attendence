const { portalUrlFor } = require('../../src/services/password.service');
const { distanceText } = require('../../src/utils/text');

describe('the address in emails', () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; });
  const set = (env) => { for (const k of ['FRONTEND_EMPLOYEE_URL', 'FRONTEND_EMPLOYEE_LOCAL_URL', 'NODE_ENV', 'RENDER']) delete process.env[k]; Object.assign(process.env, env); };

  test.each([
    ['a developer computer opens the local site, never the live one', { NODE_ENV: 'development' }, 'https://localhost:3002'],
    ['the live server opens the live site', { NODE_ENV: 'production' }, 'https://employee.spheronixtechnology.in'],
    ['a server on Render without NODE_ENV too', { RENDER: 'true' }, 'https://employee.spheronixtechnology.in'],
    ['an address that is set always wins', { NODE_ENV: 'development', FRONTEND_EMPLOYEE_URL: 'https://staging.example.net/' }, 'https://staging.example.net'],
  ])('%s', (_name, env, url) => {
    set(env);
    expect(portalUrlFor('employee')).toBe(url);
  });
});

test('distances are easy to read', () => {
  expect(distanceText(850.4)).toBe('850 m');
  expect(distanceText(41702)).toBe('41.7 km');
});

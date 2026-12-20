const { corsOptions } = require('../../src/config/cors');

const isAllowed = (origin) =>
  new Promise((resolve) => corsOptions.origin(origin, (err, ok) => resolve(!err && ok === true)));

describe('CORS allowlist', () => {
  it.each([
    'https://company-employee-attendence-admin.onrender.com',
    'https://company-employee-attendence-manager.onrender.com',
    'https://company-employee-attendence-employee.onrender.com',
  ])('accepts our own Render portal %s', async (origin) => {
    expect(await isAllowed(origin)).toBe(true);
  });

  it('accepts the configured portal address', async () => {
    const employee = process.env.FRONTEND_EMPLOYEE_URL || 'https://employee.spheronixtechnology.in';
    expect(await isAllowed(employee)).toBe(true);
  });

  it('accepts requests without an Origin header (mobile app, server to server)', async () => {
    expect(await isAllowed(undefined)).toBe(true);
  });

  it.each([
    'https://someone-else.onrender.com',
    'https://company-employee-attendence-admin.onrender.com.evil.com',
    'https://company-employee-attendence-admin-evil.onrender.com',
    'http://company-employee-attendence-admin.onrender.com',
    'https://evil.com',
    'null',
  ])('refuses %s', async (origin) => {
    expect(await isAllowed(origin)).toBe(false);
  });
});

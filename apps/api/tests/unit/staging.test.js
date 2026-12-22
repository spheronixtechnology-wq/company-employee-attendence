const { stagingProblems, safeMode } = require('../../src/config/staging');

const good = {
  APP_ENV: 'staging', MONGODB_URI: 'mongodb+srv://u:p@c.example.net/attendance_staging?x=1',
  FRONTEND_ADMIN_URL: 'https://a.example.net', FRONTEND_MANAGER_URL: 'https://m.example.net', FRONTEND_EMPLOYEE_URL: 'https://e.example.net',
};

describe('staging safety', () => {
  it('lets a clean staging setup start, and ignores every other environment', () => {
    expect(stagingProblems(good)).toEqual([]);
    expect(stagingProblems({ MONGODB_URI: 'mongodb://h/attendance', RAZORPAY_KEY_ID: 'rzp_live_x' })).toEqual([]);
  });

  it.each([
    [{ MONGODB_URI: 'mongodb+srv://u:p@c.example.net/attendance' }, /database "attendance"/],
    [{ MONGODB_URI: 'mongodb+srv://u:p@staging.example.net/' }, /default/],
    [{ COOKIE_DOMAIN: '.spheronixtechnology.in' }, /COOKIE_DOMAIN/],
    [{ RAZORPAY_KEY_ID: 'rzp_live_abc' }, /live key/],
    [{ FRONTEND_EMPLOYEE_URL: '' }, /FRONTEND_EMPLOYEE_URL must be set/],
    [{ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_BUCKET_NAME: 'uploads' }, /separate bucket/],
  ])('refuses %j', (bad, message) => {
    const problems = stagingProblems({ ...good, ...bad });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(message);
    expect(problems[0]).not.toContain('u:p');
  });

  it('runs live tools on sample data, except the ones named', () => {
    expect(safeMode('jira', 'live', good)).toBe('mock');
    expect(safeMode('jira', 'off', good)).toBe('off');
    expect(safeMode('slack', 'live', { ...good, STAGING_LIVE_TOOLS: 'calls, slack' })).toBe('live');
    expect(safeMode('jira', 'live', { APP_ENV: '' })).toBe('live');
  });
});

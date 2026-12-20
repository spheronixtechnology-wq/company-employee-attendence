const { runPhase0, describeTarget, NEW_USER_FIELDS } = require('../../src/migrations/ops_phase0');

const makeDeps = ({ missingUsers = 3, missingKeys = ['a', 'b'] } = {}) => ({
  users: { countMissing: jest.fn(async () => missingUsers), backfill: jest.fn(async () => missingUsers) },
  settings: { missingKeys: jest.fn(async () => missingKeys), seed: jest.fn(async () => missingKeys), ensureIndexes: jest.fn(async () => {}) },
});

describe('ops phase 0 migration', () => {
  test('dry run reports but writes nothing', async () => {
    const deps = makeDeps();
    const report = await runPhase0({ apply: false, ...deps });
    expect(report.applied).toBe(false);
    expect(report.settingsToAdd).toEqual(['a', 'b']);
    expect(report.settingsAdded).toEqual([]);
    expect(deps.users.backfill).not.toHaveBeenCalled();
    expect(deps.settings.seed).not.toHaveBeenCalled();
    expect(deps.settings.ensureIndexes).not.toHaveBeenCalled();
  });

  test('apply backfills every new user field, seeds settings and ensures indexes', async () => {
    const deps = makeDeps();
    const report = await runPhase0({ apply: true, ...deps });
    expect(deps.users.backfill.mock.calls.map((c) => c[0])).toEqual(NEW_USER_FIELDS);
    expect(report.settingsAdded).toEqual(['a', 'b']);
    expect(deps.settings.ensureIndexes).toHaveBeenCalledTimes(1);
  });

  test('already migrated data: nothing to backfill', async () => {
    const deps = makeDeps({ missingUsers: 0, missingKeys: [] });
    const report = await runPhase0({ apply: true, ...deps });
    expect(deps.users.backfill).not.toHaveBeenCalled();
    expect(report.settingsToAdd).toEqual([]);
  });

  test('describeTarget never exposes credentials', () => {
    const uri = 'mongodb://someuser:s3cret@host1.example.net:27017,host2.example.net:27017/attendance?ssl=true';
    const t = describeTarget(uri);
    expect(t).toEqual({ host: 'host1.example.net:27017', db: 'attendance' });
    expect(JSON.stringify(t)).not.toMatch(/s3cret|someuser/);
    expect(describeTarget('mongodb+srv://u:p@c.mongodb.net/?x=1')).toEqual({ host: 'c.mongodb.net', db: '(default)' });
  });
});

const defs = require('../../src/config/opsDefaults');
const service = require('../../src/services/opsSettings.service');

const makeStore = (initial = []) => {
  const rows = new Map(initial.map((r) => [r.key, { version: 0, ...r }]));
  return {
    rows,
    findAll: async () => [...rows.values()],
    upsertMany: async (entries) =>
      entries.map(({ key, value }) => {
        const prev = rows.get(key);
        const row = { key, value, version: (prev ? prev.version : 0) + 1 };
        rows.set(key, row);
        return row;
      }),
    insertMissing: async (entries) => {
      const added = [];
      for (const { key, value } of entries) {
        if (!rows.has(key)) {
          rows.set(key, { key, value, version: 0 });
          added.push(key);
        }
      }
      return added;
    },
  };
};

const admin = { _id: 'admin1', role: 'admin' };

describe('opsDefaults', () => {
  test('every default passes its own validator', () => {
    for (const d of defs.DEFINITIONS) {
      expect({ key: d.key, ...defs.validateSetting(d.key, d.default) }).toEqual({ key: d.key, ok: true, error: null });
    }
  });

  test('defaults are consistent across settings', () => {
    expect(defs.crossCheck(defs.getDefaults())).toBeNull();
  });

  test('keys are unique and getDefaults returns independent copies', () => {
    const keys = defs.DEFINITIONS.map((d) => d.key);
    expect(new Set(keys).size).toBe(keys.length);
    const a = defs.getDefaults();
    a['plan.taskTypes'].push({ key: 'x', label: 'X' });
    expect(defs.getDefaults()['plan.taskTypes']).toHaveLength(6);
  });

  test('ships with everything switched off and Mon-Sat', () => {
    const d = defs.getDefaults();
    expect(d['modules.dailyPlan']).toBe(false);
    expect(d['integrations.jira.mode']).toBe('off');
    expect(d['schedule.workingDays']).toEqual([1, 2, 3, 4, 5, 6]);
  });

  test.each([
    ['schedule.planDeadline', '25:00'],
    ['schedule.workingDays', []],
    ['schedule.workingDays', [1, 1]],
    ['schedule.workingDays', [7]],
    ['schedule.timezone', 'Mars/Base'],
    ['scoring.weights.technical', { attendance: 50, output: 40, quality: 25, results: 15 }],
    ['scoring.bands', { green: 50, yellow: 60 }],
    ['integrations.jira.mode', 'maybe'],
    ['plan.minTasks', 0],
    ['attendance.lateGraceMinutes', -1],
    ['verification.rules', { dev: { requires: ['nope'] } }],
    ['targets.marketing.funnelRates', { connectRate: 0, bookRate: 0.1, attendRate: 0.7, closeRate: 0.3 }],
  ])('rejects bad value for %s', (key, value) => {
    expect(defs.validateSetting(key, value).ok).toBe(false);
  });

  test('rejects unknown keys', () => {
    expect(defs.validateSetting('nope', 1).ok).toBe(false);
  });

  test('crossCheck: min tasks above max, and task type without rule', () => {
    const d = defs.getDefaults();
    expect(defs.crossCheck({ ...d, 'plan.minTasks': 9, 'plan.maxTasks': 3 })).toMatch(/minimum/);
    expect(defs.crossCheck({ ...d, 'plan.taskTypes': [...d['plan.taskTypes'], { key: 'qa', label: 'QA' }] })).toMatch(/no verification rule/);
  });
});

describe('opsSettings.service', () => {
  let store;
  let audit;

  beforeEach(() => {
    store = makeStore();
    audit = jest.fn().mockResolvedValue(undefined);
    service.configure({ store, audit });
  });

  afterAll(() => service.configure());

  test('empty database returns the defaults', async () => {
    expect(await service.get('plan.minTasks')).toBe(3);
  });

  test('a stored value overrides the default', async () => {
    service.configure({ store: makeStore([{ key: 'plan.minTasks', value: 2 }]), audit });
    expect(await service.get('plan.minTasks')).toBe(2);
  });

  test('an invalid stored value is ignored in favour of the default', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    service.configure({ store: makeStore([{ key: 'plan.minTasks', value: 'abc' }, { key: 'ghost', value: 1 }]), audit });
    expect(await service.get('plan.minTasks')).toBe(3);
    warn.mockRestore();
  });

  test('set saves, bumps version, audits old and new value', async () => {
    const res = await service.set('schedule.planDeadline', '10:30', { user: admin, reason: 'later start', ipAddress: '1.2.3.4' });
    expect(res.changed).toEqual(['schedule.planDeadline']);
    expect(store.rows.get('schedule.planDeadline').version).toBe(1);
    expect(await service.get('schedule.planDeadline')).toBe('10:30');
    expect(audit).toHaveBeenCalledTimes(1);
    const call = audit.mock.calls[0][0];
    expect(call.action).toBe('OPS_SETTINGS_CHANGED');
    expect(call.performedBy).toBe(admin);
    expect(call.reason).toBe('later start');
    expect(call.metadata.changes).toEqual([{ key: 'schedule.planDeadline', oldValue: '10:00', newValue: '10:30' }]);
  });

  test('setting the same value changes nothing and writes no audit', async () => {
    const res = await service.set('schedule.planDeadline', '10:00', { user: admin });
    expect(res.changed).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
    expect(store.rows.size).toBe(0);
  });

  test('invalid value or unknown key throws and saves nothing', async () => {
    await expect(service.set('schedule.planDeadline', '99:99', { user: admin })).rejects.toThrow(/HH:MM/);
    await expect(service.set('nope', 1, { user: admin })).rejects.toMatchObject({ status: 404 });
    expect(store.rows.size).toBe(0);
    expect(audit).not.toHaveBeenCalled();
  });

  test('one bad value in a batch saves none of them', async () => {
    await expect(service.setMany({ 'plan.minTasks': 2, 'plan.maxTasks': 0 }, { user: admin })).rejects.toThrow();
    expect(store.rows.size).toBe(0);
  });

  test('cross-setting rule is checked against the combined result', async () => {
    await expect(service.set('plan.minTasks', 9, { user: admin })).rejects.toThrow(/minimum/);
    await service.setMany({ 'plan.minTasks': 9, 'plan.maxTasks': 12 }, { user: admin });
    expect(await service.get('plan.maxTasks')).toBe(12);
  });

  test('a new task type and its rule can be added together, not separately', async () => {
    const d = defs.getDefaults();
    const types = [...d['plan.taskTypes'], { key: 'design', label: 'Design' }];
    const rules = { ...d['verification.rules'], design: { requires: ['manual.upload'] } };
    await expect(service.set('plan.taskTypes', types, { user: admin })).rejects.toThrow(/no verification rule/);
    await service.setMany({ 'plan.taskTypes': types, 'verification.rules': rules }, { user: admin });
    expect((await service.get('plan.taskTypes')).map((t) => t.key)).toContain('design');
  });

  test('reset restores the default and is audited', async () => {
    await service.set('plan.minTasks', 2, { user: admin });
    const res = await service.reset('plan.minTasks', { user: admin });
    expect(res.changed).toEqual(['plan.minTasks']);
    expect(await service.get('plan.minTasks')).toBe(3);
    expect(audit).toHaveBeenCalledTimes(2);
  });

  test('list reports isDefault, version and group filter', async () => {
    await service.set('plan.minTasks', 2, { user: admin });
    const all = await service.list();
    const min = all.find((s) => s.key === 'plan.minTasks');
    expect(min).toMatchObject({ value: 2, default: 3, isDefault: false, version: 1 });
    const sched = await service.list({ group: 'schedule' });
    expect(sched.length).toBeGreaterThan(0);
    expect(sched.every((s) => s.group === 'schedule')).toBe(true);
  });

  test('seedDefaults inserts only what is missing and never overwrites', async () => {
    await service.set('plan.minTasks', 2, { user: admin });
    const added = await service.seedDefaults();
    expect(added).not.toContain('plan.minTasks');
    expect(added.length).toBe(defs.DEFINITIONS.length - 1);
    expect(store.rows.get('plan.minTasks').value).toBe(2);
    expect(await service.seedDefaults()).toEqual([]);
  });

  test('a failing audit write does not break the change', async () => {
    audit.mockRejectedValueOnce(new Error('db down'));
    // writeAuditLog itself never throws in production; a rejected mock must not corrupt state either way
    await service.set('plan.minTasks', 2, { user: admin }).catch(() => {});
    expect(store.rows.get('plan.minTasks').value).toBe(2);
  });
});

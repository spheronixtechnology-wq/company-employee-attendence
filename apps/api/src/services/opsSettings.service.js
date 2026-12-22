const { isDeepStrictEqual } = require('util');
const { DEFINITIONS, DEFINITION_MAP, getDefaults, validateSetting, crossCheck } = require('../config/opsDefaults');

const CACHE_MS = 30 * 1000;

class SettingsError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'SettingsError';
    this.status = status;
  }
}

let store = null;
let audit = null;
let cache = null; // { at, values }

const getStore = () => store || (store = require('./opsSettings.store').mongoStore);
const getAudit = () => audit || (audit = require('./audit.service').writeAuditLog);

/** Test hook: swap the store and/or audit writer. Pass nothing to restore defaults. */
const configure = ({ store: s = null, audit: a = null } = {}) => {
  store = s;
  audit = a;
  cache = null;
};

const clearCache = () => {
  cache = null;
};

/** Pure: defaults overlaid with valid stored rows. Unknown or invalid stored values are ignored. */
const mergeWithDefaults = (rows) => {
  const values = getDefaults();
  const ignored = [];
  for (const row of rows) {
    const { ok } = validateSetting(row.key, row.value);
    if (!DEFINITION_MAP.has(row.key) || !ok) {
      ignored.push(row.key);
      continue;
    }
    values[row.key] = row.value;
  }
  return { values, ignored };
};

const warned = new Set();
const loadRows = async () => getStore().findAll();

const getAll = async () => {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.values;
  const { values, ignored } = mergeWithDefaults(await loadRows());
  const fresh = ignored.filter((key) => !warned.has(key)); // once per start is enough to notice it
  if (fresh.length) console.warn('[opsSettings] Ignoring invalid or unknown stored settings:', fresh.join(', '));
  fresh.forEach((key) => warned.add(key));
  cache = { at: Date.now(), values };
  return values;
};

const get = async (key) => {
  if (!DEFINITION_MAP.has(key)) throw new SettingsError(`Unknown setting "${key}".`, 404);
  const all = await getAll();
  return all[key];
};

/** Settings with their metadata, for the admin screen. */
const list = async ({ group = null } = {}) => {
  const rows = await loadRows();
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const { values } = mergeWithDefaults(rows);
  return DEFINITIONS.filter((d) => !group || d.group === group).map((d) => {
    const row = byKey.get(d.key);
    return {
      key: d.key,
      group: d.group,
      description: d.description,
      value: values[d.key],
      default: d.default,
      version: row ? row.version : 0,
      isDefault: isDeepStrictEqual(values[d.key], d.default),
      updatedAt: row ? row.updatedAt || null : null,
      updatedBy: row ? row.updatedBy || null : null,
    };
  });
};

/**
 * Change several settings at once. They are validated together, so settings that depend on each
 * other (a new task type and its verification rule) can be changed in one step.
 * @param {Object<string, *>} changes key -> new value
 * @param {{ user: object, reason?: string, ipAddress?: string }} ctx
 */
const setMany = async (changes, { user, reason = null, ipAddress = null } = {}) => {
  const keys = Object.keys(changes || {});
  if (keys.length === 0) throw new SettingsError('No settings were provided.');

  for (const key of keys) {
    if (!DEFINITION_MAP.has(key)) throw new SettingsError(`Unknown setting "${key}".`, 404);
    const { ok, error } = validateSetting(key, changes[key]);
    if (!ok) throw new SettingsError(`${key}: ${error}`);
  }

  const current = await getAll();
  const next = { ...current, ...changes };
  const crossError = crossCheck(next);
  if (crossError) throw new SettingsError(crossError);

  const changed = keys.filter((k) => !isDeepStrictEqual(current[k], changes[k]));
  if (changed.length === 0) return { changed: [], rows: [] };

  const rows = await getStore().upsertMany(
    changed.map((key) => ({ key, value: changes[key] })),
    user && user._id,
  );
  clearCache();

  await getAudit()({
    action: 'OPS_SETTINGS_CHANGED',
    performedBy: user,
    targetCollection: 'settings',
    reason,
    ipAddress,
    metadata: { changes: changed.map((key) => ({ key, oldValue: current[key], newValue: changes[key] })) },
  });

  return { changed, rows };
};

const set = (key, value, ctx) => setMany({ [key]: value }, ctx);

const reset = async (key, ctx) => {
  const d = DEFINITION_MAP.get(key);
  if (!d) throw new SettingsError(`Unknown setting "${key}".`, 404);
  return set(key, JSON.parse(JSON.stringify(d.default)), { ...ctx, reason: (ctx && ctx.reason) || 'Reset to default' });
};

/** Insert every default that is not yet in the database. Never overwrites. Safe to run repeatedly. */
const seedDefaults = async () => {
  const defaults = getDefaults();
  const inserted = await getStore().insertMissing(DEFINITIONS.map((d) => ({ key: d.key, value: defaults[d.key] })));
  clearCache();
  return inserted;
};

module.exports = {
  SettingsError,
  configure,
  clearCache,
  mergeWithDefaults,
  getAll,
  get,
  list,
  set,
  setMany,
  reset,
  seedDefaults,
  getStore,
};

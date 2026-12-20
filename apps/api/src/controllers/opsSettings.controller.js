const settings = require('../services/opsSettings.service');
const { success, badRequest, notFound } = require('../utils/response');

const handle = (res, err) => {
  if (err && err.name === 'SettingsError') {
    return err.status === 404 ? notFound(res, err.message) : badRequest(res, err.message);
  }
  console.error('[opsSettings] Unexpected error:', err);
  return res.status(500).json({ success: false, message: 'Something went wrong while handling settings.' });
};

const ctxFrom = (req) => ({
  user: req.user,
  reason: typeof req.body.reason === 'string' ? req.body.reason.trim().slice(0, 300) || null : null,
  ipAddress: req.ip,
});

const list = async (req, res) => {
  try {
    const group = typeof req.query.group === 'string' ? req.query.group : null;
    return success(res, 'Settings loaded', { settings: await settings.list({ group }) });
  } catch (err) {
    return handle(res, err);
  }
};

/** PATCH body: { changes: { "<key>": value, ... }, reason?: string } */
const update = async (req, res) => {
  try {
    const { changes } = req.body;
    if (!changes || typeof changes !== 'object' || Array.isArray(changes)) {
      return badRequest(res, 'Send the settings to change as { "changes": { "<key>": value } }.');
    }
    const result = await settings.setMany(changes, ctxFrom(req));
    return success(res, result.changed.length ? 'Settings saved' : 'Nothing changed', { changed: result.changed });
  } catch (err) {
    return handle(res, err);
  }
};

const reset = async (req, res) => {
  try {
    const result = await settings.reset(req.params.key, ctxFrom(req));
    return success(res, result.changed.length ? 'Setting reset to default' : 'Already at default', { changed: result.changed });
  } catch (err) {
    return handle(res, err);
  }
};

module.exports = { list, update, reset };

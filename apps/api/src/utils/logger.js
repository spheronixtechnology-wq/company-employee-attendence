/**
 * What the server writes to its log. The code keeps using console.log and console.error; install()
 * puts one filter behind them, so nobody has to remember to leave personal data out:
 *
 *   - emails, passwords, tokens, keys, positions and addresses are replaced
 *   - an error is cut down to its name, message, code and stack. Database errors otherwise carry the
 *     whole document, and errors from other services carry the request with its key
 *   - lines that belong to one request carry the same id, which the person also gets as X-Request-Id
 *
 * On a server each line is one JSON object, so it can be searched. LOG_FORMAT=json or text overrides this.
 */
const { AsyncLocalStorage } = require('async_hooks');
const crypto = require('crypto');
const util = require('util');

const HIDDEN_KEY = /pass(word|code)?|secret|token|otp|cookie|authorization|api[-_]?key|rawkey|^(lat|lng|latitude|longitude|coords|coordinates|email|phone|ip|ipaddress|clientip)$|(checkin|checkout)(ip|location)$/i;
const HIDDEN_TEXT = [
  [/([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi, '$1[hidden]@'], // mongodb+srv://name:password@host
  [/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]'],
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, '[token]'],
  [/\bBearer\s+\S+/gi, 'Bearer [token]'],
  [/\bshk_[\w-]+/g, '[key]'],
  [/([?&](?:token|code|key|email|lat|lng|search)=)[^&\s]+/gi, '$1[hidden]'],
];
const MAX_DEPTH = 5;

const cleanText = (text) => HIDDEN_TEXT.reduce((t, [find, put]) => t.replace(find, put), text);

const clean = (value, depth = 0) => {
  if (typeof value === 'string') return cleanText(value);
  if (value === null || typeof value !== 'object') return typeof value === 'function' ? '[function]' : value;
  if (value instanceof Error) {
    const { name, code, statusCode } = value;
    // The stack begins with the message, so the message is not repeated
    return { name, ...(code !== undefined && { code }), ...(statusCode && { statusCode }), stack: cleanText(value.stack || `${name}: ${value.message}`) };
  }
  if (value instanceof Date) return value;
  if (Buffer.isBuffer(value)) return `[${value.length} bytes]`;
  if (value._bsontype === 'ObjectId' || value._bsontype === 'ObjectID') return String(value);
  if (depth >= MAX_DEPTH) return '[…]';
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => clean(v, depth + 1));
  const plain = typeof value.toObject === 'function' ? value.toObject() : value;
  return Object.fromEntries(Object.entries(plain).map(([k, v]) => [k, HIDDEN_KEY.test(k) && v != null && typeof v !== 'boolean' ? '[hidden]' : clean(v, depth + 1)]));
};

const request = new AsyncLocalStorage();
const currentRequestId = () => request.getStore()?.id || null;

const toText = (args) =>
  args.map((a) => (typeof a === 'string' ? a : a?.stack && a.name ? `${a.code ? `(${a.code}) ` : ''}${a.stack}` : util.inspect(a, { depth: MAX_DEPTH, breakLength: Infinity }))).join(' ');

const install = ({ json = process.env.LOG_FORMAT ? process.env.LOG_FORMAT === 'json' : process.env.NODE_ENV === 'production' } = {}) => {
  const levels = { log: 'info', info: 'info', debug: 'debug', warn: 'warn', error: 'error' };
  const original = {};
  for (const [method, level] of Object.entries(levels)) {
    original[method] = console[method];
    console[method] = (...args) => {
      const safe = args.map((a) => clean(a));
      const id = currentRequestId();
      if (json) original[method].call(console, JSON.stringify({ time: new Date().toISOString(), level, ...(id && { requestId: id }), message: toText(safe) }));
      else original[method].call(console, ...(id ? [`[${id}]`] : []), toText(safe));
    };
  }
  return () => Object.assign(console, original); // puts the old ones back, for tests
};

const SLOW_MS = Number(process.env.SLOW_REQUEST_MS) || 3000;

/** Gives each request an id, and writes a line for the ones that failed on our side or took long. */
const requestLog = (req, res, next) => {
  const id = crypto.randomBytes(6).toString('hex');
  const start = process.hrtime.bigint();
  res.setHeader('X-Request-Id', id);
  res.on('finish', () => {
    const ms = Math.round(Number(process.hrtime.bigint() - start) / 1e6);
    if (res.statusCode < 500 && ms < SLOW_MS) return;
    const where = req.route ? `${req.baseUrl}${req.route.path}` : req.baseUrl || 'unknown path'; // the pattern, never the ids or the search text
    request.run({ id }, () => console.warn(`[request] ${req.method} ${where} answered ${res.statusCode} after ${ms} ms`));
  });
  request.run({ id }, next);
};

module.exports = { clean, cleanText, install, requestLog, currentRequestId };

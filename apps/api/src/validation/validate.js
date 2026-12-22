const { z } = require('zod');

/**
 * Checks the body of a request against a zod schema before the controller runs. A problem is
 * answered with 400 and one sentence the person can act on; the controller then gets clean values.
 */
const sentence = (issue) => {
  const field = issue.path.join('.');
  return field && !issue.message.toLowerCase().includes(field.toLowerCase()) ? `${field}: ${issue.message}` : issue.message;
};

const validateBody = (schema) => (req, res, next) => {
  const result = schema.safeParse(req.body ?? {});
  if (!result.success) return res.status(400).json({ success: false, message: sentence(result.error.issues[0]) });
  req.body = result.data;
  return next();
};

/** One message for a missing value, another for a value of the wrong kind. */
const says = (missing, wrong = missing) => ({ error: (issue) => (issue.input === undefined ? missing : wrong) });

// ── Building blocks ──────────────────────────────────────────────────────────

/** True for a calendar day that exists, written as YYYY-MM-DD. */
const isRealDay = (s) => {
  if (typeof s !== 'string') return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
const day = (label = 'Date') =>
  z
    .string(says(`${label} is required.`, `${label} must be a date like 2026-12-31.`))
    .regex(/^\d{4}-\d{2}-\d{2}$/, `${label} must be a date like 2026-12-31.`)
    .refine(isRealDay, `${label} is not a day that exists.`);
const id = (label) => z.string(says(`${label} is required.`, `Unknown ${label.toLowerCase()}.`)).regex(/^[a-f\d]{24}$/i, `Unknown ${label.toLowerCase()}.`);
const text = (label, max) =>
  z
    .string(says(`${label} is required.`, `${label} must be text.`))
    .trim()
    .min(1, `${label} is required.`)
    .max(max, `${label} can be at most ${max} characters.`);
/** A number, also when a form sent it as text. Empty means not given. */
const number = (label) =>
  z.preprocess((v) => (v === '' || v === null ? undefined : typeof v === 'string' ? Number(v) : v), z.number(says(`${label} must be a number.`)).optional());
const timestamp = (label) => z.union([z.string(), z.number(), z.date()], says(`${label} must be a date and time.`)).refine((v) => !Number.isNaN(new Date(v).getTime()), `${label} must be a date and time.`);

module.exports = { validateBody, says, isRealDay, day, id, text, number, timestamp };

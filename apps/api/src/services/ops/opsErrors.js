'use strict';

class OpsError extends Error {
  constructor(message, status = 400, details = null) {
    super(message);
    this.name = 'OpsError';
    this.status = status;
    this.details = details;
  }
}

/** Turns a zod error into one readable sentence. */
const zodMessage = (err) => {
  const first = err.issues && err.issues[0];
  if (!first) return 'Invalid request.';
  const path = first.path.length ? `${first.path.join('.')}: ` : '';
  return `${path}${first.message}`;
};

const parseOrThrow = (schema, body) => {
  const res = schema.safeParse(body);
  if (!res.success) throw new OpsError(zodMessage(res.error), 400);
  return res.data;
};

module.exports = { OpsError, zodMessage, parseOrThrow };

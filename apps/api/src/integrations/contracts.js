'use strict';

/**
 * Ops Portal integration contracts.
 *
 * Every outside tool sits behind an adapter with the methods listed here. The rest of the
 * portal only talks to these methods, so a tool can be swapped, mocked or switched off from
 * Settings without touching business code.
 *
 * Common shapes (all dates are ISO 8601 strings; `day` is YYYY-MM-DD in the ops timezone):
 *   JiraIssue   { key, summary, status, statusCategory: 'todo'|'inprogress'|'done', assigneeAccountId, resolvedAt|null, space }
 *   PullRequest { number, title, url, author, state: 'open'|'merged'|'closed', mergedAt|null, issueKeys: string[] }
 *   CallDay     { agentId, day, dialed, connected, leads, followUps, demoBookings }
 *   Payment     { id, status: 'created'|'authorized'|'captured'|'failed'|'refunded', amountPaise, currency, capturedAt|null, leadRef|null }
 *   LmsUpload   { id, title, kind, uploadedBy, uploadedAt, approvedBy|null, approvedAt|null }
 *
 * Failure rule: when the outside tool is down or rejects us, throw AdapterError. Callers must
 * treat that as "Needs review", never as "Flagged" (a broken tool is not the employee's fault).
 */

const CONTRACTS = {
  jira: ['getIssue', 'listIssuesDoneBy'], // getIssue(key); listIssuesDoneBy({ accountId, from, to })
  github: ['listPullRequests', 'listCommits'], // listPullRequests({ username, from, to }); listCommits({ username, from, to })
  calls: ['getCallDay'], // getCallDay({ agentId, day })
  razorpay: ['getPayment', 'listCaptured'], // getPayment(id); listCaptured({ from, to })
  lms: ['listUploads'], // listUploads({ userRef, day })
  slack: ['sendDirectMessage', 'postToChannel'], // sendDirectMessage({ to, text }); postToChannel({ channel, text })
};

class AdapterError extends Error {
  constructor(message, { adapter = null, retryable = true, cause = null } = {}) {
    super(message);
    this.name = 'AdapterError';
    this.adapter = adapter;
    this.retryable = retryable;
    if (cause) this.cause = cause;
  }
}

/** Thrown when an adapter is switched off in Settings. Callers skip the check; it is not an error to show. */
class AdapterOffError extends AdapterError {
  constructor(adapter) {
    super(`The ${adapter} connection is switched off in Settings.`, { adapter, retryable: false });
    this.name = 'AdapterOffError';
  }
}

/** Throws unless `impl` has every method in the contract for `name`. */
const assertContract = (name, impl) => {
  const methods = CONTRACTS[name];
  if (!methods) throw new Error(`Unknown adapter "${name}".`);
  const missing = methods.filter((m) => typeof impl[m] !== 'function');
  if (missing.length) throw new Error(`The ${name} adapter is missing: ${missing.join(', ')}.`);
  return impl;
};

module.exports = { CONTRACTS, AdapterError, AdapterOffError, assertContract };

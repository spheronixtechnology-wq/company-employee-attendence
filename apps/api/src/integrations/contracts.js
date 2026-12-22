'use strict';

/**
 * Ops Portal integration contracts.
 *
 * Every outside tool sits behind an adapter with the methods listed here. The rest of the portal
 * only calls these methods, so a tool can be swapped, mocked or switched off from Settings.
 *
 * Shapes (dates are ISO 8601; `day` is YYYY-MM-DD in the ops timezone):
 *   JiraIssue      { key, summary, status, statusCategory: 'todo'|'inprogress'|'done', assigneeAccountId (null = unassigned,
 *                    undefined = not reported), resolvedAt|null, project, reopenCount }
 *   LinkedWork     { commits: [{ sha, author, message, url, at }], pullRequests: [{ number, title, url, author, state, mergedAt }] }
 *   PullRequest    { number, title, url, author, state: 'open'|'closed'|'merged', approved: bool, ci: 'passed'|'failed'|'none' }
 *   CallsSummary   { calls, connectedCalls, talkMinutes, followUps, demoBookings, demoAttended, statusChanges: [], payments: [] }
 *   Payment        { id, status: 'created'|'authorized'|'captured'|'failed'|'refunded', amountPaise, currency, capturedAt|null, leadRef|null }
 *   LmsUpload      { id, title, kind, uploadedBy, uploadedAt }
 *
 * Not found -> return null (or an empty list). Tool down, timeout or bad credentials -> throw AdapterError.
 * Callers treat AdapterError as "Needs review", never as "Flagged": a broken tool is not the employee's fault.
 */

const CONTRACTS = {
  // Hand-over: listMoves(key) -> [{ id, to, category }]; moveIssue(key, moveId); assignIssue(key, accountId);
  // addComment(key, text); canAssign(key, accountId) -> boolean. Board: listBoardIssuesFor({ accountId, keys, doneDays }).
  jira: ['getIssue', 'listOpenIssuesFor', 'listOpenIssuesForMany', 'listBoardIssuesFor', 'createBug', 'findAccountByEmail', 'listAccountIds', 'listMoves', 'moveIssue', 'assignIssue', 'addComment', 'canAssign'], // getIssue(key); listOpenIssuesFor({ accountId }); listOpenIssuesForMany({ accountIds }) -> open JiraIssue[] in one search; createBug({ projectKey, summary, lines, relatesTo }) -> { key }; findAccountByEmail(email) -> accountId|null (exactly one match, else null)
  github: ['findLinkedWork', 'getPullRequests', 'startWorkflow'], // startWorkflow({ repo, workflow, ref, inputs }); findLinkedWork({ issueKey, username }); getPullRequests({ issueKey, username })
  calls: ['getDailySummary', 'listLeadChanges'], // getDailySummary({ agentId, day }); listLeadChanges({ since })
  razorpay: ['getPayment', 'listCaptured'], // getPayment(id); listCaptured({ from, to }) ISO instants
  lms: ['listUploads'], // listUploads({ userRef, from, to }) days
  slack: ['sendDirectMessage', 'postToChannel'], // sendDirectMessage({ email, text }); postToChannel({ channel, text })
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

/** Thrown when an adapter is switched off in Settings. Callers skip that check. */
class AdapterOffError extends AdapterError {
  constructor(adapter) {
    super(`The ${adapter} connection is switched off in Settings.`, { adapter, retryable: false });
    this.name = 'AdapterOffError';
  }
}

const assertContract = (name, impl) => {
  const methods = CONTRACTS[name];
  if (!methods) throw new Error(`Unknown adapter "${name}".`);
  const missing = methods.filter((m) => typeof impl[m] !== 'function');
  if (missing.length) throw new Error(`The ${name} adapter is missing: ${missing.join(', ')}.`);
  return impl;
};

module.exports = { CONTRACTS, AdapterError, AdapterOffError, assertContract };

'use strict';

/**
 * Pure verification rules. Given the outcome of each required check, decide the result.
 *
 *   any check failed                      -> flagged  (no proof, or proof that contradicts the claim)
 *   else any partial / manual / unavailable -> review   (some proof, needs a person, or the tool was down)
 *   all checks passed                     -> verified
 *
 * A source being down ('unavailable') can never make a task flagged.
 */
const OUTCOMES = ['pass', 'fail', 'partial', 'manual', 'unavailable'];

const decide = (checks) => {
  if (!Array.isArray(checks) || checks.length === 0) {
    return { result: 'review', reason: 'No verification rule for this task type, so a person must review it.' };
  }
  for (const c of checks) {
    if (!OUTCOMES.includes(c.outcome)) throw new Error(`Unknown check outcome "${c.outcome}".`);
  }
  const failed = checks.filter((c) => c.outcome === 'fail');
  if (failed.length) return { result: 'flagged', reason: failed.map((c) => c.reason).join(' ') };
  const soft = checks.filter((c) => c.outcome !== 'pass');
  if (soft.length) return { result: 'review', reason: soft.map((c) => c.reason).join(' ') };
  return { result: 'verified', reason: checks.map((c) => c.reason).join(' ') };
};

/** True when re-checking later could change the result (a source was down or a person still has to act). */
const isRetryable = (checks) => checks.some((c) => c.outcome === 'unavailable' || c.outcome === 'manual');

module.exports = { decide, isRetryable, OUTCOMES };

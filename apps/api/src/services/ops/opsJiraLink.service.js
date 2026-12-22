'use strict';

/**
 * Links portal people to their Jira account by email, with no button and no names.
 *
 * Runs from three places: My Day (for the person opening it), the 15-minute job, and the Jira
 * webhook when a ticket is assigned. The webhook is only a trigger: the account ID always comes
 * from asking Jira who owns the person's portal email, never from the webhook body.
 *
 * Rules: an ID that is already saved is never changed (an admin may have typed it), deactivated
 * people are skipped, and a Jira account that another person already has is not given twice.
 */
const User = require('../../models/User');
const registry = require('../../integrations/registry');
const opsLog = require('./opsLog.service');

const UNLINKED = { $or: [{ jiraAccountId: null }, { jiraAccountId: '' }, { jiraAccountId: { $exists: false } }] };

const getJira = async () => {
  try {
    return await registry.getAdapter('jira');
  } catch (err) {
    if (err.name === 'AdapterOffError') return null;
    throw err;
  }
};

/** Saves `accountId` on the person only if they are still unlinked and nobody else has it. */
const claim = async (user, accountId) => {
  if (!accountId) return false;
  if (await User.exists({ jiraAccountId: accountId, _id: { $ne: user._id } })) return false;
  const res = await User.updateOne({ _id: user._id, ...UNLINKED }, { $set: { jiraAccountId: accountId } });
  return res.modifiedCount === 1;
};

/** The person's emails to try in Jira: the login email first, then the company email. */
const emailsOf = (u) => [...new Set([u.email, u.companyEmail].map((e) => String(e || '').trim().toLowerCase()).filter(Boolean))];

const findAccount = async (jira, user) => {
  for (const email of emailsOf(user)) {
    const id = await jira.findAccountByEmail(email);
    if (id) return id;
  }
  return null;
};

/** Links every active, unlinked person whose email has exactly one Jira account. Never throws. */
const linkUnlinkedByEmail = async ({ source = 'job' } = {}) => {
  const out = { checked: 0, linked: [], skipped: null };
  let jira;
  try {
    jira = await getJira();
  } catch (err) {
    return { ...out, skipped: 'error' };
  }
  if (!jira) return { ...out, skipped: 'off' };

  const people = await User.find({ isActive: { $ne: false }, deletedAt: null, email: { $nin: [null, ''] }, ...UNLINKED }).select('name email companyEmail').lean();
  try {
    for (const p of people) {
      out.checked += 1;
      if (await claim(p, await findAccount(jira, p))) out.linked.push(p.name);
    }
    if (out.linked.length || source !== 'job') await opsLog.record('jira', 'link', { status: 'ok', stats: { source, checked: out.checked, linked: out.linked.length } });
  } catch (err) {
    // Jira down or keys wrong: keep what was linked so far and try again next time.
    await opsLog.record('jira', 'link', { status: 'error', error: err.message, stats: { source, checked: out.checked, linked: out.linked.length } });
    out.skipped = 'error';
  }
  return out;
};

/**
 * My Day: links the person opening it. Never throws.
 * Returns { accountId } when linked, otherwise { accountId: null, why: 'nomatch' | 'off' | 'error' }.
 */
const linkOneByEmail = async (user, { source = 'my-day' } = {}) => {
  if (user.jiraAccountId) return { accountId: user.jiraAccountId };
  if (!user.email || user.isActive === false) return { accountId: null, why: 'nomatch' };
  try {
    const jira = await getJira();
    if (!jira) return { accountId: null, why: 'off' };
    const id = await findAccount(jira, user);
    if (await claim(user, id)) {
      await opsLog.record('jira', 'link', { status: 'ok', stats: { source, checked: 1, linked: 1 } });
      return { accountId: id };
    }
    return { accountId: null, why: 'nomatch' };
  } catch (err) {
    console.warn('[ops] Jira email link failed:', err.message);
    return { accountId: null, why: 'error' };
  }
};

/**
 * Right after the admin or a manager creates a person (or changes their email): link them now,
 * so they can be picked as a tester straight away instead of after the next 15-minute run.
 * Sets user.jiraAccountId on the passed document when linked. Never throws.
 */
const linkNewPerson = async (user) => {
  const { accountId } = await linkOneByEmail(user, { source: 'new-person' });
  if (accountId) user.jiraAccountId = accountId;
  return accountId || null;
};

/*
 * Spotting people added to Jira after the portal. Asking Jira about every unlinked email each
 * minute would be slow, so the watch asks one cheap question instead ("which accounts exist?")
 * and runs the email matching only when an account appears that was not there last time.
 */
let knownIds = null;
const lastCheck = new Map(); // source -> time, so page loads are not held back by the minute job
let checking = null;

const resetJiraWatch = () => {
  knownIds = null;
  lastCheck.clear();
  checking = null;
};

/**
 * Links unlinked people when Jira has a new account. `minGapMs` skips the call when it ran
 * recently (for page loads). Returns { changed, linked: [names] }. Never throws.
 */
const linkIfJiraChanged = async ({ minGapMs = 0, source = 'watch' } = {}) => {
  if (checking) return checking;
  if (minGapMs && Date.now() - (lastCheck.get(source) || 0) < minGapMs) return { changed: false, linked: [] };
  lastCheck.set(source, Date.now());
  checking = (async () => {
    try {
      const jira = await getJira();
      if (!jira) return { changed: false, linked: [] };
      const ids = await jira.listAccountIds();
      const fresh = !knownIds || ids.some((id) => !knownIds.has(id));
      knownIds = new Set(ids);
      if (!fresh) return { changed: false, linked: [] };
      if (!(await User.exists({ isActive: { $ne: false }, deletedAt: null, ...UNLINKED }))) return { changed: true, linked: [] };
      const out = await linkUnlinkedByEmail({ source });
      if (out.skipped) knownIds = null; // Jira failed part-way: look again next time
      return { changed: true, linked: out.linked };
    } catch (err) {
      knownIds = null;
      return { changed: false, linked: [], error: err.message };
    } finally {
      checking = null;
    }
  })();
  return checking;
};

module.exports = { linkUnlinkedByEmail, linkOneByEmail, linkNewPerson, linkIfJiraChanged, resetJiraWatch, emailsOf };

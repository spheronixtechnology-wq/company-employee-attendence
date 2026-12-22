'use strict';

/** Razorpay webhook: verify signature, store each event once, save the payment as evidence, re-check claims. */
const crypto = require('crypto');
const OpsWebhookEvent = require('../../models/OpsWebhookEvent');
const OpsEvidence = require('../../models/OpsEvidence');
const OpsTask = require('../../models/OpsTask');
const { mapPayment } = require('../../integrations/live/razorpay');
const { OpsError } = require('./opsErrors');
const opsLog = require('./opsLog.service');

const HANDLED = ['payment.captured', 'payment.failed', 'payment.authorized'];

/** Pure: true when `signature` is the hex HMAC-SHA256 of `rawBody` with `secret`. */
const isValidSignature = (rawBody, signature, secret) => {
  if (!rawBody || !signature || !secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(signature), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

/**
 * @param {Buffer} rawBody
 * @param {{ signature, eventId }} headers
 * @param {{ verifyMany }} deps  (injected to avoid a require cycle)
 */
const handleRazorpay = async (rawBody, { signature, eventId }, { verifyMany }) => {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) throw new OpsError('Razorpay webhook secret is not configured.', 503);
  if (!isValidSignature(rawBody, signature, secret)) {
    await opsLog.record('razorpay', 'webhook', { status: 'error', error: 'Bad signature (rejected)' });
    throw new OpsError('Invalid signature.', 400);
  }
  let event;
  try {
    event = JSON.parse(rawBody.toString('utf8'));
  } catch (e) {
    throw new OpsError('Body is not JSON.', 400);
  }
  const entity = event && event.payload && event.payload.payment && event.payload.payment.entity;
  const id = eventId || `${event.event}:${entity ? entity.id : 'none'}:${entity ? entity.status : ''}`;

  try {
    await OpsWebhookEvent.create({ source: 'razorpay', eventId: id, type: event.event, refId: entity ? entity.id : null });
  } catch (err) {
    if (err.code === 11000) return { duplicate: true };
    throw err;
  }

  if (!HANDLED.includes(event.event) || !entity) {
    await opsLog.record('razorpay', 'webhook', { status: 'ok', stats: { ignored: event.event } });
    return { ignored: event.event };
  }

  const payment = mapPayment(entity);
  const existing = await OpsEvidence.findOne({ source: 'razorpay', refId: payment.id, taskId: null }).lean();
  // a late "authorized" or "failed" event must not overwrite a captured payment
  if (!(existing && existing.payload && existing.payload.status === 'captured' && payment.status !== 'captured')) {
    await OpsEvidence.updateOne(
      { source: 'razorpay', refId: payment.id, taskId: null },
      { $set: { payload: payment, day: payment.capturedAt ? payment.capturedAt.slice(0, 10) : null, fetchedAt: new Date() } },
      { upsert: true },
    );
  }
  const tasks = await OpsTask.find({ 'claim.paymentId': payment.id, status: 'done', 'verification.final': false }).select('_id').lean();
  if (tasks.length) await verifyMany(tasks.map((t) => t._id));
  await opsLog.record('razorpay', 'webhook', { status: 'ok', stats: { event: event.event, rechecked: tasks.length } });
  return { stored: payment.id, rechecked: tasks.length };
};

/** Jira events that can mean a person now has tickets: a ticket created or reassigned, a Jira user added or changed. */
const jiraWantsLink = (body) => {
  const event = body && body.webhookEvent;
  if (event === 'user_created' || event === 'user_updated') return true;
  const fields = (body && body.issue && body.issue.fields) || {};
  if (event === 'jira:issue_created') return !!fields.assignee;
  if (event === 'jira:issue_updated') return ((body.changelog && body.changelog.items) || []).some((i) => i.field === 'assignee');
  return false;
};

/**
 * Jira webhook: verify the secret (Jira sends X-Hub-Signature: sha256=<hex>), then link unlinked
 * people by email. The account ID always comes from Jira's user search, never from this body.
 */
const handleJira = async (rawBody, { signature }) => {
  const secret = process.env.JIRA_WEBHOOK_SECRET;
  if (!secret) throw new OpsError('Jira webhook secret is not configured.', 503);
  if (!isValidSignature(rawBody, String(signature || '').replace(/^sha256=/, ''), secret)) {
    await opsLog.record('jira', 'webhook', { status: 'error', error: 'Bad signature (rejected)' });
    throw new OpsError('Invalid signature.', 400);
  }
  let body;
  try {
    body = JSON.parse(rawBody.toString('utf8'));
  } catch (e) {
    throw new OpsError('Body is not JSON.', 400);
  }
  if (!jiraWantsLink(body)) return { ignored: (body && body.webhookEvent) || 'unknown' };
  const { linkUnlinkedByEmail } = require('./opsJiraLink.service');
  const out = await linkUnlinkedByEmail({ source: 'webhook' });
  return { linked: out.linked, checked: out.checked };
};

module.exports = { handleRazorpay, handleJira, isValidSignature };

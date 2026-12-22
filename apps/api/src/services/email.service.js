const nodemailer = require('nodemailer');
const { isStaging } = require('../config/staging');

/**
 * Sends email over SMTP. Works with Amazon SES (SMTP interface), Gmail / Google Workspace
 * (app password), Brevo, Zoho, Mailgun or any other SMTP provider: only env values change.
 *
 *   SMTP_HOST      e.g. email-smtp.ap-south-1.amazonaws.com | smtp.gmail.com | smtp-relay.brevo.com
 *   SMTP_PORT      587 (STARTTLS, default) or 465 (SSL)
 *   SMTP_SECURE    "true" for port 465, otherwise leave empty
 *   SMTP_USER      SMTP user name
 *   SMTP_PASS      SMTP password / app password
 *   MAIL_FROM      "Spheronix Attendance <no-reply@spheronixtechnology.in>"
 *
 * When SMTP_HOST is not set, local development prints the email in the terminal
 * instead of being sent, so the "forgot password" link can still be tested.
 * In automated tests every message is kept in `outbox` instead.
 */
const outbox = [];
let transporter = null;

const isConfigured = () => Boolean(process.env.SMTP_HOST);

const getTransporter = () => {
  if (transporter) return transporter;
  const port = Number(process.env.SMTP_PORT) || 587;
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: process.env.SMTP_SECURE === 'true' || port === 465,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    pool: true,
    maxConnections: 3,
  });
  return transporter;
};

const escapeHtml = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Simple branded layout shared by every email. `paragraphs` are plain text; `button` is optional. */
const renderLayout = ({ heading, paragraphs = [], button = null, footer = '' }) => {
  const company = escapeHtml(process.env.COMPANY_NAME || 'Spheronix Technology');
  const body = paragraphs.map((p) => `<p style="margin:0 0 14px;line-height:1.55">${escapeHtml(p)}</p>`).join('');
  const btn = button
    ? `<p style="margin:22px 0"><a href="${escapeHtml(button.url)}" style="background:#2563eb;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600;display:inline-block">${escapeHtml(button.label)}</a></p>
       <p style="margin:0 0 14px;font-size:12px;color:#64748b">If the button doesn't work, copy this link into your browser:<br>${escapeHtml(button.url)}</p>`
    : '';
  return `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:Segoe UI,Arial,sans-serif;color:#0f172a">
  <div style="max-width:560px;margin:24px auto;background:#fff;border-radius:12px;padding:28px;border:1px solid #e2e8f0">
    <h2 style="margin:0 0 18px;font-size:20px">${escapeHtml(heading)}</h2>${body}${btn}
    <p style="margin:24px 0 0;font-size:12px;color:#94a3b8">${escapeHtml(footer || `${company} · Attendance system. This is an automatic message.`)}</p>
  </div></body></html>`;
};

const toText = ({ heading, paragraphs = [], button = null }) =>
  [heading, '', ...paragraphs, button ? `\n${button.label}: ${button.url}` : ''].join('\n');

/**
 * @param {{ to: string, subject: string, heading?: string, paragraphs?: string[], button?: {label:string,url:string}, html?: string, text?: string, attachments?: any[] }} msg
 * @returns {Promise<{ sent: boolean, mode: 'smtp'|'log'|'test', messageId?: string }>}
 */
const sendEmail = async (msg) => {
  const html = msg.html || renderLayout({ heading: msg.heading || msg.subject, paragraphs: msg.paragraphs, button: msg.button });
  const text = msg.text || toText({ heading: msg.heading || msg.subject, paragraphs: msg.paragraphs, button: msg.button });
  const mail = {
    from: process.env.MAIL_FROM || 'Spheronix Attendance <no-reply@spheronixtechnology.in>',
    to: msg.to,
    subject: msg.subject,
    html,
    text,
    attachments: msg.attachments,
  };

  if (process.env.NODE_ENV === 'test') {
    outbox.push(mail);
    return { sent: true, mode: 'test' };
  }
  if (!isConfigured()) {
    // The text can hold a link that signs someone in or resets a password, so it is only shown on a
    // developer's own computer, never in the log of a server that people use.
    if (process.env.NODE_ENV === 'production' || isStaging()) console.error('[Email] An email was not sent because SMTP_HOST is not set.');
    else process.stdout.write(`[Email:not-configured] To: ${mail.to} | ${mail.subject}\n${text}\n`);
    return { sent: false, mode: 'log' };
  }
  const info = await getTransporter().sendMail(mail);
  return { sent: true, mode: 'smtp', messageId: info.messageId };
};

/** Checks the SMTP login without sending anything (used by the admin "test email" button). */
const verifyConnection = async () => {
  if (!isConfigured()) return { ok: false, message: 'SMTP_HOST is not set. Emails are only written to the server log.' };
  try {
    await getTransporter().verify();
    return { ok: true, message: 'SMTP connection works.' };
  } catch (err) {
    return { ok: false, message: `SMTP login failed: ${err.message}` };
  }
};

module.exports = { sendEmail, verifyConnection, isConfigured, renderLayout, outbox, _reset: () => { transporter = null; outbox.length = 0; } };

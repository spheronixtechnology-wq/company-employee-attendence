const { success, error } = require('../../utils/response');

/** GET /api/admin/email/status — is SMTP configured and can we log in? */
const getEmailStatus = async (req, res) => {
  const emailService = require('../../services/email.service');
  const check = await emailService.verifyConnection();
  return success(res, check.message, { configured: emailService.isConfigured(), ...check, from: process.env.MAIL_FROM || null });
};

/** POST /api/admin/email/test — send a test email to the signed-in admin. */
const sendTestEmail = async (req, res) => {
  try {
    const result = await require('../../services/email.service').sendEmail({
      to: req.user.email,
      subject: 'Test email from the attendance app',
      paragraphs: ['If you can read this, email sending works. Password reset links and invitations will arrive the same way.'],
    });
    return success(res, result.sent ? `Test email sent to ${req.user.email}` : 'Email is not set up (SMTP_HOST missing); the message was written to the server log.', result);
  } catch (err) {
    return error(res, `Sending failed: ${err.message}`, 502);
  }
};

module.exports = {
  getEmailStatus,
  sendTestEmail,
};

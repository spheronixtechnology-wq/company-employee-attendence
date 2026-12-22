const express = require('express');
const { handleRazorpay } = require('../services/ops/opsWebhook.service');

const router = express.Router();

// Mounted at /api/ops/webhooks BEFORE express.json(), so the signature is checked on the exact raw bytes.
router.post('/razorpay', express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
  try {
    const { verifyMany } = require('../services/ops/opsVerification.service');
    const out = await handleRazorpay(req.body, { signature: req.get('x-razorpay-signature'), eventId: req.get('x-razorpay-event-id') }, { verifyMany });
    return res.status(200).json({ success: true, ...out });
  } catch (err) {
    if (err.name === 'OpsError') return res.status(err.status).json({ success: false, message: err.message });
    console.error('[ops] razorpay webhook error:', err.message);
    return res.status(500).json({ success: false, message: 'Webhook failed; Razorpay will retry.' });
  }
});

router.post('/github', express.raw({ type: '*/*', limit: '5mb' }), async (req, res) => {
  try {
    const { verifyMany } = require('../services/ops/opsVerification.service');
    const { handleGithub } = require('../services/ops/opsPipeline.service');
    const out = await handleGithub(req.body, { signature: req.get('x-hub-signature-256'), event: req.get('x-github-event'), deliveryId: req.get('x-github-delivery') }, { verifyMany });
    return res.status(200).json({ success: true, ...out });
  } catch (err) {
    if (err.name === 'OpsError') return res.status(err.status).json({ success: false, message: err.message });
    console.error('[ops] github webhook error:', err.message);
    return res.status(500).json({ success: false, message: 'Webhook failed. Use Redeliver on GitHub.' });
  }
});

// Jira (Settings → System → WebHooks, with a Secret). An assignment or a new Jira user starts the
// email linking; the body itself is never used as the account ID.
router.post('/jira', express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
  try {
    const { handleJira } = require('../services/ops/opsWebhook.service');
    const out = await handleJira(req.body, { signature: req.get('x-hub-signature') });
    return res.status(200).json({ success: true, ...out });
  } catch (err) {
    if (err.name === 'OpsError') return res.status(err.status).json({ success: false, message: err.message });
    console.error('[ops] jira webhook error:', err.message);
    return res.status(500).json({ success: false, message: 'Webhook failed; Jira will retry.' });
  }
});

module.exports = router;

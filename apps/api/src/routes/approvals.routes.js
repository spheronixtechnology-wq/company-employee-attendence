const express = require('express');
const router = express.Router();
const authenticate = require('../middleware/authenticate');
const authorize = require('../middleware/authorize');
const { waitingFor } = require('../services/approvals.service');
const { success } = require('../utils/response');

/** Everything that waits for this admin's or manager's decision. */
router.get('/', authenticate, authorize('admin', 'manager'), async (req, res, next) => {
  try {
    return success(res, 'Waiting for a decision', await waitingFor(req.user));
  } catch (err) {
    return next(err);
  }
});

module.exports = router;

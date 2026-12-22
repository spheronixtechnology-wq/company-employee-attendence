const express = require('express');
const multer = require('multer');
const authenticate = require('../middleware/authenticate');
const authorize = require('../middleware/authorize');
const c = require('../controllers/ops.controller');
const { MAX_BYTES } = require('../services/ops/opsStorage');

const router = express.Router();
const anyone = [authenticate, authorize('employee', 'manager', 'admin')];
const leadOrAdmin = [authenticate, authorize('manager', 'admin')];
const proofUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES } }).single('file');
const upload = (req, res, next) =>
  proofUpload(req, res, (err) => (err ? res.status(400).json({ success: false, message: err.code === 'LIMIT_FILE_SIZE' ? 'Proof files can be up to 2 MB.' : 'Upload failed.' }) : next()));

// Mounted at /api/ops
// Own work (everyone who plans: employees and team leads)
router.get('/me/today', anyone, c.me.today);
router.put('/me/plan', anyone, c.me.submitPlan);
router.patch('/me/tasks/:id', anyone, c.me.updateTask);
router.post('/me/tasks/:id/proof', anyone, upload, c.me.uploadProof);
router.post('/me/eod', anyone, c.me.submitEod);
router.get('/me/history', anyone, c.me.history);
router.get('/me/score', anyone, c.me.score);
router.get('/me/jira-issues', anyone, c.me.jiraIssues);
router.get('/me/jira-board', anyone, c.me.jiraBoard);
router.get('/me/calls-today', anyone, c.me.callsToday);
router.get('/me/handover/people', anyone, c.me.handoverPeople);
router.post('/me/jira/:key/:action', anyone, c.me.handover);
router.get('/tasks/:id/proof', anyone, c.proofUrl);

// Team view (admin: everyone; team lead: own team only)
router.get('/team/today', leadOrAdmin, c.lead.today);
router.get('/team/inbox', leadOrAdmin, c.lead.inbox);
router.get('/team/jira', leadOrAdmin, c.lead.jiraWork);
router.get('/team/handovers', leadOrAdmin, c.lead.handovers);
router.get('/team/testing-queue', leadOrAdmin, c.lead.testingQueue);
router.post('/team/jira/:key/assign-tester', leadOrAdmin, c.lead.assignTester);
router.get('/team/people/:userId/days', leadOrAdmin, c.lead.personDay);
router.post('/team/tasks/:id/review', leadOrAdmin, c.lead.review);
router.post('/team/tasks/:id/lead-approval', leadOrAdmin, c.lead.leadApproval);
router.post('/team/tasks/:id/comment', leadOrAdmin, c.lead.comment);
router.post('/team/tasks/:id/blocker', leadOrAdmin, c.lead.blocker);
router.post('/team/tasks/:id/recheck', leadOrAdmin, c.lead.recheck);
router.post('/team/remind', leadOrAdmin, c.lead.remind);
router.get('/team/scorecard', leadOrAdmin, c.lead.scorecard);
router.get('/team/weekly-checks', leadOrAdmin, c.lead.weeklyChecks);
router.put('/team/weekly-checks', leadOrAdmin, c.lead.setWeeklyChecks);
router.get('/team/report.pdf', leadOrAdmin, c.lead.monthlyPdf);

// Manual testing (the service also checks the module switch and the team)
const t = require('../controllers/opsTesting.controller');
router.get('/testing/projects', anyone, t.projects);
router.get('/testing/cases', anyone, t.cases);
router.post('/testing/cases', anyone, t.createCase);
router.post('/testing/cases/starter', anyone, t.starterCases);
router.patch('/testing/cases/:id', anyone, t.updateCase);
router.get('/testing/runs', anyone, t.runs);
router.post('/testing/runs', anyone, t.startRun);
router.get('/testing/runs/:id', anyone, t.run);
router.post('/testing/runs/:id/results/:resultId', anyone, t.saveResult);
router.post('/testing/runs/:id/finish', anyone, t.finishRun);

module.exports = router;

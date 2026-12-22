require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');

const validateEnv = require('./config/env');
const errorHandler = require('./middleware/errorHandler');
const { rejectOperators } = require('./middleware/rejectOperators');

// Routes
const authRoutes = require('./routes/auth.routes');
const employeeRoutes = require('./routes/employee.routes');
const managerRoutes = require('./routes/manager.routes');
const adminRoutes = require('./routes/admin.routes');
const integrationRoutes = require('./routes/integration.routes');

// Validate required env vars before anything else
validateEnv();

const app = express();
app.use(require('./utils/logger').requestLog);

// ── Security Headers ────────────────────────────────────────────────────────────
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' }, // the portals run on other addresses than the API
}));

// ── CORS ────────────────────────────────────────────────────────────────────────
const { corsOptions } = require('./config/cors');
app.use(cors(corsOptions));

// ── Rate Limiting ───────────────────────────────────────────────────────────────
// All limits live in middleware/authLimiters.js. The ones for login, MFA and password reset
// are attached to those routes in routes/auth.routes.js (all environments).
const { globalLimiter, pingLimiter } = require('./middleware/authLimiters');

// Trust exactly one proxy hop (Nginx on EC2, or Render's router on staging) so req.ip is the
// address that proxy saw, not a value the phone made up. Must be set before the limiters run.
app.set('trust proxy', 1);

app.use(cookieParser(process.env.COOKIE_SECRET)); // before the limiter, which counts per signed-in person
app.use(globalLimiter, pingLimiter);

// ── Body Parsing ────────────────────────────────────────────────────────────────
app.use('/api/ops/webhooks', require('./routes/opsWebhooks.routes')); // raw body for signature checks; must come before express.json
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(rejectOperators);

// Uploaded files are never served from a public folder. They are kept in Supabase and opened with
// signed links that expire, after the API has checked who is asking.

// ── Health Check ─────────────────────────────────────────────────────────────────
app.get('/health', (req, res) => {
  res.json({
    success: true,
    message: 'Attendance API is running',
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV,
    commit: process.env.RENDER_GIT_COMMIT || null, // set by Render; lets a deploy check that the new version is live
  });
});

// /health says the program runs. This says it can really work: it asks the database. For uptime
// monitors and for the check after a deploy. The answer is kept for five seconds.
let ready = { at: 0, ok: false };
app.get('/health/ready', async (req, res) => {
  if (Date.now() - ready.at > 5000) {
    const db = mongoose.connection;
    const ok = db.readyState === 1 && (await Promise.race([db.db.admin().ping().then(() => true, () => false), new Promise((r) => setTimeout(r, 3000, false))]));
    ready = { at: Date.now(), ok };
  }
  res.status(ready.ok ? 200 : 503).json({ success: ready.ok, message: ready.ok ? 'Ready' : 'The database does not answer' });
});

// ── API Routes ───────────────────────────────────────────────────────────────────
app.use('/api/auth', authRoutes);
app.use('/api/employee', employeeRoutes);
app.use('/api/manager', managerRoutes);
app.use('/api/admin/ops', require('./routes/opsAdmin.routes')); // Ops Portal (mounted before /api/admin)
app.use('/api/ops', require('./routes/ops.routes')); // Ops Portal: plans, EOD, team views
app.use('/api/calendar', require('./routes/calendar.routes')); // holidays, office hours, shifts
app.use('/api/reports', require('./routes/report.routes')); // payroll export, audit history
app.use('/api/privacy', require('./routes/privacy.routes')); // privacy notice, own data, requests
app.use('/api/approvals', require('./routes/approvals.routes')); // everything waiting for a decision
app.use('/api/remote-work', require('./routes/remoteWork.routes')); // work from home and on duty
app.use('/api/announcements', require('./routes/announcements.routes')); // messages from the company
app.use('/api/onboarding', require('./routes/onboarding.routes')); // the first weeks of a new person
app.use('/api/leave-rules', require('./routes/leaveRules.routes')); // carry-forward, accrual, comp-off
app.use('/api/admin', adminRoutes);
app.use('/api/integrations/v1', integrationRoutes);

// ── 404 Handler ──────────────────────────────────────────────────────────────────
app.use('*', (req, res) => {
  res.status(404).json({
    success: false,
    message: `Route ${req.method} ${req.originalUrl} not found.`,
  });
});

// ── Central Error Handler (must be LAST) ─────────────────────────────────────────
app.use(errorHandler);

module.exports = app;

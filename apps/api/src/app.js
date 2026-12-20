require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const path = require('path');

const validateEnv = require('./config/env');
const errorHandler = require('./middleware/errorHandler');

// Routes
const authRoutes = require('./routes/auth.routes');
const employeeRoutes = require('./routes/employee.routes');
const managerRoutes = require('./routes/manager.routes');
const adminRoutes = require('./routes/admin.routes');
const integrationRoutes = require('./routes/integration.routes');

// Validate required env vars before anything else
validateEnv();

const app = express();

// ── Security Headers ────────────────────────────────────────────────────────────
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' }, // Allow upload file serving
}));

// ── CORS ────────────────────────────────────────────────────────────────────────
const { corsOptions } = require('./config/cors');
app.use(cors(corsOptions));

// ── Rate Limiting ───────────────────────────────────────────────────────────────
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many requests. Please try again later.' },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20, // Stricter for auth endpoints
  message: { success: false, message: 'Too many login attempts. Please try again in 15 minutes.' },
});

// Only apply rate limits in production to prevent lockouts during development
if (process.env.NODE_ENV === 'production') {
  app.use(globalLimiter);
}

// ── Body Parsing ────────────────────────────────────────────────────────────────
app.use('/api/ops/webhooks', require('./routes/opsWebhooks.routes')); // raw body for signature checks; must come before express.json
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(cookieParser(process.env.COOKIE_SECRET));

// ── Trust proxy (for correct IP behind Nginx) ───────────────────────────────────
app.set('trust proxy', 1);

// ── Static File Serving — Uploaded Files ────────────────────────────────────────
const uploadDir = process.env.UPLOAD_DIR || 'uploads';
app.use('/uploads', express.static(path.join(__dirname, '..', uploadDir)));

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

// ── API Routes ───────────────────────────────────────────────────────────────────
if (process.env.NODE_ENV === 'production') {
  app.use('/api/auth/login', authLimiter);
}
app.use('/api/auth', authRoutes);
app.use('/api/employee', employeeRoutes);
app.use('/api/manager', managerRoutes);
app.use('/api/admin/ops', require('./routes/opsAdmin.routes')); // Ops Portal (mounted before /api/admin)
app.use('/api/ops', require('./routes/ops.routes')); // Ops Portal: plans, EOD, team views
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

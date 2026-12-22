require('dotenv').config();
require('./src/utils/logger').install(); // before anything can write to the log
const http = require('http');
const os = require('os');
const app = require('./src/app');
const connectDB = require('./src/config/db');
const { initCronJobs } = require('./src/jobs/allJobs');
const { initSocket } = require('./src/socket');
const { migrateAttendanceTimestamps } = require('./src/migrations/migrate_attendance_timestamps');

// Report crashes to the alert channel (ALERT_SLACK_WEBHOOK_URL), then let PM2 restart the API
require('./src/services/alert.service').installProcessHooks();

const PORT = process.env.PORT || 5000;
const server = http.createServer(app);

// Attach Socket.io
initSocket(server);

connectDB().then(() => {
  server.listen(PORT, () => {
    console.log(`╔══════════════════════════════════════════════════════════╗`);
    console.log(`║   Attendance & Performance Tracking System — API         ║`);
    console.log(`║   Mode: ${process.env.NODE_ENV?.padEnd(42) || 'development'.padEnd(42)} ║`);
    console.log(`║   Port: ${String(PORT).padEnd(42)} ║`);
    console.log(`║   WebSocket: Active (Socket.io)                          ║`);
    console.log(`╚══════════════════════════════════════════════════════════╝`);
    
    // Print local and network access links
    console.log(`\n  Local:   http://localhost:${PORT}`);
    
    const networkInterfaces = os.networkInterfaces();
    let networkAddress = null;
    
    for (const interfaceName in networkInterfaces) {
      const interfaces = networkInterfaces[interfaceName];
      for (const iface of interfaces) {
        if (iface.family === 'IPv4' && !iface.internal) {
          networkAddress = iface.address;
          break;
        }
      }
      if (networkAddress) break;
    }
    
    if (networkAddress) {
      console.log(`  Network: http://${networkAddress}:${PORT}\n`);
    } else {
      console.log();
    }
  });
  
  // Load holidays and working days from the database first, so the catch-up jobs that run
  // at start-up never mark anyone absent on a holiday saved on the Holidays & hours screen.
  require('./src/services/workCalendar.service')
    .start()
    .finally(() => initCronJobs());
  migrateAttendanceTimestamps().then(({ backfilledCount }) => { if (backfilledCount > 0) console.log(`[Migration] Backfilled timestamps for ${backfilledCount} legacy attendance records.`); }).catch(err => console.error('[Migration] Failed to run attendance timestamp migration:', err));
}).catch((err) => {
  console.error('❌ Failed to start server:', err);
  process.exit(1);
});
// Server entry point - Spheronix Technology 
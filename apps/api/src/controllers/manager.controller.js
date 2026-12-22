/**
 * Everything an API route for managers can call. The code is in manager/, one file per subject.
 */
module.exports = {
  ...require('./manager/dashboard'),
  ...require('./manager/attendance'),
  ...require('./manager/members'),
  ...require('./manager/leave'),
  ...require('./manager/dailyLogs'),
  ...require('./manager/requests'),
};

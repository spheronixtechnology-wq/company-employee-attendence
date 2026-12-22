/**
 * Everything an API route for employees can call. The code is in employee/, one file per subject.
 */
module.exports = {
  ...require('./employee/dashboard'),
  ...require('./employee/attendance'),
  ...require('./employee/presence'),
  ...require('./employee/breaks'),
  ...require('./employee/devices'),
  ...require('./employee/dailyLogs'),
  ...require('./employee/leave'),
  ...require('./employee/manualAttendance'),
  ...require('./employee/profile'),
};

/**
 * Everything an API route for admins can call. The code is in admin/, one file per subject.
 */
module.exports = {
  ...require('./admin/dashboard'),
  ...require('./admin/people'),
  ...require('./admin/teams'),
  ...require('./admin/offices'),
  ...require('./admin/checkInSettings'),
  ...require('./admin/requests'),
  ...require('./admin/permissions'),
  ...require('./admin/email'),
};

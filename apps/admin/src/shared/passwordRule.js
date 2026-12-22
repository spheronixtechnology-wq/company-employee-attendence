// Generated from apps/shared-ui by scripts/sync-shared-ui.js. Edit the file in apps/shared-ui, then run: npm run sync:shared-ui
/** Says what is wrong with a new password, or null. Same rule as the server (services/password.service.js). */
export const passwordProblem = (password) => {
  if (!password || password.length < 8) return 'Use at least 8 characters.';
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return 'Use at least one letter and one number.';
  return null;
};

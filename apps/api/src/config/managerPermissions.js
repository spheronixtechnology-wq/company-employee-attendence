/**
 * Every manager permission, in one place. The database model, the API checks and the
 * admin "Manager Permissions" screen are all built from this list, so a switch on the
 * screen can never exist without a matching check (tests/unit/managerPermissions.test.js).
 *
 * default: what a manager has until an admin changes it. This is also what the screen shows,
 * so what an admin sees is always what the API enforces. Anything that rewrites attendance,
 * crosses teams or affects the whole company is off by default.
 */
const MANAGER_PERMISSIONS = [
  { key: 'canApproveLeaves', default: true, group: 'Approvals', label: 'Approve leave', description: 'Approve or reject leave requests from their team.' },
  { key: 'canApproveOvertime', default: true, group: 'Approvals', label: 'Approve overtime', description: 'Approve overtime requests and the hours worked.' },
  { key: 'canApproveManualAttendance', default: true, group: 'Approvals', label: 'Approve manual attendance', description: 'Approve requests to be marked present by hand.' },
  { key: 'canReviewReactivations', default: true, group: 'Approvals', label: 'Reopen closed sessions', description: 'Reopen a day that was checked out automatically.' },
  { key: 'canManageDeviceRequests', default: true, group: 'Approvals', label: 'Approve devices', description: 'Approve a new or replacement phone for attendance.' },
  { key: 'canManageLocationRequests', default: true, group: 'Approvals', label: 'Approve locations', description: 'Approve working from another office location.' },
  { key: 'canManageTeamMembers', default: true, group: 'Team', label: 'Add and archive people', description: 'Create or archive employees in their team.' },
  { key: 'canManageLeaveQuotas', default: true, group: 'Team', label: 'Set leave quotas', description: 'Change how many leave days their team gets.' },
  { key: 'canViewTeamReports', default: true, group: 'Team', label: 'Export team reports', description: 'View and download the monthly attendance report.' },
  { key: 'canEditAttendance', default: false, group: 'Sensitive', label: 'Edit attendance times', description: 'Change check-in, check-out and hours for a day. Affects pay.' },
  { key: 'canViewAllDepartments', default: false, group: 'Sensitive', label: 'See all departments', description: 'See and act on every team, not only their own.' },
  { key: 'canManageCalendar', default: false, group: 'Company-wide', label: 'Edit holidays and hours', description: 'Change holidays, office hours and shifts for everyone.' },
  { key: 'canManageCompanySettings', default: false, group: 'Company-wide', label: 'Edit check-in settings', description: 'Change the check-in method, office locations and Wi-Fi for everyone.' },
];

const PERMISSION_KEYS = MANAGER_PERMISSIONS.map((p) => p.key);
const PERMISSION_DEFAULTS = Object.freeze(Object.fromEntries(MANAGER_PERMISSIONS.map((p) => [p.key, p.default])));

module.exports = { MANAGER_PERMISSIONS, PERMISSION_KEYS, PERMISSION_DEFAULTS };

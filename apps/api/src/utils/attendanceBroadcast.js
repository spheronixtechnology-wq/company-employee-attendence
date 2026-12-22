/**
 * Live updates go to a whole team and to all managers. They only need times and status,
 * so exact GPS positions, IP addresses and device details are left out.
 */
const PRIVATE_FIELDS = [
  'checkInLocation', 'checkOutLocation', 'checkInIp', 'checkOutIp',
  'attendanceMethodAttempts', 'distanceFromOffice', 'locationAccuracy', 'locationTimestamp', 'outOfBoundsReason',
];

const forBroadcast = (attendance) => {
  if (!attendance) return attendance;
  const plain = typeof attendance.toObject === 'function' ? attendance.toObject() : { ...attendance };
  for (const field of PRIVATE_FIELDS) delete plain[field];
  return plain;
};

module.exports = { forBroadcast };

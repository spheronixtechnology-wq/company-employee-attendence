const { isWithinGeofence } = require('./haversine');

/**
 * The office a position belongs to. A company can have several offices, and check-in accepts any of
 * them, so everything that asks "is this person at the office?" has to look at all of them.
 *
 * @returns {{ office: object|null, geo: object|null }} the office whose edge is nearest (or that the
 *   position is inside of), with the distance check for it. geo.error is set for a useless position.
 */
const nearestOffice = (offices, lat, lng, accuracy = 0) => {
  let best = { office: null, geo: null };
  for (const office of offices) {
    if (office.latitude == null || office.longitude == null) continue;
    const geo = isWithinGeofence(lat, lng, office.latitude, office.longitude, office.radiusMeters ?? 100, accuracy ?? 0);
    const beyondEdge = (g) => g.effectiveDistanceMeters - g.radiusMeters;
    if (!best.geo || best.geo.error || (!geo.error && beyondEdge(geo) < beyondEdge(best.geo))) best = { office, geo };
  }
  return best;
};

/** The office to show and watch for someone: where they checked in, or the first one before that. */
const officeOfAttendance = (offices, attendance) => {
  const place = attendance?.checkInLocation;
  if (place?.lat == null || place?.lng == null) return offices[0] || null;
  return nearestOffice(offices, place.lat, place.lng).office || offices[0] || null;
};

module.exports = { nearestOffice, officeOfAttendance };

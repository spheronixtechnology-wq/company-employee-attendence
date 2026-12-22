const { z } = require('zod');
const { day, id, text, number, timestamp } = require('./validate');

/**
 * What the web portal and the phone app may send. Older phones send the same fields, so these
 * only refuse what no version of the app sends: objects or lists where one value belongs, dates
 * that don't exist, text that is far too long.
 */

// Position fields. A missing position is allowed here: check-in and check-out explain that
// location access is needed, and a ping without one is reported as "location unavailable".
const position = {
  lat: number('Latitude'),
  lng: number('Longitude'),
  accuracy: number('Accuracy'),
};

const checkIn = z.object(position).passthrough();
const checkOut = z.object({ ...position, timestamp: number('Time') }).passthrough();
const ping = z.object(position);

/** "This person has left the office": a position from the phone, or the website's warning whose countdown is over. */
const departure = z.object({ ...position, sessionId: z.string().max(100).nullish(), timestamp: timestamp('Time').nullish().transform((t) => t ?? undefined) });

const leave = z
  .object({
    leaveTypeId: id('Leave type'),
    startDate: day('Start date'),
    endDate: day('End date'),
    reason: text('Reason', 500),
  })
  .refine((l) => l.endDate >= l.startDate, { message: 'The leave cannot end before it starts.', path: [] });

const manualAttendance = z.object({
  requestDate: day('Date'),
  reason: text('Reason', 1000).refine((r) => r.length >= 3, 'Reason must be at least 3 characters.'),
});

const overtimeRequest = z
  .object({
    date: day('Date'),
    requestedStartTime: timestamp('Start time'),
    requestedEndTime: timestamp('End time'),
    reason: text('Reason', 1000),
  })
  .refine((o) => new Date(o.requestedEndTime) > new Date(o.requestedStartTime), { message: 'Requested end time must be after start time.', path: [] });

module.exports = { checkIn, checkOut, ping, departure, leave, manualAttendance, overtimeRequest };

const express = require('express');
const router = express.Router();
const c = require('../controllers/calendar.controller');
const authenticate = require('../middleware/authenticate');
const authorize = require('../middleware/authorize');

/**
 * Holidays, office hours and shifts. Everyone signed in can read; changes are checked in the
 * controller (admins, or managers with the "Holidays & hours" permission).
 */
const staff = [authenticate, authorize('admin', 'manager')];

router.get('/me', authenticate, c.myCalendar);
router.get('/team', staff, c.teamCalendar); // who is away
router.get('/holidays', authenticate, c.listHolidays);
router.post('/holidays', staff, c.addHoliday);
router.post('/holidays/import', staff, c.importHolidays);
router.patch('/holidays/:id', staff, c.updateHoliday);
router.delete('/holidays/:id', staff, c.deleteHoliday);
router.get('/catalog/:year', staff, c.getCatalog);

router.get('/hours', staff, c.getHours);
router.put('/hours', staff, c.updateHours);

router.post('/shifts', staff, c.createShift);
router.patch('/shifts/:id', staff, c.updateShift);
router.delete('/shifts/:id', staff, c.deleteShift);
router.put('/teams/:teamId/shift', staff, c.setTeamShift);
router.put('/users/:userId/shift', staff, c.setUserShift);

module.exports = router;

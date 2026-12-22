/** Announcements: who sees them, reading, confirming, and what the admin can see. */
const app = require('../../src/app');
const Notification = require('../../src/models/Notification');
const { Announcement, AnnouncementRead } = require('../../src/models/Announcement');
const { startReplSet, stopReplSet, clearDatabase } = require('../helpers/dbMemoryReplSet');
const { createCompany, as } = require('../helpers/people');
const { at, realTime } = require('../helpers/clock');

let c;
beforeAll(startReplSet);
afterAll(stopReplSet);
beforeEach(async () => {
  await clearDatabase();
  at('2026-12-22T10:00:00+05:30');
  c = await createCompany();
});
afterEach(realTime);

const admin = () => as(app, c.admin);
const publish = (extra = {}) => admin().post('/api/announcements').send({ title: 'New leave rules', body: 'Please read the new rules.', ...extra });
const seenBy = async (user) => (await as(app, user).get('/api/announcements')).body.data;
const idOf = (res) => res.body.data.announcement._id;

test('only admins publish, and everyone gets it with a notification', async () => {
  expect((await as(app, c.managerA).post('/api/announcements').send({ title: 'x', body: 'y' })).status).toBe(403);
  const res = await publish();
  expect(res.body.message).toBe('Published for 4 people.');
  expect((await seenBy(c.employeeB)).items).toMatchObject([{ title: 'New leave rules', open: true }]);
  expect(await Notification.countDocuments({ type: 'announcement' })).toBe(4);
});

test('one for a team reaches that team and its manager, and nobody else can open or confirm it', async () => {
  const id = idOf(await publish({ teams: [String(c.teamA._id)], mustConfirm: true }));
  expect((await seenBy(c.employeeA)).open).toBe(1);
  expect((await seenBy(c.managerA)).open).toBe(1);
  expect((await seenBy(c.employeeB)).items).toEqual([]);
  expect((await as(app, c.employeeB).post(`/api/announcements/${id}/confirm`)).status).toBe(404);
  expect((await publish({ teams: [String(c.employeeA._id)] })).status).toBe(400); // not a team
});

test('reading is not confirming, and the first time stays', async () => {
  const id = idOf(await publish({ mustConfirm: true }));
  const me = as(app, c.employeeA);
  await me.post(`/api/announcements/${id}/read`);
  expect((await seenBy(c.employeeA)).items[0]).toMatchObject({ open: true, confirmedAt: null });
  await me.post(`/api/announcements/${id}/confirm`);
  const first = (await AnnouncementRead.findOne({ userId: c.employeeA._id })).confirmedAt;
  at('2026-12-23T10:00:00+05:30');
  await me.post(`/api/announcements/${id}/confirm`);
  expect((await AnnouncementRead.findOne({ userId: c.employeeA._id })).confirmedAt).toEqual(first);
  expect((await seenBy(c.employeeA)).open).toBe(0);

  const people = (await admin().get(`/api/announcements/${id}/people`)).body.data.people;
  expect(people).toHaveLength(4);
  expect(people.filter((p) => p.confirmedAt).map((p) => p.name)).toEqual(['Employee A']);
  expect((await admin().get('/api/announcements/all')).body.data.items[0]).toMatchObject({ people: 4, read: 1, confirmed: 1, state: 'showing' });
  expect((await as(app, c.managerA).get(`/api/announcements/${id}/people`)).status).toBe(403);
});

test('it shows from its first day to its last day, and not after it is archived', async () => {
  const id = idOf(await publish({ from: '2026-12-24', to: '2026-12-25' }));
  expect(await Notification.countDocuments()).toBe(0);
  expect((await seenBy(c.employeeA)).items).toEqual([]);
  at('2026-12-25T23:00:00+05:30');
  expect((await seenBy(c.employeeA)).items).toHaveLength(1);
  at('2026-12-26T00:10:00+05:30');
  expect((await seenBy(c.employeeA)).items).toEqual([]);
  const other = idOf(await publish());
  await admin().post(`/api/announcements/${other}/archive`);
  expect((await seenBy(c.employeeA)).items).toEqual([]);
  expect(await Announcement.countDocuments()).toBe(2); // kept, with its confirmations
  expect((await publish({ from: '2026-12-28', to: '2026-12-27' })).status).toBe(400);
  expect(id).toBeTruthy();
});

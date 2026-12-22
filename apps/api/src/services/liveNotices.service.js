const User = require('../models/User');
const { emitToUser, emitToAdmins } = require('../socket');
const { createNotification } = require('./notification.service');
const { getManagerIdsOfTeam } = require('./teamAccess.service');

/**
 * Who is told about a person: the managers who may act on them and admins. Never colleagues and
 * never other managers. Everything live or in the bell about one person goes through here.
 *
 * Send only what a screen needs to show that something changed. Screens load the details
 * themselves, and the API checks again who is asking. Reasons, emails, locations and addresses
 * do not belong in a live notice.
 */
const teamIdOf = (person) => person?.teamId?._id || person?.teamId || null;

/** Someone without a team, or whose team has no manager, is looked after by the admins. */
const managersOf = async (person) => {
  try {
    return await getManagerIdsOfTeam(teamIdOf(person));
  } catch (err) {
    console.error('[LiveNotices] Could not find the managers of a team:', err.message);
    return [];
  }
};

const send = (userIds, event, data) => {
  for (const id of new Set(userIds.map(String))) emitToUser(id, event, data);
  emitToAdmins(event, data);
};

/** Live notice about this person for their managers and admins. */
const tellManagersOf = async (person, event, data) => send(await managersOf(person), event, data);

/** The same, and for the person too, so their other screens follow. */
const tellAbout = async (person, event, data) => send([...(await managersOf(person)), person._id], event, data);

/**
 * Bell notification and phone push for the managers of this person and the admins.
 * With adminsToo: false, admins only hear about it when there is no manager to act.
 */
const notifyManagersOf = async (person, notification, { adminsToo = true } = {}) => {
  const ids = await managersOf(person);
  if (adminsToo || !ids.length) {
    const admins = await User.find({ role: 'admin', isActive: true, deletedAt: null }).select('_id').lean();
    ids.push(...admins.map((a) => a._id));
  }
  await Promise.all([...new Set(ids.map(String))].map((userId) => createNotification({ userId, ...notification })));
};

module.exports = { tellManagersOf, tellAbout, notifyManagersOf };

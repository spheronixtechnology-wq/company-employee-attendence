const Notification = require('../models/Notification');
const { emitToUser } = require('../socket');
const { sendToUsers } = require('./push.service');

// Also send a phone push, so reminders arrive while the app is closed. Fire-and-forget.
const push = (userIds, title, message, data) => {
  sendToUsers(userIds, { title: title || 'Spheronix', body: message || '', data }).catch(() => {});
};

/** Shortens a text that includes something a person typed, so a long reason can't lose the whole notification. */
const fit = (text, max) => (typeof text === 'string' && text.length > max ? `${text.slice(0, max - 1)}…` : text);

/**
 * Creates a notification for a user.
 * Silent — errors are caught and logged without throwing.
 */
const createNotification = async ({ userId, type = 'general', title, message, relatedId = null }) => {
  try {
    const notif = await Notification.create({ userId, type, title: fit(title, 100), message: fit(message, 500), relatedId });
    emitToUser(userId, 'notification:new', { notification: notif });
    push([userId], title, message, { type, notificationId: String(notif._id) });
  } catch (err) {
    console.error('[NotificationService] Failed to create notification:', err.message);
  }
};

/**
 * Creates notifications for multiple users at once.
 */
const createBulkNotifications = async (notifications) => {
  try {
    const created = await Notification.insertMany(notifications, { ordered: false });
    for (const notif of created) {
      emitToUser(notif.userId, 'notification:new', { notification: notif });
      push([notif.userId], notif.title, notif.message, { type: notif.type, notificationId: String(notif._id) });
    }
  } catch (err) {
    console.error('[NotificationService] Failed to create bulk notifications:', err.message);
  }
};

module.exports = { createNotification, createBulkNotifications };

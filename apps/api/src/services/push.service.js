const User = require('../models/User');

/**
 * Phone push notifications through Expo's push service (the phone app is built with Expo).
 * Free, no keys needed for Expo Go / EAS builds; set EXPO_ACCESS_TOKEN if you turn on
 * "enhanced push security" in your Expo account. PUSH_ENABLED=false switches it off.
 * Docs: https://docs.expo.dev/push-notifications/sending-notifications/
 */
const EXPO_URL = 'https://exp.host/--/api/v2/push/send';
const TOKEN_RE = /^(ExponentPushToken|ExpoPushToken)\[[^\]]+\]$/;

const enabled = () => process.env.NODE_ENV !== 'test' && process.env.PUSH_ENABLED !== 'false';
const isExpoToken = (t) => typeof t === 'string' && TOKEN_RE.test(t);

/** Saves the phone's push token for the signed-in person (max 3 phones kept). */
const registerToken = async (userId, token) => {
  if (!isExpoToken(token)) return false;
  // A phone belongs to one person at a time: remove it from anyone else first.
  await User.updateMany({ _id: { $ne: userId }, expoPushTokens: token }, { $pull: { expoPushTokens: token } });
  const user = await User.findById(userId).select('+expoPushTokens');
  if (!user) return false;
  const tokens = [token, ...(user.expoPushTokens || []).filter((t) => t !== token)].slice(0, 3);
  user.expoPushTokens = tokens;
  await user.save();
  return true;
};

const removeToken = async (userId, token) => {
  await User.updateOne({ _id: userId }, { $pull: { expoPushTokens: token } });
};

const chunk = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

/**
 * Sends one notification to each of the given people. Never throws.
 * @param {Array<string|import('mongoose').Types.ObjectId>} userIds
 * @param {{ title: string, body: string, data?: object }} message
 */
const sendToUsers = async (userIds, { title, body, data = {} }) => {
  if (!enabled() || !userIds?.length) return { sent: 0 };
  try {
    const users = await User.find({ _id: { $in: userIds }, isActive: true }).select('+expoPushTokens').lean();
    const messages = [];
    for (const u of users) {
      for (const to of u.expoPushTokens || []) {
        messages.push({ to, title, body: String(body || '').slice(0, 300), data, sound: 'default', priority: 'high', channelId: 'default' });
      }
    }
    if (!messages.length) return { sent: 0 };

    const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
    if (process.env.EXPO_ACCESS_TOKEN) headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;

    let sent = 0;
    for (const batch of chunk(messages, 100)) {
      const res = await fetch(EXPO_URL, { method: 'POST', headers, body: JSON.stringify(batch) });
      const json = await res.json().catch(() => ({}));
      const tickets = Array.isArray(json.data) ? json.data : [];
      tickets.forEach((t, i) => {
        if (t.status === 'ok') sent += 1;
        // The app was removed or the token changed: forget it.
        if (t.status === 'error' && t.details?.error === 'DeviceNotRegistered') {
          User.updateMany({}, { $pull: { expoPushTokens: batch[i].to } }).catch(() => {});
        }
      });
    }
    return { sent };
  } catch (err) {
    console.error('[Push] Failed to send:', err.message);
    return { sent: 0, error: err.message };
  }
};

module.exports = { registerToken, removeToken, sendToUsers, isExpoToken };

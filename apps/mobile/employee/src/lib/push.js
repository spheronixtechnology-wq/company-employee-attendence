import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import api from './api';

/**
 * Phone push notifications (reminders, approvals) that arrive even when the app is closed.
 * The server sends them through Expo's push service; see apps/api/src/services/push.service.js.
 */
let currentToken = null;

// Show notifications as a banner with sound while the app is open, too.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

/** Asks permission (once), gets this phone's Expo push token and gives it to the server. Never throws. */
export const registerForPush = async () => {
  try {
    if (!Device.isDevice) return null; // emulators can't receive push
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', {
        name: 'Reminders and approvals',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 250, 250, 250],
      });
    }
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') {
      ({ status } = await Notifications.requestPermissionsAsync());
    }
    if (status !== 'granted') return null;

    const projectId = Constants?.expoConfig?.extra?.eas?.projectId ?? Constants?.easConfig?.projectId;
    const { data: token } = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    currentToken = token;
    await api.post('/auth/push-token', { token });
    return token;
  } catch (err) {
    console.log('[Push] Could not register for push notifications:', err?.message);
    return null;
  }
};

/** Called on logout so the next person on this phone doesn't get the previous person's alerts. */
export const unregisterPush = async () => {
  if (!currentToken) return;
  try {
    await api.delete('/auth/push-token', { data: { token: currentToken } });
  } catch {
    // signed out anyway
  }
  currentToken = null;
};

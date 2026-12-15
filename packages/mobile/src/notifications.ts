/** Opt-in local Android alerts for a live paired session.
 *
 * This deliberately does not register APNs/FCM tokens or contact a push service. It only turns a
 * received, encrypted agent-reply event into a local notification while the app's session is live.
 */
import {Platform} from 'react-native';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';

const KEY = 'muster.localAlerts.android.v1';
const CHANNEL = 'agent-replies';

export async function localAlertsEnabled(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  return (await SecureStore.getItemAsync(KEY)) === '1';
}

export async function enableLocalAlerts(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  await Notifications.setNotificationChannelAsync(CHANNEL, {
    name: 'Agent replies', importance: Notifications.AndroidImportance.DEFAULT,
    vibrationPattern: [0, 160, 80, 160], sound: 'default',
  });
  const permission = await Notifications.requestPermissionsAsync();
  if (permission.status !== Notifications.PermissionStatus.GRANTED) return false;
  await SecureStore.setItemAsync(KEY, '1');
  return true;
}

export async function disableLocalAlerts(): Promise<void> {
  await SecureStore.deleteItemAsync(KEY);
}

export async function notifyAgentReply(): Promise<void> {
  if (!(await localAlertsEnabled())) return;
  await Notifications.scheduleNotificationAsync({
    content: {title: 'Muster', body: 'An assistant replied.', data: {kind: 'agent-reply'}},
    trigger: {channelId: CHANNEL},
  });
}

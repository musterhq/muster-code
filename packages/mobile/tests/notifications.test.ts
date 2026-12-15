jest.mock('expo-notifications', () => ({
  PermissionStatus: {GRANTED: 'granted'},
  AndroidImportance: {DEFAULT: 3},
  requestPermissionsAsync: jest.fn(async () => ({status: 'granted'})),
  setNotificationChannelAsync: jest.fn(async () => undefined),
  scheduleNotificationAsync: jest.fn(async () => 'notification-1'),
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import {Platform} from 'react-native';
import {disableLocalAlerts, enableLocalAlerts, localAlertsEnabled, notifyAgentReply} from '../src/notifications';

const android = () => Object.defineProperty(Platform, 'OS', {configurable: true, value: 'android'});

// Spec: MUS-SPEC-23-1021A (docs/spec/clauses/23-mobile.md#mus-spec-23-1021a)
test('local Android alerts are opt-in and only schedule a generic live-session reply notice', async () => {
  android();
  expect(await localAlertsEnabled()).toBe(false);
  expect(await enableLocalAlerts()).toBe(true);
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith('muster.localAlerts.android.v1', '1');
  (SecureStore.getItemAsync as jest.Mock).mockResolvedValue('1');
  await notifyAgentReply();
  expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledWith(expect.objectContaining({content: expect.objectContaining({title: 'Muster', body: 'An assistant replied.', data: {kind: 'agent-reply'}}), trigger: {channelId: 'agent-replies'}}));
  await disableLocalAlerts();
  expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('muster.localAlerts.android.v1');
});

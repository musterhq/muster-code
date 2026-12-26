jest.mock('expo-notifications', () => ({
  PermissionStatus: {GRANTED: 'granted'},
  AndroidImportance: {DEFAULT: 3},
  requestPermissionsAsync: jest.fn(async () => ({status: 'granted'})),
  setNotificationChannelAsync: jest.fn(async () => undefined),
  scheduleNotificationAsync: jest.fn(async () => 'notification-1'),
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => '1'),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

import * as Notifications from 'expo-notifications';
import {Platform} from 'react-native';
import {alertData, resolveAlertTarget} from '../src/alert-link';
import {notifyAgentReply} from '../src/notifications';

const android = () => Object.defineProperty(Platform, 'OS', {configurable: true, value: 'android'});
const mine = [{id: 'mac-1', path: 'lan'}, {id: 'old-mac', path: 'revoked'}];

// Spec: MUS-SPEC-23-1231A (docs/spec/clauses/23-mobile.md#mus-spec-23-1231a)
test('a reply alert carries two opaque ids and a generic body, and a tap opens exactly that reply', async () => {
  android();
  await notifyAgentReply({chatId: 'chat-7f3a', computer: 'mac-1'});
  const call = (Notifications.scheduleNotificationAsync as jest.Mock).mock.calls.at(-1)![0];
  expect(call.content.body).toBe('An assistant replied.');
  expect(call.content.data).toEqual({kind: 'agent-reply', chatId: 'chat-7f3a', computer: 'mac-1'});
  expect(JSON.stringify(call.content.title + call.content.body)).not.toMatch(/chat-7f3a|mac-1/);
  expect(resolveAlertTarget(call.content.data, mine)).toEqual({pathname: '/chat/[id]', params: {id: 'chat-7f3a', computer: 'mac-1'}});
});

// Spec: MUS-SPEC-23-1231B (docs/spec/clauses/23-mobile.md#mus-spec-23-1231b)
test('an alert opens nothing on a computer this phone is not paired with, a revoked one, or with malformed data', () => {
  const ok = {kind: 'agent-reply', chatId: 'chat-1', computer: 'mac-1'};
  expect(resolveAlertTarget(ok, mine)).not.toBeNull();
  expect(resolveAlertTarget({...ok, computer: 'someone-elses-mac'}, mine)).toBeNull();
  expect(resolveAlertTarget({...ok, computer: 'old-mac'}, mine)).toBeNull();
  expect(resolveAlertTarget({...ok, computer: 'mac-1'}, [])).toBeNull();
  for (const bad of [null, undefined, 'x', {}, {kind: 'agent-reply'}, {...ok, kind: 'other'}, {...ok, chatId: ''}, {...ok, chatId: '../../settings'}, {...ok, chatId: 'a b'}, {...ok, chatId: 5}, {...ok, computer: 'x'.repeat(200)}]) expect(resolveAlertTarget(bad, mine)).toBeNull();
  // A caller with unsafe ids still alerts, but without a link.
  expect(alertData({chatId: '../x', computer: 'mac-1'})).toEqual({kind: 'agent-reply'});
  expect(alertData()).toEqual({kind: 'agent-reply'});
});

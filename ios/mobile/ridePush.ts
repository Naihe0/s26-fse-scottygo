import Constants, { ExecutionEnvironment } from 'expo-constants';
import { getRandomBytesAsync } from 'expo-crypto';
import type * as NotificationTypes from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { Linking } from 'react-native';
import { APP_URL } from './navigationPolicy';
import { parseRideRequest, rideDestination, supportedPage } from './pushPolicy';

const standalone = Constants.executionEnvironment !== ExecutionEnvironment.StoreClient;
const origin = new URL(APP_URL).origin;
const api = standalone ? require('expo-notifications') as typeof NotificationTypes : null;

export const announceHost = `
  if (window.top === window && location.origin === ${JSON.stringify(origin)}) {
    window.scottyHost = '${standalone ? 'ios' : 'expo'}';
  }
  true;
`;

export function receiveRideAlerts(open: (url: string) => void) {
  if (!api) return () => {};
  api.setNotificationHandler({
    handleNotification: async () => ({
      shouldPlaySound: true, shouldSetBadge: false, shouldShowBanner: true, shouldShowList: true
    })
  });
  let last: string | undefined;
  function consume(response: NotificationTypes.NotificationResponse | null) {
    if (!response || !api || response.actionIdentifier !== api.DEFAULT_ACTION_IDENTIFIER) return;
    const { identifier, content } = response.notification.request;
    const path = rideDestination(content.data);
    if (!path || last === identifier) return;
    last = identifier;
    api.clearLastNotificationResponse();
    open(APP_URL + path);
  }
  const subscription = api.addNotificationResponseReceivedListener(consume);
  consume(api.getLastNotificationResponse());
  return () => subscription.remove();
}

// Isolate native credentials from WebKit. A cleared WebView can still
// manage its trip. Opening the map alone never creates an identity.
const KEY = 'scottygo.ride-alerts.v1';
let creating: Promise<string> | undefined;
async function deviceKey(create: boolean): Promise<string | null> {
  if (creating) return creating;
  const saved = await SecureStore.getItemAsync(KEY);
  if (saved) {
    if (!/^[a-f0-9]{64}$/.test(saved)) throw Error('Invalid device key');
    return saved;
  }
  if (!create) return null;
  return creating ??= (async () => {
    const bytes = await getRandomBytesAsync(32);
    const key = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    await SecureStore.setItemAsync(KEY, key, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY
    });
    return key;
  })().catch(error => {
    creating = undefined;
    throw error;
  });
}

// Both the device key and APNs token travel directly to the fixed server.
export async function handleRideRequest(
  url: string, raw: string, current: () => string, inject: (script: string) => void
): Promise<void> {
  if (!supportedPage(url, origin) || !supportedPage(current(), origin)) return;
  if (raw === 'open-scottygo-in-safari') {
    await Linking.openURL(APP_URL + '?alerts=lock').catch(() => {});
    return;
  }
  const request = parseRideRequest(raw);
  if (!request || !api) return;
  const { operation, id, stopId, occurrenceId, walkMinutes, bufferMinutes } = request;
  const reply = (status: number, data?: unknown) => {
    const detail = JSON.stringify({ id, status, data });
    if (supportedPage(current(), origin))
      inject(`window.dispatchEvent(new CustomEvent('scottygo:ride-result',{detail:JSON.parse(${JSON.stringify(detail)})}));true;`);
  };
  try {
    const method = operation === 'status' ? 'GET' : operation === 'clear' ? 'DELETE' : 'POST';
    let body: string | undefined;
    if (method === 'POST') {
      let permission = await api.getPermissionsAsync();
      if (!permission.granted && permission.canAskAgain)
        permission = await api.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true } });
      if (!permission.granted) return reply(403);
      const token = await api.getDevicePushTokenAsync();
      if (token.type !== 'ios' || !supportedPage(current(), origin)) return reply(503);
      body = JSON.stringify({
        target: { kind: 'apns', token: token.data }, stopId, occurrenceId, walkMinutes, bufferMinutes
      });
    }
    const device = await deviceKey(method === 'POST');
    if (!device) return method === 'GET' ? reply(200, {}) : reply(204);
    if (!supportedPage(current(), origin)) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const path = method === 'POST' ? '/' + operation : '';
      const response = await fetch(APP_URL + 'ride-alerts' + path, {
        method, body, signal: controller.signal, redirect: 'error',
        headers: { Authorization: 'Ride ' + device, ...(body && { 'Content-Type': 'application/json' }) }
      });
      reply(response.status, method === 'GET' && response.status === 200 ? await response.json() : undefined);
    } finally { clearTimeout(timeout); }
  } catch {
    reply(503);
  }
}

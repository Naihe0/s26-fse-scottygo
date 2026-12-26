import Constants, { ExecutionEnvironment } from 'expo-constants';
import type * as NotificationTypes from 'expo-notifications';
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

// The device token travels directly from native code to the fixed server.
// Replies contain only an opaque request ID and a numeric status.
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
  const { operation, id, device, stopId, occurrenceId, walkMinutes, bufferMinutes } = request;
  const reply = (status: number) => {
    if (supportedPage(current(), origin))
      inject(`window.dispatchEvent(new CustomEvent('scottygo:ride-result',{detail:{id:'${id}',status:${status}}}));true;`);
  };
  try {
    let permission = await api.getPermissionsAsync();
    if (!permission.granted && permission.canAskAgain)
      permission = await api.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true } });
    if (!permission.granted) return reply(403);
    const token = await api.getDevicePushTokenAsync();
    if (token.type !== 'ios' || !supportedPage(current(), origin)) return reply(503);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(APP_URL + 'ride-alerts/' + operation, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Authorization: 'Ride ' + device },
        body: JSON.stringify({
          target: { kind: 'apns', token: token.data },
          stopId, occurrenceId, walkMinutes, bufferMinutes
        })
      });
      reply(response.status);
    } finally { clearTimeout(timeout); }
  } catch {
    reply(503);
  }
}

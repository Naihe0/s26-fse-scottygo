/** @jest-environment jsdom */
import type { IPrediction } from '../../common/transit.interface';
import type { RideStatus } from '../../common/ride-alerts';
import { canWatchInBackground, openRideAlerts } from '../../client/scripts/components/ride-alerts';
import { activeRide, channel, disableRide, enrollRide, rideStatus } from '../../client/scripts/utils/ride-channel';

const id = JSON.stringify(['prt', 'trip', '20261224', '', 7]);
const row: IPrediction = {
  stopId: '7117', routeId: '61C', vid: '202', occurrenceId: id, destination: 'Downtown',
  minutes: 7, predictedArrivalTime: Date.now() + 7 * 60_000, isDelayed: false
};
const key = 'scottygo.ride-alerts.v1';
const config = { vapidKey: 'A'.repeat(87), native: false, testDelaySeconds: 15 };
const now = () => Date.now();
const api = jest.fn();
const unsubscribe = jest.fn();
const registration = {
  pushManager: {
    getSubscription: jest.fn(),
    subscribe: jest.fn()
  }
};
const subscription = {
  unsubscribe, toJSON: () => ({ endpoint: 'https://web.push.apple.com/example', keys: { p256dh: 'key', auth: 'auth' } })
};
const register = jest.fn();
const permission = jest.fn();
const control = <T extends HTMLElement = HTMLButtonElement>(selector: string) =>
  document.querySelector<T>('#ride-sheet ' + selector)!;
const set = (object: object, name: string, value: unknown) =>
  Object.defineProperty(object, name, { configurable: true, value });
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
let status: RideStatus;

beforeEach(async () => {
  localStorage.clear();
  document.body.innerHTML = '';
  set(HTMLDialogElement.prototype, 'showModal', function(this: HTMLDialogElement) { this.open = true; });
  set(HTMLDialogElement.prototype, 'close', function(this: HTMLDialogElement) {
    this.open = false; this.dispatchEvent(new Event('close'));
  });
  set(window, 'scottyHost', undefined);
  set(window, 'ReactNativeWebView', undefined);
  set(window, 'isSecureContext', true);
  set(window, 'PushManager', class {});
  set(window, 'Notification', { permission: 'default', requestPermission: permission });
  set(navigator, 'userAgent', 'iPhone Safari');
  set(navigator, 'standalone', true);
  set(navigator, 'serviceWorker', { ready: Promise.resolve(registration), register });
  set(AbortSignal, 'timeout', () => new AbortController().signal);
  register.mockResolvedValue(registration);
  permission.mockResolvedValue('granted');
  registration.pushManager.getSubscription.mockResolvedValue(null);
  registration.pushManager.subscribe.mockResolvedValue(subscription);
  status = {};
  set(window, 'fetch', api.mockImplementation(async (url, options) => {
    if (url.endsWith('/config')) return { ok: true, json: async () => config };
    if (options.method === 'GET') return { ok: true, json: async () => status };
    if (options.method === 'DELETE') status = {};
    if (url.endsWith('/test')) status.test = { state: 'queued', dueAt: now() + 15_000, expiresAt: now() + 75_000 };
    if (url.endsWith('/watch')) {
      const { stopId, occurrenceId, walkMinutes, bufferMinutes } = JSON.parse(options.body);
      status.watch = { stopId, occurrenceId, walkMinutes, bufferMinutes, routeId: row.routeId,
        state: 'listed', eta: row.predictedArrivalTime, expiresAt: now() + 120_000, lastChecked: now() };
    }
    return { ok: true, status: 202 };
  }));
  await rideStatus();
});
afterEach(() => {
  document.querySelector<HTMLDialogElement>('#ride-sheet')?.close();
  jest.clearAllMocks();
});

test('iPhone Safari shows installation instructions without a prompt or creating a watch', async () => {
  set(navigator, 'standalone', false);
  openRideAlerts(row);
  await flush();
  expect(channel(false)).toBe('install');
  expect(control('.ride-sheet__install').hidden).toBe(false);
  expect(control('.ride-sheet__install').textContent).toContain('Add to Home Screen');
  expect(control('[data-test]').hidden).toBe(true);
  expect(localStorage.getItem(key)).toBeNull();
  expect(api).not.toHaveBeenCalled();
  expect(permission).not.toHaveBeenCalled();
});

test('Expo Go and the unconfigured native host can open the Home Screen setup guide', async () => {
  set(window, 'scottyHost', 'expo');
  const postMessage = jest.fn();
  set(window, 'ReactNativeWebView', { postMessage });
  expect(channel(true)).toBe('safari');
  openRideAlerts();
  control('[data-safari]').click();
  expect(postMessage).toHaveBeenCalledWith('open-scottygo-in-safari');
  expect(register).not.toHaveBeenCalled();
  set(window, 'scottyHost', 'ios');
  expect(channel(false)).toBe('safari');
  expect(channel(true)).toBe('native');
  await flush();
});

test('each native request accepts only its own status and never needs an APNs token in the page', async () => {
  set(window, 'scottyHost', 'ios');
  set(window, 'ReactNativeWebView', { postMessage: (message: string) => {
    const request = JSON.parse(message);
    expect(request.type).toBe('ride-push');
    expect(request.operation).toBe('test');
    expect(request).not.toHaveProperty('device');
    expect(request).not.toHaveProperty('token');
    const result = (id: string, status: number) =>
      window.dispatchEvent(new CustomEvent('scottygo:ride-result', { detail: { id, status } }));
    result('foreign', 202);
    result(request.id, 403);
  } });
  await expect(enrollRide({ ...config, native: true })).rejects.toMatchObject({ status: 403 });
  expect(api).not.toHaveBeenCalled();
  expect(permission).not.toHaveBeenCalled();
});

test('a fresh WebView reads and cancels the existing alert without ever handling native credentials', async () => {
  set(window, 'scottyHost', 'ios');
  const operations: string[] = [];
  set(window, 'ReactNativeWebView', { postMessage: (message: string) => {
    const { id, operation } = JSON.parse(message);
    operations.push(operation);
    const data = { watch: { occurrenceId: 'restored', expiresAt: now() + 60_000 } };
    const detail = operation === 'status' ? { id, status: 200, data } : { id, status: 204 };
    window.dispatchEvent(new CustomEvent('scottygo:ride-result', { detail }));
  } });
  await rideStatus();
  expect(activeRide()?.occurrenceId).toBe('restored');
  await disableRide();
  expect(activeRide()).toBeUndefined();
  expect(operations).toEqual(['status', 'clear']);
  expect(api).not.toHaveBeenCalled();
  expect(localStorage.getItem(key)).toBeNull();
});

test('a deliberate tap saves only the visit and timing preferences, keeps a test separate and allows opt-out', async () => {
  openRideAlerts(row, 3.2, 5);
  await flush();
  expect(permission).not.toHaveBeenCalled();
  expect(register).toHaveBeenCalledWith('/ride-worker.js', expect.objectContaining({ scope: '/' }));
  expect(control<HTMLInputElement>('input').value).toBe('4');
  control('[type=submit]').click();
  expect(permission).toHaveBeenCalledTimes(1);
  await flush();
  const [url, options] = api.mock.calls.find(([url]) => url.endsWith('/watch'))!;
  expect(url).toBe('/ride-alerts/watch');
  expect(options.headers.Authorization).toMatch(/^Ride [a-f0-9]{64}$/);
  expect(JSON.parse(options.body)).toEqual({
    occurrenceId: id, stopId: '7117', walkMinutes: 4, bufferMinutes: 5,
    target: { kind: 'web', ...subscription.toJSON() }
  });
  expect(activeRide()?.occurrenceId).toBe(id);
  expect(control('[data-active]').textContent).toContain('Alerts on');
  expect(control('[type=submit]').textContent).toContain('Update');
  registration.pushManager.getSubscription.mockResolvedValue(subscription);
  control('[data-test]').click();
  await flush();
  expect(control('[data-result]').textContent).toContain('Lock your screen');
  expect(control('[data-test]').disabled).toBe(true);
  expect(status.watch?.occurrenceId).toBe(id);
  control('[data-off]').click();
  await flush();
  expect(status).toEqual({});
  expect(activeRide()).toBeUndefined();
  expect(unsubscribe).toHaveBeenCalledTimes(1);
});

test('denial and stale trip guidance remain distinct and leave the watch unchanged', async () => {
  permission.mockResolvedValue('denied');
  openRideAlerts(row);
  await flush();
  control('[type=submit]').click();
  await flush();
  expect(control('[data-feedback]').textContent).toMatch(/Notifications are off/);
  expect(registration.pushManager.subscribe).not.toHaveBeenCalled();
  permission.mockResolvedValue('granted');
  api.mockResolvedValueOnce({ ok: false, status: 409 });
  control('[type=submit]').click();
  await flush();
  expect(control('[data-feedback]').textContent).toContain('Refresh arrivals');
  expect(status).toEqual({});
});

test('the stop and walking views never enroll an incompatible provider or an already cancelled trip', async () => {
  expect(canWatchInBackground({ ...row, occurrenceId: '["cmu","trip","","",7]' })).toBe(false);
  expect(canWatchInBackground({ ...row, stopId: 'invalid' })).toBe(false);
  openRideAlerts({ ...row, notRunning: true });
  await flush();
  expect(control('form').hidden).toBe(true);
  expect(control('[data-test]').hidden).toBe(false);
});

test('recover a lost local capability by renewing only the browser’s own subscription once', async () => {
  registration.pushManager.getSubscription.mockResolvedValue(subscription);
  api.mockResolvedValueOnce({ ok: false, status: 423 });
  await enrollRide(config, registration as unknown as ServiceWorkerRegistration,
    { stopId: row.stopId, occurrenceId: id, walkMinutes: 0, bufferMinutes: 2 });
  expect(unsubscribe).toHaveBeenCalledTimes(1);
  expect(registration.pushManager.subscribe).toHaveBeenCalledTimes(1);
  expect(api).toHaveBeenCalledTimes(2);
});

test('a failed read after successful opt-out cannot resurrect the previous alert', async () => {
  openRideAlerts(row);
  await flush();
  control('[type=submit]').click();
  await flush();
  expect(control('[data-active]').hidden).toBe(false);
  api.mockResolvedValueOnce({ ok: true, status: 204 }).mockRejectedValueOnce(new Error('offline'));
  control('[data-off]').click();
  await flush();
  expect(control('[data-active]').hidden).toBe(true);
  expect(activeRide()).toBeUndefined();
});

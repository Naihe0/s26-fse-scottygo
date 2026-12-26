import type { RideConfig, RideSettings, RideStatus } from '../../../common/ride-alerts';

type Host = Window & {
  scottyHost?: 'ios' | 'expo';
  ReactNativeWebView?: { postMessage(message: string): void };
};
const host = () => window as Host;
const WORKER = '/ride-worker.js';
const KEY = 'scottygo.ride-alerts.v1';
const API = '/ride-alerts';
const RESULT = 'scottygo:ride-result';
export type RideChannel = 'native' | 'web' | 'install' | 'safari' | 'unavailable';

export function channel(native: boolean): RideChannel {
  const source = host().scottyHost;
  if (source) return source === 'ios' && native ? 'native' : 'safari';
  const phone = /iPhone|iPod|iPad/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const installed = (navigator as Navigator & { standalone?: boolean }).standalone ||
    window.matchMedia?.('(display-mode: standalone)').matches;
  if (phone && !installed) return 'install';
  return window.isSecureContext && 'serviceWorker' in navigator && 'Notification' in window &&
    'PushManager' in window ? 'web' : 'unavailable';
}

export function openSafari() {
  host().ReactNativeWebView?.postMessage('open-scottygo-in-safari');
}

function hex(size: number) {
  return Array.from(crypto.getRandomValues(new Uint8Array(size)), b => b.toString(16).padStart(2, '0')).join('');
}

function device(create = false) {
  const value = localStorage.getItem(KEY);
  if (value && /^[\da-f]{64}$/.test(value)) return value;
  if (!create) return;
  const key = hex(32);
  localStorage.setItem(KEY, key);
  return key;
}

export class AlertError extends Error {
  constructor(readonly status: number) { super('Ride alerts ' + status); }
}

async function request<T>(path: string, id?: string, method = 'GET', body?: object): Promise<T> {
  const response = await fetch(API + path, {
    method, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12_000),
    headers: {
      ...(id && { Authorization: 'Ride ' + id }),
      ...(body && { 'Content-Type': 'application/json' })
    },
    body: body && JSON.stringify(body)
  });
  if (!response.ok) throw new AlertError(response.status);
  return method === 'GET' ? response.json() : undefined as T;
}

export const rideConfig = () => request<RideConfig>('/config');

let latest: RideStatus['watch'];
let revision = 0;

export function activeRide() {
  if (!latest || latest.expiresAt <= Date.now() || latest.delivery === 'failed' ||
      (channel(true) === 'web' && Notification.permission === 'denied')) return;
  return latest;
}

export async function rideStatus(): Promise<RideStatus> {
  const query = ++revision;
  const native = host().scottyHost === 'ios';
  const id = native ? undefined : device();
  const value = native ? await nativeRequest('status') : id ? await request<RideStatus>('', id) : {};
  if (query === revision) latest = value.watch;
  return value;
}

export async function prepareWorker(): Promise<ServiceWorkerRegistration> {
  await navigator.serviceWorker.register(WORKER, { scope: '/', updateViaCache: 'none' });
  return navigator.serviceWorker.ready;
}

function nativeRequest(operation: 'test' | 'watch' | 'status' | 'clear', settings?: RideSettings) {
  return new Promise<RideStatus>((resolve, reject) => {
    const nonce = hex(16);
    const expected = operation === 'status' ? 200 : operation === 'clear' ? 204 : 202;
    const finish = (status: number, data?: RideStatus) => {
      clearTimeout(timeout);
      window.removeEventListener(RESULT, receive);
      if (status === expected) resolve(data ?? {});
      else reject(new AlertError(status));
    };
    const receive = (event: Event) => {
      const result = (event as CustomEvent).detail;
      if (result?.id === nonce) finish(result.status, result.data);
    };
    const timeout = setTimeout(() => finish(503), expected === 202 ? 60_000 : 15_000);
    window.addEventListener(RESULT, receive);
    const bridge = host().ReactNativeWebView;
    if (!bridge) return finish(503);
    try {
      bridge.postMessage(JSON.stringify({ type: 'ride-push', operation, id: nonce, ...settings }));
    } catch { finish(503); }
  });
}

function applicationKey(value: string) {
  const bytes = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bytes, character => character.charCodeAt(0));
}

/** Invoke from a real button click. iOS requires a gesture for the prompt. */
export async function enrollRide(
  config: RideConfig, registration?: ServiceWorkerRegistration, settings?: RideSettings
) {
  if (channel(config.native) === 'native') {
    await nativeRequest(settings ? 'watch' : 'test', settings);
    return;
  }
  if (!registration) throw new AlertError(503);
  const id = device(true)!;
  const permission = Notification.permission === 'default'
    ? await Notification.requestPermission() : Notification.permission;
  if (permission !== 'granted') throw new AlertError(403);
  const applicationServerKey = applicationKey(config.vapidKey);
  const manager = registration.pushManager;
  let subscription = await manager.getSubscription();
  const previous = subscription?.options?.applicationServerKey;
  if (subscription && previous &&
      (previous.byteLength !== applicationServerKey.length ||
        new Uint8Array(previous).some((byte, i) => byte !== applicationServerKey[i]))) {
    await subscription.unsubscribe();
    subscription = null;
  }
  const subscribe = () => manager.subscribe({ userVisibleOnly: true, applicationServerKey });
  const save = (sub: PushSubscription) => {
    const { endpoint, keys } = sub.toJSON();
    return request<void>(settings ? '/watch' : '/test', id, 'POST', {
      target: { kind: 'web', endpoint, keys }, ...settings
    });
  };
  try {
    await save(subscription ?? await subscribe());
  } catch (error) {
    // Clearing site storage can leave a subscription bound to a lost device
    // capability. Invalidate our own endpoint before requesting a fresh one.
    if (!(error instanceof AlertError) || error.status !== 423 || !subscription) throw error;
    await subscription.unsubscribe();
    await save(await subscribe());
  }
}

export async function disableRide(registration?: ServiceWorkerRegistration) {
  if (host().scottyHost === 'ios') await nativeRequest('clear');
  else {
    const id = device();
    if (id) await request<void>('', id, 'DELETE');
  }
  ++revision;
  latest = undefined;
  // Removing the server job is authoritative, even when the browser is offline
  // during local subscription cleanup. Do not touch other service workers.
  if (registration)
    await registration.pushManager.getSubscription().then(item => item?.unsubscribe()).catch(() => {});
}

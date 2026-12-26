/**
 * Live Notification Popups Component
 * Connects to Socket.io, joins route rooms for active subscriptions, and shows
 * toast-style popup cards when a liveNotification event arrives.
 *
 * Muted routes (utils/muted-routes) leave their socket room and show no
 * popups; unmuting rejoins.
 *
 * Other scripts interact via custom DOM events:
 *   notifRouteJoin   { routeId } — subscribe + unmute
 *   notifRouteLeave  { routeId } — unsubscribe (full delete)
 *   notifRouteMute   { routeId } — leave room but keep subscription card
 *   notifRouteUnmute { routeId } — rejoin room
 *
 * Usage: import this file on any page — it self-initialises on DOMContentLoaded.
 */

import { io, Socket } from 'socket.io-client';
import { LiveNotificationStack } from './live-notification-stack';
import { RiderCatchUp } from './rider-catch-up';
import type {
  ServerToClientEvents,
  ClientToServerEvents
} from '../../../common/socket.interface';
import type { INotification } from '../../../common/transit.interface';
import {
  fetchRouteDisplayMap,
  formatNotificationMessage,
  getRouteTitle,
  type IRouteDisplayMeta
} from '../utils/route-display';
import {
  isRouteMuted,
  setRouteMuted,
  subscribeRoutePopupPreferences
} from '../utils/muted-routes';
import { authHeaders, getToken, isSameSession } from '../services/session';

// ── Socket management ─────────────────────────────────────────────────────────

let socket: Socket<ServerToClientEvents, ClientToServerEvents> | null = null;
let routeDisplayById = new Map<string, IRouteDisplayMeta>();
let suspended = false;
let initializationVersion = 0;
let socketToken: string | null = null;
let stopPreferenceWatch: (() => void) | undefined;
const subscribedRoutes = new Set<string>();
const mutedRoutes = new Set<string>();

// Routes we want to be in — joined when socket connects (and on reconnect).
const activeRoutes = new Set<string>();
let subscriptionsRequest: AbortController | undefined;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let retryDelay = 3000;
let needsRefresh = false;
let disconnected = false;
const ROOM_ACK_TIMEOUT = 8_000;

function currentSession(): boolean {
  return !!socketToken && !suspended && isSameSession(socketToken);
}

const catchUp = new RiderCatchUp(
  (route) =>
    currentSession() && activeRoutes.has(route) && !isRouteMuted(route),
  (updates) => notificationStack().showSummary(updates)
);

function pauseDelivery(lostTransport = false): void {
  if (!currentSession()) return;
  needsRefresh = true;
  if (!document.getElementById('notif-list'))
    catchUp.away(activeRoutes, lostTransport);
}

function restoreDelivery(): void {
  if (!currentSession() || document.hidden || disconnected) return;
  if (needsRefresh && !subscriptionsRequest) void init();
}

function stopReload(): void {
  clearTimeout(retryTimer);
  retryTimer = undefined;
  subscriptionsRequest?.abort();
  subscriptionsRequest = undefined;
}

function resetSession(): void {
  initializationVersion++;
  stopReload();
  catchUp.destroy();
  socketToken = null;
  socket?.disconnect();
  socket = null;
  disconnected = false;
  needsRefresh = false;
  retryDelay = 3000;
  subscribedRoutes.clear();
  mutedRoutes.clear();
  activeRoutes.clear();
  popupStack?.destroy();
  popupStack = null;
}

function leaveRoom(routeId: string): void {
  catchUp.forget(routeId);
  popupStack?.forgetRoute(routeId);
  if (activeRoutes.delete(routeId))
    socket?.emit('unsubscribeRoute', { routeId });
}

function reconcileRoom(routeId: string): void {
  if (isRouteMuted(routeId)) {
    mutedRoutes.add(routeId);
    leaveRoom(routeId);
    return;
  }
  if (activeRoutes.has(routeId)) return;
  activeRoutes.add(routeId);
  catchUp.joined(routeId);
  if (!mutedRoutes.delete(routeId) || !socket || document.getElementById('notif-list')) {
    socket?.emit('subscribeRoute', { routeId });
    return;
  }
  // A resumed tab can show "on" before the server has rejoined its room.
  // The timeout also covers an older server that does not acknowledge joins.
  const connection = socket;
  // Keep the boundary even if WebKit suspends this page before the reply.
  catchUp.coverRejoin(routeId);
  connection.timeout(ROOM_ACK_TIMEOUT).emit('subscribeRoute', { routeId }, () => {
    if (socket !== connection || !currentSession()) return;
    // Re-muting this route must still resume checks for other active routes.
    if (activeRoutes.has(routeId)) catchUp.coverRejoin(routeId);
    // A pending acknowledgement can also finish on disconnect. HTTP may
    // still work then, but reading too early would consume the outage gap.
    if (!connection.connected || disconnected) needsRefresh = true;
    else catchUp.resume();
  });
}

function joinRoute(routeId: string): void {
  subscribedRoutes.add(routeId);
  reconcileRoom(routeId);
}

function leaveRoute(routeId: string): void {
  subscribedRoutes.delete(routeId);
  mutedRoutes.delete(routeId);
  leaveRoom(routeId);
}

function synchronizePopupRooms(): void {
  if (suspended || !isSameSession(socketToken)) return;
  for (const routeId of subscribedRoutes) reconcileRoom(routeId);
}

function watchPopupPreferences(): void {
  stopPreferenceWatch?.();
  stopPreferenceWatch = subscribeRoutePopupPreferences((reason) => {
    if (suspended) return;
    if (reason === 'session' || !isSameSession(socketToken)) {
      resetSession();
      void init();
    } else synchronizePopupRooms();
  });
}

function connect(): void {
  const token = getToken();
  if (!token || socket) return;

  socketToken = token;
  socket = io({ auth: { token } });

  const connection = socket;
  const current = () => socket === connection && currentSession();
  connection.on('disconnect', () => {
    if (!current()) return;
    disconnected = true;
    pauseDelivery(true);
  });
  connection.on('connect', () => {
    if (!current()) return;
    const restore = () => {
      disconnected = false;
      if (needsRefresh && document.getElementById('notif-list'))
        document.dispatchEvent(new Event('scottygo:notification'));
      restoreDelivery();
    };
    if (!disconnected || !activeRoutes.size) {
      for (const routeId of activeRoutes)
        connection.emit('subscribeRoute', { routeId });
      return restore();
    }
    // Keep history paused while the new connection is rejoining. Wait in
    // parallel and ignore callbacks from a superseded connection.
    const id = connection.id;
    let pending = activeRoutes.size;
    for (const routeId of activeRoutes) {
      connection.timeout(ROOM_ACK_TIMEOUT).emit('subscribeRoute', { routeId }, () => {
        if (--pending === 0 && current() && connection.connected && connection.id === id)
          restore();
      });
    }
  });

  // The socket is only a hint. The stop endpoint checks the actual visit,
  // including fresh evidence that a cancelled bus is running after all.
  connection.on('alertUpdate', () => {
    if (current() && !document.hidden)
      document.dispatchEvent(new Event('scottygo:service-change'));
  });

  connection.on('liveNotification', (notif: INotification) => {
    if (
      !current() ||
      !activeRoutes.has(notif.routeId) ||
      isRouteMuted(notif.routeId)
    )
      return;
    if (document.hidden) {
      pauseDelivery();
      return;
    }
    if (!catchUp.remember(notif)) return;
    document.dispatchEvent(
      new CustomEvent('scottygo:notification', { detail: notif })
    );
    notificationStack().show(notif);
  });
}

// ── DOM events from other scripts ─────────────────────────────────────────────

document.addEventListener('notifSubscriptionsRefresh', () => {
  if (!suspended && isSameSession(socketToken)) void init();
});

document.addEventListener('notifRouteJoin', (e: Event) => {
  if (suspended || !isSameSession(socketToken)) return;
  initializationVersion++;
  const { routeId } = (e as CustomEvent<{ routeId: string }>).detail;
  setRouteMuted(routeId, false);
  joinRoute(routeId);
  void init();
});

document.addEventListener('notifRouteLeave', (e: Event) => {
  if (suspended || !isSameSession(socketToken)) return;
  initializationVersion++;
  const { routeId } = (e as CustomEvent<{ routeId: string }>).detail;
  leaveRoute(routeId);
  void init();
});

document.addEventListener('notifRouteMute', (e: Event) => {
  if (suspended || !isSameSession(socketToken)) return;
  const { routeId } = (e as CustomEvent<{ routeId: string }>).detail;
  setRouteMuted(routeId, true);
  synchronizePopupRooms();
});

document.addEventListener('notifRouteUnmute', (e: Event) => {
  if (suspended || !isSameSession(socketToken)) return;
  const { routeId } = (e as CustomEvent<{ routeId: string }>).detail;
  setRouteMuted(routeId, false);
  joinRoute(routeId);
});

// ── Popup rendering ───────────────────────────────────────────────────────────

let popupStack: LiveNotificationStack | null = null;

function notificationStack(): LiveNotificationStack {
  popupStack ??= new LiveNotificationStack(
    (routeId) => getRouteTitle(routeId, routeDisplayById),
    (message) => formatNotificationMessage(message, routeDisplayById)
  );
  return popupStack;
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) pauseDelivery();
  else restoreDelivery();
});
window.addEventListener('offline', () => pauseDelivery(true));
window.addEventListener('online', restoreDelivery);
window.addEventListener('pagehide', () => {
  pauseDelivery();
  suspended = true;
  stopReload();
  initializationVersion++;
  stopPreferenceWatch?.();
  stopPreferenceWatch = undefined;
  socket?.disconnect();
  popupStack?.destroy();
  popupStack = null;
});

window.addEventListener('pageshow', (event) => {
  if (!event.persisted) return;
  suspended = false;
  watchPopupPreferences();
  if (!isSameSession(socketToken)) resetSession();
  disconnected = !!socket;
  socket?.connect();
  if (!subscriptionsRequest) void init();
});
// ── Initialisation ────────────────────────────────────────────────────────────

async function init(): Promise<void> {
  if (suspended) return;
  if (!stopPreferenceWatch) watchPopupPreferences();
  const version = ++initializationVersion;
  const token = getToken();
  connect();

  if (!token) return;

  // Route names are optional. A slow catalog must not delay room membership.
  if (!routeDisplayById.size) {
    void fetchRouteDisplayMap(authHeaders()).then((routes) => {
      if (isSameSession(token) && !suspended) routeDisplayById = routes;
    });
  }
  stopReload();
  const request = new AbortController();
  subscriptionsRequest = request;
  const timeout = setTimeout(() => request.abort(), 8000);
  request.signal.addEventListener('abort', () => clearTimeout(timeout), {
    once: true
  });
  const current = () =>
    !suspended && version === initializationVersion && isSameSession(token);
  try {
    const res = await fetch('/notifications/subscriptions', {
      headers: authHeaders(),
      signal: request.signal
    });
    if (!current()) return;
    if (res.status === 401 || res.status === 403) {
      resetSession();
      return;
    }
    if (!res.ok) throw new Error('Subscriptions unavailable');
    const data = await res.json();
    if (!current()) return;
    if (!Array.isArray(data.payload)) throw new Error('Invalid subscriptions');
    const updated = new Set<string>(
      data.payload.map((s: { routeId: string }) => s.routeId)
    );
    for (const routeId of subscribedRoutes)
      if (!updated.has(routeId)) leaveRoute(routeId);
    for (const route of updated) subscribedRoutes.add(route);
    synchronizePopupRooms();
    retryDelay = 3000;
    if (!document.hidden && !disconnected) {
      needsRefresh = false;
      catchUp.resume();
    }
  } catch {
    if (!current()) return;
    needsRefresh = true;
    if (!document.hidden && !disconnected) {
      retryTimer = setTimeout(restoreDelivery, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 60_000);
    }
  } finally {
    clearTimeout(timeout);
    if (subscriptionsRequest === request) subscriptionsRequest = undefined;
  }
}

document.addEventListener('DOMContentLoaded', init);

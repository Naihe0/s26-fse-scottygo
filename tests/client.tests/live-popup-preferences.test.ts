/** @jest-environment jsdom */
interface TestSocket {
  handlers: Map<string, (value?: unknown) => void>;
  emit: jest.Mock;
  disconnect: jest.Mock;
  connect: jest.Mock;
}
const mockSockets: TestSocket[] = [];
jest.mock('socket.io-client', () => ({
  io: () => {
    const connection: TestSocket = {
      handlers: new Map(), emit: jest.fn(), disconnect: jest.fn(), connect: jest.fn()
    };
    mockSockets.push(connection);
    return { ...connection, connected: true, timeout: jest.fn().mockReturnThis(),
      on: (name: string, callback: (value?: unknown) => void) => connection.handlers.set(name, callback) };
  }
}));
const token = (id: string) => `header.${btoa(JSON.stringify({ userId: id }))}.signature`;
const mutedKey = (id: string) => 'scottygo:route-popups:v2:' + encodeURIComponent('user:' + id);
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const emitted = (s: TestSocket, event: string, route: string) =>
  s.emit.mock.calls.some(([name, detail]) => name === event && detail.routeId.toLowerCase() === route.toLowerCase());

test('mute, pause expiry and cross-tab resume reconcile actual rooms; removed routes and old-account socket messages stay out', async () => {
  jest.useFakeTimers().setSystemTime(Date.UTC(2026, 10, 6));
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  localStorage.clear();
  localStorage.setItem('token', token('alice'));
  let savedRoutes = ['61C'];
  const history: unknown[] = [];
  let historyReads = 0;
  let catalogCalls = 0;
  let releaseCatalog!: (value: unknown) => void;
  const catalog = [{ id: '61C', name: 'McKeesport', system: 'PRT' }, { id: '71D', name: 'Hamilton', system: 'PRT' }];
  const response = (payload: unknown) => ({ ok: true, json: async () => ({ payload }) });
  global.fetch = jest.fn(async (url) => {
    if (String(url) === '/notifications/notifications') {
      historyReads++;
      return response(history);
    }
    if (String(url) === '/transit/routes') {
      if (++catalogCalls === 1) return new Promise(resolve => { releaseCatalog = resolve; });
      return response(catalog);
    }
    return response((localStorage.getItem('token') === token('bob') ? ['71D'] : savedRoutes).map(routeId => ({ routeId })));
  }) as unknown as typeof fetch;
  const preferences = await import('../../client/scripts/utils/muted-routes');
  preferences.setRouteMuted('61C', true);
  await import('../../client/scripts/components/live-notifications');
  document.dispatchEvent(new Event('DOMContentLoaded'));
  await flush();
  // A quick save while initial catalog loading is pending must retain the other
  // subscriptions, including a currently muted one that may later be resumed.
  savedRoutes.push('71D');
  document.dispatchEvent(new CustomEvent('notifRouteJoin', { detail: { routeId: '71D' } }));
  releaseCatalog(response(catalog));
  await flush();
  const alice = mockSockets[0];
  expect(emitted(alice, 'subscribeRoute', '61C')).toBe(false);
  expect(emitted(alice, 'subscribeRoute', '71D')).toBe(true);

  // A tab initialized while muted must remember its subscription for later resume.
  localStorage.setItem(mutedKey('alice'), '[]');
  window.dispatchEvent(new StorageEvent('storage', { key: mutedKey('alice') }));
  await flush();
  expect(emitted(alice, 'subscribeRoute', '61C')).toBe(true);
  preferences.setRoutePopupPreference('61C', { mode: 'paused', resumeAt: Date.now() + 1000 });
  expect(emitted(alice, 'unsubscribeRoute', '61C')).toBe(true);
  alice.emit.mockClear();
  jest.advanceTimersByTime(1000);
  await flush();
  expect(emitted(alice, 'subscribeRoute', '61C')).toBe(true);

  // Socket.IO can reject an outstanding acknowledgement immediately on
  // disconnect, even though HTTP is available for the rest of the outage.
  const ack = alice.emit.mock.calls.find(([event]) => event === 'subscribeRoute')![2];
  expect(typeof ack).toBe('function');
  alice.handlers.get('disconnect')!();
  ack(new Error('transport closed'));
  await jest.advanceTimersByTimeAsync(1_000);
  expect(historyReads).toBe(0);
  history.push({ _id: 'while-offline', routeId: '61C', vid: '4100', message: 'Standing room',
    changedFields: ['crowdedness'], createdAt: new Date().toISOString() });
  await jest.advanceTimersByTimeAsync(10_000);
  expect(historyReads).toBe(0);
  alice.emit.mockClear();
  alice.handlers.get('connect')!();
  const rejoining = alice.emit.mock.calls.filter(([event]) => event === 'subscribeRoute');
  expect(rejoining).toHaveLength(2);
  rejoining[0][2]();
  await jest.advanceTimersByTimeAsync(720);
  expect(historyReads).toBe(0);
  rejoining[1][2]();
  await jest.advanceTimersByTimeAsync(300);
  expect(historyReads).toBe(1);
  expect(document.querySelector('.live-notif-summary strong')?.textContent).toBe('1 missed update');

  // Re-muting one route before its join reply must not strand another route's check.
  preferences.setRouteMuted('61C', true);
  preferences.setRouteMuted('71D', true);
  await jest.advanceTimersByTimeAsync(10_500);
  history.length = 0;
  alice.emit.mockClear();
  preferences.setRouteMuted('71D', false);
  history.push({ _id: 'still-active', routeId: '71D', vid: '4101', message: 'Standing room',
    changedFields: ['crowdedness'], createdAt: new Date().toISOString() });
  alice.emit.mock.calls.at(-1)![2]();
  await jest.advanceTimersByTimeAsync(30);
  preferences.setRouteMuted('61C', false);
  const lateReply = alice.emit.mock.calls.at(-1)![2];
  preferences.setRouteMuted('61C', true);
  lateReply();
  await jest.advanceTimersByTimeAsync(300);
  expect(historyReads).toBe(2);
  expect(document.querySelector('.live-notif-summary strong')?.textContent).toBe('1 missed update');

  // An explicit server-side removal must survive a later local preference edit.
  savedRoutes = ['71D'];
  document.dispatchEvent(new CustomEvent('notifRouteLeave', { detail: { routeId: '61C' } }));
  await flush();
  alice.emit.mockClear();
  preferences.setRouteMuted('61C', true);
  preferences.setRouteMuted('61C', false);
  expect(emitted(alice, 'subscribeRoute', '61C')).toBe(false);

  // The bfcache lifecycle releases timers, then resumes the real subscription list.
  preferences.setRoutePopupPreference('61C', { mode: 'paused', resumeAt: Date.now() + 60_000 });
  window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
  expect(jest.getTimerCount()).toBe(0);
  expect(alice.disconnect).toHaveBeenCalled();
  jest.advanceTimersByTime(70_000);
  window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  await flush();
  const resumed = mockSockets[mockSockets.length - 1];
  resumed.emit.mockClear();
  resumed.handlers.get('connect')!();
  for (const [, , ready] of resumed.emit.mock.calls) ready?.();
  expect(emitted(resumed, 'subscribeRoute', '71D')).toBe(true);

  // A request completed on the server after the page returned. Reconcile rooms
  // from its authoritative list without reviving the old page's action UI.
  savedRoutes = ['61C'];
  resumed.emit.mockClear();
  document.dispatchEvent(new Event('notifSubscriptionsRefresh'));
  await flush();
  expect(emitted(resumed, 'unsubscribeRoute', '71D')).toBe(true);
  expect(emitted(resumed, 'subscribeRoute', '61C')).toBe(true);

  const received = jest.fn();
  document.addEventListener('scottygo:notification', received);
  localStorage.setItem('token', token('bob'));
  window.dispatchEvent(new StorageEvent('storage', { key: 'token' }));
  await flush();
  const bob = mockSockets[mockSockets.length - 1];
  expect(bob).not.toBe(alice);
  expect(emitted(bob, 'subscribeRoute', '71D')).toBe(true);
  expect(emitted(bob, 'subscribeRoute', '61C')).toBe(false);
  const notice = { routeId: '61C', vid: 'late-old-user', message: 'Old account update', changedFields: [], createdAt: new Date().toISOString() };
  alice.handlers.get('liveNotification')!(notice);
  expect(received).not.toHaveBeenCalled();
  expect(document.querySelector('.live-notif-card')).toBeNull();
  bob.handlers.get('liveNotification')!({ ...notice, routeId: '71D', vid: 'new-user' });
  expect(received).toHaveBeenCalledTimes(1);
  expect(document.querySelector('.live-notif-card')).not.toBeNull();
  window.dispatchEvent(new PageTransitionEvent('pagehide'));
  expect(jest.getTimerCount()).toBe(0);
  document.removeEventListener('scottygo:notification', received);
  jest.useRealTimers();
});

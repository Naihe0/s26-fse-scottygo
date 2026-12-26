/** @jest-environment jsdom */
const mockHandlers = new Map<string, (value: unknown) => void>();
const mockDisconnect = jest.fn();
const mockConnect = jest.fn();
const mockEmit = jest.fn();
jest.mock('socket.io-client', () => ({
  io: () => ({
    on: (name: string, handler: (value: unknown) => void) =>
      mockHandlers.set(name, handler),
    connected: true,
    timeout: jest.fn().mockReturnThis(),
    emit: mockEmit,
    disconnect: mockDisconnect,
    connect: mockConnect
  })
}));

test('pagehide rejects late popup delivery and persisted pageshow resumes', async () => {
  jest.useFakeTimers();
  localStorage.setItem('token', 'test-token');
  const history: unknown[] = [];
  global.fetch = jest.fn(async (url) => ({
    ok: true,
    json: async () => ({ payload: String(url) === '/notifications/notifications' ? history : [{ routeId: '61C' }] })
  })) as unknown as typeof fetch;
  await import('../../client/scripts/components/live-notifications');
  document.dispatchEvent(new Event('DOMContentLoaded'));
  await jest.advanceTimersByTimeAsync(1);
  const preferences = await import('../../client/scripts/utils/muted-routes');
  preferences.setRouteMuted('61C', true);
  preferences.setRouteMuted('61C', false);
  const pending = mockEmit.mock.calls.at(-1)![2];
  expect(typeof pending).toBe('function');
  await jest.advanceTimersByTimeAsync(125);
  const notification = {
    _id: 'before-suspension',
    routeId: '61C',
    vid: '3400',
    message: 'Bus update',
    changedFields: [],
    createdAt: new Date().toISOString()
  };
  history.push(notification);
  await jest.advanceTimersByTimeAsync(100);
  window.dispatchEvent(
    new PageTransitionEvent('pagehide', { persisted: true })
  );
  expect(mockDisconnect).toHaveBeenCalledTimes(1);
  pending(new Error('page suspended'));
  mockHandlers.get('liveNotification')!(notification);
  expect(document.querySelector('.live-notif-card')).toBeNull();
  window.dispatchEvent(
    new PageTransitionEvent('pageshow', { persisted: true })
  );
  expect(mockConnect).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(5000);
  const feedCalls = () =>
    (global.fetch as jest.Mock).mock.calls.filter(
      ([url]) => url === '/notifications/notifications'
    );
  expect(feedCalls()).toHaveLength(0);
  mockHandlers.get('connect')!(undefined);
  await jest.advanceTimersByTimeAsync(720);
  expect(feedCalls()).toHaveLength(0);
  mockEmit.mock.calls.at(-1)![2]();
  await jest.advanceTimersByTimeAsync(200);
  expect(feedCalls()).toHaveLength(1);
  expect(document.querySelector('.live-notif-summary strong')?.textContent).toBe('1 missed update');
  mockHandlers.get('liveNotification')!(notification);
  expect(document.querySelectorAll('.live-notif-card')).toHaveLength(1);
  mockHandlers.get('liveNotification')!({ ...notification, _id: 'after-return' });
  expect(document.querySelector('.live-notif-card:not(.live-notif-summary)')).not.toBeNull();
  window.dispatchEvent(new PageTransitionEvent('pagehide'));
  expect(jest.getTimerCount()).toBe(0);
  jest.useRealTimers();
});

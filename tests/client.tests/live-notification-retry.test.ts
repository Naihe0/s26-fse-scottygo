/** @jest-environment jsdom */
const mockDeliveryHandlers = new Map<string, (value?: unknown) => void>();
const mockRoom = jest.fn();
const mockCloseSocket = jest.fn();
jest.mock('socket.io-client', () => ({
  io: () => ({
    on: (name: string, handler: (value?: unknown) => void) =>
      mockDeliveryHandlers.set(name, handler),
    emit: mockRoom,
    connected: true,
    timeout: jest.fn().mockReturnThis(),
    disconnect: mockCloseSocket,
    connect: jest.fn()
  })
}));

test('retry a failed subscription list without waiting for the optional catalog; stop on 401', async () => {
  jest.useFakeTimers().setSystemTime(Date.UTC(2026, 11, 23));
  localStorage.setItem('token', 'token');
  const subscriptions = jest
    .fn()
    .mockResolvedValueOnce({ ok: false, status: 503 })
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({ payload: [{ routeId: '61C' }] })
    })
    .mockResolvedValueOnce({ ok: false, status: 401 });
  global.fetch = jest.fn((url) =>
    url === '/notifications/subscriptions'
      ? subscriptions()
      : new Promise(() => {})
  ) as typeof fetch;
  await import('../../client/scripts/components/live-notifications');
  document.dispatchEvent(new Event('DOMContentLoaded'));
  await jest.advanceTimersByTimeAsync(2_999);
  expect(mockRoom).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(10);
  expect(mockRoom).toHaveBeenCalledWith('subscribeRoute', { routeId: '61C' });
  mockDeliveryHandlers.get('liveNotification')!({
    routeId: '71D',
    vid: '4010',
    createdAt: new Date().toISOString(),
    message: 'Unsubscribed',
    changedFields: []
  });
  expect(document.querySelector('.live-notif-card')).toBeNull();
  mockDeliveryHandlers.get('disconnect')!();
  mockDeliveryHandlers.get('connect')!();
  // An older server may join without replying. A live connection still
  // checks subscriptions when the acknowledgement deadline is reached.
  const receipt = mockRoom.mock.calls.at(-1)![2];
  expect(typeof receipt).toBe('function');
  receipt(new Error('ack timed out'));
  await jest.advanceTimersByTimeAsync(70_000);
  expect(subscriptions).toHaveBeenCalledTimes(3);
  expect(mockCloseSocket).toHaveBeenCalledTimes(1);
  expect(jest.getTimerCount()).toBe(0);
  window.dispatchEvent(new PageTransitionEvent('pagehide'));
  localStorage.clear();
  jest.useRealTimers();
});

import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const origin = 'https://scottygo.example';
const change = {
  title: '61C cancelled', body: 'Next confirmed 61C at 9:20 AM ET',
  kind: 'ride-change', stopId: '7117', topic: 'trip-key'
};

function worker() {
  const events = new Map<string, (event: object) => void>();
  const showNotification = jest.fn().mockResolvedValue(undefined);
  const clients = { matchAll: jest.fn().mockResolvedValue([]), openWindow: jest.fn() };
  runInNewContext(readFileSync('client/ride-worker.js', 'utf8'), {
    URL, self: {
      addEventListener: (name: string, fn: (event: object) => void) => events.set(name, fn),
      location: { origin }, clients, registration: { showNotification }
    }
  });
  const dispatch = async (name: string, event: object) => {
    const waitUntil = jest.fn();
    events.get(name)!({ ...event, waitUntil });
    await waitUntil.mock.calls[0][0];
  };
  const push = (data: unknown) => dispatch('push', { data: { json: () => data } });
  const click = (data: unknown) => dispatch('notificationclick', { notification: { data, close: jest.fn() } });
  return { push, click, clients, showNotification, events };
}

test('the worker never caches transit calls and always displays a visible message', async () => {
  const { push, showNotification, events } = worker();
  expect(events.has('fetch')).toBe(false);
  await push(change);
  expect(showNotification).toHaveBeenCalledWith(change.title, {
    body: change.body, icon: '/ride-icon.png', data: { kind: 'ride-change', stopId: '7117' },
    tag: 'trip-key', renotify: true
  });
  await push(undefined);
  expect(showNotification).toHaveBeenLastCalledWith('ScottyGo', expect.objectContaining({ tag: 'scottygo' }));
});

test('after a network outage a suggestion past its walk deadline is replaced', async () => {
  const { push, showNotification } = worker();
  await push({ ...change, adviceUntil: Date.now() - 1 });
  expect(showNotification.mock.calls[0][1].body).toMatch(/too close/);
  expect(showNotification.mock.calls[0][1].body).not.toContain('9:20');
});

test('a warm notification tap focuses the correct map, leaving other ScottyGo pages intact', async () => {
  const { click, clients } = worker();
  const other = { url: origin + '/account', navigate: jest.fn() };
  const focus = jest.fn();
  const map = { url: origin + '/#/map?stop=5', navigate: jest.fn().mockResolvedValue({ focus }) };
  clients.matchAll.mockResolvedValue([other, map]);
  await click(change);
  expect(map.navigate).toHaveBeenCalledWith(origin + '/#/map?stop=7117');
  expect(focus).toHaveBeenCalled();
  expect(other.navigate).not.toHaveBeenCalled();
  expect(clients.openWindow).not.toHaveBeenCalled();
});

test('a cold start or lost window can open only the validated stop or settings', async () => {
  const { click, clients } = worker();
  clients.matchAll.mockResolvedValue([{ url: origin + '/', navigate: jest.fn().mockRejectedValue(new Error()) }]);
  await click(change);
  expect(clients.openWindow).toHaveBeenCalledWith(origin + '/#/map?stop=7117');
  await click({ ...change, stopId: '7&token=test', url: 'https://invalid.example' });
  await click({ kind: 'ride-test', stopId: '7117' });
  expect(clients.openWindow.mock.calls.slice(1)).toEqual([[origin + '/?alerts=lock'], [origin + '/?alerts=lock']]);
});

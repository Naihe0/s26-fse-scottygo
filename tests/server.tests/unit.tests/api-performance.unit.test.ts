import { EventEmitter } from 'node:events';
import { createServer, get } from 'node:http';
import express, { type Request, type Response } from 'express';
import { ApiPerformance } from '../../../server/services/api-performance.service';

const windowMs = 300_000;
const write = jest.fn();
let now = 0;
let monitor: ApiPerformance;

beforeEach(() => {
  jest.useFakeTimers();
  now = 0;
  write.mockReset();
  monitor = new ApiPerformance(write, () => now);
  monitor.start();
});
afterEach(() => {
  monitor.stop();
  jest.useRealTimers();
});

function pending(path: string) {
  const res = Object.assign(new EventEmitter(), {
    statusCode: 200,
    writableFinished: false
  });
  monitor.measure(
    {
      path,
      originalUrl: path + '?lat=42&search=private-word',
      ip: '192.0.2.9'
    } as Request,
    res as unknown as Response,
    () => {}
  );
  return res;
}
function request(path: string, duration = 1, status = 200) {
  const res = pending(path);
  now += duration;
  res.statusCode = status;
  res.writableFinished = true;
  res.emit('finish');
  res.emit('close');
}
const latest = () => JSON.parse(write.mock.calls.at(-1)![0]);

test('ignore idle windows, assets, health probes and diagnostics; stop releases the one timer', () => {
  monitor.start();
  expect(jest.getTimerCount()).toBe(1);
  for (const path of [
    '/',
    '/map.hash.js',
    '/notifications',
    '/auth',
    '/transit/health',
    '/TRANSIT/Health/',
    '/auth/',
    '/transit/memory/dashboard',
    '/transit/memory/samples'
  ])
    request(path);
  jest.advanceTimersByTime(windowMs * 3);
  expect(write).not.toHaveBeenCalled();
  request('/config');
  monitor.stop();
  expect(jest.getTimerCount()).toBe(0);
  jest.advanceTimersByTime(windowMs);
  expect(write).not.toHaveBeenCalled();
});

test('configured controller routes land in their groups while HTML pages stay out', () => {
  const routes = {
    account: [
      '/auth/validate',
      '/auth/users',
      '/auth/tokens',
      '/auth/tokens/user',
      '/auth/users/user',
      '/users/user',
      '/account/users',
      '/account/users/search',
      '/account/users/user',
      '/account/users/user/email',
      '/account/onboarding'
    ],
    arrivals: ['/transit/stops/123/predictions/'],
    nearby: ['/transit/stops/nearbyStops'],
    routes: [
      '/transit/routes',
      '/transit/routes/available',
      '/transit/routes/61C',
      '/transit/routes/61C/schedule',
      '/transit/stops/61C',
      '/transit/detours/61C/geometry',
      '/transit/detours/61C'
    ],
    vehicles: ['/transit/vehicles/61C'],
    bulk: ['/transit/bulk'],
    updates: ['/notifications/notifications', '/notifications/alerts'],
    reports: ['/notifications/reports'],
    saved: ['/notifications/subscriptions', '/notifications/subscriptions/61C'],
    search: ['/search', '/routes/search'],
    other: ['/config', '/transit/unknown', '/notifications/unknown']
  };
  for (const page of [
    '/',
    '/auth',
    '/account',
    '/subscriptions',
    '/notifications'
  ])
    request(page);
  for (const paths of Object.values(routes))
    for (const path of paths) request(path);
  jest.advanceTimersByTime(windowMs);
  const { groups } = latest();
  expect(Object.keys(groups).sort()).toEqual(Object.keys(routes).sort());
  for (const [group, paths] of Object.entries(routes))
    expect(groups[group].completed).toBe(paths.length);
});

test('10,000 distinct request paths produce bounded groups, no personal data and one line', () => {
  for (let i = 0; i < 10_000; i++) {
    const secret = 'rider-private-' + i;
    request(
      [
        '/transit/vehicles/' + secret,
        '/transit/stops/' + secret + '/predictions',
        '/users/' + secret,
        '/notifications/' + secret,
        '/transit/routes/' + secret + '/schedule'
      ][i % 5]
    );
  }
  for (const path of [
    '/transit/bulk',
    '/transit/stops/nearbystops',
    '/notifications/subscriptions/private',
    '/notifications/alerts',
    '/search',
    '/notifications/reports'
  ])
    request(path);
  expect(write).not.toHaveBeenCalled();
  jest.advanceTimersByTime(windowMs);
  expect(write).toHaveBeenCalledTimes(1);
  expect(write.mock.calls[0][0]).not.toMatch(/private|192\.0|lat=|rider|\//);
  expect(write.mock.calls[0][0].length).toBeLessThan(3000);
  const { groups } = latest();
  expect(Object.keys(groups).sort()).toEqual([
    'account',
    'arrivals',
    'bulk',
    'nearby',
    'other',
    'reports',
    'routes',
    'saved',
    'search',
    'updates',
    'vehicles'
  ]);
  for (const key of ['vehicles', 'arrivals', 'account', 'other', 'routes'])
    expect(groups[key].completed).toBe(2000);
  jest.advanceTimersByTime(windowMs * 2);
  expect(write).toHaveBeenCalledTimes(1);
});

test('count finished, interrupted and 5xx exactly once, in the window when they end', () => {
  const endpoint = '/notifications/reports';
  const broken = pending(endpoint);
  broken.statusCode = 503;
  broken.emit('close');
  broken.emit('finish');
  const other = pending('/search');
  other.emit('close');
  request(endpoint, 10, 201);
  request(endpoint, 11, 409);
  request(endpoint, 1250, 503);
  const late = pending(endpoint);
  jest.advanceTimersByTime(windowMs);
  const { groups } = latest();
  expect(groups.reports).toMatchObject({
    completed: 3,
    failed5xx: 1,
    interrupted: 1,
    maxMs: 1250,
    p95UpperMs: 1250,
    bins: [1, 1, 0, 0, 0, 0, 0, 1, 0, 0]
  });
  expect(groups.search).toMatchObject({
    completed: 0,
    interrupted: 1,
    p95UpperMs: null
  });
  late.writableFinished = true;
  late.emit('finish');
  late.emit('close');
  jest.advanceTimersByTime(windowMs);
  expect(latest().groups.reports).toMatchObject({
    completed: 1,
    failed5xx: 0,
    interrupted: 0
  });
  expect(latest().groups.search).toBeUndefined();
});

test('histogram reports a conservative p95 upper bound and overflow maximum', () => {
  for (let i = 0; i < 19; i++) request('/transit/bulk', i === 0 ? 1000 : 501);
  request('/transit/bulk', 6800.1);
  jest.advanceTimersByTime(windowMs);
  expect(latest().groups.bulk).toMatchObject({
    completed: 20,
    maxMs: 6801,
    p95UpperMs: 1000
  });
  request('/transit/bulk', 5100.2);
  jest.advanceTimersByTime(windowMs);
  expect(latest().groups.bulk).toMatchObject({ maxMs: 5101, p95UpperMs: 5101 });
});

test('real loopback requests preserve API responses and only publish an aggregate to the private writer', async () => {
  monitor.stop();
  jest.useRealTimers();
  const set = jest.spyOn(global, 'setInterval');
  const app = express();
  app.use(monitor.measure);
  app.get('/transit/vehicles/:id', (_req, res) => {
    res.status(503).json({ state: 'warming' });
  });
  app.get('/transit/health', (_req, res) => {
    res.json({ overall: true });
  });
  let disconnected!: () => void;
  const closed = new Promise<void>((resolve) => {
    disconnected = resolve;
  });
  app.get('/notifications/alerts', (_req, res) => {
    res.once('close', disconnected);
    res.write('incomplete');
  });
  const server = createServer(app);
  try {
    monitor.start();
    const flush = set.mock.calls.at(-1)![0] as () => void;
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve)
    );
    const address = server.address();
    if (!address || typeof address === 'string')
      throw Error('Missing loopback port');
    const base = 'http://127.0.0.1:' + address.port;
    const response = await fetch(
      base + '/transit/vehicles/PRIVATE?name=SECRET'
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ state: 'warming' });
    expect(await (await fetch(base + '/transit/health')).json()).toEqual({
      overall: true
    });
    await new Promise<void>((resolve, reject) => {
      get(base + '/Notifications/alerts/', (incoming) => {
        incoming.once('data', () => {
          incoming.destroy();
          resolve();
        });
      }).once('error', reject);
    });
    await closed;
    flush();
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0][0]).not.toMatch(/PRIVATE|SECRET/);
    expect(Object.keys(latest().groups).sort()).toEqual([
      'updates',
      'vehicles'
    ]);
    expect(latest().groups.updates).toMatchObject({
      completed: 0,
      failed5xx: 0,
      interrupted: 1
    });
    expect(latest().groups.vehicles).toMatchObject({
      completed: 1,
      failed5xx: 1,
      interrupted: 0
    });
  } finally {
    set.mockRestore();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

import express from 'express';
import { createServer, type Server } from 'node:http';
import { createECDH, randomBytes } from 'node:crypto';
import { connection } from 'mongoose';
import { MongoDB } from '../../../server/db/mongo.db';
import type { IPrediction } from '../../../common/transit.interface';
import { rideNetwork, rideRouter } from '../../../server/controllers/ride-alerts';
import { RideAlerts } from '../../../server/services/ride-alerts';
import { digest, type Delivery, type RideTarget } from '../../../server/services/ride-delivery';
import { startRide } from '../../../server/services/ride-watch';
import updates from '../../../server/services/trip-updates.service';
import alerts from '../../../server/services/alerts.service';
import gtfs from '../../../server/services/gtfs.service';

const target = (): RideTarget => ({
  kind: 'web', endpoint: 'https://web.push.apple.com/' + randomBytes(48).toString('base64url'),
  keys: { p256dh: createECDH('prime256v1').generateKeys().toString('base64url'),
    auth: randomBytes(16).toString('base64url') }
});
const terminal = target();
const secret = randomBytes(32).toString('hex');
const device = digest(secret);
const database = new MongoDB(process.env.TEST_DB_URL!);
const send = jest.fn<Promise<Delivery>, Parameters<typeof import('../../../server/services/ride-delivery').deliverRide>>();
const settings = {
  stopId: '7117', occurrenceId: JSON.stringify(['prt', 'test-61C', '', '', 7]),
  walkMinutes: 3, bufferMinutes: 2 as const
};
const row: IPrediction = {
  stopId: settings.stopId, occurrenceId: settings.occurrenceId, routeId: '61C',
  direction: 'INBOUND', destination: 'Downtown', minutes: 15,
  predictedArrivalTime: Date.now() + 15 * 60_000, isDelayed: false, vid: '235'
};
let rows: IPrediction[];
let worker: RideAlerts;
let other: RideAlerts;
let server: Server;
let base = '';
const jobs = () => connection.db!.collection<{ _id: string }>('rideAlerts');
const makeDue = async () => {
  await jobs().updateMany({ dueAt: { $exists: true } }, { $set: { dueAt: new Date(0) } });
};
const submit = (action: 'watch' | 'test', options: object = {}, id = secret, headers: Record<string, string> = {}) =>
  fetch(base + '/' + action, {
    method: 'POST',
    headers: { 'content-type': 'application/json', Authorization: 'Ride ' + id, ...headers },
    body: JSON.stringify({ target: terminal, ...settings, ...options })
  });

beforeAll(async () => {
  await database.connect();
});

beforeEach(async () => {
  await jobs().deleteMany({});
  rows = [row];
  jest.spyOn(gtfs, 'isLoaded').mockReturnValue(true);
  jest.spyOn(gtfs, 'getBoardingsOn').mockReturnValue([]);
  jest.spyOn(updates, 'getPredictions').mockImplementation(() => rows);
  jest.spyOn(updates, 'getLastFetched').mockImplementation(() => new Date());
  jest.spyOn(updates, 'isHealthy').mockReturnValue(true);
  jest.spyOn(alerts, 'isHealthy').mockReturnValue(true);
  send.mockReset().mockResolvedValue('accepted');
  worker = new RideAlerts(undefined, send);
  other = new RideAlerts(undefined, send);
  const app = express();
  app.set('trust proxy', 1);
  app.use('/ride-alerts', rideRouter(worker));
  server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Missing test server address');
  base = 'http://127.0.0.1:' + address.port + '/ride-alerts';
});
afterEach(async () => {
  jest.restoreAllMocks();
  await Promise.all([worker?.stop(), other?.stop()]);
  if (server) await new Promise<void>(resolve => server.close(() => resolve()));
});
afterAll(async () => {
  if (connection.db) await jobs().deleteMany({});
  await database.close();
});

test('config persists across restarts and only exposes the VAPID public key', async () => {
  const response = await fetch(base + '/config');
  const config = await response.json();
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(config).toEqual({ vapidKey: expect.stringMatching(/^[\w-]{87}$/), native: false, testDelaySeconds: 15 });
  expect(await other.config()).toEqual(config);
  const stored = await connection.db!.collection('ridePushConfig').findOne({});
  expect(JSON.stringify(stored)).not.toContain(config.vapidKey);
  expect((await jobs().indexes()).find(index => index.key.expiresAt)?.expireAfterSeconds).toBe(0);
});

test('authorization, body limits, enrollment restrictions and cross-origin checks fail closed', async () => {
  expect((await fetch(base)).status).toBe(401);
  expect((await submit('watch', {}, 'not-a-device')).status).toBe(401);
  expect((await submit('watch', {}, secret, { origin: 'https://invalid.example' })).status).toBe(403);
  expect((await submit('watch', { target: { kind: 'apns', token: 'aa'.repeat(32) } })).status).toBe(503);
  expect((await submit('watch', { extra: 'x'.repeat(6000) })).status).toBe(413);
  expect((await submit('watch', { target: { ...terminal, endpoint: 'https://localhost/' } })).status).toBe(400);
  expect((await submit('watch', { occurrenceId: 'invalid' })).status).toBe(400);
  expect((await submit('watch', { stopId: '111' })).status).toBe(409);
  expect(await jobs().countDocuments()).toBe(0);
});

test('a delayed self-test coexists with one watch, secrets stay private and clearing cancels both', async () => {
  const response = await submit('watch', { lat: 40, title: 'arbitrary', routeId: 'fake' });
  expect(response.status).toBe(202);
  expect((await submit('watch', { walkMinutes: 5 })).status).toBe(202);
  expect((await submit('test')).status).toBe(202);
  expect((await submit('test')).status).toBe(429);
  expect((await submit('watch', {}, 'b'.repeat(64))).status).toBe(423);
  await worker.tick();
  expect(send).not.toHaveBeenCalled();
  const data = await (await fetch(base, { headers: { Authorization: 'Ride ' + secret } })).json();
  expect(data).toMatchObject({ watch: { stopId: '7117', routeId: '61C', walkMinutes: 5 }, test: { state: 'queued' } });
  expect(await worker.status(digest('other'))).toEqual({});
  expect(await jobs().countDocuments()).toBe(2);
  const stored = JSON.stringify(await jobs().find({}).toArray()) + JSON.stringify(data);
  expect(stored).not.toMatch(/web\.push\.apple\.com|arbitrary|latitude|"lat"|p256dh/);
  expect(stored).not.toContain(secret);
  expect((await fetch(base, { method: 'DELETE', headers: { Authorization: 'Ride ' + secret } })).status).toBe(204);
  await makeDue();
  await worker.tick();
  expect(await other.status(device)).toEqual({});
  expect(send).not.toHaveBeenCalled();
});

test('only one rolling worker sends a due test and it erases the delivery target immediately', async () => {
  await worker.enroll(device, terminal);
  await makeDue();
  await Promise.all([worker.tick(), other.tick()]);
  await other.tick();
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][1]).toMatchObject({ kind: 'ride-test', title: expect.stringContaining('Test') });
  expect((await other.status(device)).test?.state).toBe('accepted');
  expect(await jobs().findOne({ _id: device + ':test' })).not.toHaveProperty('encrypted');
});

test('a cancelled visit is not sent twice after a restart, even if the row remains cancelled', async () => {
  await worker.enroll(device, terminal, startRide(settings, Date.now())!);
  rows = [{ ...row, notRunning: true, vid: undefined }];
  await makeDue();
  await Promise.all([worker.tick(), other.tick()]);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][1].title).toMatch(/61C.*cancelled/);
  expect(send.mock.calls[0][3]).toBeGreaterThan(60);
  expect((await worker.status(device)).watch?.delivery).toBe('accepted');
  await makeDue();
  await new RideAlerts(undefined, send).tick();
  expect(send).toHaveBeenCalledTimes(1);
});

test('a lost cancellation receipt still allows one correction after two separate live snapshots', async () => {
  const clock = Date.now();
  const observation = jest.spyOn(updates, 'observationTime').mockReturnValue(clock - 10_000);
  await worker.enroll(device, terminal, startRide(settings, clock)!);
  rows = [{ ...row, notRunning: true }];
  send.mockRejectedValueOnce(new Error('connection dropped after request'));
  await makeDue();
  await worker.tick();
  expect((await worker.status(device)).watch?.delivery).toBe('retrying');
  expect((await worker.status(device)).watch).not.toHaveProperty('notified');
  rows = [row];
  observation.mockReturnValue(clock - 5_000);
  for (const runner of [other, worker]) {
    await makeDue();
    await runner.tick();
  }
  expect(send).toHaveBeenCalledTimes(1);
  observation.mockReturnValue(clock);
  await makeDue();
  await Promise.all([other.tick(), worker.tick()]);
  await makeDue();
  await worker.tick();
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1][1].title).toContain('listed again');
  expect(send.mock.calls[1][2]).toEqual(send.mock.calls[0][2]);
  expect((await worker.status(device)).watch?.delivery).toBe('accepted');
});

test('a replacement worker recovers an in-flight cancellation even when the previous send never recorded a receipt', async () => {
  const clock = Date.now();
  const observation = jest.spyOn(updates, 'observationTime').mockReturnValue(clock - 10_000);
  await worker.enroll(device, terminal, startRide(settings, clock)!);
  rows = [{ ...row, notRunning: true }];
  // Simulate an expired lease after sending but before committing the result.
  send.mockImplementationOnce(async () => {
    await jobs().updateOne({ _id: device + ':watch' }, { $unset: { lease: '' } });
    return 'accepted';
  });
  await makeDue();
  await worker.tick();
  rows = [row];
  for (const at of [clock - 5_000, clock]) {
    observation.mockReturnValue(at);
    await makeDue();
    await other.tick();
  }
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1][1].title).toContain('listed again');
});

test('retry beyond four attempts, retain topic and recompute data, then stop on a revoked subscription', async () => {
  await worker.enroll(device, terminal, startRide(settings, Date.now())!);
  rows = [{ ...row, notRunning: true }];
  send.mockResolvedValue({ retryAfterMs: 65_000 });
  for (let attempt = 0; attempt < 5; attempt++) {
    await makeDue();
    await worker.tick();
    expect((await worker.status(device)).watch?.delivery).toBe('retrying');
    expect(await jobs().countDocuments({ dueAt: { $gt: new Date(Date.now() + 63_000) } })).toBe(1);
  }
  expect(new Set(send.mock.calls.map(args => args[2])).size).toBe(1);
  rows = [row];
  await makeDue();
  await worker.tick();
  expect(send).toHaveBeenCalledTimes(5);
  rows = [{ ...row, notRunning: true }];
  send.mockResolvedValue('invalid');
  await makeDue();
  await worker.tick();
  expect((await worker.status(device)).watch?.delivery).toBe('failed');
  expect(await jobs().findOne({ _id: device + ':watch' })).not.toHaveProperty('encrypted');
  await makeDue();
  await other.tick();
  expect(send).toHaveBeenCalledTimes(6);
});

test('expiry is enforced before TTL cleanup and a late acknowledgment cannot erase a replacement', async () => {
  await worker.enroll(device, terminal);
  await jobs().updateMany({}, { $set: { expiresAt: new Date(0), dueAt: new Date(0) } });
  await worker.tick();
  expect(send).not.toHaveBeenCalled();
  expect(await worker.status(device)).toEqual({});
  const current = startRide(settings, Date.now())!;
  await worker.enroll(device, terminal, current);
  rows = [{ ...row, notRunning: true }];
  send.mockImplementationOnce(async () => {
    await other.enroll(device, terminal, { ...current, walkMinutes: 12 });
    return 'accepted';
  });
  await makeDue();
  await worker.tick();
  expect((await worker.status(device)).watch).toMatchObject({ state: 'listed', walkMinutes: 12 });
});

test('bounded test capacity preserves room for real riders and uses one trusted proxy hop', async () => {
  for (let n = 0; n < 24; n++)
    expect(await worker.enroll(digest(String(n)), target())).toBe('enrolled');
  expect(await worker.enroll(device, terminal)).toBe('full');
  const forwarded = { 'x-forwarded-for': '192.0.2.2, 203.0.113.1' };
  for (let n = 0; n < 30; n++) expect((await submit('watch', {}, 'x', forwarded)).status).toBe(401);
  expect((await submit('watch', {}, secret, { 'x-forwarded-for': '192.0.2.8, 203.0.113.1' })).status).toBe(429);
  expect((await submit('watch', {}, secret, { 'x-forwarded-for': '192.0.2.2, 203.0.113.3' })).status).toBe(202);
});

test('shared Render edge addresses resolve to separate client networks and IPv6 rotates within one quota', async () => {
  const edge = '203.0.113.3';
  const first = rideNetwork(edge, '192.0.2.1, ' + edge, '192.0.2.1');
  const second = rideNetwork(edge, '192.0.2.2, ' + edge, '192.0.2.2');
  expect(first).not.toEqual(second);
  expect(rideNetwork(edge, '192.0.2.2, ' + edge, '192.0.2.9')).toEqual(edge);
  expect(rideNetwork(edge, '192.0.2.2, ' + edge)).toEqual(edge);
  expect(rideNetwork('::ffff:192.0.2.1')).toEqual(first);
  expect(rideNetwork('2001:db8:1:4::1')).toBe(rideNetwork('2001:db8:1:4:ab:cd::2'));
  for (let n = 0; n < 8; n++)
    expect(await worker.enroll(digest('n' + n), target(), undefined, 'quota-a')).toBe('enrolled');
  expect(await worker.enroll(device, terminal, undefined, 'quota-a')).toBe('limited');
  expect(await worker.enroll(device, terminal, undefined, 'quota-b')).toBe('enrolled');
});

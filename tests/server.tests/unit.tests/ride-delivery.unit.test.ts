import { EventEmitter } from 'node:events';
import { createECDH, generateKeyPairSync, randomBytes } from 'node:crypto';
import { connect, type ClientHttp2Session } from 'node:http2';
import jwt from 'jsonwebtoken';
import { generateVAPIDKeys } from 'web-push';
import {
  closeAppleConnection, deliverRide, deliveryStatus, readTarget, seal,
  supportsNative, unseal, type RideTarget
} from '../../../server/services/ride-delivery';
import { testNotice } from '../../../server/services/ride-watch';

jest.mock('node:http2', () => ({ connect: jest.fn() }));
const token = 'af'.repeat(32);
const web = {
  kind: 'web' as const, endpoint: 'https://web.push.apple.com/' + 'A'.repeat(70),
  keys: { p256dh: createECDH('prime256v1').generateKeys().toString('base64url'),
    auth: randomBytes(16).toString('base64url') }
};

afterEach(() => {
  closeAppleConnection();
  jest.useRealTimers();
  jest.restoreAllMocks();
  delete process.env.APNS_PRIVATE_KEY;
  delete process.env.APNS_KEY_ID;
  delete process.env.APNS_TEAM_ID;
});

test('only trusted HTTPS push services, plausible keys, device tokens and exact paths are accepted', () => {
  expect(readTarget({ ...web, url: 'https://example.org', body: 'x' })).toEqual(web);
  const path = 'p'.repeat(70);
  for (const prefix of ['https://fcm.googleapis.com/fcm/send/', 'https://updates.push.services.mozilla.com/wpush/v2/'])
    expect(readTarget({ ...web, endpoint: prefix + path })).toBeDefined();
  for (const prefix of [
    'http://web.push.apple.com/', 'https://web.push.apple.com.evil.invalid/',
    'https://web.push.apple.com:8080/', 'https://web.push.apple.com/?',
    'https://web.push.apple.com@localhost/', 'https://127.0.0.1/', 'https://fcm.googleapis.com/other/',
    'https://updates.push.services.mozilla.com/wpush/v2/../../', 'https://web.push.apple.com/#'
  ]) expect(readTarget({ ...web, endpoint: prefix + path })).toBeUndefined();
  expect(readTarget({ ...web, keys: { ...web.keys, p256dh: 'A'.repeat(87) } })).toBeUndefined();
  expect(readTarget({ ...web, keys: { ...web.keys, auth: 'invalid' } })).toBeUndefined();
  expect(readTarget({ kind: 'apns', token })).toEqual({ kind: 'apns', token });
  expect(readTarget({ kind: 'apns', token: token + '/other' })).toBeUndefined();
});

test('stored credentials are authenticated, randomized and tied to a single record', () => {
  const value = seal('one', web);
  expect(value).not.toContain(web.endpoint);
  expect(seal('one', web)).not.toBe(value);
  expect(unseal<RideTarget>('one', value)).toEqual(web);
  expect(() => unseal('two', value)).toThrow();
  expect(() => unseal('one', value.slice(0, -5))).toThrow();
});

test('provider response classes separate retry, revocation and permanent failure', () => {
  expect(deliveryStatus(201)).toBe('accepted');
  expect(deliveryStatus(404)).toBe('invalid');
  expect(deliveryStatus(410, true)).toBe('invalid');
  expect(deliveryStatus(400, true, 'BadDeviceToken')).toBe('invalid');
  expect(deliveryStatus(403)).toBe('failed');
  expect(deliveryStatus(503)).toBe('retry');
  expect(deliveryStatus(429, false, undefined, '38')).toEqual({ retryAfterMs: 38_000 });
});

test('web push uses VAPID and encrypted body, refuses redirects and honors the provider retry delay', async () => {
  const push = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response('', { status: 429, headers: { 'retry-after': '70' } })
  );
  const keys = generateVAPIDKeys();
  expect(await deliverRide(web, testNotice, 'abc', 60, keys)).toEqual({ retryAfterMs: 70_000 });
  const [url, options] = push.mock.calls[0];
  expect(url).toBe(web.endpoint);
  expect(options?.redirect).toBe('error');
  const headers = new Headers(options?.headers);
  expect(headers.get('content-encoding')).toBe('aes128gcm');
  expect(headers.get('ttl')).toBe('60');
  expect(headers.get('topic')).toBe('abc');
  expect(headers.get('authorization')).toMatch(/^vapid /);
  expect(Buffer.from(options!.body as Uint8Array).toString()).not.toContain('61C');
});

test('signed APNs alert uses the production topic and Expo data shape without relying on a background task', async () => {
  expect(supportsNative()).toBe(false);
  const key = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  process.env.APNS_PRIVATE_KEY = key.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().replace(/\n/g, '\\n');
  process.env.APNS_KEY_ID = 'KEY0000001';
  process.env.APNS_TEAM_ID = 'TEAM000001';
  expect(supportsNative()).toBe(true);
  let payload = '';
  const events = new EventEmitter();
  const stream = Object.assign(events, {
    setEncoding: jest.fn(),
    end: (body: string) => {
      payload = body;
      events.emit('response', { ':status': 200 });
      events.emit('end');
      events.emit('close');
    }
  });
  const request = jest.fn(() => stream);
  const session = Object.assign(new EventEmitter(), { request, setTimeout: jest.fn(), close: jest.fn() });
  jest.mocked(connect).mockReturnValue(session as unknown as ClientHttp2Session);
  const notice = { kind: 'ride-change' as const, stopId: '7117', title: '61C cancelled',
    body: 'Check live arrivals', adviceUntil: Date.now() + 60_000 };
  const result = await deliverRide({ kind: 'apns', token }, notice, 'one', 120,
    { publicKey: '', privateKey: '' });
  expect(result).toBe('accepted');
  expect(connect).toHaveBeenCalledWith('https://api.push.apple.com');
  const headers = (request.mock.calls[0] as unknown as [Record<string, string>])[0];
  expect(headers).toMatchObject({
    ':method': 'POST', ':path': '/3/device/' + token, 'apns-topic': 'com.naihe0.scottygo',
    'apns-priority': '10', 'apns-push-type': 'alert', 'apns-collapse-id': 'one'
  });
  expect(Number(headers['apns-expiration'])).toBeGreaterThan(Date.now() / 1000 + 117);
  expect(jwt.verify(headers.authorization.slice(7), key.publicKey, { algorithms: ['ES256'] }))
    .toMatchObject({ iss: 'TEAM000001' });
  expect(JSON.parse(payload)).toEqual({
    aps: { alert: { title: notice.title, body: expect.stringMatching(/^As of .* ET · Check live arrivals$/) },
      sound: 'default', 'thread-id': 'scottygo' },
    body: { kind: 'ride-change', stopId: '7117' }
  });
});

test('APNs timeout discards the half-open connection and retries on a new session', async () => {
  jest.useFakeTimers();
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  process.env.APNS_PRIVATE_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  process.env.APNS_KEY_ID = 'KEY0000001';
  process.env.APNS_TEAM_ID = 'TEAM000001';
  const drop = jest.fn();
  const session = (ack: boolean) => Object.assign(new EventEmitter(), {
    request() {
      const events = new EventEmitter();
      return Object.assign(events, {
        setEncoding: jest.fn(), end() {
          if (!ack) return;
          events.emit('response', { ':status': 200 });
          events.emit('end');
          events.emit('close');
        }
      });
    },
    destroy: drop, setTimeout: jest.fn(), close: jest.fn()
  }) as unknown as ClientHttp2Session;
  jest.mocked(connect).mockReturnValueOnce(session(false)).mockReturnValueOnce(session(true));
  const deliver = () => deliverRide({ kind: 'apns', token }, testNotice, 'test', 60,
    { publicKey: '', privateKey: '' });
  const stalled = deliver();
  await jest.advanceTimersByTimeAsync(8_000);
  expect(await stalled).toBe('uncertain');
  expect(drop).toHaveBeenCalledTimes(1);
  expect(await deliver()).toBe('accepted');
  expect(connect).toHaveBeenCalledTimes(2);
});

import { createCipheriv, createDecipheriv, createHash, createHmac, ECDH, randomBytes } from 'node:crypto';
import { connect, type ClientHttp2Session } from 'node:http2';
import jwt from 'jsonwebtoken';
import { generateRequestDetails, type PushSubscription, type VapidKeys } from 'web-push';
import { departureClock } from '../../common/departure-alternative';
import type { RideNotice } from '../../common/ride-alerts';
import { HOST, JWT_KEY } from '../env';

export type RideTarget = ({ kind: 'web' } & PushSubscription) | { kind: 'apns'; token: string };
export type Delivery = 'accepted' | 'invalid' | 'retry' | 'uncertain' | 'failed' | { retryAfterMs: number };

const storageKey = createHmac('sha256', process.env.RIDE_STORAGE_KEY || JWT_KEY)
  .update('scottygo/ride-alerts/storage/v1').digest();
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
// Non-reversible network quota identifier, retained only for the job lifetime.
export const networkTag = (network: string) =>
  createHmac('sha256', storageKey).update('ride-quota/' + network).digest('base64url');

// Store opaque credentials only. Bind each value to its own document.
export function seal(id: string, value: RideTarget | VapidKeys): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', storageKey, iv);
  cipher.setAAD(Buffer.from(id));
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}

export function unseal<T extends RideTarget | VapidKeys>(id: string, encrypted: string): T {
  const data = Buffer.from(encrypted, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', storageKey, data.subarray(0, 12));
  decipher.setAuthTag(data.subarray(12, 28));
  decipher.setAAD(Buffer.from(id));
  return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8'));
}

// Treat web push endpoints as untrusted input, never as arbitrary request URLs.
const pushPath = /^https:\/\/(?:web\.push\.apple\.com\/|fcm\.googleapis\.com\/(?:fcm|wp)\/send\/|updates\.push\.services\.mozilla\.com\/wpush\/v[12]\/)[\w.:~=-]{12,1400}$/;
export function readTarget(raw: unknown): RideTarget | undefined {
  if (!raw || typeof raw !== 'object') return;
  const { kind, token, endpoint, keys } = raw as Record<string, unknown>;
  if (kind === 'apns' && typeof token === 'string' && /^(?:[a-fA-F0-9]{2}){16,100}$/.test(token))
    return { kind, token: token.toLowerCase() };
  if (kind !== 'web' || typeof endpoint !== 'string' || !pushPath.test(endpoint) ||
      !keys || typeof keys !== 'object') return;
  const { p256dh, auth } = keys as Record<string, unknown>;
  if (typeof p256dh !== 'string' || !/^[\w-]{87}$/.test(p256dh) ||
      typeof auth !== 'string' || !/^[\w-]{22}$/.test(auth)) return;
  try {
    const key = Buffer.from(p256dh, 'base64url');
    if (key[0] !== 4 || key.toString('base64url') !== p256dh ||
        Buffer.from(auth, 'base64url').toString('base64url') !== auth) return;
    ECDH.convertKey(key, 'prime256v1');
    return { kind, endpoint, keys: { p256dh, auth } };
  } catch {
    return;
  }
}

const TIMEOUT = 8_000;
const BUNDLE_ID = 'com.naihe0.scottygo';
const APNS = process.env.APNS_ENVIRONMENT === 'sandbox'
  ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com';
let bearer: { token: string; until: number } | undefined;

function appleAuthorization(): string | undefined {
  const { APNS_TEAM_ID, APNS_KEY_ID, APNS_PRIVATE_KEY } = process.env;
  if (!APNS_TEAM_ID || !APNS_KEY_ID || !APNS_PRIVATE_KEY) return;
  if (!bearer || bearer.until <= Date.now()) {
    const token = jwt.sign({ iss: APNS_TEAM_ID }, APNS_PRIVATE_KEY.replace(/\\n/g, '\n'), {
      algorithm: 'ES256', keyid: APNS_KEY_ID
    });
    bearer = { token, until: Date.now() + 45 * 60_000 };
  }
  return bearer.token;
}

export function supportsNative(): boolean {
  try { return !!appleAuthorization(); } catch { return false; }
}

export function deliveryStatus(status: number, native = false, reason?: string, after?: string | null): Delivery {
  if (status >= 200 && status < 300) return 'accepted';
  if (status === 410 || (!native && status === 404) ||
      (native && (reason === 'BadDeviceToken' || reason === 'DeviceTokenNotForTopic'))) return 'invalid';
  if (status === 408 || status === 429 || status >= 500) {
    if (after) {
      const delay = /^\d+$/.test(after) ? Number(after) * 1000 : Date.parse(after) - Date.now();
      if (Number.isFinite(delay) && delay > 0) return { retryAfterMs: delay };
    }
    return 'retry';
  }
  return 'failed';
}

let appleSession: ClientHttp2Session | undefined;
function appleConnection() {
  if (!appleSession || appleSession.closed || appleSession.destroyed) {
    const session = connect(APNS);
    session.on('error', () => session.destroy());
    session.setTimeout(60_000, () => session.close());
    appleSession = session;
  }
  return appleSession;
}

export function closeAppleConnection() {
  appleSession?.close();
  appleSession = undefined;
}

async function sendApple(token: string, notice: RideNotice, topic: string, ttl: number): Promise<Delivery> {
  const authorization = appleAuthorization();
  if (!authorization) return 'failed';
  // APNs may deliver much later. Timestamp the estimate in the visible
  // content itself because iOS may display it without running our code.
  const body = notice.adviceUntil === undefined ? notice.body :
    'As of ' + departureClock(Date.now()) + ' ET · ' + notice.body;
  const payload = JSON.stringify({
    aps: { alert: { title: notice.title, body }, sound: 'default', 'thread-id': 'scottygo' },
    // expo-notifications maps userInfo.body to content.data on iOS.
    body: { kind: notice.kind, stopId: notice.stopId }
  });
  return new Promise<Delivery>((resolve) => {
    const session = appleConnection();
    const stream = session.request({
      ':method': 'POST', ':path': '/3/device/' + token,
      authorization: 'bearer ' + authorization, 'apns-topic': BUNDLE_ID,
      'apns-push-type': 'alert', 'apns-priority': '10', 'apns-collapse-id': topic,
      'apns-expiration': String(Math.floor(Date.now() / 1000) + ttl),
      'content-type': 'application/json'
    });
    const timeout = setTimeout(() => {
      if (appleSession === session) appleSession = undefined;
      session.destroy();
      resolve('uncertain');
    }, TIMEOUT);
    let code = 0;
    let after: string | undefined;
    let response = '';
    stream.setEncoding('utf8');
    stream.on('response', headers => {
      code = Number(headers[':status']);
      after = headers['retry-after'];
    });
    stream.on('data', chunk => { response += chunk; });
    stream.on('error', () => resolve('uncertain'));
    stream.on('close', () => { clearTimeout(timeout); resolve('uncertain'); });
    stream.on('end', () => {
      let reason: string | undefined;
      try { if (response) reason = JSON.parse(response).reason; } catch { /* HTTP status still applies. */ }
      if (reason === 'ExpiredProviderToken') {
        bearer = undefined;
        return resolve('retry');
      }
      resolve(code ? deliveryStatus(code, true, reason, after) : 'uncertain');
    });
    stream.end(payload);
  });
}

export async function deliverRide(
  target: RideTarget, notice: RideNotice, topic: string, ttl: number, keys: VapidKeys
): Promise<Delivery> {
  if (target.kind === 'apns') return sendApple(target.token, notice, topic, ttl);
  const subject = HOST.startsWith('https://') ? HOST : 'https://scottygo-ningrui.onrender.com';
  const details = generateRequestDetails(target, JSON.stringify({ ...notice, topic }), {
    vapidDetails: { ...keys, subject }, TTL: ttl, urgency: 'high', topic
  });
  const response = await fetch(details.endpoint, {
    method: details.method, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT),
    headers: Object.fromEntries(Object.entries(details.headers).map(([k, v]) => [k, String(v)])),
    body: details.body ? new Uint8Array(details.body) : undefined
  });
  await response.body?.cancel().catch(() => {});
  return deliveryStatus(response.status, false, undefined, response.headers.get('retry-after'));
}

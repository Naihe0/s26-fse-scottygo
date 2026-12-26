import express, { type RequestHandler, type ErrorRequestHandler } from 'express';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';
import { ENV } from '../env';
import { rideAlerts, type RideAlerts } from '../services/ride-alerts';
import { digest, networkTag, readTarget, supportsNative } from '../services/ride-delivery';
import { rideSettings, startRide } from '../services/ride-watch';

// Short-lived, bounded counters. The database also enforces one test and
// one departure per target across all running instances.
function limiter(limit: number) {
  const counters = new Map<string, { until: number; used: number }>();
  return (id: string) => {
    const now = Date.now();
    const entry = counters.get(id);
    if (entry && entry.until > now) return ++entry.used <= limit;
    if (counters.size >= 4_096) {
      for (const [key, value] of counters) if (value.until <= now) counters.delete(key);
      if (counters.size >= 4_096) return false;
    }
    counters.set(id, { until: now + 60_000, used: 1 });
    return true;
  };
}

// Render terminates requests behind Cloudflare. Accept its client address
// only when corroborated by the ingress end of the forwarding chain.
export function rideNetwork(ip: string, forwarded?: string, edge?: string): string {
  const hops = forwarded?.split(',').slice(-2).map(hop => hop.trim());
  const selected = edge && isIP(edge) && hops?.includes(edge) ? edge : ip;
  if (!isIP(selected)) return 'unknown';
  const address = ipaddr.process(selected);
  if (address.kind() === 'ipv4') return address.toString();
  return Buffer.from(address.toByteArray().slice(0, 8)).toString('hex');
}

export function rideRouter(service: RideAlerts = rideAlerts) {
  const router = express.Router();
  const reads = limiter(180);
  const writes = limiter(30);
  const tests = limiter(1);
  const authorize: RequestHandler = (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    const origin = req.get('origin');
    // Native requests have no Origin. Never accept cross-site browser writes.
    if (origin && !['https://' + req.get('host'), 'http://' + req.get('host')].includes(origin))
      return res.sendStatus(403);
    const edge = ENV === 'RENDER' && req.get('cf-ray') ? req.get('cf-connecting-ip') : undefined;
    const network = rideNetwork(req.ip ?? '', req.get('x-forwarded-for'), edge);
    if (!(req.method === 'GET' ? reads : writes)(network)) return res.sendStatus(429);
    res.locals.network = networkTag(network);
    if (req.method === 'GET' && req.path === '/config') return next();
    const header = req.get('authorization')?.match(/^Ride ([0-9a-f]{64})$/);
    if (!header) return res.sendStatus(401);
    res.locals.device = digest(header[1]);
    next();
  };
  router.use(authorize, express.json({ limit: '5kb', inflate: false }));
  router.get('/config', (_req, res, next) => {
    service.config().then(value => res.json(value)).catch(next);
  });
  router.get('/', (_req, res, next) => {
    service.status(res.locals.device).then(value => res.json(value)).catch(next);
  });
  router.delete('/', (_req, res, next) => {
    service.clear(res.locals.device).then(() => res.sendStatus(204)).catch(next);
  });
  router.post(['/test', '/watch'], (req, res, next) => {
    const target = readTarget(req.body?.target);
    if (!target) return res.sendStatus(400);
    if (target.kind === 'apns' && !supportsNative()) return res.sendStatus(503);
    const testing = req.path === '/test';
    const input = !testing && rideSettings(req.body);
    if (!testing && !input) return res.sendStatus(400);
    const watch = input ? startRide(input, Date.now()) : undefined;
    if (!testing && !watch) return res.sendStatus(409);
    if (testing && !tests(digest(target.kind === 'web' ? target.endpoint : target.token)))
      return res.sendStatus(429);
    service.enroll(res.locals.device, target, watch, res.locals.network).then(result =>
      res.sendStatus({ enrolled: 202, limited: 429, full: 507, linked: 423 }[result])
    ).catch(next);
  });
  const fail: ErrorRequestHandler = (err, _req, res, _next) => {
    // Do not pass parser errors (which may contain the request body) to a logger.
    res.sendStatus([400, 413, 415].includes(err?.status) ? err.status : 503);
  };
  router.use(fail);
  return router;
}

// Closed to external hosts by design. Compile with tsc --outDir .server.debug/c1 first.
import { fork } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { Agent, request } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { io } from 'socket.io-client';
import jwt from 'jsonwebtoken';

const { values } = parseArgs({
  options: Object.fromEntries(
    Object.entries({
      users: '100,250,500',
      seconds: '60',
      warmup: '10',
      profile: 'mixed',
      bulk: 'identity',
      port: '27019',
      repeat: '1'
    }).map(([key, value]) => [key, { type: 'string', default: value }])
  )
});
function count(input, max) {
  const n = Number(input);
  if (!Number.isInteger(n) || n < 1 || n > max) throw Error('Invalid count: ' + input);
  return n;
}
const users = values.users.split(',').map((n) => count(n, 10000));
const profile = values.profile;
const bulkMode = values.bulk;
if (!['identity', 'gzip', 'revalidate'].includes(bulkMode))
  throw Error('Invalid bulk mode');
if (bulkMode !== 'identity' && !['mixed', 'single', 'no-search'].includes(profile))
  throw Error('This profile does not request bulk data');
if (!['mixed', 'single', 'warm', 'no-search', 'tracking', 'idle'].includes(profile))
  throw Error('Invalid profile');
const seconds = count(values.seconds, 600);
const warmup = count(values.warmup, 120);
const repeat = count(values.repeat, 60);
const members = (n) => (profile === 'idle' ? n : Math.ceil(n / 4));
const key = randomBytes(32).toString('hex');
const child = fork(
  new URL('./server.mjs', import.meta.url),
  ['.server.debug/c1', String(count(values.port, 65535)), String(members(Math.max(...users)))],
  {
    execArgv: ['--max-old-space-size=320', '--expose-gc'],
    env: {
      NODE_ENV: 'test',
      ENV: 'LOCAL',
      STAGE: 'DEV',
      BIND_ADDRESS: '127.0.0.1',
      JWT_KEY: key,
      INITIAL_ADMIN_PASSWORD: randomBytes(24).toString('hex')
    },
    stdio: ['ignore', 'ignore', 'inherit', 'ipc']
  }
);
const exited = once(child, 'exit');
async function control(command) {
  if (!child.connected) throw Error('Server unavailable');
  const stop = new AbortController();
  const reply = once(child, 'message', { signal: stop.signal });
  const stopped = once(child, 'exit', { signal: stop.signal });
  if (command) child.send(command);
  try {
    const result = await Promise.race([reply, stopped]);
    if (child.exitCode !== null || child.signalCode) throw Error('Server stopped');
    return result[0];
  } finally {
    stop.abort();
  }
}
const agent = new Agent({
  keepAlive: true,
  timeout: 3000,
  maxSockets: 512,
  maxFreeSockets: 128
});
const sockets = [];
const deliveries = new Set();
let bulkSample;
let base,
  pushes = [],
  lost = 0,
  reportIndex = 0;
async function connect(i) {
  const user = 'member' + i;
  const token = jwt.sign({ userId: user, username: user, tokenVersion: 0 }, key);
  const socket = io(base, {
    transports: ['websocket'],
    auth: { token },
    forceNew: true,
    reconnection: false
  });
  sockets.push({ socket, token });
  socket.on('liveNotification', (event) => {
    pushes.push(Date.now() - Date.parse(event.createdAt));
    deliveries.add(i + '/' + event._id);
  });
  socket.on('disconnect', (reason) => {
    if (reason !== 'io client disconnect') lost++;
  });
  await new Promise((resolve, reject) => {
    socket.once('connect_error', reject);
    socket.once('connect', resolve);
  });
  socket.emit('subscribeRoute', { routeId: '61C' });
}
async function resize(n) {
  while (sockets.length > n) sockets.pop().socket.disconnect();
  while (sockets.length < n) {
    const start = sockets.length;
    await Promise.all(
      Array.from({ length: Math.min(n - start, 25) }, (_, i) => connect(start + i))
    );
    await sleep(100);
  }
  await sleep(250);
}

const queries = ['61C', 'Forbes', 'Fifth Ave', 'Campus', '7001'];

// Decode the fixture once outside the measured windows. During the run,
// compare every compressed response byte-for-byte without measuring gunzip.
async function sampleBulk() {
  const body = await new Promise((resolve, reject) => {
    const req = request(base + '/transit/bulk?format=compact', {
      agent,
      headers: { 'Accept-Encoding': 'gzip' },
      signal: AbortSignal.timeout(10000)
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        bytes: Buffer.concat(chunks)
      }));
    });
    req.on('error', reject);
    req.end();
  });
  const etag = body.headers.etag;
  if (body.status !== 200 || !etag || body.headers['content-encoding'] !== 'gzip')
    throw Error('Expected a versioned gzip response');
  const raw = gunzipSync(body.bytes);
  const result = JSON.parse(raw.toString());
  if (result.name !== 'BulkDataRetrieved' || result.payload.routes.length !== 101 ||
      !result.payload.patterns['61C'] || !result.payload.routeStops['61C:INBOUND'])
    throw Error('Invalid transit fixture');
  return { etag, bytes: body.bytes, rawBytes: raw.length };
}
const valid = {
  vehicles: (v) => v.feed?.healthy && v.payload?.length === 8,
  arrivals: (v) => v.metadata?.state === 'ready' && v.payload?.length === 2,
  search: (v) => v.payload?.routes?.length || v.payload?.stops?.length,
  alerts: (v) => v.payload?.length === 16,
  inbox: (v) => Array.isArray(v.payload),
  report: (v) => v.name === 'ReportSubmitted' && v.payload?._id
};
const percentile = (a, p) => (a.length ? Math.ceil(a[Math.ceil(p * a.length) - 1]) : null);
function summary(samples) {
  samples.sort((a, b) => a - b);
  return {
    count: samples.length,
    p50: percentile(samples, 0.5),
    p95: percentile(samples, 0.95),
    p99: percentile(samples, 0.99),
    max: percentile(samples, 1)
  };
}

// Open-loop schedule. Charge latency from the intended start, including any
// queuing in the driver. Record missed demand instead of slowing the clock.
async function run(n, duration) {
  const initial = await control('begin');
  const cpu = process.cpuUsage();
  if (initial.room !== members(n) || initial.sockets !== members(n))
    throw Error('Room not ready');
  pushes = [];
  deliveries.clear();
  const samples = {},
    errors = {},
    late = [],
    responses = [],
    pending = new Set();
  let bytes = 0,
    bulkBytes = 0,
    peakActive = 0;
  const fail = (reason) => {
    errors[reason] = (errors[reason] ?? 0) + 1;
  };
  function issue(name, path, due, body, token) {
    if (pending.size >= 512) {
      fail('overload');
      return;
    }
    const dispatched = performance.now();
    const result = new Promise((done) => {
      const headers = token
        ? { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }
        : {};
      const sample = name === 'bulk' && bulkSample;
      if (sample) {
        headers['Accept-Encoding'] = 'gzip';
        if (bulkMode === 'revalidate') headers['If-None-Match'] = sample.etag;
      }
      const req = request(
        base + path,
        { agent, headers, method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(5000) },
        (res) => {
          let identical = true,
            text = '',
            size = 0;
          res.on('data', (chunk) => {
            if (sample) {
              identical &&= chunk.equals(sample.bytes.subarray(size, size + chunk.length));
            } else if (name !== 'bulk' || !text) text += chunk.toString();
            size += chunk.length;
          });
          res.on('error', () => done('response'));
          res.on('end', () => {
            bytes += size;
            if (name === 'bulk') bulkBytes = size;
            if (sample) {
              const validBody = bulkMode === 'revalidate'
                ? res.statusCode === 304 && size === 0
                : res.statusCode === 200 && res.headers['content-encoding'] === 'gzip' &&
                  identical && size === sample.bytes.length;
              return done(validBody && res.headers.etag === sample.etag ? null : 'bulk:representation');
            }
            if (res.statusCode !== (body ? 201 : 200))
              return done(name + ':' + res.statusCode);
            try {
              const ok =
                name === 'bulk'
                  ? text.includes('BulkDataRetrieved') &&
                    size > 500000 &&
                    size === Number(res.headers['content-length'])
                  : valid[name](JSON.parse(text));
              done(ok ? null : name + ':payload');
            } catch {
              done(name + ':invalid');
            }
          });
        }
      );
      req.on('error', (err) => done(name + ':' + err.code));
      req.end(body && JSON.stringify(body));
    }).then((error) => {
      pending.delete(result);
      if (error) fail(error);
      else {
        const end = performance.now();
        (samples[name] ??= []).push(end - due);
        responses.push(end - dispatched);
      }
    });
    pending.add(result);
    peakActive = Math.max(peakActive, pending.size);
  }
  const jobs = [];
  function every(period, people, send) {
    const step = (1000 * period) / people;
    jobs.push({ step, next: step / 2, index: 0, send });
  }
  if (profile !== 'idle') {
    every(5, n, (i, due) => {
      for (let j = 0; j < (profile === 'single' ? 1 : 3); j++) {
        const route = (i + j) % 25;
        issue('vehicles', '/transit/vehicles/' + (route ? 'R' + route : '61C'), due);
      }
    });
  }
  if (['mixed', 'warm', 'single', 'no-search'].includes(profile)) {
    every(30, n, (i, t) =>
      issue('arrivals', '/transit/stops/' + (7000 + (i % 750)) + '/predictions', t)
    );
    if (profile !== 'no-search') {
      every(60, n, (i, t) =>
        issue('search', '/search?q=' + encodeURIComponent(queries[i % queries.length]), t)
      );
    }
    every(60, n / 5, (_, t) => {
      issue('alerts', '/notifications/alerts', t);
      issue('inbox', '/notifications/notifications', t);
    });
    every(600, members(n), (_, t) => {
      const i = reportIndex++;
      issue(
        'report',
        '/notifications/reports',
        t,
        {
          submissionId: randomBytes(16).toString('hex'),
          vid: 'V0',
          routeId: '61C',
          lat: 40.44,
          lon: -79.95,
          crowdedness: i % 4 < 2 ? 'Packed' : 'Empty'
        },
        sockets[i % sockets.length].token
      );
    });
    if (profile !== 'warm') every(600, n, (_, t) => issue('bulk', '/transit/bulk?format=compact', t));
  }
  const start = performance.now();
  while (true) {
    const elapsed = performance.now() - start;
    for (const job of jobs) {
      while (job.next <= elapsed && job.next < duration * 1000) {
        late.push(elapsed - job.next);
        job.send(job.index++, start + job.next);
        job.next += job.step;
      }
    }
    if (elapsed >= duration * 1000) break;
    await sleep(jobs.length ? 2 : 100);
  }
  await Promise.all(pending);
  const server = await control('end');
  const elapsed = (performance.now() - start) / 1000;
  const driver = process.cpuUsage(cpu);
  const http = summary(Object.values(samples).flat());
  const failed = Object.values(errors).reduce((a, b) => a + b, 0);
  const endpoints = Object.fromEntries(
    Object.entries(samples).map(([k, v]) => [k, summary(v)])
  );
  return {
    time: new Date().toISOString(),
    profile,
    users: n,
    seconds: duration,
    elapsed: +elapsed.toFixed(3),
    http,
    rps: +(http.count / elapsed).toFixed(1),
    errors,
    failed,
    peakActive,
    bulkMode,
    bulkRawBytes: bulkSample?.rawBytes ?? bulkBytes,
    bulkBytes,
    MiB: +(bytes / 1048576).toFixed(2),
    response: summary(responses),
    driverDelay: summary(late),
    driverCpuPct: Math.round((driver.user + driver.system) / (elapsed * 10000)),
    endpoints,
    pushes: summary(pushes),
    uniquePushes: deliveries.size,
    lost,
    server
  };
}

try {
  const ready = await control();
  base = 'http://127.0.0.1:' + ready.port;
  if (bulkMode !== 'identity') bulkSample = await sampleBulk();
  for (const n of users) {
    await resize(members(n));
    const start = await run(n, warmup);
    if (start.failed) console.error('Warm-up failures for', n, start.errors);
    for (let i = 0; i < repeat; i++) {
      const result = await run(n, seconds);
      result.expectedPushes = result.server.notifications * members(n);
      console.log(JSON.stringify(result));
    }
  }
} finally {
  for (const { socket } of sockets) socket.disconnect();
  agent.destroy();
  if (child.connected) child.disconnect();
  const [code] = await exited;
  if (code !== 0) process.exitCode = 1;
}

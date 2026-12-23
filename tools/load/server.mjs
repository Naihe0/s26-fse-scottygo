// Private child of run.mjs. Start the real App and MongoDB adapter, replacing
// only external feed inputs with repeatable local data. Never load .env.
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import mongoose from 'mongoose';

const [build, port, members] = process.argv.slice(2);
if (!process.send || !/^\d+$/.test(port)) throw Error('Use tools/load/run.mjs');
const require = createRequire(import.meta.url);
require('dotenv').config = () => ({ parsed: {} });
globalThis.fetch = async () => {
  throw Error('Offline load test');
};
const server = (name) => require(resolve(build, 'server', name + '.js'));
const service = (name) => server('services/' + name + '.service').default;
const gtfs = service('gtfs');
const rows = (n, make) => Array.from({ length: n }, (_, i) => make(i));
const routeId = (i) => (i === 0 ? '61C' : 'R' + i);
const stopId = (i) => String(7000 + i);
const point = (i) => ({ lat: 40.44 + (i % 500) / 100000, lon: -79.95 + (i % 900) / 100000 });

// Match the order of magnitude of the archived static feed. Preserve actual
// getAllStops, route matching, bulk assembly and per-request serialization.
gtfs.load = async () => {
  const stops = rows(6354, (i) => ({
    ...point(i),
    stopId: stopId(i),
    dtradd: [],
    dtrrem: [],
    stopName: (i % 5 ? 'Forbes Ave' : 'Fifth Ave') + ' at Campus St ' + i
  }));
  for (const stop of stops) {
    gtfs.stopMap.set(stop.stopId, stop);
    gtfs.routesByStop.set(stop.stopId, []);
  }
  for (let r = 0; r < 101; r++) {
    const id = routeId(r);
    const directions = ['INBOUND', 'OUTBOUND'];
    gtfs.routeMap.set(id, {
      id,
      system: 'PRT',
      name: 'Campus via Forbes ' + id,
      directions,
      color: '#3388aa',
      operatingDays: [1, 2, 3, 4, 5],
      activeStatus: true
    });
    gtfs.patternMap.set(
      id,
      directions.map((direction, d) => ({
        direction,
        shapeId: id + d,
        path: rows(500, (i) => {
          const p = point(i + r);
          return { lat: p.lat, lng: p.lon };
        })
      }))
    );
    for (const [d, name] of directions.entries()) {
      const group = rows(70, (i) => stops[((2 * r + d) * 70 + i) % stops.length]);
      gtfs.routeDirectionStops.set(id + ':' + name, group);
      for (const stop of group) gtfs.routesByStop.get(stop.stopId).push(id);
    }
  }
  for (let i = 0; i < 15853; i++) {
    const route = routeId(i % 25);
    gtfs.tripRoute.set('t' + i, route);
    gtfs.tripDirection.set('t' + i, i % 2 ? 'OUTBOUND' : 'INBOUND');
    gtfs.tripShape.set('t' + i, route + (i % 2));
  }
  gtfs.loaded = true;
};
service('truetime').getRoutes = async () => gtfs.getRoutes();
service('truetime').getDetours = async () => [];
service('vehicle-positions').fetchSnapshot = async () =>
  rows(200, (i) => ({
    ...point(i),
    vid: 'V' + i,
    routeId: routeId(i % 25),
    tripId: 't' + i,
    heading: i,
    speed: 7,
    source: 'live',
    isDetoured: false,
    delay: 30,
    currentStatus: 'IN_TRANSIT_TO',
    currentStopSequence: 2,
    currentStopId: stopId(i),
    lastUpdate: new Date().toISOString()
  }));
service('trip-updates').fetchSnapshot = async () =>
  new Map(
    rows(750, (i) => [
      stopId(i),
      rows(2, (j) => ({
        stopId: stopId(i),
        routeId: routeId(i % 25),
        occurrenceId: i + '/' + j,
        vid: 'V' + ((i % 25) + j * 25),
        predictedArrivalTime: Date.now() + (j + 1) * 120000,
        isDelayed: false,
        minutes: (j + 1) * 2
      }))
    ])
  );
service('alerts').fetchSnapshot = async () =>
  rows(16, (i) => ({
    id: String(i),
    headerText: 'Temporary detour ' + i,
    descriptionText: 'Stop temporarily closed. Please board at the next stop.',
    routeIds: [routeId(i)],
    stopIds: [stopId(i)],
    activePeriods: []
  }));

const dbName = 'scottygo_test_c1_' + randomUUID();
const db = new (server('db/mongo.db').MongoDB)(
  'mongodb://127.0.0.1:' + port + '/' + dbName + '?directConnection=true'
);
const controllers = [
  ['auth', '/auth'],
  ['account', '/account'],
  ['map', '/'],
  ['transit', '/transit'],
  ['health', '/transit'],
  ['notification', '/notifications'],
  ['subscriptions', '/subscriptions']
].map(([name, path]) =>
  server('controllers/' + name + '.controller').default.getInstance(path)
);
const app = new (server('app').default)(controllers, {
  db,
  clientDir: resolve('.dist/client'),
  initOnStart: false,
  port: 0,
  host: '127.0.0.1',
  url: 'http://127.0.0.1'
});
const lag = monitorEventLoopDelay({ resolution: 10 });
let cpu, start, peak, timer, since;
function measure() {
  const rss = process.memoryUsage.rss() / 1048576;
  peak = Math.max(peak, rss);
  return Math.round(rss);
}
process.once('disconnect', async () => {
  clearInterval(timer);
  await new Promise((done) => app.io.close(done));
  if (mongoose.connection.name === dbName) await mongoose.connection.dropDatabase();
  await db.close();
});
await app.initComplete;
await mongoose.model('User').insertMany(
  rows(Number(members), (i) => ({
    _id: 'member' + i,
    credentials: { username: 'member' + i, password: 'not-a-login' },
    agreed: true,
    status: 'Active'
  }))
);
await app.listen();
process.on('message', async (command) => {
  if (command === 'begin') {
    peak = 0;
    measure();
    timer = setInterval(measure, 100);
    lag.enable();
    lag.reset();
    since = new Date().toISOString();
    start = performance.now();
    cpu = process.cpuUsage();
    process.send({
      sockets: app.io.engine.clientsCount,
      room: app.io.sockets.adapter.rooms.get('route:61C')?.size ?? 0
    });
  } else if (command === 'end') {
    const elapsed = performance.now() - start;
    const used = process.cpuUsage(cpu);
    clearInterval(timer);
    lag.disable();
    // Count only this window. Older notifications expire after 30 minutes.
    const filter = { createdAt: { $gte: since } };
    process.send({
      cpuPct: Math.round((used.user + used.system) / (elapsed * 10)),
      lagP95: Math.round(lag.percentile(95) / 1e6),
      lagP99: Math.round(lag.percentile(99) / 1e6),
      maxLag: Math.round(lag.max / 1e6),
      rssMiB: measure(),
      peakMiB: Math.round(peak),
      sockets: app.io.engine.clientsCount,
      highWaterMiB: Math.ceil(process.resourceUsage().maxRSS / 1024),
      reports: await mongoose.model('BusReport').countDocuments(filter),
      notifications: await mongoose.model('Notification').countDocuments(filter)
    });
  }
});
process.send({ port: app.server.address().port });

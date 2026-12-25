import express from 'express';
import { once } from 'node:events';
import { get, type Server, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { IVehicle } from '../../../common/transit.interface';
import TransitController from '../../../server/controllers/transit.controller';
import { vehicleResponse } from '../../../server/controllers/vehicle-response';
import gtfs from '../../../server/services/gtfs.service';
import prt from '../../../server/services/vehicle-positions.service';
import cmu from '../../../server/services/tripshot-livestatus.service';
import tripshot from '../../../server/services/tripshot.service';
import tripUpdates from '../../../server/services/trip-updates.service';

const fetched = new Date('2026-11-14T13:00:00.000Z');
const bus: IVehicle = {
  vid: 'bus-1',
  lat: 40.44,
  lon: -79.95,
  tripId: 'trip-1',
  routeId: '61C',
  source: 'live',
  isDetoured: false,
  lastUpdate: '2026-11-14T12:59:50.000Z'
};
const app = express();
let server: Server;
let url: string;
let rows: IVehicle[];

function read(route = '61C', etag?: string, method = 'GET') {
  return new Promise<{
    status: number;
    headers: IncomingHttpHeaders;
    body: string;
  }>((resolve, reject) => {
    const headers = etag ? { 'If-None-Match': etag } : {};
    get(url + encodeURIComponent(route), { method, headers }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => (body += chunk));
      res.on('error', reject);
      res.on('end', () =>
        resolve({ status: res.statusCode!, headers: res.headers, body })
      );
    }).on('error', reject);
  });
}

beforeAll(async () => {
  app.use('/transit', TransitController.getInstance('/transit').router);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  url =
    'http://127.0.0.1:' +
    (server.address() as AddressInfo).port +
    '/transit/vehicles/';
});

beforeEach(() => {
  rows = [{ ...bus }];
  jest.spyOn(gtfs, 'tripRevision', 'get').mockReturnValue(1);
  jest.spyOn(gtfs, 'getTripDirection').mockReturnValue('INBOUND');
  jest.spyOn(gtfs, 'getTripShapeId').mockReturnValue('shape-A');
  jest
    .spyOn(prt, 'getVehicles')
    .mockImplementation((id) => (id === '61C' ? rows : []));
  jest.spyOn(prt, 'getLastFetched').mockReturnValue(fetched);
  jest.spyOn(prt, 'isHealthy').mockReturnValue(true);
  jest.spyOn(prt, 'getConsecutiveFailures').mockReturnValue(0);
});
afterEach(() => {
  jest.restoreAllMocks();
  app.set('etag', 'weak');
});
afterAll(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

test('concurrent readers share trip lookups, JSON and the Express validator', async () => {
  const tag = app.get('etag fn');
  const makeTag = jest.fn((body: Buffer) => tag(body));
  app.set('etag', makeTag);
  const replies = await Promise.all(Array.from({ length: 32 }, () => read()));
  const expected = JSON.stringify({
    name: 'VehiclesLocated',
    payload: [{ ...bus, direction: 'INBOUND', shapeId: 'shape-A' }],
    message: 'Found 1 vehicles on route 61C',
    feed: {
      healthy: true,
      lastFetched: fetched.toISOString(),
      consecutiveFailures: 0
    }
  });
  for (const reply of replies) {
    expect(reply.status).toBe(200);
    expect(reply.body).toBe(expected);
    expect(reply.headers.etag).toBe(tag(Buffer.from(expected)));
    expect(reply.headers['content-type']).toBe(
      'application/json; charset=utf-8'
    );
    expect(reply.headers['cache-control']).toBe('no-store');
    expect(reply.headers['content-length']).toBe(
      String(Buffer.byteLength(expected))
    );
  }
  expect(makeTag).toHaveBeenCalledTimes(1);
  expect(gtfs.getTripDirection).toHaveBeenCalledTimes(1);
  expect(gtfs.getTripShapeId).toHaveBeenCalledWith('trip-1', '61C');
  expect(gtfs.getTripShapeId).toHaveBeenCalledTimes(1);
  expect(prt.isHealthy).toHaveBeenCalledTimes(32);
  expect(rows).toEqual([bus]);
  const head = await read('61C', undefined, 'HEAD');
  expect(head.body).toBe('');
  expect(head.headers['content-length']).toBe(
    replies[0].headers['content-length']
  );
  const unchanged = await read('61C', replies[0].headers.etag);
  expect(unchanged.status).toBe(304);
  expect(unchanged.body).toBe('');
  expect(unchanged.headers['cache-control']).toBe('no-store');
  app.disable('etag');
  const untagged = await read('61C', replies[0].headers.etag);
  expect(untagged.status).toBe(200);
  expect(untagged.headers.etag).toBeUndefined();
});

test('age, every failure and recovery invalidate the same vehicle array without refreshing GPS time', async () => {
  let prior = await read();
  const next = new Date(fetched.getTime() + 15000);
  for (const [healthy, failures, date] of [
    [false, 0, fetched],
    [false, 1, fetched],
    [false, 2, fetched],
    [true, 0, fetched],
    [true, 0, next],
    [false, 0, null]
  ] as const) {
    jest.mocked(prt.isHealthy).mockReturnValue(healthy);
    jest.mocked(prt.getConsecutiveFailures).mockReturnValue(failures);
    jest.mocked(prt.getLastFetched).mockReturnValue(date);
    const fresh = await read('61C', prior.headers.etag);
    expect(fresh.status).toBe(200);
    const data = JSON.parse(fresh.body);
    expect(data.feed).toEqual({
      healthy,
      consecutiveFailures: failures,
      lastFetched: date?.toISOString() ?? null
    });
    expect(data.payload[0].lastUpdate).toBe(bus.lastUpdate);
    prior = fresh;
  }
});

test('the same timestamp and count cannot hide a new stop status or a disappeared bus', async () => {
  const old = await read();
  rows = [{ ...bus, currentStatus: 'STOPPED_AT', speed: 0 }];
  const updated = await read('61C', old.headers.etag);
  expect(updated.status).toBe(200);
  expect(JSON.parse(updated.body).payload[0]).toMatchObject(rows[0]);
  rows = [];
  expect(JSON.parse((await read()).body).payload).toEqual([]);
  const missing = await read('unknown');
  expect(JSON.parse(missing.body).message).toBe(
    'Found 0 vehicles on route unknown'
  );
  rows = [{ ...bus, lat: 40.46 }];
  expect(JSON.parse((await read()).body).payload[0].lat).toBe(40.46);
});

test('a new static revision can change or remove trip metadata between live polls', async () => {
  const revision = jest.spyOn(gtfs, 'tripRevision', 'get');
  revision.mockReturnValue(null);
  await read();
  await read();
  expect(gtfs.getTripDirection).toHaveBeenCalledTimes(2);
  revision.mockReturnValue(2);
  const old = await read();
  jest.mocked(gtfs.getTripDirection).mockReturnValue(undefined);
  jest.mocked(gtfs.getTripShapeId).mockReturnValue(undefined);
  revision.mockReturnValue(3);
  const changed = await read('61C', old.headers.etag);
  expect(changed.status).toBe(200);
  expect(JSON.parse(changed.body).payload).toEqual([bus]);
  expect(gtfs.getTripDirection).toHaveBeenLastCalledWith('trip-1', '61C');
});

test('a bus says where its trip goes and which stop is next, by name when known', async () => {
  const arrivalTime = fetched.getTime() + 90_000;
  jest.spyOn(gtfs, 'getTripDestination').mockReturnValue('McKeesport');
  const next = jest
    .spyOn(tripUpdates, 'getNextStop')
    .mockReturnValue({ stopId: '7117', arrivalTime });
  const name = jest
    .spyOn(gtfs, 'getStopName')
    .mockReturnValue('Forbes Ave at Morewood Ave');
  rows = [{ ...bus }, { ...bus, vid: 'no-trip', tripId: undefined }];
  const [first, second] = JSON.parse((await read()).body).payload;
  expect(first).toMatchObject({
    destination: 'McKeesport',
    nextStop: {
      stopId: '7117',
      stopName: 'Forbes Ave at Morewood Ave',
      arrivalTime
    }
  });
  expect(next).toHaveBeenCalledWith('trip-1');
  expect(second).toEqual({ ...bus, vid: 'no-trip', tripId: undefined });

  name.mockReturnValue(undefined);
  rows = [{ ...bus }];
  const [unnamed] = JSON.parse((await read()).body).payload;
  expect(unnamed.nextStop).toEqual({ stopId: '7117', arrivalTime });
});

test('a shuttle names its next stop from the published stop list', async () => {
  const [stop] = await tripshot.getStops('CMU-1');
  const nextStop = { stopId: stop.stopId, arrivalTime: 1 };
  const source = jest
    .spyOn(cmu, 'getVehiclesByTsRouteId')
    .mockReturnValue([{ ...bus, nextStop }]);
  const [named] = await tripshot.getVehicles('CMU-1');
  expect(named.nextStop).toEqual({ ...nextStop, stopName: stop.stopName });
  source.mockReturnValue([
    { ...bus, nextStop: { ...nextStop, stopId: 'unknown' } }
  ]);
  const [unknown] = await tripshot.getVehicles('CMU-1');
  expect(unknown.nextStop).toEqual({ ...nextStop, stopId: 'unknown' });
});

test('CMU projections follow the requested alias, snapshot, and independent feed state', async () => {
  const raw = [{ ...bus, routeId: 'upstream-route' }];
  const source = jest.spyOn(cmu, 'getVehiclesByTsRouteId').mockReturnValue(raw);
  jest.spyOn(cmu, 'getLastFetched').mockReturnValue(fetched);
  jest.spyOn(cmu, 'isHealthy').mockReturnValue(false);
  const failures = jest.spyOn(cmu, 'getConsecutiveFailures').mockReturnValue(1);
  const [first, second] = await Promise.all([
    tripshot.getVehicles('CMU-1'),
    tripshot.getVehicles('CMU-1')
  ]);
  expect(second).toBe(first);
  for (const id of ['CMU-1', 'CMU-01', 'CMU-1']) {
    const data = JSON.parse((await read(id)).body);
    expect(data.payload).toEqual([{ ...bus, routeId: id }]);
    expect(data.feed).toEqual({
      healthy: false,
      consecutiveFailures: 1,
      lastFetched: fetched.toISOString()
    });
  }
  failures.mockReturnValue(2);
  expect(JSON.parse((await read('CMU-1')).body).feed.consecutiveFailures).toBe(
    2
  );
  source.mockReturnValue([{ ...raw[0], lat: 40.5 }]);
  expect(JSON.parse((await read('CMU-1')).body).payload[0].lat).toBe(40.5);
  source.mockReturnValue([]);
  expect(JSON.parse((await read('CMU-1')).body).payload).toEqual([]);
  expect((await read('CMU-invalid')).status).toBe(404);
  expect(prt.getVehicles).not.toHaveBeenCalled();
  expect(gtfs.getTripDirection).not.toHaveBeenCalled();
  expect(raw[0].routeId).toBe('upstream-route');
});

test('an empty or failed encoding cannot poison a later response', () => {
  const state = {
    healthy: true,
    fetchedAt: fetched.getTime(),
    consecutiveFailures: 0
  };
  const empty: IVehicle[] = [];
  expect(vehicleResponse('x', empty, state)).not.toBe(
    vehicleResponse('x', empty, state)
  );
  const tag = jest
    .fn()
    .mockImplementationOnce(() => {
      throw new Error('failed tag');
    })
    .mockReturnValue('new');
  expect(() => vehicleResponse('61C', rows, state, tag)).toThrow('failed tag');
  const recovered = vehicleResponse('61C', rows, state, tag);
  expect(recovered.etag).toBe('new');
  expect(vehicleResponse('61C', rows, state, tag).bytes).toBe(recovered.bytes);
});

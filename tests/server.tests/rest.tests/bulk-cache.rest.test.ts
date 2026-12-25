import express from 'express';
import { once } from 'node:events';
import { get, type Server, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gunzipSync } from 'node:zlib';
import { unpackTransitData } from '../../../common/compact-transit';
import type { IBulkTransitData } from '../../../common/transit.interface';
import { TransitModel } from '../../../server/models/transit.model';
import TransitController from '../../../server/controllers/transit.controller';
import { bulkResponse } from '../../../server/controllers/bulk-response';

const snapshot = (color = '#00518B'): IBulkTransitData => ({
  routes: [
    {
      id: 'P1',
      name: 'East Busway – Downtown',
      system: 'PRT',
      color,
      directions: ['INBOUND'],
      activeStatus: true,
      operatingDays: [1]
    }
  ],
  patterns: {},
  stops: {}
});

let server: Server;
let url: string;
let data: IBulkTransitData;

beforeAll(async () => {
  const app = express();
  app.use('/transit', TransitController.getInstance('/transit').router);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  url =
    'http://127.0.0.1:' +
    (server.address() as AddressInfo).port +
    '/transit/bulk';
});
beforeEach(() => {
  data = snapshot();
  jest
    .spyOn(TransitModel, 'getAllTransitData')
    .mockImplementation(async () => data);
});
afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

// Inspect compressed wire bytes directly. fetch would transparently decode them.
function read(
  headers: Record<string, string> = {},
  method = 'GET',
  query = ''
) {
  return new Promise<{
    status: number;
    headers: IncomingHttpHeaders;
    body: Buffer;
  }>((resolve, reject) => {
    get(url + query, { headers, method }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (b) => chunks.push(b));
      res.on('error', reject);
      res.on('end', () =>
        resolve({
          status: res.statusCode!,
          headers: res.headers,
          body: Buffer.concat(chunks)
        })
      );
    }).on('error', reject);
  });
}

test('gzip and identity have the same public JSON, validator and correct wire lengths', async () => {
  const [raw, zipped, head] = await Promise.all([
    read(),
    read({ 'Accept-Encoding': 'br, gzip, deflate' }),
    read({ 'Accept-Encoding': 'gzip' }, 'HEAD')
  ]);
  expect(raw.status).toBe(200);
  expect(raw.headers['content-type']).toMatch(
    /^application\/json; charset=utf-8/i
  );
  expect(raw.headers['content-encoding']).toBeUndefined();
  expect(raw.headers['cache-control']).toBe('public, no-cache');
  expect(raw.headers.vary).toContain('Accept-Encoding');
  expect(raw.headers.etag).toMatch(/^W\/"[^"]+"$/);
  expect(raw.headers['content-length']).toBe(String(raw.body.length));
  expect(JSON.parse(raw.body.toString())).toEqual({
    name: 'BulkDataRetrieved',
    payload: data,
    message: 'All transit data: 1 routes'
  });
  expect(zipped.headers['content-encoding']).toBe('gzip');
  expect(zipped.headers.etag).toBe(raw.headers.etag);
  expect(zipped.headers['content-length']).toBe(String(zipped.body.length));
  expect(gunzipSync(zipped.body)).toEqual(raw.body);
  expect(head.status).toBe(200);
  expect(head.headers['content-length']).toBe(String(zipped.body.length));
  expect(head.headers['content-encoding']).toBe('gzip');
  expect(head.body.length).toBe(0);
});

test('the map downloads a compact form; other readers keep the full one', async () => {
  const path = [
    { lat: 40.44, lng: -79.94 },
    { lat: 40.45, lng: -79.93 }
  ];
  data.patterns.P1 = [{ direction: 'INBOUND', shapeId: 'busway', path }];
  data.stops['P1:INBOUND'] = [
    {
      stopId: '1',
      stopName: 'East Liberty Station',
      lat: 40.44,
      lon: -79.94,
      dtradd: [],
      dtrrem: []
    }
  ];
  const compact = (headers = {}) => read(headers, 'GET', '?format=compact');
  const [raw, zipped, full, other] = await Promise.all([
    compact(),
    compact({ 'Accept-Encoding': 'gzip' }),
    read(),
    read({}, 'GET', '?format=unknown')
  ]);
  const envelope = JSON.parse(raw.body.toString());
  expect(envelope).toMatchObject({
    name: 'BulkDataRetrieved',
    payload: { routes: data.routes, routeStops: { 'P1:INBOUND': ['1'] } }
  });
  expect(unpackTransitData(envelope.payload)).toEqual(data);
  expect(gunzipSync(zipped.body)).toEqual(raw.body);
  expect(raw.headers.etag).not.toBe(full.headers.etag);
  expect(JSON.parse(full.body.toString()).payload).toEqual(data);
  expect(other.body).toEqual(full.body);
  const again = await compact({ 'If-None-Match': raw.headers.etag! });
  expect(again.status).toBe(304);
});

test('conditional reads skip the body and compression, then refresh on a color change', async () => {
  const raw = await read();
  const gzip = jest.spyOn(bulkResponse(data), 'gzip');
  const headers = {
    'If-None-Match': raw.headers.etag!,
    'Accept-Encoding': 'gzip'
  };
  const hit = await read(headers);
  expect(hit.status).toBe(304);
  expect(hit.body.length).toBe(0);
  expect(hit.headers.etag).toBe(raw.headers.etag);
  expect(hit.headers.vary).toContain('Accept-Encoding');
  expect(gzip).not.toHaveBeenCalled();
  data = snapshot('#ffaa00');
  const changed = await read(headers);
  expect(changed.status).toBe(200);
  expect(changed.headers.etag).not.toBe(raw.headers.etag);
  expect(gunzipSync(changed.body).toString()).toContain('#ffaa00');
});

test('the server honors quality weights and excludes disabled encodings', async () => {
  for (const header of ['gzip;q=0', 'identity;q=1, gzip;q=0.2', 'br']) {
    const response = await read({ 'Accept-Encoding': header });
    expect(response.status).toBe(200);
    expect(response.headers['content-encoding']).toBeUndefined();
  }
  expect(
    (await read({ 'Accept-Encoding': 'gzip;q=0, identity;q=0' })).status
  ).toBe(406);
});

test('gzip failure falls back to an acceptable plain body and does not break later requests', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest
    .spyOn(bulkResponse(data), 'gzip')
    .mockRejectedValueOnce(new Error('compression failed'));
  const fallback = await read({ 'Accept-Encoding': 'gzip' });
  expect(fallback.status).toBe(200);
  expect(fallback.headers['content-encoding']).toBeUndefined();
  expect(JSON.parse(fallback.body.toString()).payload).toEqual(data);
  const recovered = await read({ 'Accept-Encoding': 'gzip' });
  expect(gunzipSync(recovered.body)).toEqual(fallback.body);
});

test('a warming snapshot is not stored and cannot hide the populated map', async () => {
  data = { routes: [], patterns: {}, stops: {} };
  const warming = await read();
  expect(warming.headers['cache-control']).toBe('no-store');
  data = snapshot();
  const ready = await read({ 'If-None-Match': warming.headers.etag! });
  expect(ready.status).toBe(200);
  expect(JSON.parse(ready.body.toString()).payload.routes).toHaveLength(1);
});

import { gunzipSync } from 'node:zlib';
import type { IRoute, IStop } from '../../../common/transit.interface';
import { bulkResponse } from '../../../server/controllers/bulk-response';
import DAC, { type IDatabase } from '../../../server/db/dac';
import { TransitModel } from '../../../server/models/transit.model';
import {
  TransitAutocompleteStrategy,
  TransitSearchStrategy
} from '../../../server/search/search-strategy';
import { getTransitSearchIndex } from '../../../server/search/transit-index';
import gtfs from '../../../server/services/gtfs.service';
import tripshot from '../../../server/services/tripshot.service';
import trueTime from '../../../server/services/truetime.service';

const route: IRoute = {
  id: '61C',
  name: 'Campus',
  system: 'PRT',
  directions: ['OUTBOUND'],
  activeStatus: true,
  operatingDays: [1],
  color: '#123456'
};
const stop: IStop = {
  stopId: '7100',
  stopName: 'Forbes Ave',
  lat: 40.44,
  lon: -79.95,
  routes: ['61C'],
  dtradd: [],
  dtrrem: []
};

beforeEach(async () => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  DAC.db = {
    clearTransitCache: jest.fn().mockResolvedValue(undefined),
    upsertTransitCache: jest.fn().mockResolvedValue(undefined)
  } as unknown as IDatabase;
  await TransitModel.clearCache();
  jest.spyOn(gtfs, 'isLoaded').mockReturnValue(true);
  jest.spyOn(gtfs, 'getRoutes').mockReturnValue([route]);
  jest.spyOn(gtfs, 'getPatterns').mockReturnValue([]);
  jest.spyOn(gtfs, 'getStopsByDirection').mockReturnValue([stop]);
  jest.spyOn(gtfs, 'getAllStops').mockReturnValue([stop]);
  jest.spyOn(trueTime, 'getRoutes').mockResolvedValue([route]);
  jest.spyOn(trueTime, 'getDetours').mockResolvedValue([]);
  jest
    .spyOn(tripshot, 'getRoutes')
    .mockResolvedValue([{ ...route, id: 'CMU-1', system: 'CMU' }]);
  jest
    .spyOn(tripshot, 'getStops')
    .mockResolvedValue([
      { ...stop, stopId: 'CMU-ABC', stopName: 'Campus loop', routes: ['CMU-1'] }
    ]);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('concurrent cold map, HTTP search and socket suggestions share one build', async () => {
  const search = new TransitSearchStrategy();
  const suggest = new TransitAutocompleteStrategy();
  const reads = await Promise.all(
    Array.from({ length: 24 }, async () => {
      const [bulk, results, labels] = await Promise.all([
        TransitModel.getAllTransitData(),
        search.search('forbes'),
        suggest.search('CMU-ABC')
      ]);
      const response = bulkResponse(bulk);
      return { bulk, results, labels, response, gzip: await response.gzip() };
    })
  );
  const first = reads[0];
  for (const read of reads) {
    expect(read.bulk).toBe(first.bulk);
    expect(read.response).toBe(first.response);
    expect(read.gzip).toBe(first.gzip);
    expect(read.results.stops).toEqual([stop]);
    expect(read.labels).toEqual(['Campus loop', 'CMU-ABC']);
  }
  expect(gunzipSync(first.gzip)).toEqual(first.response.identity);
  expect(trueTime.getRoutes).toHaveBeenCalledTimes(1);
  expect(gtfs.getPatterns).toHaveBeenCalledTimes(1);
  expect(gtfs.getAllStops).toHaveBeenCalledTimes(1);
  expect(tripshot.getStops).toHaveBeenCalledTimes(1);
});

test('new static data replaces both representations and the index, even at the same route count', async () => {
  const search = new TransitSearchStrategy();
  const old = bulkResponse(await TransitModel.getAllTransitData());
  const zipped = old.gzip();
  expect((await search.search('Forbes')).stops).toHaveLength(1);
  const changed = { ...stop, stopName: 'Morewood', routes: ['61C', '71A'] };
  jest.mocked(gtfs.getAllStops).mockReturnValue([changed]);
  jest.mocked(gtfs.getStopsByDirection).mockReturnValue([changed]);
  await TransitModel.refreshAllCaches();
  const updated = bulkResponse(await TransitModel.getAllTransitData());
  expect(updated.etag).not.toBe(old.etag);
  expect(gunzipSync(await zipped).toString()).toContain('Forbes Ave');
  expect(gunzipSync(await updated.gzip()).toString()).toContain('Morewood');
  expect((await search.search('Forbes')).stops).toEqual([]);
  expect((await search.search('7100')).stops).toEqual([changed]);
  expect(gtfs.getAllStops).toHaveBeenCalledTimes(2);
  await TransitModel.clearCache('stops');
  const rebuilt = bulkResponse(await TransitModel.getAllTransitData());
  expect(rebuilt).not.toBe(updated);
  expect(rebuilt.etag).toBe(updated.etag);
  await search.search('Morewood');
  expect(gtfs.getAllStops).toHaveBeenCalledTimes(3);
});

test('a failed refresh leaves the working map and search index available', async () => {
  const old = await TransitModel.getAllTransitData();
  const index = await getTransitSearchIndex();
  jest.mocked(gtfs.getPatterns).mockImplementationOnce(() => {
    throw new Error('invalid static data');
  });
  await TransitModel.refreshAllCaches();
  expect(await TransitModel.getAllTransitData()).toBe(old);
  expect(await getTransitSearchIndex()).toBe(index);
  await TransitModel.refreshAllCaches();
  expect(await TransitModel.getAllTransitData()).not.toBe(old);
});

test('a detour-only clear keeps the map bytes and search index intact', async () => {
  const snapshot = await TransitModel.getAllTransitData();
  const index = await getTransitSearchIndex();
  await TransitModel.clearCache('detours');
  expect(await TransitModel.getAllTransitData()).toBe(snapshot);
  expect(await getTransitSearchIndex()).toBe(index);
  expect(trueTime.getRoutes).toHaveBeenCalledTimes(1);
});

test('a search during GTFS startup cannot pin a partial index', async () => {
  jest.mocked(gtfs.isLoaded).mockReturnValueOnce(false);
  jest.mocked(gtfs.getAllStops).mockReturnValueOnce([]);
  const search = new TransitSearchStrategy();
  expect((await search.search('7100')).stops).toHaveLength(0);
  expect(TransitModel.currentSnapshot).toBeNull();
  expect((await search.search('7100')).stops).toEqual([stop]);
  expect((await search.search('CMU-ABC')).stops[0].stopId).toBe('CMU-ABC');
  expect(gtfs.getAllStops).toHaveBeenCalledTimes(2);
});

test('clearing during a cold load prevents a late response replacing a newer snapshot', async () => {
  let resolve!: (routes: IRoute[]) => void;
  jest.mocked(trueTime.getRoutes).mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    })
  );
  const old = TransitModel.getAllTransitData();
  await TransitModel.clearCache();
  const fresh = await TransitModel.getAllTransitData();
  resolve([{ ...route, color: '#ee0000' }]);
  await old;
  expect(TransitModel.currentSnapshot).toBe(fresh);
  expect(fresh.routes[0].color).toBe(route.color);
});

test('a failed CMU index build is shared, released, and retried', async () => {
  jest
    .mocked(tripshot.getStops)
    .mockRejectedValueOnce(new Error('CMU unavailable'));
  const attempts = await Promise.allSettled([
    getTransitSearchIndex(),
    getTransitSearchIndex()
  ]);
  expect(attempts.map((r) => r.status)).toEqual(['rejected', 'rejected']);
  const recovered = await new TransitSearchStrategy().search('CMU-ABC');
  expect(recovered.stops[0].stopId).toBe('CMU-ABC');
  expect(tripshot.getStops).toHaveBeenCalledTimes(2);
});

test('the color retry updates route metadata, search and the map validator together', async () => {
  jest.useFakeTimers();
  jest
    .mocked(trueTime.getRoutes)
    .mockRejectedValueOnce(new Error('warming'))
    .mockResolvedValue([{ ...route, color: '#cc0000' }]);
  const old = bulkResponse(await TransitModel.getAllTransitData());
  const search = new TransitSearchStrategy();
  expect((await search.search('61C')).routes[0].color).toBe(route.color);
  await jest.advanceTimersByTimeAsync(5 * 60 * 1000);
  const current = bulkResponse(await TransitModel.getAllTransitData());
  expect(current.etag).not.toBe(old.etag);
  expect(current.identity.toString()).toContain('#cc0000');
  expect((await search.search('61C')).routes[0].color).toBe('#cc0000');
});

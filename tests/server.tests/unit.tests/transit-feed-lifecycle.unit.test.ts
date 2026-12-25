import { transit_realtime } from 'gtfs-realtime-bindings';
import { VehiclePositionsService } from '../../../server/services/vehicle-positions.service';
import { TripUpdatesService } from '../../../server/services/trip-updates.service';
import { TripShotLiveStatusService } from '../../../server/services/tripshot-livestatus.service';
import gtfsService from '../../../server/services/gtfs.service';

const emptyFeed = transit_realtime.FeedMessage.encode({
  header: { gtfsRealtimeVersion: '2.0' },
  entity: []
}).finish();

function response(bytes: Uint8Array = emptyFeed): Response {
  return {
    ok: true,
    arrayBuffer: async () => bytes,
    json: async () => ({ vehicleStatuses: [], rides: [], vehicles: [] })
  } as unknown as Response;
}

function deferredResponse() {
  let resolve!: (result: Response) => void;
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}

describe.each([
  ['PRT vehicles', () => new VehiclePositionsService(), 15_000, 15_000],
  ['PRT arrivals', () => new TripUpdatesService(), 15_000, 30_000],
  ['CMU live status', () => new TripShotLiveStatusService(), 10_000, 15_000]
] as const)(
  '%s polling lifecycle',
  (_label, createService, timeoutMs, intervalMs) => {
    let service: ReturnType<typeof createService>;
    let fetchMock: jest.SpyInstance;

    beforeEach(() => {
      jest.useFakeTimers();
      jest.setSystemTime(Date.UTC(2026, 8, 19, 12));
      jest.spyOn(console, 'log').mockImplementation(() => undefined);
      jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
      fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(response());
      service = createService();
    });

    afterEach(async () => {
      service.stop();
      await jest.advanceTimersByTimeAsync(0);
      expect(jest.getTimerCount()).toBe(0);
      jest.useRealTimers();
      jest.restoreAllMocks();
    });

    test('reports unhealthy before the first sample and when the last sample expires', async () => {
      expect(service.isHealthy()).toBe(false);
      service.start();
      await jest.advanceTimersByTimeAsync(0);
      expect(service.isHealthy()).toBe(true);
      service.stop();
      await jest.advanceTimersByTimeAsync(90_001);
      expect(service.isHealthy()).toBe(false);
    });

    test('times out a stalled request then recovers on the next scheduled poll', async () => {
      fetchMock.mockImplementationOnce(
        (_url, options: RequestInit) =>
          new Promise((_resolve, reject) => {
            options.signal!.addEventListener(
              'abort',
              () => reject(new DOMException('Aborted', 'AbortError')),
              { once: true }
            );
          })
      );
      service.start();
      await jest.advanceTimersByTimeAsync(timeoutMs - 1);
      // At a deadline equal to the cadence, the catch-up may recover immediately.
      expect(service.isHealthy()).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      if (timeoutMs < intervalMs) {
        expect(service.getConsecutiveFailures()).toBe(1);
        expect(service.isHealthy()).toBe(false);
      }
      await jest.advanceTimersByTimeAsync(intervalMs - timeoutMs);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(service.getConsecutiveFailures()).toBe(0);
      expect(service.isHealthy()).toBe(true);
    });

    test('honors Retry-After without discarding the last successful snapshot', async () => {
      service.start();
      await jest.advanceTimersByTimeAsync(0);
      const successTime = service.getLastFetched();
      fetchMock.mockResolvedValueOnce({
        ok: false,
        status: 429,
        headers: new Headers({ 'Retry-After': '60' }),
        body: { cancel: jest.fn().mockResolvedValue(undefined) }
      });
      await jest.advanceTimersByTimeAsync(intervalMs);
      expect(service.isHealthy()).toBe(false);
      expect(service.getLastFetched()).toEqual(successTime);
      await jest.advanceTimersByTimeAsync(59_999);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      await jest.advanceTimersByTimeAsync(1);
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(service.isHealthy()).toBe(true);
    });

    test('backs off repeated failures and resumes normal cadence after recovery', async () => {
      fetchMock.mockRejectedValue(new Error('offline'));
      service.start();
      await jest.advanceTimersByTimeAsync(0);
      await jest.advanceTimersByTimeAsync(intervalMs);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      await jest.advanceTimersByTimeAsync(intervalMs);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      fetchMock.mockResolvedValue(response());
      await jest.advanceTimersByTimeAsync(intervalMs);
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(service.isHealthy()).toBe(true);
      await jest.advanceTimersByTimeAsync(intervalMs);
      expect(fetchMock).toHaveBeenCalledTimes(4);
    });

    test('stop aborts an in-flight request without publishing a late response or restarting polling', async () => {
      const pending = deferredResponse();
      fetchMock.mockReturnValueOnce(pending.promise);
      service.start();
      const signal = fetchMock.mock.calls[0][1].signal as AbortSignal;
      service.stop();
      expect(signal.aborted).toBe(true);
      pending.resolve(response());
      await jest.advanceTimersByTimeAsync(120_000);
      expect(service.getLastFetched()).toBeNull();
      expect(service.getConsecutiveFailures()).toBe(0);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    test('an old request cannot overwrite a newer polling session after stop and restart', async () => {
      const pending = deferredResponse();
      fetchMock.mockReturnValueOnce(pending.promise);
      service.start();
      service.stop();
      service.start();
      await jest.advanceTimersByTimeAsync(0);
      const currentTimestamp = service.getLastFetched();
      expect(currentTimestamp).not.toBeNull();
      await jest.advanceTimersByTimeAsync(1000);
      pending.resolve(response());
      await jest.advanceTimersByTimeAsync(0);
      expect(service.getLastFetched()).toEqual(currentTimestamp);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  }
);

test('PRT arrival lookups recalculate minutes and remove departures that passed during a feed outage', async () => {
  jest.useFakeTimers();
  jest.setSystemTime(Date.UTC(2026, 8, 19, 12));
  const service = new TripUpdatesService();
  const arrivalTime = Math.floor(Date.now() / 1000) + 120;
  const bytes = transit_realtime.FeedMessage.encode({
    header: { gtfsRealtimeVersion: '2.0' },
    entity: [
      {
        id: 'trip-1',
        tripUpdate: {
          trip: { tripId: 'trip-1', routeId: '61C' },
          stopTimeUpdate: [
            { stopId: '1', stopSequence: 8, arrival: { time: arrivalTime } },
            {
              stopId: '1',
              stopSequence: 15,
              arrival: { time: arrivalTime + 30 }
            },
            { stopId: '2', arrival: { time: arrivalTime } }
          ]
        }
      }
    ]
  }).finish();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(globalThis, 'fetch').mockResolvedValue(response(bytes));
  try {
    service.start();
    await jest.advanceTimersByTimeAsync(0);
    service.stop();
    expect(service.getPredictions('1')[0].minutes).toBe(2);
    const visits = service.getPredictions('1').map((p) => p.occurrenceId);
    expect(visits.every(Boolean)).toBe(true);
    expect(new Set(visits).size).toBe(2);
    expect(service.getPredictions('2')[0].occurrenceId).toBeUndefined();
    // The schedule can finish loading after this feed; no destination is
    // guessed before then, and the provider's trip ID is never exposed.
    expect(service.getPredictions('1')[0]).not.toHaveProperty('destination');
    expect(service.getPredictions('1')[0]).not.toHaveProperty('direction');
    const lookup = jest
      .spyOn(gtfsService, 'getTripDestination')
      .mockReturnValue('McKeesport');
    jest.spyOn(gtfsService, 'getTripDirection').mockReturnValue('OUTBOUND');
    expect(service.getPredictions('1')[0]).toMatchObject({
      destination: 'McKeesport',
      direction: 'OUTBOUND'
    });
    expect(lookup).toHaveBeenCalledWith('trip-1', '61C');
    expect(service.getPredictions('1')[0]).not.toHaveProperty('tripId');
    await jest.advanceTimersByTimeAsync(60_000);
    expect(service.getPredictions('1')[0].minutes).toBe(1);
    await jest.advanceTimersByTimeAsync(90_001);
    expect(service.getPredictions('1')).toEqual([]);
  } finally {
    service.stop();
    jest.useRealTimers();
    jest.restoreAllMocks();
  }
});

test('a trip names the stop it reaches next, and none once its estimates are old', async () => {
  jest.useFakeTimers();
  jest.setSystemTime(Date.UTC(2026, 8, 19, 12));
  const service = new TripUpdatesService();
  const start = Date.now() / 1000;
  // Listed out of order: the time decides, not the feed's order.
  const stopTimeUpdate = [
    { stopId: 'far', arrival: { time: start + 300 } },
    { stopId: 'passed', arrival: { time: start - 20 } },
    { stopId: 'near', arrival: { time: start + 40 } },
    { stopId: 'middle', departure: { time: start + 80 } }
  ];
  const bytes = transit_realtime.FeedMessage.encode({
    header: { gtfsRealtimeVersion: '2.0' },
    entity: [
      { id: 'a', tripUpdate: { trip: { tripId: 'trip-1' }, stopTimeUpdate } },
      {
        id: 'b',
        tripUpdate: {
          trip: { routeId: '61C' },
          stopTimeUpdate: [{ stopId: 'near', arrival: { time: start + 10 } }]
        }
      }
    ]
  }).finish();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(globalThis, 'fetch').mockResolvedValue(response(bytes));
  try {
    expect(service.getNextStop('trip-1')).toBeUndefined();
    service.start();
    await jest.advanceTimersByTimeAsync(0);
    service.stop();
    expect(service.getNextStop('trip-1')).toEqual({
      stopId: 'near',
      arrivalTime: (start + 40) * 1000
    });
    expect(service.getNextStop('trip-2')).toBeUndefined();
    await jest.advanceTimersByTimeAsync(41_000);
    expect(service.getNextStop('trip-1')?.stopId).toBe('middle');
    await jest.advanceTimersByTimeAsync(60_000);
    expect(service.isHealthy()).toBe(false);
    expect(service.getNextStop('trip-1')).toBeUndefined();
  } finally {
    service.stop();
    jest.useRealTimers();
    jest.restoreAllMocks();
  }
});

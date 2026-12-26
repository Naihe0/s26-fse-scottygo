import { transit_realtime } from 'gtfs-realtime-bindings';
import alertsService from '../../../server/services/alerts.service';
import gtfsService from '../../../server/services/gtfs.service';
import tripUpdatesService from '../../../server/services/trip-updates.service';
import vehiclePositionsService from '../../../server/services/vehicle-positions.service';

const STOP = '7117';
const services = [alertsService, tripUpdatesService, vehiclePositionsService];

/** A Pittsburgh clock time on a day of December 2026. */
const at = (clock: string, day = 24) =>
  Date.parse(`2026-12-${day}T${clock}:00-05:00`);
/** Timetable minutes; the hours of a night's last trips go past 24. */
const minutes = (clock: string) => {
  const [hour, minute] = clock.split(':').map(Number);
  return hour * 60 + minute;
};
const trip = (tripId: string, way: string, first: string, last: string) => ({
  tripId,
  routeId: '61C',
  direction: way === 'IB' ? 'INBOUND' : 'OUTBOUND',
  first: minutes(first),
  last: minutes(last)
});
/** Runs every day; in the morning, two buses pass each other on the way. */
const timetable = [
  trip('morning-in', 'IB', '08:34', '09:14'),
  trip('morning-out', 'OB', '08:34', '09:14'),
  trip('noon-in', 'IB', '12:34', '13:14'),
  trip('evening-out', 'OB', '20:34', '21:14'),
  trip('late-out', 'OB', '23:54', '24:29'),
  trip('last-out', 'OB', '24:54', '25:30')
];

/** What each live feed answers; null while it is down. */
let feeds: Record<string, transit_realtime.IFeedEntity[] | null>;

function answer(url: string): Response {
  const entity = feeds[url.split('/').pop()!];
  if (!entity)
    return { ok: false, status: 503, headers: new Headers() } as Response;
  const bytes = transit_realtime.FeedMessage.encode({
    header: { gtfsRealtimeVersion: '2.0' },
    entity
  }).finish();
  return { ok: true, arrayBuffer: async () => bytes } as unknown as Response;
}

async function poll(): Promise<void> {
  services.forEach((service) => service.start());
  await jest.advanceTimersByTimeAsync(0);
  services.forEach((service) => service.stop());
}

const notice = (text: string, title = '12/24 61C OS', id = 'notice') => ({
  id,
  alert: {
    headerText: { translation: [{ text: title }] },
    descriptionText: { translation: [{ text }] },
    informedEntity: [{ routeId: '61C' }]
  }
});

const listed = (tripId: string, time: number, bus?: string) => ({
  id: tripId,
  tripUpdate: {
    trip: { tripId, routeId: '61C' },
    ...(bus ? { vehicle: { id: bus }, timestamp: Date.now() / 1000 } : {}),
    stopTimeUpdate: [{ stopId: STOP, arrival: { time: time / 1000 } }]
  }
});

const bus = (tripId: string, measured: number | null = Date.now()) => ({
  id: '3301',
  vehicle: {
    trip: { tripId, routeId: '61C' },
    vehicle: { id: '3301' },
    position: { latitude: 40.44, longitude: -79.94 },
    ...(measured === null ? {} : { timestamp: measured / 1000 })
  }
});

/** Whether the arrivals at the stop say that this trip does not run. */
async function marked(
  tripId: string,
  time: number,
  bus?: string
): Promise<boolean> {
  feeds.trips = [listed(tripId, time, bus)];
  await poll();
  const [arrival, another] = tripUpdatesService.getPredictions(STOP);
  expect(arrival.predictedArrivalTime).toBe(time);
  expect(another).toBeUndefined();
  return arrival.notRunning ?? false;
}

describe('arrivals of trips that a notice takes out of service', () => {
  beforeEach(async () => {
    jest.useFakeTimers();
    jest.setSystemTime(at('08:00'));
    for (const method of ['log', 'warn', 'error'] as const)
      jest.spyOn(console, method).mockImplementation(() => undefined);
    jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (url) => answer(String(url)));
    jest
      .spyOn(gtfsService, 'getTripsOn')
      .mockImplementation((_date, routeIds) =>
        timetable.filter(({ routeId }) => routeIds.has(routeId))
      );
    feeds = { alerts: [], trips: [], vehicles: [] };
    await poll();
  });

  afterEach(() => {
    services.forEach((service) => service.stop());
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test('are marked only in the direction the notice names', async () => {
    feeds.alerts = [notice('61C OS\n\nIB:\n8:34a - 9:14a')];
    expect(await marked('morning-in', at('08:50'))).toBe(true);
    expect(await marked('morning-out', at('08:50'))).toBe(false);
    feeds.alerts = [notice('61C OS\n\nOB:\n8:34a - 9:14a')];
    expect(await marked('morning-in', at('08:50'))).toBe(false);
    expect(await marked('morning-out', at('08:50'))).toBe(true);
  });

  test('need AM or PM only when both halves of the day have such a trip', async () => {
    feeds.alerts = [notice('IB 12:34-1:14\nOB 8:34-9:14')];
    expect(await marked('noon-in', at('12:50'))).toBe(true);
    expect(await marked('morning-out', at('08:50'))).toBe(false);
    expect(await marked('evening-out', at('20:50'))).toBe(false);
    feeds.alerts = [notice('OB 8:34-9:14p')];
    expect(await marked('morning-out', at('08:50'))).toBe(false);
    expect(await marked('evening-out', at('20:50'))).toBe(true);
  });

  test('keep their service day after midnight', async () => {
    feeds.alerts = [notice('OB:\n11:54p - 12:29a\n12:54a - 1:30a')];
    expect(await marked('late-out', at('23:58'))).toBe(true);
    jest.setSystemTime(at('00:20', 25));
    expect(await marked('late-out', at('00:25', 25))).toBe(true);
    expect(await marked('last-out', at('00:58', 25))).toBe(true);
    // The night before had the same trips, and so has the one after.
    jest.setSystemTime(at('00:20', 24));
    expect(await marked('last-out', at('00:58', 24))).toBe(false);
    jest.setSystemTime(at('00:20', 26));
    expect(await marked('last-out', at('00:58', 26))).toBe(false);
  });

  test('are ordinary departures again once the notice is withdrawn', async () => {
    feeds.alerts = [notice('IB 8:34a - 9:14a')];
    expect(await marked('morning-in', at('08:50'))).toBe(true);
    feeds.alerts = [];
    expect(await marked('morning-in', at('08:50'))).toBe(false);
  });

  test('stay marked while the notices or the buses cannot be read', async () => {
    feeds.alerts = [notice('IB 8:34a - 9:14a')];
    expect(await marked('morning-in', at('08:50'))).toBe(true);
    feeds.alerts = null;
    feeds.vehicles = null;
    jest.setSystemTime(at('08:40'));
    expect(await marked('morning-in', at('08:50'))).toBe(true);
    expect(alertsService.isHealthy()).toBe(false);
  });

  test('are not marked while a bus is on the trip', async () => {
    feeds.alerts = [notice('IB 8:34a - 9:14a')];
    expect(await marked('morning-in', at('08:50'), '3301')).toBe(false);
    feeds.vehicles = [bus('morning-in')];
    expect(await marked('morning-in', at('08:50'))).toBe(false);
    jest.setSystemTime(at('08:01'));
    feeds.vehicles = [bus('morning-out')];
    expect(await marked('morning-in', at('08:50'))).toBe(true);
  });

  test('an outage or repeated old GPS fix cannot undo a new cancellation', async () => {
    const fix = bus('morning-in');
    feeds.vehicles = [fix];
    expect(await marked('morning-in', at('08:50'))).toBe(false);
    feeds.alerts = [notice('IB 8:34a - 9:14a')];
    feeds.vehicles = null;
    jest.setSystemTime(at('08:20'));
    expect(await marked('morning-in', at('08:50'))).toBe(true);
    expect(vehiclePositionsService.isHealthy()).toBe(false);
    feeds.vehicles = [fix];
    expect(await marked('morning-in', at('08:50'))).toBe(true);
    expect(vehiclePositionsService.isHealthy()).toBe(true);
    feeds.vehicles = [bus('morning-in')];
    expect(await marked('morning-in', at('08:50'))).toBe(false);
  });

  test.each([null, -6_000, 91_000])(
    'a missing or implausible GPS time (age %s ms) is not evidence of service',
    async (age) => {
      feeds.alerts = [notice('IB 8:34a - 9:14a')];
      feeds.vehicles = [
        bus('morning-in', age === null ? null : Date.now() - age)
      ];
      expect(await marked('morning-in', at('08:50'))).toBe(true);
    }
  );

  test('both vehicle feeds expire at the observation time, even when republished', async () => {
    feeds.alerts = [notice('IB 8:34a - 9:14a')];
    feeds.vehicles = [bus('morning-in')];
    feeds.trips = [listed('morning-in', at('08:50'), '3301')];
    const arrival = () => tripUpdatesService.getPredictions(STOP)[0];
    jest.setSystemTime(at('08:00') + 90_000);
    await poll();
    expect(arrival().notRunning).toBeUndefined();
    expect(arrival().vid).toBe('3301');
    jest.setSystemTime(at('08:00') + 91_000);
    expect(arrival().notRunning).toBe(true);
    expect(arrival().vid).toBeUndefined();
    expect(arrival()).not.toHaveProperty('vehicleUpdatedAt');
    expect(await marked('morning-in', at('08:50'), '3301')).toBe(false);
  });

  test('an unhealthy feed cannot confirm a vehicle from its last snapshot', async () => {
    feeds.alerts = [notice('IB 8:34a - 9:14a')];
    feeds.vehicles = [bus('morning-in')];
    expect(await marked('morning-in', at('08:50'), '3301')).toBe(false);
    feeds.vehicles = feeds.trips = null;
    await poll();
    expect(tripUpdatesService.getPredictions(STOP)[0].notRunning).toBe(true);
  });

  test('a vehicle ID alone cannot clear a cancellation, but a recent fix can', async () => {
    feeds.alerts = [notice('IB 8:34a - 9:14a')];
    const entry = listed('morning-in', at('08:50'), '3301');
    delete entry.tripUpdate.timestamp;
    feeds.trips = [entry];
    await poll();
    const arrival = () => tripUpdatesService.getPredictions(STOP)[0];
    expect(arrival().notRunning).toBe(true);
    expect(arrival().vid).toBeUndefined();
    feeds.vehicles = [bus('morning-in')];
    await poll();
    expect(arrival().notRunning).toBeUndefined();
  });

  test.each([
    ['fits the timetable to the minute', 'IB 8:34a - 9:14a', true],
    ['is a minute or two off at the last stop', 'IB 8:34a - 9:16a', true],
    ['ends at another time', 'IB 8:34a - 9:24a', false],
    ['starts at another time', 'IB 8:35a - 9:14a', false],
    ['has unreadable times', 'IB 8:34a[-9:14a', false],
    ['names no direction', '8:34a - 9:14a', false]
  ])('a notice that %s', async (_words, text, expected) => {
    feeds.alerts = [notice(text)];
    expect(await marked('morning-in', at('08:50'))).toBe(expected);
  });

  test('take the date from the notice and never guess one', async () => {
    const text = 'IB 8:34a - 9:14a';
    feeds.alerts = [notice(text, '61C OS')];
    expect(await marked('morning-in', at('08:50'))).toBe(false);
    feeds.alerts = [notice(text, '61C OS', '12/24 61C 45')];
    expect(await marked('morning-in', at('08:50'))).toBe(true);
    feeds.alerts = [notice(text, '12/23 61C OS')];
    expect(await marked('morning-in', at('08:50'))).toBe(false);
    feeds.alerts = [notice(text, '12/24 61C detour')];
    expect(await marked('morning-in', at('08:50'))).toBe(false);
  });

  test('are found once the timetable has loaded', async () => {
    const revision = jest.spyOn(gtfsService, 'tripRevision', 'get');
    const lookup = jest.mocked(gtfsService.getTripsOn).mockReturnValue([]);
    feeds.alerts = [notice('IB 8:34a - 9:14a')];
    expect(await marked('morning-in', at('08:50'))).toBe(false);
    lookup.mockReturnValue(timetable);
    revision.mockReturnValue(2);
    expect(tripUpdatesService.getPredictions(STOP)[0].notRunning).toBe(true);
    // Every arrival asks; the notices are read once.
    const calls = lookup.mock.calls.length;
    tripUpdatesService.getPredictions(STOP);
    expect(lookup).toHaveBeenCalledTimes(calls);
  });
});

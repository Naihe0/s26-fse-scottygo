import type { IPrediction } from '../../../common/transit.interface';
import type { RideSettings } from '../../../common/ride-alerts';
import alerts from '../../../server/services/alerts.service';
import gtfs from '../../../server/services/gtfs.service';
import updates from '../../../server/services/trip-updates.service';
import cancellations from '../../../server/services/cancelled-trips.service';
import { inspectRide, rideSettings, startRide } from '../../../server/services/ride-watch';

const minute = 60_000;
const now = Date.parse('2026-12-24T10:00:00-05:00');
const visit = (trip: string, seq = 5) => JSON.stringify(['prt', trip, '20261224', '', seq]);
const bus = (minutes: number, props: Partial<IPrediction> = {}): IPrediction => ({
  stopId: '7117', routeId: '61C', direction: 'INBOUND', destination: 'Downtown',
  vid: '201', occurrenceId: visit('trip-' + minutes), predictedArrivalTime: now + minutes * minute,
  isDelayed: false, minutes, ...props
});
const original = bus(10);
const cancelled = { ...original, notRunning: true, vid: undefined };
const settings: RideSettings = {
  stopId: '7117', occurrenceId: original.occurrenceId!, walkMinutes: 5, bufferMinutes: 2
};
const start = (input = settings) => startRide(input, now)!;
let rows: IPrediction[];

beforeEach(() => {
  rows = [original];
  jest.spyOn(Date, 'now').mockReturnValue(now);
  jest.spyOn(gtfs, 'isLoaded').mockReturnValue(true);
  jest.spyOn(gtfs, 'getTripDirection').mockReturnValue('INBOUND');
  jest.spyOn(gtfs, 'getTripDestination').mockReturnValue('Downtown');
  jest.spyOn(gtfs, 'getBoardingsOn').mockReturnValue([{ tripId: 'trip-10', seconds: 36600, sequence: 5 }]);
  jest.spyOn(alerts, 'isHealthy').mockReturnValue(true);
  jest.spyOn(cancellations, 'isCancelled').mockReturnValue(false);
  jest.spyOn(updates, 'isHealthy').mockReturnValue(true);
  jest.spyOn(updates, 'getPredictions').mockImplementation(() => rows);
  jest.spyOn(updates, 'getLastFetched').mockReturnValue(new Date(now));
  jest.spyOn(updates, 'hasRecentService').mockImplementation(trip => trip !== 'trip-10' && trip !== 'stale');
  jest.spyOn(updates, 'withdrawal').mockReturnValue(undefined);
});
afterEach(() => jest.restoreAllMocks());

test('enrollment allowlists fields and validates the exact PRT identity and bounded walk', () => {
  expect(rideSettings({ ...settings, lat: 4, title: 'not saved' })).toEqual(settings);
  for (const bad of [
    { stopId: '7117/' }, { occurrenceId: 'fake' }, { occurrenceId: '["cmu","trip","","",3]' },
    { walkMinutes: -1 }, { walkMinutes: 91 }, { walkMinutes: 1.5 }, { walkMinutes: '4' },
    { bufferMinutes: 0 }, { bufferMinutes: 15 }
  ]) expect(rideSettings({ ...settings, ...bad })).toBeUndefined();
  expect(rideSettings({ ...settings, walkMinutes: null, bufferMinutes: 5 })).toBeDefined();
  expect(start().expiresAt).toBe(now + 15 * minute);
  expect(start({ ...settings, stopId: '7118' })).toBeUndefined();
  expect(start({ ...settings, occurrenceId: visit('trip-10', 6) })).toBeUndefined();
});

test('only an unambiguous, current, non-cancelled visit within two hours can be watched', () => {
  for (rows of [[], [cancelled], [original, original], [bus(121, { occurrenceId: original.occurrenceId })],
    [bus(0, { occurrenceId: original.occurrenceId })]]) expect(start()).toBeUndefined();
  rows = [original];
  jest.mocked(updates.getLastFetched).mockReturnValue(new Date(now - 90_001));
  expect(start()).toBeUndefined();
  jest.mocked(updates.getLastFetched).mockReturnValue(new Date(now));
  jest.mocked(alerts.isHealthy).mockReturnValue(false);
  expect(start()).toBeUndefined();
});

test('no alert on stale data, a vanished trip, a skip, or a cancelled trip with contrary evidence', () => {
  const watch = start();
  rows = [];
  expect(inspectRide(watch, now)).toMatchObject({ watch: { state: 'missing' } });
  expect(inspectRide(watch, now).notice).toBeUndefined();
  jest.mocked(updates.withdrawal).mockReturnValue({
    routeId: '61C', date: '20261224', start: '', kind: 'omitted', firstSeenAt: now
  });
  expect(inspectRide(watch, now).notice).toBeUndefined();
  jest.mocked(cancellations.isCancelled).mockReturnValue(true);
  expect(inspectRide(watch, now).notice?.title).toContain('cancelled');
  jest.mocked(updates.hasRecentService).mockReturnValue(true);
  expect(inspectRide(watch, now).notice).toBeUndefined();
  rows = [cancelled];
  jest.mocked(updates.getLastFetched).mockReturnValue(new Date(now - 90_001));
  expect(inspectRide(watch, now).notice).toBeUndefined();
  jest.mocked(updates.getLastFetched).mockReturnValue(new Date(now));
  jest.mocked(updates.isHealthy).mockReturnValue(false);
  expect(inspectRide(watch, now).notice).toBeUndefined();
});

test('send-time choice honors the raw walk and buffer cutoff, including an earlier catchable trip', () => {
  const watch = start();
  rows = [
    cancelled, bus(6), bus(7, { predictedArrivalTime: now + 7 * minute - 1 }),
    bus(7, { occurrenceId: visit('exact') }), bus(9), bus(18)
  ];
  const notice = inspectRide(watch, now).notice!;
  expect(notice).toMatchObject({ stopId: '7117', kind: 'ride-change', title: '61C · 10:10 AM ET cancelled' });
  expect(notice.body).toMatch(/10:07 AM ET.*5 min walk.*2 min/);
  expect(inspectRide(watch, now + 1).notice?.body).toContain('10:09 AM');
  expect(inspectRide({ ...watch, bufferMinutes: 5 }, now).notice?.body).toContain('10:18 AM');
  expect(inspectRide({ ...watch, walkMinutes: null }, now).notice?.body).toContain('If at the stop');
});

test('a timetable, loop, short turn, duplicate, skip, stale assignment or further cancellation is never a recommendation', () => {
  const watch = start();
  rows = [
    cancelled, bus(8, { direction: 'OUTBOUND' }), bus(9, { destination: 'Short turn' }),
    bus(11, { routeId: '61A' }), bus(12, { vid: 'scheduled' }), bus(13, { notRunning: true }),
    bus(14, { isDelayed: true }), bus(15), bus(15), bus(16, { occurrenceId: visit('stale') }),
    bus(17, { occurrenceId: visit('trip-10', 9) }), bus(18, { stopId: '88' }), bus(19)
  ];
  jest.mocked(updates.withdrawal).mockImplementation(trip => trip === 'trip-19'
    ? { routeId: '61C', date: '', start: '', kind: 'omitted', firstSeenAt: now } : undefined);
  expect(inspectRide(watch, now).notice?.body).toContain('No confirmed replacement');
  rows.push(bus(20));
  expect(inspectRide(watch, now).notice?.body).toContain('10:20 AM');
});

test('only one cancellation per transition, and two distinct healthy observations for reinstatement', () => {
  const watch = start();
  rows = [cancelled];
  const first = inspectRide(watch, now);
  expect(first.notice).toBeDefined();
  first.watch.notified = 'cancelled';
  expect(inspectRide(first.watch, now).notice).toBeUndefined();
  rows = [original];
  const one = inspectRide(first.watch, now);
  expect(one.notice).toBeUndefined();
  const source = jest.spyOn(updates, 'observationTime').mockReturnValue(now);
  jest.mocked(updates.getLastFetched).mockReturnValue(new Date(now + 15_000));
  expect(inspectRide(one.watch, now + 15_000).notice).toBeUndefined();
  source.mockReturnValue(now + 30_000);
  jest.mocked(updates.getLastFetched).mockReturnValue(new Date(now + 30_000));
  const confirmed = inspectRide(one.watch, now + 30_000);
  expect(confirmed.notice?.title).toContain('listed again');
  expect(inspectRide(confirmed.watch, now + 35_000).notice?.title).toContain('listed again');
  jest.mocked(alerts.isHealthy).mockReturnValue(false);
  expect(inspectRide(one.watch, now + 30_000).notice).toBeUndefined();
});

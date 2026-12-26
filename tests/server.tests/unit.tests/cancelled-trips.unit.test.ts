import { transit_realtime } from 'gtfs-realtime-bindings';
import alertsService from '../../../server/services/alerts.service';
import gtfsService from '../../../server/services/gtfs.service';
import tripUpdatesService from '../../../server/services/trip-updates.service';
import vehiclePositionsService from '../../../server/services/vehicle-positions.service';
import { checkWatchedVisit, checkWalkingVisits } from '../../../server/services/watched-visit.service';
import { serviceDayStart } from '../../../server/services/cancelled-trips.service';
import { BoardingIndex } from '../../../server/services/boarding-index';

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

test('the boarding index keeps loop calls, overnight seconds and active pickups only', () => {
  const index = new BoardingIndex();
  index.add('late','61C',[
    {stopId: STOP, time:'23:12:21', sequence:5, pickup:true},
    {stopId: STOP, time:'23:20:01', sequence:7, pickup:false},
    {stopId: STOP, time:'24:02:03', sequence:9, pickup:true},
    {stopId: STOP, time:'25:04:05', sequence:12, pickup:true}
  ]);
  expect(index.get('61C',STOP,()=>true)).toEqual([
    {tripId:'late',sequence:5,seconds:23*3600+12*60+21,repeated:true},
    {tripId:'late',sequence:9,seconds:24*3600+123,repeated:true}
  ]);
  expect(index.get('61C',STOP,()=>false)).toEqual([]);
  expect(index.get('61D',STOP,()=>true)).toEqual([]);
  expect(serviceDayStart(new Date(2026,2,8))).toBe(Date.UTC(2026,2,8,4));
  expect(serviceDayStart(new Date(2026,10,1))).toBe(Date.UTC(2026,10,1,5));
});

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

  describe('watched cancellation recovery', () => {
    const watchId = JSON.stringify(['prt', 'morning-in', '', '', 3]);
    const query = { watchId, watchAt: String(at('08:50')), watchRoute: '61C' };
    const check = () => checkWatchedVisit(STOP, query, tripUpdatesService.getPredictions(STOP));
    const visit = (tripId: string, time: string, sequence = 3) =>
      ({ tripId, sequence, seconds: minutes(time) * 60 });
    const calls = [visit('morning-in', '08:50'), visit('morning-out', '09:00'),
      visit('other-branch', '09:02'), visit('later', '09:12'), visit('last', '09:32')];

    beforeEach(() => {
      jest.spyOn(gtfsService, 'isLoaded').mockReturnValue(true);
      jest.spyOn(gtfsService, 'getTripDirection').mockImplementation(tripId =>
        tripId === 'morning-out' ? 'OUTBOUND' : 'INBOUND');
      jest.spyOn(gtfsService, 'getTripDestination').mockImplementation(tripId =>
        tripId === 'other-branch' ? 'Oakland' : 'Downtown');
      jest.spyOn(gtfsService, 'getBoardingsOn').mockImplementation((day, route, stop) =>
        day.getDate() === 24 && route === '61C' && stop === STOP ? calls : []);
    });

    test('a missing visit needs an exact notice, excludes other branches and omits a live duplicate', async () => {
      expect(check()?.state).toBe('missing');
      feeds.alerts = [notice('IB 8:34a - 9:14a')];
      const live = listed('later', at('09:10'));
      feeds.trips = [{...live, tripUpdate: {...live.tripUpdate,
        stopTimeUpdate: [{...live.tripUpdate.stopTimeUpdate[0], stopSequence: 4}]}}];
      await poll();
      expect(check()).toEqual({ occurrenceId: watchId, state: 'cancelled', scheduled: [at('09:32')] });
      expect(checkWatchedVisit('other-stop', query, [])?.state).toBe('missing');
      expect(checkWatchedVisit(STOP, query, [], '61D')).toBeUndefined();
      feeds.vehicles = [bus('morning-in')];
      await poll();
      expect(check()?.state).toBe('missing');
      feeds.vehicles = [];
      feeds.alerts = null;
      await poll();
      expect(check()?.state).toBe('unavailable');
      feeds.alerts = [];
      await poll();
      expect(check()?.state).toBe('missing');
    });

    test('explicit CANCELED without stop times confirms only that service date and excludes other withdrawn runs', async () => {
      const withdrawn = (tripId: string, startDate: string, kind = 3) => ({
        id: tripId, tripUpdate: { trip: { tripId, routeId: '61C', startDate, scheduleRelationship: kind } }
      });
      feeds.trips = [withdrawn('morning-in', '20261223')];
      await poll();
      expect(check()?.state).toBe('missing');
      feeds.trips = [withdrawn('morning-in', '20261224'), withdrawn('later', '20261224'),
        {id:'last',tripUpdate:{trip:{tripId:'last',routeId:'61C'},
          stopTimeUpdate:[{stopSequence:99,stopId:STOP,scheduleRelationship:1}]}}];
      await poll();
      expect(check()).toEqual({occurrenceId:watchId,state:'cancelled',scheduled:[]});
      feeds.trips = [withdrawn('morning-in', '20261224', 7)];
      await poll();
      expect(check()?.state).toBe('missing');
    });

    test('renumbered stop sequences are safe on a unique visit but never guessed for a loop', async () => {
      feeds.alerts = [notice('IB 8:34a - 9:14a')];
      await poll();
      const shifted = {...query,watchId:JSON.stringify(['prt','morning-in','','',9])};
      expect(checkWatchedVisit(STOP, shifted, [])?.state).toBe('cancelled');
      jest.mocked(gtfsService.getBoardingsOn).mockReturnValue([...calls,visit('morning-in','09:00',8)]);
      expect(checkWatchedVisit(STOP, shifted, [])?.state).toBe('missing');
      expect(check()?.state).toBe('cancelled');
    });

    test.each(['deleted', 'skipped'])('a %s trip keeps an independent matched cancellation notice', async mode => {
      feeds.alerts = [notice('IB 8:34a - 9:14a')];
      const omission = {id:'trip',tripUpdate:{trip:{
        tripId:'morning-in',routeId:'61C',startDate:'20261224',
        scheduleRelationship:mode==='deleted'?7:0
      },stopTimeUpdate:mode==='skipped'?[{stopId:STOP,stopSequence:3,scheduleRelationship:1}]:[]}};
      feeds.trips = [omission];
      await poll();
      expect(check()?.state).toBe('cancelled');
      feeds.trips = [];
      await poll();
      expect(check()?.state).toBe('cancelled');
      feeds.trips = [omission];
      await poll();
      expect(check()?.state).toBe('cancelled');
      feeds.alerts = [];
      await poll();
      expect(check()?.state).toBe('missing');
    });

    test('invalid or far-future watch parameters never run a timetable lookup', () => {
      for (const bad of [{watchId:'invalid'}, {watchId: ['array']}, {watchId:'x'.repeat(300)},
        {watchId:'["prt","trip","","",-1]'}, {watchRoute:{}}]) {
        expect(checkWatchedVisit(STOP,{...query,...bad},[])).toBeUndefined();
      }
      expect(checkWatchedVisit(STOP,{...query,watchAt:String(at('19:00'))},[])?.state).toBe('unavailable');
      expect(gtfsService.getBoardingsOn).not.toHaveBeenCalled();
    });

    test('an alerts outage does not freeze an actively listed bus and batches are bounded', async () => {
      feeds.alerts = null;
      await poll();
      const rows = [{stopId:STOP, routeId:'61C',occurrenceId:watchId, predictedArrivalTime:at('08:50'),minutes:50,isDelayed:false}];
      const visit = [watchId, '61C', at('08:50')];
      expect(checkWatchedVisit(STOP, query, rows)?.state).toBe('listed');
      expect(checkWalkingVisits(STOP, JSON.stringify([visit]), rows)).toEqual([
        {occurrenceId:watchId,state:'listed',pendingConfirmation:true}
      ]);
      expect(checkWalkingVisits(STOP, JSON.stringify(Array(9).fill(visit)), rows)).toBeUndefined();
      expect(checkWalkingVisits(STOP, 'bad', rows)).toBeUndefined();
    });

    test('explicit cancellation wins over a same-visit skip, in either message order', async () => {
      const trip = {tripId:'morning-in', routeId:'61C',startDate:'20261224'};
      const skipped = {id:'skip',tripUpdate:{trip,stopTimeUpdate:[{stopId:STOP,stopSequence:3,scheduleRelationship:1}]}};
      const withdrawn = {id:'withdrawn',tripUpdate:{trip:{...trip,scheduleRelationship:3}}};
      for (const items of [[skipped,withdrawn],[withdrawn,skipped]]) {
        feeds.trips = items;
        await poll();
        expect(check()?.state).toBe('cancelled');
      }
    });

    test('a listed cancellation beyond the timetable horizon is still visible', () => {
      const far = {...query,watchAt:String(at('12:00'))};
      const rows = [{stopId:STOP,routeId:'61C',occurrenceId:watchId,
        predictedArrivalTime:at('12:00'),minutes:240,isDelayed:false,notRunning:true}];
      expect(checkWatchedVisit(STOP,far,rows)).toEqual({occurrenceId:watchId,state:'cancelled'});
      expect(gtfsService.getBoardingsOn).not.toHaveBeenCalled();
    });

    test('only GPS at or after a timestamped cancellation can overrule it', async () => {
      feeds.trips = [{id:'trip',tripUpdate:{timestamp:(Date.now()-10000)/1000,trip:{
        tripId:'morning-in', routeId:'61C', startDate:'20261224',scheduleRelationship:3
      }}}];
      feeds.vehicles = [bus('morning-in',Date.now()-30000)];
      await poll();
      expect(check()?.state).toBe('cancelled');
      feeds.vehicles = [bus('morning-in',Date.now())];
      await poll();
      expect(check()?.state).toBe('missing');
    });

    test('replaying an undated cancellation preserves the first receipt boundary', async () => {
      feeds.trips = [{id:'trip',tripUpdate:{trip:{
        tripId:'morning-in', routeId:'61C', startDate:'20261224',scheduleRelationship:3
      }}}];
      feeds.vehicles = [bus('morning-in',Date.now()-30000)];
      await poll();
      expect(check()?.state).toBe('cancelled');
      jest.setSystemTime(Date.now()+30000);
      feeds.vehicles = [bus('morning-in',Date.now()-5000)];
      await poll();
      expect(check()?.state).toBe('missing');
    });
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

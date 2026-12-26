import { EventEmitter } from 'events';
import { PassThrough } from 'stream';
import { spawn } from 'child_process';
import fsPromises from 'fs/promises';
import { GTFSService } from '../../../server/services/gtfs.service';

jest.mock('child_process', () => ({ spawn: jest.fn() }));

const tables: Record<string, string> = {
  'routes.txt':
    'route_id,route_short_name,route_long_name,route_color\n61C,61C,MCKEESPORT-HOMESTEAD,C41230\n',
  'stops.txt':
    'stop_id,stop_name,stop_lat,stop_lon\n1,First,40.44,-79.94\n2,Last,40.45,-79.93\n',
  'shapes.txt':
    'shape_id,shape_pt_sequence,shape_pt_lat,shape_pt_lon\nshape,2,40.45,-79.93\nshape,1,40.44,-79.94\n',
  'trips.txt':
    'trip_id,route_id,service_id,direction_id,shape_id,trip_headsign\ntrip,61C,daily,0,shape,Downtown\n',
  'calendar.txt':
    'service_id,sunday,monday,tuesday,wednesday,thursday,friday,saturday,start_date,end_date\ndaily,1,1,1,1,1,1,1,20260101,20261231\n',
  'calendar_dates.txt': 'service_id,date,exception_type\ndaily,20260920,2\n',
  'stop_times.txt':
    'trip_id,departure_time,stop_id,stop_sequence\ntrip,08:00:00,1,1\ntrip,08:30:00,2,2\n'
};

function unzipChild(content: string, exitCode = 0) {
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    stdin: new PassThrough(),
    exitCode: null as number | null,
    kill: jest.fn()
  });
  child.kill.mockImplementation(() => {
    if (child.exitCode === null) {
      child.exitCode = 1;
      child.stdout.destroy();
      child.stderr.end();
      child.emit('close', 1);
    }
    return true;
  });
  // Match child-process scheduling: listeners are attached before output arrives.
  setImmediate(() => {
    child.stdout.end(content);
    child.stderr.end(exitCode ? 'fixture unzip failure' : '');
    child.exitCode = exitCode;
    child.emit('close', exitCode);
  });
  return child;
}

describe('bounded streaming GTFS startup', () => {
  let fetchMock: jest.SpyInstance;
  const spawnMock = jest.mocked(spawn);

  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response('fixture archive'));
    spawnMock.mockReset().mockImplementation((_command, args) => {
      const filename = args![2];
      return unzipChild(tables[filename]) as unknown as ReturnType<
        typeof spawn
      >;
    });
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test('streams every table and preserves sorted geometry, calendars, direction, and schedules', async () => {
    const service = new GTFSService();
    await service.load();

    expect(service.isLoaded()).toBe(true);
    expect(service.getRoutes()).toEqual([
      expect.objectContaining({ id: '61C', name: 'McKeesport-Homestead', color: '#C41230' })
    ]);
    expect(service.getPatterns('61C')).toEqual([
      {
        direction: 'OUTBOUND',
        shapeId: 'shape',
        path: [
          { lat: 40.44, lng: -79.94 },
          { lat: 40.45, lng: -79.93 }
        ]
      }
    ]);
    expect(
      service.getStopsByDirection('61C', 'OUTBOUND').map((stop) => stop.stopId)
    ).toEqual(['1', '2']);
    expect(service.getTripDirection('trip')).toBe('OUTBOUND');
    expect(service.getTripShapeId('trip')).toBe('shape');
    expect(service.getTripShapeId('unknown')).toBeUndefined();
    expect(service.getTripDirection('trip', '61C')).toBe('OUTBOUND');
    expect(service.getTripShapeId('trip', '61C')).toBe('shape');
    // A live-feed trip ID reused for another route must not inherit this
    // static trip's direction or shape, even though the ID exists.
    expect(service.getTripDirection('trip', '28X')).toBeUndefined();
    expect(service.getTripShapeId('trip', '28X')).toBeUndefined();
    expect(service.getTripDirection('unknown', '61C')).toBeUndefined();
    expect(service.getTripShapeId('unknown', '61C')).toBeUndefined();
    expect(service.filterRoutesByDate(new Date(2026, 8, 19))).toHaveLength(1);
    expect(service.filterRoutesByDate(new Date(2026, 8, 20))).toHaveLength(0);
    expect(service.getRouteSchedule('61C')?.directions).toEqual([
      {
        direction: 'OUTBOUND',
        firstTrip: '08:00',
        lastTrip: '08:30',
        headsign: 'Downtown'
      }
    ]);
    expect(spawnMock.mock.calls.map((call) => call[1]![2])).toEqual(
      Object.keys(tables)
    );
    await expect(
      fsPromises.stat(spawnMock.mock.calls[0][1]![1])
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });

  test('concurrent callers share one download and parsing run', async () => {
    const service = new GTFSService();
    await Promise.all([service.load(), service.load()]);
    await service.load();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(spawnMock).toHaveBeenCalledTimes(7);
  });

  test('shares transfer membership between search and route details without inflating bulk map stops', async () => {
    const additions: Record<string, string> = {
      'routes.txt': '61D,61D,Transfer route,333333\n',
      'trips.txt': 'other,61D,daily,0,shape,Oakland\n',
      'stop_times.txt': 'other,09:00:00,2,1\nother,09:05:00,2,2\n'
    };
    spawnMock.mockImplementation((_command, args) => {
      const file = args![2];
      return unzipChild(
        tables[file] + (additions[file] ?? '')
      ) as unknown as ReturnType<typeof spawn>;
    });
    const service = new GTFSService();
    await service.load();
    const detail = service.getStopsByDirection('61C', 'OUTBOUND', true);
    expect(detail.find((stop) => stop.stopId === '2')?.routes).toEqual([
      '61C',
      '61D'
    ]);
    expect(detail.find((stop) => stop.stopId === '1')?.routes).toEqual(['61C']);
    expect(
      service.getAllStops().find((stop) => stop.stopId === '2')?.routes
    ).toEqual(['61C', '61D']);
    expect(
      service.getStopsByDirection('61C', 'OUTBOUND')[1].routes
    ).toBeUndefined();
  });

  test('names each trip, stop and direction by where its buses go', async () => {
    const additions: Record<string, string> = {
      'stops.txt': '3,FIFTH AVE + MOREWOOD FS,40.46,-79.92\n',
      'trips.txt': [
        'short,61C,daily,0,shape,OUTBOUND-WATERFRONT',
        'long-1,61C,daily,0,shape,OUTBOUND-MCKEESPORT',
        'long-2,61C,daily,0,shape,OUTBOUND-MCKEESPORT',
        'plain,61C,daily,1,shape,\n'
      ].join('\n'),
      // The feed keeps a trip's rows together but not in travel order.
      'stop_times.txt': [
        'short,09:10:00,2,20',
        'short,09:00:00,1,10',
        'long-1,10:20:00,3,30',
        'long-1,10:00:00,1,10',
        'long-1,10:10:00,2,20',
        'long-2,11:10:00,2,20',
        'long-2,11:20:00,3,30',
        'long-2,11:00:00,1,10',
        'plain,12:00:00,3,1',
        'plain,12:10:00,1,2\n'
      ].join('\n')
    };
    spawnMock.mockImplementation((_command, args) => {
      const file = args![2];
      return unzipChild(
        tables[file] + (additions[file] ?? '')
      ) as unknown as ReturnType<typeof spawn>;
    });
    const service = new GTFSService();
    await service.load();

    expect(service.getTripDestination('long-1', '61C')).toBe('McKeesport');
    expect(service.getTripDestination('short')).toBe('Waterfront');
    expect(service.getTripDestination('plain')).toBeUndefined();
    expect(service.getTripDestination('unknown')).toBeUndefined();
    // A live trip ID reused by another route must not borrow this headsign.
    expect(service.getTripDestination('long-1', '28X')).toBeUndefined();

    const stops = new Map(service.getAllStops().map((s) => [s.stopId, s]));
    // Most trips first; the trip that ends at a stop does not count there.
    expect(stops.get('1')?.destinations).toEqual([
      'McKeesport',
      'Downtown',
      'Waterfront'
    ]);
    expect(stops.get('2')?.destinations).toEqual(['McKeesport']);
    expect(stops.get('3')?.destinations).toBeUndefined();
    expect(stops.get('3')?.stopName).toBe('Fifth Ave at Morewood, far side');

    // Short and long trips share one list, in the order buses reach the stops.
    const order = (direction: string) =>
      service.getStopsByDirection('61C', direction).map((s) => s.stopId);
    expect(order('OUTBOUND')).toEqual(['1', '2', '3']);
    expect(order('INBOUND')).toEqual(['3', '1']);

    const directions = service.getRouteSchedule('61C')!.directions;
    expect(directions.map((d) => [d.direction, d.headsign])).toEqual([
      ['OUTBOUND', 'McKeesport or Downtown'],
      ['INBOUND', undefined]
    ]);
    expect(
      service.getRoutes().find(({ id }) => id === '61C')?.destinations
    ).toEqual({ OUTBOUND: 'McKeesport or Downtown' });
    expect(service.getStopName('3')).toBe('Fifth Ave at Morewood, far side');
    expect(service.getStopName('unknown')).toBeUndefined();
  });

  test('lists the trips of one service day, also those after midnight', async () => {
    const additions: Record<string, string> = {
      'trips.txt': [
        'night,61C,daily,1,shape,INBOUND-DOWNTOWN',
        'sunday,61C,sundays,0,shape,OUTBOUND-MCKEESPORT',
        'elsewhere,28X,daily,0,shape,OUTBOUND-AIRPORT\n'
      ].join('\n'),
      'calendar.txt': 'sundays,1,0,0,0,0,0,0,20260101,20261231\n',
      'stop_times.txt': [
        'night,24:54:00,2,1',
        'night,25:30:00,1,2',
        'sunday,09:00:00,1,1',
        'sunday,09:30:00,2,2',
        'elsewhere,08:00:00,1,1',
        'elsewhere,08:40:00,2,2\n'
      ].join('\n')
    };
    spawnMock.mockImplementation((_command, args) => {
      const file = args![2];
      return unzipChild(
        tables[file] + (additions[file] ?? '')
      ) as unknown as ReturnType<typeof spawn>;
    });
    const service = new GTFSService();
    const saturday = new Date(2026, 8, 19);
    const route = new Set(['61C']);
    expect(service.getTripsOn(saturday, route)).toEqual([]);
    await service.load();

    expect(
      service
        .getTripsOn(saturday, route)
        .map((t) => [t.tripId, t.direction, t.first, t.last])
    ).toEqual([
      ['trip', 'OUTBOUND', 480, 510],
      ['night', 'INBOUND', 1494, 1530]
    ]);
    // The daily service has a day off, so only the Sunday trip is left.
    expect(
      service.getTripsOn(new Date(2026, 8, 20), route).map((t) => t.tripId)
    ).toEqual(['sunday']);
  });

  test('a direction is named by its regular ends, not by an occasional one', async () => {
    const trips = (count: number, headsign: string) =>
      Array.from(
        { length: count },
        (_, i) => `${headsign}-${i},61C,daily,1,shape,INBOUND-${headsign}\n`
      ).join('');
    spawnMock.mockImplementation((_command, args) => {
      const file = args![2];
      return unzipChild(
        tables[file] +
          (file === 'trips.txt'
            ? trips(1, 'OAKLAND') + trips(4, 'WILKINSBURG')
            : '')
      ) as unknown as ReturnType<typeof spawn>;
    });
    const service = new GTFSService();
    await service.load();
    expect(service.getRoutes()[0].destinations).toEqual({
      OUTBOUND: 'Downtown',
      INBOUND: 'Wilkinsburg'
    });
  });

  test('keeps only the points that shape a line', async () => {
    spawnMock.mockImplementation((_command, args) => {
      const file = args![2];
      return unzipChild(
        file === 'shapes.txt'
          ? tables[file].replace(/,2,(.*)\n/, ',3,$1\nshape,2,40.445,-79.935\n')
          : tables[file]
      ) as unknown as ReturnType<typeof spawn>;
    });
    const service = new GTFSService();
    await service.load();
    expect(service.getPatterns('61C')[0].path).toEqual([
      { lat: 40.44, lng: -79.94 },
      { lat: 40.45, lng: -79.93 }
    ]);
  });

  test('retries a failed HTTP download and then loads normally', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response('unavailable', { status: 503 })
    );
    const service = new GTFSService();
    expect(service.tripRevision).toBeNull();
    await service.load();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(service.isLoaded()).toBe(true);
    expect(service.tripRevision).toBe(1);
    await service.load();
    expect(service.tripRevision).toBe(1);
  });

  test('rejects a nonzero unzip exit even after valid CSV output and clears partial data before retry', async () => {
    spawnMock.mockImplementation((_command, args) => {
      const filename = args![2];
      const firstAttempt = fetchMock.mock.calls.length === 1;
      const content =
        firstAttempt && filename === 'routes.txt'
          ? tables[filename].replaceAll('61C', 'partial-route')
          : tables[filename];
      return unzipChild(
        content,
        firstAttempt && filename === 'stops.txt' ? 2 : 0
      ) as unknown as ReturnType<typeof spawn>;
    });
    const service = new GTFSService();
    await service.load();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(service.getRoutes().map((route) => route.id)).toEqual(['61C']);
  });

  test('download deadlines abort stalled requests and stop after three attempts', async () => {
    jest.useFakeTimers();
    // No file was created because fetch never returns; avoid mixing real disk I/O with virtual time.
    jest.spyOn(fsPromises, 'unlink').mockResolvedValue(undefined);
    fetchMock.mockImplementation(
      (_url, options: RequestInit) =>
        new Promise((_resolve, reject) => {
          options.signal!.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true }
          );
        })
    );
    const service = new GTFSService();
    const failure = service.load().catch((error) => error);
    await jest.advanceTimersByTimeAsync(365_000);
    expect(await failure).toMatchObject({ name: 'AbortError' });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(service.isLoaded()).toBe(false);
    expect(service.getRoutes()).toEqual([]);
    expect(jest.getTimerCount()).toBe(0);
  });

  test('a stuck unzip process is killed on the table deadline and cannot leave partial data ready', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    jest.spyOn(fsPromises, 'unlink').mockResolvedValue(undefined);
    const children: ReturnType<typeof unzipChild>[] = [];
    spawnMock.mockImplementation(() => {
      const child = Object.assign(new EventEmitter(), {
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        stdin: new PassThrough(),
        exitCode: null as number | null,
        kill: jest.fn()
      });
      child.kill.mockImplementation(() => {
        child.exitCode = 1;
        child.stdout.end();
        child.stderr.end();
        child.emit('close', 1);
        return true;
      });
      children.push(child);
      return child as unknown as ReturnType<typeof spawn>;
    });
    const service = new GTFSService();
    jest
      .spyOn(
        service as unknown as { downloadFeed(): Promise<string> },
        'downloadFeed'
      )
      .mockResolvedValue('unused-fixture.zip');
    const failure = service.load().catch((error) => error);
    await jest.advanceTimersByTimeAsync(905_000);
    expect(await failure).toBeInstanceOf(Error);
    expect(children).toHaveLength(3);
    for (const child of children) expect(child.kill).toHaveBeenCalled();
    expect(service.isLoaded()).toBe(false);
    expect(service.getRoutes()).toEqual([]);
    expect(jest.getTimerCount()).toBe(0);
  });
});

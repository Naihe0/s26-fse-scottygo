import { haversineMeters } from '../../common/geo';
import type { INearbyStopsPayload } from '../../common/transit.interface';
import { transitApiService } from '../../client/scripts/services/transit-api.service';
import {
  approximate,
  findNearestStops
} from '../../client/scripts/utils/nearest-stops';

jest.mock('../../client/scripts/services/transit-api.service', () => ({
  transitApiService: { getNearbyStops: jest.fn() }
}));
const lookup = jest.mocked(transitApiService.getNearbyStops);

const here = { lat: 40.4434871, lng: -79.9434512 };
const signal = new AbortController().signal;
/** A stop straight north of the rider. */
const stopAt = (stopId: string, meters: number) => ({
  stop: {
    stopId,
    stopName: stopId,
    lat: here.lat + meters / 111_195,
    lon: here.lng,
    routes: [],
    dtradd: [],
    dtrrem: []
  },
  distanceMeters: 0,
  walkMinutesEstimate: 0,
  routesServingStop: []
});
const answer = (
  ...stops: ReturnType<typeof stopAt>[]
): INearbyStopsPayload => ({
  center: { lat: 40.443, lon: -79.943 },
  radiusMeters: 742,
  expandedRadiusApplied: false,
  stops
});

describe('looking up the stops around the rider', () => {
  beforeEach(() => lookup.mockReset());

  test('asks with a rounded position and a range that makes up for it', async () => {
    lookup.mockResolvedValue(answer());
    await findNearestStops(here, 667, 'PRT', signal);
    expect(lookup).toHaveBeenCalledWith(40.443, -79.943, 'PRT', {
      radiusMeters: 742,
      signal
    });
  });

  test.each([
    [40.4434999, -79.9434999],
    [40.4425001, -79.9445001],
    [40.4425001, -79.9434999]
  ])('rounding %f, %f stays inside that allowance', (lat, lng) => {
    const position = { lat, lng };
    expect(haversineMeters(position, approximate(position))).toBeLessThan(75);
  });

  test('measures from the real position: its order and its range', async () => {
    lookup.mockResolvedValue(
      answer(stopAt('far', 690), stopAt('second', 300), stopAt('first', 120))
    );
    const stops = await findNearestStops(here, 667, undefined, signal);
    expect(stops!.map(({ stopId }) => stopId)).toEqual(['first', 'second']);
  });

  test('tells a failed lookup from an area without stops', async () => {
    lookup.mockResolvedValue(null);
    expect(await findNearestStops(here, 667, 'CMU', signal)).toBeNull();
    lookup.mockResolvedValue(answer());
    expect(await findNearestStops(here, 667, 'CMU', signal)).toEqual([]);
  });
});

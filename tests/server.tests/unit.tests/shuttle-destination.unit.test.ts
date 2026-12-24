import tripshotService from '../../../server/services/tripshot.service';
import liveStatus from '../../../server/services/tripshot-livestatus.service';
import {
  CMU_ROUTE_METADATA,
  shuttleDestination
} from '../../../server/services/tripshot-metadata';

test('a shuttle arrival carries its public route ID and where the loop goes', () => {
  const arrival = {
    stopId: 'platform',
    predictedArrivalTime: Date.now() + 60_000,
    isDelayed: false,
    minutes: 1
  };
  jest.spyOn(liveStatus, 'getPredictions').mockReturnValue([
    { ...arrival, routeId: CMU_ROUTE_METADATA[3].routeId },
    { ...arrival, routeId: 'not-a-known-route' }
  ]);
  const [known, unknown] = tripshotService.getPredictions('platform');
  expect(known).toMatchObject({
    routeId: 'CMU-3',
    destination: 'E. Shadyside'
  });
  // An unrecognized provider route is passed through without a guess.
  expect(unknown).not.toHaveProperty('destination');
});

test('only the route letter is removed from a shuttle name', () => {
  expect(shuttleDestination('AB Route- N. Oak & Shadyside Comb.')).toBe(
    'N. Oak & Shadyside Comb.'
  );
  expect(shuttleDestination('PTC & Mill 19')).toBe('PTC & Mill 19');
  expect(shuttleDestination('Bakery Square (Long)')).toBe(
    'Bakery Square (Long)'
  );
});

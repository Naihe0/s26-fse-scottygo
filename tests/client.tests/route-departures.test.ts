/** @jest-environment jsdom */
import '../../client/scripts/components/route-departures';
import type { RouteDepartures } from '../../client/scripts/components/route-departures';
import { transitApiService } from '../../client/scripts/services/transit-api.service';
import type { IMapState } from '../../client/scripts/state/map-state';
import type {
  IPrediction,
  IRoute,
  IStop
} from '../../common/transit.interface';

let mockState: IMapState;
let mockListener: () => void = () => undefined;
jest.mock('../../client/scripts/state/map-state', () => ({
  MapStateManager: {
    getInstance: () => ({
      getState: () => mockState,
      hasCustomPlannedLocation: () => false,
      subscribe: (listener: () => void) => {
        mockListener = listener;
        return () => undefined;
      }
    })
  }
}));
jest.mock('../../client/scripts/services/transit-api.service', () => ({
  transitApiService: { getPredictionsResult: jest.fn() }
}));

const NOW = Date.parse('2026-12-24T15:00:00-05:00');
const route = {
  id: '61C',
  name: 'McKeesport',
  system: 'PRT',
  directions: ['INBOUND', 'OUTBOUND'],
  destinations: { INBOUND: 'Downtown', OUTBOUND: 'McKeesport or Waterfront' }
} as unknown as IRoute;
/** Every 0.001 degree of latitude is about 111 m, a two-minute walk. */
const stop = (stopId: string, steps: number): IStop =>
  ({
    stopId,
    stopName: `Stop ${stopId}`,
    lat: 40.44 + steps / 1000,
    lon: -79.94
  }) as IStop;
const bus = (
  minutes: number,
  destination?: string,
  values: Partial<IPrediction> = {}
): IPrediction =>
  ({
    stopId: 'any',
    routeId: '61C',
    vid: '3548',
    predictedArrivalTime: NOW + minutes * 60_000,
    isDelayed: false,
    minutes,
    ...(destination ? { destination } : {}),
    ...values
  }) as IPrediction;

const stopsBy: Record<string, IStop[]> = {};
const answers: Record<string, IPrediction[] | null> = {};
const getStops = jest.fn((direction: string) =>
  Promise.resolve(stopsBy[direction] ?? [])
);
const predictions = jest.mocked(transitApiService.getPredictionsResult);
const settle = () => jest.advanceTimersByTimeAsync(0);
let element: RouteDepartures;
const lines = () =>
  [...element.querySelectorAll('button')].map((button) => button.textContent);
async function show(routeId = '61C'): Promise<void> {
  element = document.createElement('route-departures') as RouteDepartures;
  document.body.append(element);
  element.configure({ routeId, getStops });
  await settle();
}

beforeEach(() => {
  jest.useFakeTimers({ now: NOW });
  mockState = {
    availableRoutes: [route],
    selectedDirections: { inbound: true, outbound: true },
    gpsPermissionGranted: true,
    currentLocation: { lat: 40.44, lng: -79.94 }
  } as unknown as IMapState;
  stopsBy.INBOUND = [stop('in-far', 5), stop('in-near', 2), stop('in-end', 0)];
  stopsBy.OUTBOUND = [stop('out-near', 1), stop('out-far', 6)];
  answers['in-near'] = [bus(4, 'Downtown'), bus(19, 'Downtown')];
  answers['out-near'] = [bus(30, 'Waterfront')];
  predictions.mockImplementation((stopId) =>
    Promise.resolve(answers[stopId] ?? null)
  );
});
afterEach(() => {
  element.remove();
  jest.useRealTimers();
  jest.clearAllMocks();
});

test('answers for the nearest stop of each direction that riders can board', async () => {
  await show();
  expect(element.querySelector('p')!.textContent).toBe(
    'Next departures near you'
  );
  expect(lines()).toEqual([
    'To Downtown 4 min · 19 min Stop in-near · ~4 min walk',
    'To McKeesport or Waterfront 30 min Stop out-near · ~2 min walk'
  ]);
  expect(element.querySelector('.is-next')!.textContent).toBe('4 min');
});

test('names the stops before the times arrive', async () => {
  predictions.mockReturnValue(new Promise(() => undefined));
  await show();
  expect(lines()[0]).toBe('To Downtown Checking… Stop in-near · ~4 min walk');
});

test('points at the first bus the walk leaves time for', async () => {
  answers['in-near'] = [bus(1), bus(2), bus(9, undefined, { isDelayed: true })];
  await show();
  expect(lines()[0]).toContain('1 min · 9 min delayed');
  expect(element.querySelector('.is-missed')!.textContent).toBe('1 min');
  expect(element.querySelector('.is-next')!.textContent).toBe('9 min');
});

test('counts only the trips that run, and says when the others were due', async () => {
  const cancelled = { vid: undefined, notRunning: true };
  answers['in-near'] = [
    bus(6, 'Downtown', cancelled),
    bus(19, 'Downtown'),
    bus(34, 'Downtown'),
    bus(49, 'Downtown', cancelled)
  ];
  answers['out-near'] = [
    bus(10, 'Waterfront', cancelled),
    bus(40, 'Waterfront', cancelled)
  ];
  await show();
  // A trip after the times shown leaves no gap to explain.
  expect(lines()).toEqual([
    'To Downtown 19 min · 34 min Stop in-near · ~4 min walk 3:06 PM not running today',
    'To McKeesport or Waterfront No upcoming arrivals Stop out-near · ~2 min walk 3:10 PM, 3:40 PM not running today'
  ]);
  expect(element.querySelector('.is-next')!.textContent).toBe('19 min');
});

test('a stop both directions share lists each bus where it goes', async () => {
  stopsBy.INBOUND = [stop('shared', 1), stop('in-end', 9)];
  stopsBy.OUTBOUND = [stop('shared', 1), stop('out-end', 9)];
  answers.shared = [
    bus(5, 'Waterfront', { direction: 'OUTBOUND' }),
    bus(8, 'Oakland', { direction: 'INBOUND' })
  ];
  await show();
  expect(lines()[0]).toContain('To Downtown 8 min Stop shared');
  expect(lines()[1]).toContain('To McKeesport or Waterfront 5 min Stop shared');
});

test('choosing a line asks the map to open that stop', async () => {
  const onStop = jest.fn();
  document.addEventListener('selectStop', onStop, { once: true });
  await show();
  element.querySelector('button')!.click();
  expect(onStop.mock.calls[0][0].detail.stopId).toBe('in-near');
});

test('keeps to the chosen direction, and a loop names its stop first', async () => {
  mockState.selectedDirections = { inbound: false, outbound: true };
  await show();
  expect(lines()).toHaveLength(1);
  expect(lines()[0]).toMatch(/^To McKeesport or Waterfront/);
  element.remove();
  const loop = { id: 'CMU-1', name: 'A Route', directions: ['LOOP'] };
  mockState.availableRoutes = [loop as unknown as IRoute];
  stopsBy.LOOP = [stop('loop', 1)];
  answers.loop = [];
  await show('CMU-1');
  expect(lines()).toEqual(['Stop loop No upcoming arrivals ~2 min walk']);
});

test('without a location, never claims to know the walk', async () => {
  mockState.gpsPermissionGranted = false;
  answers['in-near'] = answers['in-far'] = answers['out-near'] = [bus(1)];
  await show();
  expect(element.querySelector('p')!.textContent).toBe(
    'Next departures near CMU Campus'
  );
  expect(element.textContent).not.toContain('walk');
  expect(element.querySelector('.is-missed')).toBeNull();
});

test('counts down, checks again, and drops arrivals that grew old', async () => {
  await show();
  expect(predictions).toHaveBeenCalledTimes(2);
  answers['in-near'] = null;
  await jest.advanceTimersByTimeAsync(60_000);
  expect(lines()[0]).toContain('3 min · 18 min');
  expect(predictions.mock.calls.length).toBeGreaterThan(2);
  await jest.advanceTimersByTimeAsync(70_000);
  expect(lines()[0]).toContain('Times unavailable');
  expect(lines()[1]).toContain('28 min');
});

test('a rider who moves gets the stop that is nearest now', async () => {
  await show();
  answers['in-far'] = [bus(6, 'Downtown')];
  mockState.currentLocation = { lat: 40.445, lng: -79.94 };
  mockListener();
  await settle();
  expect(lines()[0]).toContain('Stop in-far · Where you are');
});

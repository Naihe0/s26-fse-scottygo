/** @jest-environment jsdom */
import { StopArrivalBoard } from '../../client/scripts/components/stop-arrival-board';
import { MapStateManager } from '../../client/scripts/state/map-state';
import { buildDepartureSummary } from '../../client/scripts/utils/share-departure';
import type { IPrediction, IRoute } from '../../common/transit.interface';

const now = Date.UTC(2026, 11, 24, 15);
const shuttleStop = 'b4004f8c-a56b-4f1f-8f69-2d72c39a9fcf';
const stop = {
  stopId: '4407',
  stopName: 'Forbes Ave at Morewood Ave',
  destinations: ['Downtown', 'Oakland', 'Airport']
};
const bus = (extra: Partial<IPrediction> = {}): IPrediction => ({
  stopId: '4407',
  routeId: '61C',
  destination: 'Downtown',
  vid: '4100',
  occurrenceId: `${extra.routeId ?? '61C'}-visit`,
  predictedArrivalTime: now + 5 * 60_000,
  minutes: 5,
  isDelayed: false,
  ...extra
});
function mount(rows: IPrediction[], at: typeof stop | undefined = stop) {
  document.body.innerHTML =
    '<section id="board"></section><button id="walk"><span data-directions-label></span></button>';
  new StopArrivalBoard(rows, true, () => '#a31432', at).mount(
    document.getElementById('board')!,
    document.getElementById('walk') as HTMLButtonElement
  );
}
const text = (selector: string) =>
  [...document.querySelectorAll(selector)].map((node) => node.textContent);

beforeEach(() => {
  jest.useFakeTimers().setSystemTime(now);
  MapStateManager.getInstance().setAvailableRoutes([
    { id: '61C', name: 'McKeesport-Homestead', system: 'PRT' },
    { id: 'CMU-2', name: 'A Route-North Oakland', system: 'CMU' }
  ] as IRoute[]);
});
afterEach(() => {
  document.body.replaceChildren();
  jest.useRealTimers();
});

test('each arrival names where that bus goes, not only its route', () => {
  mount([
    bus(),
    bus({
      occurrenceId: 'other-branch',
      destination: 'Oakland',
      predictedArrivalTime: now + 9 * 60_000
    }),
    bus({
      routeId: 'CMU-2',
      destination: undefined,
      predictedArrivalTime: now + 12 * 60_000
    })
  ]);
  expect(text('.arrival-board__destination')).toEqual([
    'Downtown',
    'Oakland',
    'A Route-North Oakland'
  ]);
  // A shuttle has no number, so its badge shows the letter riders know.
  expect(text('.map-popup__list .map-popup__route-badge')).toEqual([
    '61C',
    '61C',
    'A'
  ]);
  expect(text('[data-route] option')).toEqual([
    'All routes',
    '61C',
    'A Route-North Oakland'
  ]);
});

test('an empty stop still says which way its buses go', () => {
  mount([]);
  expect(text('.map-popup__empty')).toEqual([
    'No upcoming arrivals. Buses here go to Downtown, Oakland and more.'
  ]);
  mount([], { ...stop, destinations: [] });
  expect(text('.map-popup__empty')).toEqual(['No upcoming arrivals']);
});

test('a watched and a shared departure keep the destination', () => {
  mount([bus()]);
  document.querySelector<HTMLButtonElement>('[data-key]')!.click();
  document.querySelector<HTMLButtonElement>('[data-watch-selected]')!.click();
  expect(text('[data-watch-title]')).toEqual(['61C to Downtown · Bus 4100']);
  const fresh = { available: true, missing: false, checkedAt: now };
  expect(
    buildDepartureSummary(bus(), stop, fresh, 'https://example.com/')!.text
  ).toContain(
    '61C to Downtown · Bus 4100\nForbes Ave at Morewood Ave · Stop 4407'
  );
  const shuttle = buildDepartureSummary(
    bus({ stopId: shuttleStop, routeId: 'CMU-2', destination: undefined }),
    { stopId: shuttleStop, stopName: 'Morewood Gardens' },
    fresh,
    'https://example.com/'
  )!;
  expect(shuttle.text).toContain(
    'A Route-North Oakland · Bus 4100\nMorewood Gardens · CMU Shuttle stop'
  );
  expect(shuttle.text).not.toContain(shuttleStop);
});

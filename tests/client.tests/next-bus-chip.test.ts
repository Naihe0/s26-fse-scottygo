/** @jest-environment jsdom */
import '../../client/scripts/components/next-bus-chip';
import '../../client/scripts/components/nearby-stops-panel';
import { transitApiService } from '../../client/scripts/services/transit-api.service';
import { MapStateManager } from '../../client/scripts/state/map-state';
import type {
  INearbyStopsPayload,
  IPrediction
} from '../../common/transit.interface';

jest.mock('../../client/scripts/services/transit-api.service', () => ({
  transitApiService: {
    getNearbyStops: jest.fn(),
    getPredictionsResult: jest.fn()
  }
}));
const nearby = jest.mocked(transitApiService.getNearbyStops);
const arrivals = jest.mocked(transitApiService.getPredictionsResult);
const state = MapStateManager.getInstance();

const start = Date.UTC(2026, 11, 24, 15);
const here = { lat: 40.4433, lng: -79.9436 };
/** One thousandth of a degree of latitude is about 111 m. */
const stopAt = (stopId: string, thousandths: number) => ({
  stop: {
    stopId,
    stopName: `Forbes ${stopId}`,
    lat: here.lat + thousandths / 1000,
    lon: here.lng,
    routes: ['61C'],
    dtradd: [],
    dtrrem: []
  },
  distanceMeters: thousandths * 111,
  walkMinutesEstimate: 2,
  routesServingStop: ['61C']
});
const found = (...stops: ReturnType<typeof stopAt>[]): INearbyStopsPayload => ({
  center: { lat: here.lat, lon: here.lng },
  radiusMeters: 667,
  expandedRadiusApplied: false,
  stops
});
const bus = (
  minutes: number,
  extra: Partial<IPrediction> = {}
): IPrediction => ({
  stopId: '4407',
  routeId: '61C',
  destination: 'Downtown',
  vid: '4100',
  predictedArrivalTime: start + minutes * 60_000,
  minutes,
  isDelayed: false,
  ...extra
});

async function flush(): Promise<void> {
  for (let i = 0; i < 30; i++) await Promise.resolve();
}
async function pass(ms: number): Promise<void> {
  jest.advanceTimersByTime(ms);
  await flush();
}
const chip = () => document.querySelector<HTMLElement>('next-bus-chip')!;
const button = () => chip().querySelector('button')!;
/** What the chip shows, without the words only assistive technology reads. */
function visibleText(): string | null {
  if (chip().hidden) return null;
  const copy = button().cloneNode(true) as HTMLElement;
  copy.querySelectorAll('.next-bus__hint').forEach((node) => node.remove());
  return copy.textContent!.replace(/\s+/g, ' ').trim();
}
const spoken = () => button().textContent!.replace(/\s+/g, ' ').trim();
async function mount(): Promise<void> {
  document.body.innerHTML = `<div class="map-container"><div class="map-dock">
      <nearby-stops-panel></nearby-stops-panel><next-bus-chip></next-bus-chip>
    </div></div>`;
  await flush();
}
function setHidden(value: boolean): void {
  Object.defineProperty(document, 'hidden', { configurable: true, value });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('the next bus on the idle map', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(start);
    jest.clearAllMocks();
    localStorage.clear();
    state.resetPlannedLocationToCurrent();
    state.resetFilters();
    state.setCurrentLocation(here);
    nearby.mockResolvedValue(found(stopAt('4407', 2), stopAt('7117', 3)));
    arrivals.mockImplementation(async (id) =>
      id === '4407'
        ? [bus(2), bus(12)]
        : [bus(7, { routeId: '61D', destination: 'Waterfront' })]
    );
  });
  afterEach(() => {
    document.body.replaceChildren();
    setHidden(false);
    jest.useRealTimers();
  });

  test('names the soonest bus the rider can still walk to', async () => {
    await mount();
    // The 2-minute bus leaves during the 4-minute walk to its stop.
    expect(visibleText()).toBe('61D Waterfront 7 min · ~6 min');
    expect(spoken()).toBe(
      'Next bus near you: 61D Waterfront 7 min · ~6 min walk from Forbes 7117. Show nearby stops'
    );
    // It asks by itself, so only roughly where the rider is.
    expect(nearby).toHaveBeenCalledWith(
      40.443,
      -79.944,
      'PRT',
      expect.objectContaining({ radiusMeters: 742 })
    );
  });

  test('counts down, then moves on to the next bus the rider can catch', async () => {
    await mount();
    await pass(50_000);
    expect(visibleText()).toBe('61D Waterfront 7 min · ~6 min');
    expect(arrivals).toHaveBeenCalledTimes(2);
    await pass(20_000);
    expect(visibleText()).toBe('61C Downtown 11 min · ~4 min');
    // One lookup of stops, and one check of their arrivals a minute.
    expect(nearby).toHaveBeenCalledTimes(1);
    expect(arrivals).toHaveBeenCalledTimes(4);
  });

  test('stays away when no bus is due within the hour or arrivals are too old', async () => {
    arrivals.mockResolvedValue([bus(75)]);
    await mount();
    expect(chip().hidden).toBe(true);
    arrivals.mockResolvedValue([bus(40)]);
    await pass(60_000);
    expect(visibleText()).toBe('61C Downtown 39 min · ~4 min');
    arrivals.mockResolvedValue(null);
    await pass(60_000);
    expect(visibleText()).toBe('61C Downtown 38 min · ~4 min');
    await pass(70_000);
    expect(chip().hidden).toBe(true);
  });

  test('checks nothing while the rider reads a card or the page is hidden', async () => {
    await mount();
    const card = document.createElement('div');
    card.id = 'map-popup';
    document.querySelector('.map-container')!.append(card);
    await pass(300_000);
    expect(arrivals).toHaveBeenCalledTimes(2);
    arrivals.mockResolvedValue([bus(20)]);
    card.remove();
    document.dispatchEvent(new CustomEvent('mapCardChanged'));
    await flush();
    expect(visibleText()).toBe('61C Downtown 15 min · ~4 min');
    setHidden(true);
    await pass(300_000);
    expect(arrivals).toHaveBeenCalledTimes(4);
  });

  test('waits for a location, and says so when it only knows the campus area', async () => {
    // GPS has neither answered nor failed yet.
    const unknown = jest
      .spyOn(state, 'getEffectiveLocation')
      .mockReturnValue(null);
    await mount();
    await pass(20_000);
    expect(nearby).not.toHaveBeenCalled();
    unknown.mockRestore();
    state.setGpsUnavailable();
    await flush();
    expect(visibleText()).toBe('61D Waterfront 7 min · near campus');
    expect(spoken()).toContain('Next bus near campus:');
  });

  test('looks for other stops after a real move, a new start or another filter', async () => {
    await mount();
    state.setCurrentLocation({ ...here, lat: here.lat + 0.0004 });
    await pass(30_000);
    expect(nearby).toHaveBeenCalledTimes(1);
    state.setCurrentLocation({ ...here, lat: here.lat + 0.0015 });
    await flush();
    expect(nearby).toHaveBeenCalledTimes(2);
    // The stops already shown stay until the new ones are known.
    expect(chip().hidden).toBe(false);
    let answer!: (value: INearbyStopsPayload) => void;
    nearby.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      })
    );
    state.setPlannedLocation(here, 'Hunt Library');
    expect(chip().hidden).toBe(true);
    answer(found(stopAt('4407', 0)));
    await flush();
    expect(visibleText()).toBe('61C Downtown 2 min · at chosen start');
    expect(spoken()).toContain('Next bus near Hunt Library:');
    nearby.mockResolvedValue(found());
    state.updateFilter('selectedSystems', { prt: false, cmu: true });
    await flush();
    expect(nearby.mock.lastCall![2]).toBe('CMU');
    expect(chip().hidden).toBe(true);
    const calls = nearby.mock.calls.length;
    state.updateFilter('selectedSystems', { prt: false, cmu: false });
    await pass(120_000);
    expect(nearby).toHaveBeenCalledTimes(calls);
  });

  test('crowded shuttle stops do not hide the bus stops, and only a few are asked', async () => {
    const shuttle = (n: number) =>
      stopAt(`b4004f8c-a56b-4f1f-8f69-2d72c39a9fc${n}`, 1);
    nearby.mockResolvedValue(
      found(
        ...[1, 2, 3, 4, 5, 6].map(shuttle),
        ...['1', '2', '3', '4', '5'].map((id) => stopAt(id, 3))
      )
    );
    state.updateFilter('selectedSystems', { prt: true, cmu: true });
    await mount();
    expect(nearby.mock.lastCall![2]).toBeUndefined();
    const asked = arrivals.mock.calls.map(([id]) => id);
    expect(asked).toHaveLength(8);
    expect(asked.slice(0, 4)).toEqual(['1', '2', '3', '4']);
  });

  test('a time without live tracking is marked as scheduled', async () => {
    arrivals.mockResolvedValue([bus(9, { vid: 'Scheduled' })]);
    await mount();
    expect(visibleText()).toBe('61C Downtown 9 min · scheduled');
  });

  test('passes over a trip that does not run', async () => {
    arrivals.mockResolvedValue([
      bus(9, { vid: undefined, notRunning: true }),
      bus(21)
    ]);
    await mount();
    expect(visibleText()).toBe('61C Downtown 21 min · ~4 min');
    arrivals.mockResolvedValue([bus(9, { notRunning: true })]);
    await pass(60_000);
    expect(chip().hidden).toBe(true);
  });

  test('opens Near me and takes the focus back when it closes', async () => {
    await mount();
    button().focus();
    button().click();
    const dialog = document.querySelector('dialog')!;
    expect(dialog.open).toBe(true);
    const calls = arrivals.mock.calls.length;
    await flush();
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    );
    expect(dialog.open).toBe(false);
    expect(document.activeElement).toBe(button());
    expect(arrivals.mock.calls.length).toBeGreaterThan(calls);
  });
});

/** @jest-environment jsdom */
import { NearbyStopsPanel } from '../../client/scripts/components/nearby-stops-panel';
import '../../client/scripts/components/nearby-stops-panel';
import { MapStateManager } from '../../client/scripts/state/map-state';
import { transitApiService } from '../../client/scripts/services/transit-api.service';
import type {
  INearbyStop,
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

async function flush(): Promise<void> {
  for (let i = 0; i < 30; i++) await Promise.resolve();
}
function stop(id: string, distance = 100): INearbyStop {
  return {
    stop: {
      stopId: id,
      stopName: `Stop ${id}`,
      lat: 40.44,
      lon: -79.94,
      routes: ['61C'],
      dtradd: [],
      dtrrem: []
    },
    distanceMeters: distance,
    walkMinutesEstimate: 2,
    routesServingStop: ['61C']
  };
}
function payload(stops: INearbyStop[]): INearbyStopsPayload {
  return {
    center: { lat: 40.44, lon: -79.94 },
    radiusMeters: 667,
    expandedRadiusApplied: false,
    stops
  };
}
function prediction(overrides: Partial<IPrediction> = {}): IPrediction {
  return {
    stopId: 'a',
    routeId: '61C',
    vid: '100',
    predictedArrivalTime: Date.now() + 3 * 60_000,
    minutes: 3,
    isDelayed: false,
    ...overrides
  };
}

describe('Nearby stop discovery and arrival comparisons', () => {
  let panel: NearbyStopsPanel;
  const onSelectStop = jest.fn();
  beforeEach(() => {
    jest.useFakeTimers();
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      value: false
    });
    jest.clearAllMocks();
    state.resetFilters();
    nearby.mockResolvedValue(payload([stop('a')]));
    arrivals.mockResolvedValue([]);
    document.body.innerHTML = '<nearby-stops-panel></nearby-stops-panel>';
    panel = document.querySelector('nearby-stops-panel')!;
    panel.configure({
      getCenter: () => ({ lat: 40.45, lng: -79.95 }),
      getOrigin: () => ({
        position: { lat: 40.44, lng: -79.94 },
        label: 'Your location'
      }),
      onSelectStop
    });
  });
  afterEach(() => {
    document.body.innerHTML = '';
    jest.useRealTimers();
  });
  function click(selector: string): void {
    panel.querySelector<HTMLButtonElement>(selector)!.click();
  }
  async function open(): Promise<void> {
    panel.open();
    await flush();
  }
  const inMinutes = (minutes: number) => Date.now() + minutes * 60_000;
  function departures(id: string): (string | null)[] {
    const at = `[data-arrival-stop="${id}"] .nearby-stops__departure`;
    return [...panel.querySelectorAll(at)].map((line) => line.textContent);
  }
  function visibleStops(): (string | undefined)[] {
    return [...panel.querySelectorAll<HTMLElement>('[data-place]')]
      .filter((row) => !row.hidden)
      .map((row) => row.dataset.place);
  }

  test('lists stops nearest first, deduplicates IDs and respects the requested range', async () => {
    nearby.mockResolvedValue(
      payload([
        stop('far', 700),
        stop('b', 600),
        stop('a', 100),
        stop('a', 100)
      ])
    );
    await open();
    expect(
      [...panel.querySelectorAll<HTMLElement>('[data-stop-id]')].map(
        (item) => item.dataset.stopId
      )
    ).toEqual(['a', 'b']);
    expect(panel.textContent).toContain('~2 min walk');
    expect(panel.textContent).toContain('~9 min walk');
    expect(panel.querySelector('.nearby-stops__status')?.textContent).toBe(
      '2 stops in range'
    );
    expect(panel.querySelector('.nearby-stops__origin')?.textContent).toBe(
      'Your location'
    );
  });

  test('queries 5, 10 and 15 minute ranges without changing location state', async () => {
    const before = state.getState();
    await open();
    expect(nearby.mock.calls[0][3]?.radiusMeters).toBe(667);
    click('[data-range="5"]');
    await flush();
    expect(nearby.mock.lastCall?.[3]?.radiusMeters).toBe(333);
    click('[data-range="15"]');
    await flush();
    expect(nearby.mock.lastCall?.[3]?.radiusMeters).toBe(1000);
    expect(state.getState().currentLocation).toEqual(before.currentLocation);
    expect(state.getState().plannedLocation).toEqual(before.plannedLocation);
    expect(state.getState().gpsPermissionGranted).toBe(
      before.gpsPermissionGranted
    );
  });

  test('expands previews by one batch and ranks the first departure the rider can walk to', async () => {
    const stops = Array.from({ length: 22 }, (_, i) => stop(String(i), 20 + 10 * i));
    stops[5].routesServingStop = ['61C','71B'];
    nearby.mockResolvedValue(payload(stops));
    arrivals.mockImplementation(async (id) => {
      const minutes = id === '5' ? 4 : 20;
      return [prediction({predictedArrivalTime: Date.now() + minutes * 60_000})];
    });
    await open();
    const more = panel.querySelector('[data-preview-more]')!;
    expect(arrivals).toHaveBeenCalledTimes(5);
    expect(visibleStops()).toEqual(['0', '1', '2', '3', '4']);
    expect(more.textContent).toBe('Show 5 more stops');
    click('[data-preview-more]');
    await flush();
    expect(arrivals).toHaveBeenCalledTimes(10);
    expect(visibleStops()).toHaveLength(10);
    expect(document.activeElement).toBe(
      panel.querySelector('[data-stop-id="5"]')
    );
    expect(more.textContent).toBe('Show all 22 stops');
    const change = (selector: string, value: string) => {
      const control = panel.querySelector<HTMLSelectElement>(selector)!;
      control.value = value;
      control.dispatchEvent(new Event('change'));
    };
    change('[data-nearby-order]', 'boarding');
    expect(panel.querySelector<HTMLElement>('[data-stop-id]')!.dataset.stopId).toBe('5');
    click('[data-preview-more]');
    await flush();
    expect(arrivals).toHaveBeenCalledTimes(15);
    expect(visibleStops()).toHaveLength(22);
    expect(panel.querySelector<HTMLElement>('[data-preview-more]')!.hidden).toBe(true);
    change('[data-nearby-connections]', 'transfer');
    await flush();
    expect(panel.querySelectorAll('[data-stop-id]')).toHaveLength(1);
    expect(nearby).toHaveBeenCalledTimes(1);
  });

  test('Search this area uses map center and starting point restores the planning origin', async () => {
    await open();
    click('[data-action="area"]');
    await flush();
    expect(nearby.mock.lastCall?.slice(0, 2)).toEqual([40.45, -79.95]);
    expect(panel.querySelector('.nearby-stops__origin')?.textContent).toBe(
      'Current map area'
    );
    click('[data-action="origin"]');
    await flush();
    expect(nearby.mock.lastCall?.slice(0, 2)).toEqual([40.44, -79.94]);
  });

  test('missing or invalid GPS uses a clearly labeled campus area', async () => {
    panel.configure({
      getCenter: () => ({ lat: 0, lng: 0 }),
      getOrigin: () => null,
      onSelectStop
    });
    await open();
    expect(panel.querySelector('.nearby-stops__origin')?.textContent).toBe(
      'CMU Campus · default area'
    );
    expect(nearby.mock.lastCall?.slice(0, 2)).toEqual([40.4433, -79.9436]);
  });

  test('selected-route comparison can be widened without changing map filters', async () => {
    state.updateFilter('selectedRouteId', '61C');
    await open();
    expect(nearby.mock.lastCall?.[3]?.routeId).toBe('61C');
    expect(arrivals.mock.lastCall?.[1]).toBe('61C');
    click('[data-scope="all"]');
    await flush();
    expect(nearby.mock.lastCall?.[3]?.routeId).toBeUndefined();
    expect(state.getState().selectedRouteId).toBe('61C');
    expect(
      panel.querySelector('[data-scope="all"]')?.getAttribute('aria-pressed')
    ).toBe('true');
  });

  test('respects both transit systems and does not query when both are off', async () => {
    await open();
    expect(nearby.mock.lastCall?.[2]).toBe('PRT');
    state.updateFilter('selectedSystems', { prt: false, cmu: true });
    await flush();
    expect(nearby.mock.lastCall?.[2]).toBe('CMU');
    state.updateFilter('selectedSystems', { prt: true, cmu: true });
    await flush();
    expect(nearby.mock.lastCall?.[2]).toBeUndefined();
    const calls = nearby.mock.calls.length;
    state.updateFilter('selectedSystems', { prt: false, cmu: false });
    await flush();
    expect(nearby).toHaveBeenCalledTimes(calls);
    expect(panel.textContent).toContain('Turn on PRT or CMU');
  });

  test('selecting a list item closes discovery and opens the exact stop', async () => {
    await open();
    click('[data-stop-id="a"]');
    await flush();
    expect(onSelectStop).toHaveBeenCalledWith(stop('a').stop);
    expect(panel.querySelector('dialog')?.open).toBe(false);
    expect(
      panel
        .querySelector('.nearby-stops__launch')
        ?.getAttribute('aria-expanded')
    ).toBe('false');
  });

  test('failed discovery has an in-place retry distinct from no nearby stops', async () => {
    nearby.mockResolvedValueOnce(null).mockResolvedValueOnce(payload([]));
    await open();
    expect(panel.textContent).toContain('Nearby stops could not load');
    expect(
      panel.querySelector<HTMLButtonElement>('.nearby-stops__retry')?.hidden
    ).toBe(false);
    click('.nearby-stops__retry');
    await flush();
    expect(panel.textContent).toContain('No stops within a 10 min walk');
    // The settings that can bring stops back are already open.
    expect(panel.querySelector('details')!.open).toBe(true);
    expect(
      panel.querySelector<HTMLButtonElement>('.nearby-stops__retry')?.hidden
    ).toBe(true);
  });

  test('closing aborts pending discovery and ignores its late result', async () => {
    let resolve!: (value: INearbyStopsPayload) => void;
    nearby.mockReturnValue(
      new Promise((done) => {
        resolve = done;
      })
    );
    panel.open();
    const signal = nearby.mock.lastCall?.[3]?.signal;
    panel.close();
    expect(signal?.aborted).toBe(true);
    resolve(payload([stop('old')]));
    await flush();
    expect(panel.querySelector('[data-stop-id]')).toBeNull();
    expect(arrivals).not.toHaveBeenCalled();
  });

  test('new range wins over a delayed older request', async () => {
    let resolve!: (value: INearbyStopsPayload) => void;
    nearby.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      })
    );
    panel.open();
    const signal = nearby.mock.lastCall?.[3]?.signal;
    click('[data-range="5"]');
    await flush();
    expect(signal?.aborted).toBe(true);
    resolve(payload([stop('old')]));
    await flush();
    expect(panel.querySelector('[data-stop-id="a"]')).not.toBeNull();
    expect(panel.querySelector('[data-stop-id="old"]')).toBeNull();
  });

  test('compares at most five stops with at most three arrival requests in flight', async () => {
    nearby.mockResolvedValue(
      payload(
        ['a', 'b', 'c', 'd', 'e', 'f'].map((id, index) => stop(id, 100 + index))
      )
    );
    const pending: ((value: IPrediction[] | null) => void)[] = [];
    arrivals.mockImplementation(
      () =>
        new Promise((resolve) => {
          pending.push(resolve);
        })
    );
    await open();
    expect(arrivals).toHaveBeenCalledTimes(3);
    pending[0](null);
    await flush();
    expect(arrivals).toHaveBeenCalledTimes(4);
    pending[1]([prediction()]);
    await flush();
    expect(arrivals).toHaveBeenCalledTimes(5);
    pending.slice(2).forEach((resolve) => resolve([]));
    await flush();
    expect(arrivals).toHaveBeenCalledTimes(5);
    expect(
      panel.querySelector('[data-arrival-stop="a"]')?.textContent
    ).toContain('Arrivals unavailable · tap to retry');
    expect(departures('b')).toEqual(['61C Route 61C 3 min']);
    expect(visibleStops()).not.toContain('f');
    expect(panel.querySelector('[data-preview-more]')?.textContent).toBe(
      'Show 1 more stop'
    );
  });

  test('asking for more stops during a refresh loads every stop now shown', async () => {
    nearby.mockResolvedValue(
      payload(['a', 'b', 'c', 'd', 'e', 'f'].map((id) => stop(id)))
    );
    arrivals.mockReturnValue(new Promise(() => undefined));
    await open();
    const first = arrivals.mock.lastCall?.[2];
    arrivals.mockReset().mockResolvedValue([prediction()]);
    click('[data-preview-more]');
    await flush();
    expect(first?.aborted).toBe(true);
    for (const id of visibleStops()) expect(departures(id!)).toHaveLength(1);
    expect(visibleStops()).toHaveLength(6);
  });

  test('filtering to a farther stop by route previews it without fetching nearby stops again', async () => {
    const entries = Array.from({ length: 7 }, (_, i) => stop(String(i), 30 + i));
    entries[6].routesServingStop = ['P1'];
    nearby.mockResolvedValue(payload(entries));
    await open();
    expect(arrivals).toHaveBeenCalledTimes(5);
    const input = panel.querySelector('input')!;
    input.value = 'p1';
    input.dispatchEvent(new Event('input'));
    jest.advanceTimersByTime(250);
    await flush();
    expect(nearby).toHaveBeenCalledTimes(1);
    expect(panel.querySelectorAll('[data-stop-id]')).toHaveLength(1);
    expect(arrivals.mock.lastCall?.[0]).toBe('6');
    expect(panel.querySelector('[data-stop-id="6"]')?.textContent).toContain('Stop 6');
    expect(panel.querySelector('[data-checked]')?.textContent).toMatch(/^Checked/);
  });

  test('scheduled and delayed predictions are labeled, expired arrivals are excluded', async () => {
    arrivals.mockResolvedValue([
      prediction({ predictedArrivalTime: Date.now() - 60_000 }),
      prediction({ vid: 'Scheduled', isDelayed: true })
    ]);
    await open();
    expect(departures('a')).toEqual([
      '61C Route 61C Scheduled · Delayed 3 min'
    ]);
  });

  test('marks buses that leave before the rider can walk there', async () => {
    nearby.mockResolvedValue(payload([stop('a', 400)]));
    arrivals.mockResolvedValue([
      prediction({ predictedArrivalTime: inMinutes(12) }),
      prediction({
        routeId: '71A',
        predictedArrivalTime: inMinutes(6),
        vid: 'Scheduled'
      }),
      prediction({ predictedArrivalTime: inMinutes(2) })
    ]);
    await open();
    expect(departures('a')).toEqual([
      '61C Route 61C Walk takes longer 2 min',
      '71A Route 71A Scheduled 6 min',
      '61C Route 61C 12 min'
    ]);
    expect(panel.querySelectorAll('.is-missed')).toHaveLength(1);
    expect(arrivals).toHaveBeenCalledTimes(1);
  });

  test('a trip that does not run is marked and does not rank its stop', async () => {
    jest.setSystemTime(Date.parse('2026-12-24T17:00:00-05:00'));
    nearby.mockResolvedValue(payload([stop('a', 20), stop('b', 90)]));
    const cancelled = { vid: undefined, notRunning: true, isDelayed: true };
    arrivals.mockImplementation(async (id) =>
      id === 'a'
        ? [
            prediction({ ...cancelled, predictedArrivalTime: inMinutes(6) }),
            prediction({ predictedArrivalTime: inMinutes(30) })
          ]
        : [prediction({ predictedArrivalTime: inMinutes(9) })]
    );
    await open();
    expect(departures('a')).toEqual([
      '61C Route 61C Not running today 5:06 PM',
      '61C Route 61C 30 min'
    ]);
    const order = panel.querySelector<HTMLSelectElement>(
      '[data-nearby-order]'
    )!;
    order.value = 'boarding';
    order.dispatchEvent(new Event('change'));
    expect(visibleStops()).toEqual(['b', 'a']);
  });

  test('the next three buses always include one the rider can still catch', async () => {
    nearby.mockResolvedValue(payload([stop('a', 400)]));
    arrivals.mockResolvedValue(
      [9, 1, 2, 3, 5.5].map((minutes) =>
        prediction({
          destination: minutes > 5 ? 'Downtown' : 'Waterfront',
          predictedArrivalTime: inMinutes(minutes)
        })
      )
    );
    await open();
    expect(departures('a')).toEqual([
      '61C Waterfront Walk takes longer 1 min',
      '61C Waterfront Walk takes longer 2 min',
      '61C Downtown 9 min'
    ]);
  });

  test('a stop says where its buses go and which other routes serve it', async () => {
    const busy = stop('4407');
    busy.stop.destinations = ['Downtown', 'Oakland', 'Airport'];
    busy.routesServingStop = ['61C', '28X', '58'];
    const quiet = stop('7117', 200);
    quiet.stop.destinations = ['Waterfront'];
    nearby.mockResolvedValue(payload([busy, quiet]));
    arrivals.mockImplementation(async (id) =>
      id === '4407' ? [prediction({ destination: 'Downtown' })] : []
    );
    await open();
    const row = (id: string) =>
      panel.querySelector(`[data-place="${id}"]`)!;
    expect(departures('4407')).toEqual(['61C Downtown 3 min']);
    expect(row('4407').querySelector('.nearby-stops__routes')!.textContent).toBe(
      'Also 28X, 58'
    );
    // With nothing listed, the direction still tells the two sides apart.
    expect(row('7117').textContent).toContain(
      'To Waterfront No upcoming arrivals'
    );
    expect(row('7117').textContent).toContain('Routes 61C');
  });

  test('shuttle stops show no code and keep long route names folded', async () => {
    const id = 'b4004f8c-a56b-4f1f-8f69-2d72c39a9fcf';
    const shuttle = stop(id);
    shuttle.stop.stopName = 'Morewood Gardens';
    shuttle.routesServingStop = ['CMU-1', 'CMU-2'];
    nearby.mockResolvedValue(payload([shuttle]));
    await open();
    const row = panel.querySelector<HTMLElement>('[data-place]')!;
    expect(row.textContent).toContain('CMU Shuttle stop');
    expect(row.textContent).not.toContain('b4004f8c');
    expect(
      row.querySelector('.nearby-stop-save')!.getAttribute('aria-label')
    ).toBe('Save stop Morewood Gardens, CMU Shuttle stop');
    const names = row.querySelector('details')!;
    expect(names.open).toBe(false);
    expect(names.querySelector('summary')!.textContent).toBe(
      '2 shuttle routes'
    );
    expect(names.querySelector('p')!.textContent).toBe('CMU-1 · CMU-2');
  });

  test('explains tight connections, then removes the warning when the refreshed bus is reachable', async () => {
    nearby.mockResolvedValue(payload([stop('a', 400)]));
    arrivals
      .mockResolvedValueOnce([prediction()])
      .mockImplementation(async () => [
        prediction({ predictedArrivalTime: Date.now() + 7 * 60_000 })
      ]);
    await open();
    expect(departures('a')).toEqual(['61C Route 61C Walk takes longer 3 min']);
    jest.advanceTimersByTime(30_000);
    await flush();
    expect(departures('a')).toEqual(['61C Route 61C 7 min']);
  });

  test('polls only while open and foreground, aborting predictions when closed', async () => {
    await open();
    jest.advanceTimersByTime(30_000);
    await flush();
    expect(arrivals).toHaveBeenCalledTimes(2);
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      value: true
    });
    document.dispatchEvent(new Event('visibilitychange'));
    jest.advanceTimersByTime(60_000);
    await flush();
    expect(arrivals).toHaveBeenCalledTimes(2);
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      value: false
    });
    document.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(arrivals).toHaveBeenCalledTimes(3);
    arrivals.mockReturnValue(new Promise(() => undefined));
    jest.advanceTimersByTime(30_000);
    await flush();
    const signal = arrivals.mock.lastCall?.[2];
    panel.close();
    expect(signal?.aborted).toBe(true);
    jest.advanceTimersByTime(90_000);
    await flush();
    expect(arrivals).toHaveBeenCalledTimes(4);
  });

  test('live vehicle state changes do not restart discovery', async () => {
    await open();
    state.setActiveVehicles([]);
    state.setActiveVehicles([]);
    await flush();
    expect(nearby).toHaveBeenCalledTimes(1);
  });

  test('Escape closes the panel and restores its launcher focus', async () => {
    await open();
    expect(document.activeElement).toBe(
      panel.querySelector('.nearby-stops__close')
    );
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    );
    expect(panel.querySelector('dialog')?.open).toBe(false);
    expect(document.activeElement).toBe(
      panel.querySelector('.nearby-stops__launch')
    );
  });

  test('agency names and planning labels are rendered as text', async () => {
    const unsafe = stop('a');
    unsafe.stop.stopName = '<img src=x onerror=alert(1)>';
    nearby.mockResolvedValue(payload([unsafe]));
    await open();
    expect(panel.querySelector('img')).toBeNull();
    expect(panel.textContent).toContain('<img src=x onerror=alert(1)>');
  });
});

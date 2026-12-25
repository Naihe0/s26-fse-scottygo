/** @jest-environment jsdom */
import { TransitSearch } from '../../client/scripts/components/transit-search';
import '../../client/scripts/components/transit-search';
import { transitApiService } from '../../client/scripts/services/transit-api.service';
import { MapStateManager } from '../../client/scripts/state/map-state';
import {
  recordRecentRoute,
  recordRecentStop,
  renameShortcut,
  toggleSavedStop
} from '../../client/scripts/utils/rider-shortcuts';
import type { IStop } from '../../common/transit.interface';

jest.mock('../../client/scripts/services/transit-api.service', () => ({
  transitApiService: { getNearbyStops: jest.fn() }
}));
const nearby = jest.mocked(transitApiService.getNearbyStops);
const state = MapStateManager.getInstance();
/** Rounded so ranking by distance does not need the rider's exact position. */
const campus = '&lat=40.443&lon=-79.944';

const mockFetch = jest.fn();
async function flush(): Promise<void> {
  for (let i = 0; i < 8; i++) await Promise.resolve();
}
function response(name: string) {
  return {
    ok: true,
    json: async () => ({
      payload: { routes: [{ id: '61D', name, system: 'PRT' }], stops: [] }
    })
  };
}
function mixedResponse() {
  return {
    ok: true,
    json: async () => ({
      payload: {
        routes: [{ id: '61D', name: 'Murray', system: 'PRT' }],
        stops: [
          {
            stopId: '123',
            stopName: 'Forbes Ave at Morewood Ave',
            lat: 40.4,
            lon: -79.9,
            routes: ['61D']
          }
        ]
      }
    })
  };
}

describe('transit search feedback and keyboard navigation', () => {
  let component: TransitSearch;
  let input: HTMLInputElement;
  let dropdown: HTMLElement;
  beforeEach(() => {
    jest.useFakeTimers();
    global.fetch = mockFetch;
    mockFetch.mockReset();
    nearby.mockReset().mockResolvedValue(null);
    localStorage.clear();
    state.resetPlannedLocationToCurrent();
    state.setGpsUnavailable();
    document.body.innerHTML = '<transit-search></transit-search>';
    component = document.querySelector('transit-search')!;
    input = component.querySelector('input')!;
    dropdown = component.querySelector('#search-dropdown')!;
    input.focus();
  });
  afterEach(() => {
    document.body.innerHTML = '';
    jest.useRealTimers();
  });
  const suggestions = () =>
    [...component.querySelectorAll('[role="option"]')].map((option) =>
      option.textContent!.replace(/\s+/g, ' ').trim()
    );
  const reopen = () => {
    press('Escape');
    input.click();
  };
  const platform = (
    stopId: string,
    stopName: string,
    lat = 40.444,
    destinations = ['Downtown', 'Oakland']
  ): IStop => ({
    stopId,
    stopName,
    lat,
    lon: -79.9436,
    routes: ['61C'],
    destinations,
    dtradd: [],
    dtrrem: []
  });

  test('clearing a focused search brings suggestions back and navigation stays quiet', () => {
    type('7117');
    type('');
    expect(dropdown.hidden).toBe(false);
    expect(suggestions()).toEqual([
      'Starting point CMU Campus · default area Change'
    ]);
    type('61C');
    expect(suggestions()).toEqual([]);
    component.querySelector<HTMLButtonElement>('#search-clear-btn')!.click();
    expect(suggestions()).toHaveLength(1);
    component.setSelection(null);
    expect(dropdown.hidden).toBe(true);
    expect(suggestions()).toEqual([]);
  });

  test('an empty search offers saved stops, then what the rider opened lately', async () => {
    toggleSavedStop(platform('2', 'Fifth Ave at Craig', 40.45));
    toggleSavedStop(platform('1', 'Forbes Ave at Morewood', 40.444));
    renameShortcut('stop', '1', 'Class');
    recordRecentStop(platform('1', 'Forbes Ave at Morewood', 40.444));
    recordRecentStop(
      platform('3', 'Forbes Ave at Murray', 40.438, ['Waterfront'])
    );
    recordRecentRoute('61C', 'McKeesport-Homestead');
    state.setCurrentLocation({ lat: 40.4433, lng: -79.9436 });
    const chooseStop = jest.fn();
    const chooseRoute = jest.fn();
    component.addEventListener('searchSelectStop', chooseStop);
    component.addEventListener('searchSelectRoute', chooseRoute);
    nearby.mockClear();
    reopen();
    await flush();
    expect(
      [...component.querySelectorAll('[role="group"]:not([hidden])')].map(
        (group) => group.getAttribute('aria-label')
      )
    ).toEqual(['Starting point', 'Saved stops', 'Recent']);
    expect(
      [...component.querySelectorAll<HTMLElement>('[role="option"]')].map(
        ({ dataset }) => dataset.stopId ?? dataset.routeId ?? 'start'
      )
    ).toEqual(['start', '1', '2', '61C', '3']);
    const [, saved] = component.querySelectorAll('[role="option"]');
    expect(saved.querySelector('.search-result-name')!.textContent).toBe(
      'Class'
    );
    expect(saved.querySelector('.search-result-direction')!.textContent).toBe(
      'To Downtown, Oakland'
    );
    expect(saved.querySelector('.search-result-meta')!.textContent).toBe(
      'Stop 1 · ~2 min walk'
    );
    // Enter alone must not open something the rider did not pick.
    press('Enter');
    expect(chooseStop).not.toHaveBeenCalled();
    press('ArrowDown');
    press('ArrowDown');
    press('Enter');
    // Looked up again by ID: a stored stop can be out of date.
    expect(chooseStop.mock.calls[0][0].detail).toEqual({ stopId: '1' });
    expect(dropdown.hidden).toBe(true);
    input.click();
    component.querySelector<HTMLElement>('[data-route-id="61C"]')!.click();
    expect(chooseRoute.mock.calls[0][0].detail).toEqual({ routeId: '61C' });
    expect(nearby).not.toHaveBeenCalled();
  });

  test('a rider with nothing saved gets the nearest stops, never over what they type', async () => {
    let resolve!: (value: Awaited<ReturnType<typeof nearby>>) => void;
    nearby.mockReturnValue(
      new Promise((done) => {
        resolve = done;
      })
    );
    const found = {
      center: { lat: 40.4433, lon: -79.9436 },
      radiusMeters: 1000,
      expandedRadiusApplied: false,
      stops: ['7117', '4407'].map((id) => ({
        stop: platform(id, `Forbes ${id}`),
        distanceMeters: 100,
        walkMinutesEstimate: 2,
        routesServingStop: ['61C']
      }))
    };
    const choose = jest.fn();
    component.addEventListener('searchSelectStop', choose);
    reopen();
    expect(suggestions()).toHaveLength(1);
    const signal = nearby.mock.lastCall![3]!.signal!;
    type('61');
    expect(signal.aborted).toBe(true);
    resolve(found);
    await flush();
    expect(component.querySelector('[data-stop-id]')).toBeNull();
    nearby.mockResolvedValue(found);
    type('');
    await flush();
    expect(suggestions()).toHaveLength(3);
    // The default area says nothing about how far the rider has to walk.
    expect(
      component.querySelector('[data-stop-id="7117"]')!.textContent
    ).not.toContain('walk');
    component.querySelector<HTMLElement>('[data-stop-id="7117"]')!.click();
    expect(choose.mock.calls[0][0].detail.stop.stopName).toBe('Forbes 7117');
  });

  test('open suggestions follow GPS and keep the old stops until the new ones are known', async () => {
    const found = (stopName: string, lat: number) => ({
      center: { lat: 40.4433, lon: -79.9436 },
      radiusMeters: 1000,
      expandedRadiusApplied: false,
      stops: [
        {
          stop: platform('1', stopName, lat),
          distanceMeters: 100,
          walkMinutesEstimate: 2,
          routesServingStop: ['61C']
        }
      ]
    });
    nearby.mockResolvedValue(found('Forbes at Morewood', 40.444));
    reopen();
    await flush();
    const before = suggestions();
    expect(before[0]).toContain('CMU Campus');
    expect(before[1]).toContain('Forbes at Morewood');
    let answer!: (value: ReturnType<typeof found>) => void;
    nearby.mockReset().mockReturnValue(
      new Promise((done) => {
        answer = done;
      })
    );
    state.setCurrentLocation({ lat: 40.46, lng: -79.9436 });
    expect(suggestions()).toEqual(before);
    // Later news about the map does not ask again.
    state.setAvailableRoutes([]);
    state.setCurrentLocation({ lat: 40.4601, lng: -79.9436 });
    expect(nearby).toHaveBeenCalledTimes(1);
    answer(found('Fifth at Aiken', 40.461));
    await flush();
    expect(dropdown.hidden).toBe(false);
    expect(suggestions()[0]).toContain('Your location');
    expect(suggestions()[1]).toContain('Fifth at Aiken');
    // What a rider types is theirs, wherever they are.
    type('61');
    state.setGpsUnavailable();
    expect(input.value).toBe('61');
    expect(suggestions()).toEqual([]);
  });

  test('the first suggestion changes the starting point instead of searching', () => {
    state.setPlannedLocation({ lat: 40.44, lng: -79.94 }, 'Hunt Library');
    const change = jest.fn();
    component.addEventListener('chooseStartingPoint', change);
    reopen();
    expect(suggestions()[0]).toContain('Hunt Library');
    component.querySelector<HTMLElement>('[data-start]')!.click();
    expect(change).toHaveBeenCalledTimes(1);
    expect(dropdown.hidden).toBe(true);
  });

  test('a matching stop says which way it goes and how far it is to walk', async () => {
    const found = (stopId: string, extra: object) => ({
      ...platform(stopId, 'Forbes Ave at Morewood'),
      ...extra
    });
    const shuttleId = 'b4004f8c-a56b-4f1f-8f69-2d72c39a9fcf';
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        payload: {
          routes: [],
          stops: [
            found('4407', { destinations: ['Downtown', 'Oakland', 'Airport'] }),
            found(shuttleId, { destinations: undefined, lat: 40.6 })
          ]
        }
      })
    });
    state.setPlannedLocation({ lat: 40.444, lng: -79.9466 }, 'Hunt Library');
    await search('forbes');
    expect(mockFetch.mock.lastCall![0]).toBe(
      '/search?q=forbes&lat=40.444&lon=-79.947'
    );
    const [near, far] = component.querySelectorAll('[role="option"]');
    expect(near.querySelector('.search-result-direction')!.textContent).toBe(
      'To Downtown, Oakland and more'
    );
    expect(near.querySelector('.search-result-meta')!.textContent).toBe(
      'Stop 4407 · ~4 min walk from chosen start'
    );
    expect(far.querySelector('.search-result-direction')).toBeNull();
    expect(far.querySelector('.search-result-meta')!.textContent).toBe(
      'CMU Shuttle stop · 17.3 km away'
    );
    expect(far.textContent).not.toContain('b4004f8c');
  });

  function type(value: string): void {
    input.value = value;
    input.dispatchEvent(new Event('input'));
  }
  async function search(value: string): Promise<void> {
    type(value);
    jest.advanceTimersByTime(220);
    await flush();
  }
  function press(key: string): void {
    input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  }

  test('shows immediate progress and combines rapid typing into one request', async () => {
    mockFetch.mockResolvedValue(response('Murray'));
    type('6');
    jest.advanceTimersByTime(100);
    type('61');
    jest.advanceTimersByTime(100);
    type('61D');
    expect(dropdown.hidden).toBe(false);
    expect(dropdown.textContent).toContain('Searching…');
    expect(dropdown.getAttribute('aria-busy')).toBe('true');
    expect(mockFetch).not.toHaveBeenCalled();
    jest.advanceTimersByTime(220);
    await flush();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls[0][0]).toBe('/search?q=61D' + campus);
    expect(dropdown.getAttribute('aria-busy')).toBe('false');
  });

  test('typing a new query immediately removes old selectable results', async () => {
    mockFetch.mockResolvedValue(response('Murray'));
    await search('61');
    expect(component.querySelector('[role="option"]')).not.toBeNull();
    type('Forbes');
    expect(component.querySelector('[role="option"]')).toBeNull();
    expect(dropdown.textContent).toContain('Searching…');
  });

  test('clearing aborts the request and prevents late results reopening the dropdown', async () => {
    let resolve!: (value: unknown) => void;
    mockFetch.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      })
    );
    await search('old');
    const signal = mockFetch.mock.calls[0][1].signal as AbortSignal;
    component.querySelector<HTMLButtonElement>('#search-clear-btn')!.click();
    expect(signal.aborted).toBe(true);
    resolve(response('Old result'));
    await flush();
    expect(component.textContent).not.toContain('Old result');
    expect(component.querySelectorAll('[role="option"]')).toHaveLength(1);
    expect(input.value).toBe('');
  });

  test('latest results win even when an aborted request resolves; data stays text', async () => {
    let resolveOld!: (value: unknown) => void;
    mockFetch.mockReturnValueOnce(
      new Promise((r) => {
        resolveOld = r;
      })
    );
    mockFetch.mockResolvedValueOnce(response('<img src=x onerror=alert(1)>'));
    await search('old');
    const oldSignal = mockFetch.mock.calls[0][1].signal as AbortSignal;
    await search('new');
    expect(oldSignal.aborted).toBe(true);
    resolveOld(response('Old result'));
    await flush();
    expect(component.querySelector('img')).toBeNull();
    expect(component.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(component.textContent).not.toContain('Old result');
  });

  test('groups routes and stops and announces the number of results', async () => {
    mockFetch.mockResolvedValue(mixedResponse());
    await search('Forbes');
    expect(
      component.querySelector(
        '[role="group"][aria-label="Routes"] [data-route-id="61D"]'
      )
    ).not.toBeNull();
    expect(
      component.querySelector(
        '[role="group"][aria-label="Stops"] [data-stop-id="123"]'
      )
    ).not.toBeNull();
    expect(
      component.querySelector('.search-announcement')!.textContent
    ).toContain('2 results');
    expect(input.getAttribute('aria-controls')).toBe('search-results');
  });

  test('arrow keys keep input focused and Enter selects the highlighted stop once', async () => {
    mockFetch.mockResolvedValue(mixedResponse());
    const onSelect = jest.fn();
    component.addEventListener('searchSelectStop', onSelect);
    await search('Forbes');
    press('ArrowDown');
    press('ArrowDown');
    expect(document.activeElement).toBe(input);
    const selected = component.querySelector(
      '[role="option"][aria-selected="true"]'
    )!;
    expect(selected.getAttribute('data-stop-id')).toBe('123');
    expect(input.getAttribute('aria-activedescendant')).toBe(selected.id);
    press('Enter');
    await flush();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0].detail.stop.stopId).toBe('123');
    expect(document.activeElement).toBe(input);
    expect(input.hasAttribute('aria-activedescendant')).toBe(false);
    expect(dropdown.hidden).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  test('filters mixed results in place and opens the visible stop from the keyboard', async () => {
    mockFetch.mockResolvedValue(mixedResponse());
    const onSelect = jest.fn();
    component.addEventListener('searchSelectStop', onSelect);
    await search('Forbes');
    press('Tab');
    expect(dropdown.hidden).toBe(false);
    const filter = component.querySelector<HTMLButtonElement>(
      '[data-search-type="Stops"]'
    )!;
    filter.focus();
    filter.click();
    expect(filter.getAttribute('aria-pressed')).toBe('true');
    expect(
      component.querySelector<HTMLElement>('[data-type="Routes"]')!.hidden
    ).toBe(true);
    expect(
      component.querySelector('.search-announcement')!.textContent
    ).toContain('1 result.');
    filter.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })
    );
    expect(document.activeElement).toBe(input);
    expect(
      component
        .querySelector('[aria-selected="true"]')
        ?.getAttribute('data-stop-id')
    ).toBe('123');
    press('Enter');
    expect(onSelect.mock.calls[0][0].detail.stop.stopId).toBe('123');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  test('refining a scoped search preserves the scope and prioritizes an exact stop number on return to All', async () => {
    mockFetch.mockResolvedValue(mixedResponse());
    await search('Forbes');
    component
      .querySelector<HTMLButtonElement>('[data-search-type="Stops"]')!
      .click();
    await search('123');
    expect(
      component
        .querySelector('[data-search-type="Stops"]')
        ?.getAttribute('aria-pressed')
    ).toBe('true');
    component
      .querySelector<HTMLButtonElement>('[data-search-type="All"]')!
      .click();
    expect(
      component.querySelector('[role="option"]')?.getAttribute('data-stop-id')
    ).toBe('123');
    expect(
      component.querySelector('[data-stop-id="123"] mark')?.textContent
    ).toBe('123');
    const select = jest.fn();
    component.addEventListener('searchSelectRoute', select);
    component.querySelector<HTMLElement>('[data-route-id="61D"]')!.click();
    expect(select).toHaveBeenCalledTimes(1);
  });

  test('can show all options again and omits filters for a single category', async () => {
    mockFetch
      .mockResolvedValueOnce(mixedResponse())
      .mockResolvedValueOnce(response('Murray'));
    await search('Forbes');
    component
      .querySelector<HTMLButtonElement>('[data-search-type="Routes"]')!
      .click();
    component
      .querySelector<HTMLButtonElement>('[data-search-type="All"]')!
      .click();
    expect(
      component.querySelectorAll('[data-type]:not([hidden]) [role="option"]')
    ).toHaveLength(2);
    await search('61D');
    expect(
      component.querySelector<HTMLElement>('.search-type-filter')!.hidden
    ).toBe(true);
    expect(
      component.querySelector('.search-announcement')!.textContent
    ).toContain('1 result.');
  });

  test('ArrowUp starts at the last option and wraps without moving the caret', async () => {
    mockFetch.mockResolvedValue(mixedResponse());
    await search('Forbes');
    input.setSelectionRange(2, 2);
    press('ArrowUp');
    expect(input.getAttribute('aria-activedescendant')).toBe('search-option-1');
    press('ArrowDown');
    expect(input.getAttribute('aria-activedescendant')).toBe('search-option-0');
    expect(input.selectionStart).toBe(2);
  });

  test('Enter starts a pending search immediately and selects the first ready result', async () => {
    mockFetch.mockResolvedValue(response('Murray'));
    const onSelect = jest.fn();
    component.addEventListener('searchSelectRoute', onSelect);
    type('61D');
    press('Enter');
    await flush();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    press('Enter');
    expect(onSelect.mock.calls[0][0].detail.routeId).toBe('61D');
    jest.advanceTimersByTime(220);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  test('pointer selection dismisses the keyboard and preserves the selected route event', async () => {
    mockFetch.mockResolvedValue(response('Murray'));
    const onSelect = jest.fn();
    component.addEventListener('searchSelectRoute', onSelect);
    await search('61D');
    component
      .querySelector('[role="option"]')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(document.activeElement).not.toBe(input);
    expect(onSelect.mock.calls[0][0].detail.routeId).toBe('61D');
    expect(dropdown.hidden).toBe(true);
  });

  test.each(['Escape', 'Tab'])(
    '%s closes results and cancels pending typing without selecting',
    async (key) => {
      mockFetch.mockResolvedValue(response('Murray'));
      const onSelect = jest.fn();
      component.addEventListener('searchSelectRoute', onSelect);
      type('61D');
      press(key);
      jest.advanceTimersByTime(220);
      expect(mockFetch).not.toHaveBeenCalled();
      expect(dropdown.hidden).toBe(true);
      expect(onSelect).not.toHaveBeenCalled();
    }
  );

  test('empty results give useful guidance and escape the query', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({ payload: { routes: [], stops: [] } })
    });
    await search('<img src=x>');
    expect(dropdown.textContent).toContain('No matches for “<img src=x>”');
    expect(dropdown.textContent).toContain('Try a route number or stop name.');
    expect(component.querySelector('img')).toBeNull();
    expect(component.querySelector('[role="option"]')).toBeNull();
  });

  test('an error offers a retry that keeps its request alive through the click event', async () => {
    mockFetch.mockRejectedValueOnce(new Error('offline'));
    mockFetch.mockResolvedValueOnce(response('Murray'));
    await search('61D');
    const retry =
      component.querySelector<HTMLButtonElement>('.search-retry-btn')!;
    expect(dropdown.textContent).toContain('Search couldn’t load.');
    retry.focus();
    retry.click();
    await flush();
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(dropdown.hidden).toBe(false);
    expect(component.querySelector('[data-route-id="61D"]')).not.toBeNull();
  });

  test('Tab reaches the retry action and keyboard activation retries the search', async () => {
    mockFetch.mockRejectedValueOnce(new Error('offline'));
    mockFetch.mockResolvedValueOnce(response('Murray'));
    await search('61D');
    press('Tab');
    expect(dropdown.hidden).toBe(false);
    // jsdom does not perform native Tab traversal; follow the actual DOM order.
    component.querySelector<HTMLButtonElement>('#search-clear-btn')!.focus();
    const retry =
      component.querySelector<HTMLButtonElement>('.search-retry-btn')!;
    retry.focus();
    expect(document.activeElement).toBe(retry);
    expect(dropdown.hidden).toBe(false);
    // Native Enter on a button dispatches click with detail 0.
    retry.click();
    await flush();
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(component.querySelector('[data-route-id="61D"]')).not.toBeNull();
  });

  test('moving focus outside search closes the retry state without stealing focus', async () => {
    mockFetch.mockRejectedValueOnce(new Error('offline'));
    await search('61D');
    component.querySelector<HTMLButtonElement>('.search-retry-btn')!.focus();
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    expect(dropdown.hidden).toBe(true);
    expect(document.activeElement).toBe(outside);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  test('a stalled request times out and a late response cannot overwrite the retry state', async () => {
    let resolve!: (value: unknown) => void;
    mockFetch.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      })
    );
    await search('61D');
    const signal = mockFetch.mock.calls[0][1].signal as AbortSignal;
    jest.advanceTimersByTime(10000);
    expect(signal.aborted).toBe(true);
    expect(component.querySelector('.search-retry-btn')).not.toBeNull();
    expect(dropdown.getAttribute('aria-busy')).toBe('false');
    resolve(response('Late result'));
    await flush();
    expect(component.textContent).not.toContain('Late result');
  });

  test('IME composition does not submit intermediate characters or activate Enter', async () => {
    mockFetch.mockResolvedValue(response('Murray'));
    input.dispatchEvent(new CompositionEvent('compositionstart'));
    type('匹');
    press('Enter');
    jest.advanceTimersByTime(500);
    expect(mockFetch).not.toHaveBeenCalled();
    input.value = '匹兹堡';
    input.dispatchEvent(new CompositionEvent('compositionend'));
    jest.advanceTimersByTime(220);
    await flush();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls[0][0]).toBe(
      `/search?q=${encodeURIComponent('匹兹堡')}` + campus
    );
  });

  test('state synchronization cancels search without moving focus or dispatching a selection', async () => {
    const onSelect = jest.fn();
    component.addEventListener('searchSelectRoute', onSelect);
    type('stale');
    component.setSelection('61D');
    jest.advanceTimersByTime(220);
    expect(mockFetch).not.toHaveBeenCalled();
    expect(input.value).toBe('61D');
    expect(document.activeElement).toBe(input);
    expect(dropdown.hidden).toBe(true);
    expect(onSelect).not.toHaveBeenCalled();
  });

  test('disconnecting aborts network work and removes pending search timers', async () => {
    mockFetch.mockReturnValue(new Promise(() => undefined));
    await search('61D');
    const signal = mockFetch.mock.calls[0][1].signal as AbortSignal;
    component.remove();
    expect(signal.aborted).toBe(true);
    jest.advanceTimersByTime(10000);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});

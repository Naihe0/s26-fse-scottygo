/** @jest-environment jsdom */
import '../../client/scripts/components/route-explorer';
import type { RouteExplorer } from '../../client/scripts/components/route-explorer';
import { MapStateManager } from '../../client/scripts/state/map-state';
import { transitApiService } from '../../client/scripts/services/transit-api.service';
import type { IRoute, IStop, IVehicle } from '../../common/transit.interface';

jest.mock('../../client/scripts/services/transit-api.service', () => ({
  transitApiService: { getStops: jest.fn() }
}));

const state = MapStateManager.getInstance();
const getStops = transitApiService.getStops as jest.Mock;
const route = (id = '61C', directions = ['INBOUND', 'OUTBOUND']): IRoute => ({
  id,
  name: `Route ${id}`,
  system: 'PRT',
  color: '#123456',
  directions,
  activeStatus: true,
  operatingDays: [1, 2, 3, 4, 5]
});
const stop = (id: string, name: string, lat = 40.44): IStop => ({
  stopId: id,
  stopName: name,
  lat,
  lon: -79.94,
  dtradd: [],
  dtrrem: []
});
const vehicle = (
  vid = '6001',
  direction: string | undefined = 'INBOUND'
): IVehicle => ({
  vid,
  direction,
  routeId: '61C',
  lat: 40.44,
  lon: -79.94,
  source: 'live',
  lastUpdate: '2026-10-24T12:00:00Z',
  isDetoured: false
});
const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

let explorer: RouteExplorer;
let selectedStop: jest.Mock;
beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  localStorage.setItem(
    'token',
    `fixture.${btoa(JSON.stringify({ userId: 'explorer-rider' }))}.fixture`
  );
  state.resetFilters();
  state.updateFilters({
    plannedLocation: null,
    plannedLocationLabel: null,
    currentLocation: null
  });
  state.setAvailableRoutes([
    route(),
    route('61D'),
    route('CMU-1', ['OUTBOUND'])
  ]);
  getStops.mockResolvedValue([stop('s2', 'Zeta'), stop('s1', 'Alpha', 40.441)]);
  selectedStop = jest.fn();
  explorer = document.createElement('route-explorer') as RouteExplorer;
  explorer.configure({
    getOrigin: () => ({ lat: 40.44, lng: -79.94 }),
    onSelectStop: selectedStop
  });
  document.body.append(explorer);
});
afterEach(() => {
  document.body.replaceChildren();
  jest.useRealTimers();
});

function chooseRoute(id = '61C') {
  state.updateFilter('selectedRouteId', id);
}
async function open() {
  chooseRoute();
  explorer.open();
  await flush();
}
const tab = (value: string) =>
  explorer.querySelector<HTMLButtonElement>(
    `[role="tab"][data-direction="${value}"]`
  )!;
const direction = (value: string) => tab(value).click();
const tabNames = () =>
  [...explorer.querySelectorAll('[role="tab"]')].map((item) =>
    item.textContent!.trim()
  );
const listed = () =>
  [...explorer.querySelectorAll('[data-stops] > li')].map(
    (item) => item.querySelector('strong')!.textContent
  );
const nearest = () =>
  explorer.querySelector<HTMLElement>('[data-stops] [data-nearest]');
function search(text: string) {
  const input = explorer.querySelector('input')!;
  input.value = text;
  input.dispatchEvent(new Event('input'));
}
/** A bus on its way to one of the listed stops. */
const busTo = (
  vid: string,
  stopId: string,
  seconds: number,
  way: string | undefined = 'INBOUND'
): IVehicle => ({
  ...vehicle(vid, way),
  nextStop: { stopId, arrivalTime: Date.now() + seconds * 1000 }
});

test('only exposes the trigger for a selected route and loads stops on demand', async () => {
  expect(explorer.hidden).toBe(true);
  expect(getStops).not.toHaveBeenCalled();
  chooseRoute();
  expect(explorer.hidden).toBe(false);
  expect(getStops).not.toHaveBeenCalled();
  explorer
    .querySelector<HTMLButtonElement>('.route-explorer__trigger')!
    .click();
  expect(explorer.querySelector('dialog')!.open).toBe(true);
  expect(explorer.querySelector('[data-status]')!.textContent).toBe(
    'Loading stops…'
  );
  await flush();
  expect(getStops).toHaveBeenCalledWith(
    '61C',
    'INBOUND',
    expect.any(AbortSignal)
  );
  expect(explorer.querySelector('h2')!.textContent).toBe('Route 61C');
});

test('lists each stop once, in the order its buses reach them', async () => {
  getStops.mockResolvedValue([
    stop('s2', 'Zeta'),
    stop('s1', 'Alpha'),
    stop('s2', 'Zeta'),
    stop('bad', 'Invalid', NaN)
  ]);
  await open();
  expect(listed()).toEqual(['Zeta', 'Alpha']);
  expect(explorer.querySelector('[data-stops]')!.tagName).toBe('OL');
  expect(explorer.querySelector('[data-status]')!.textContent).toBe(
    '2 stops in travel order'
  );
  search('Zeta');
  expect(explorer.querySelector('[data-status]')!.textContent).toBe('1 stop');
  expect(
    explorer.querySelector('[data-stops]')!.hasAttribute('data-filtered')
  ).toBe(true);
});

test('each direction is named by where its buses go, a loop is just its stops', async () => {
  await open();
  expect(tabNames()).toEqual(['Stops Inbound', 'Stops Outbound', 'Buses (0)']);
  tab('OUTBOUND').focus();
  state.setAvailableRoutes([
    {
      ...route(),
      destinations: { INBOUND: 'Downtown', OUTBOUND: 'McKeesport' }
    },
    route('CMU-1', ['OUTBOUND'])
  ]);
  expect(tabNames()).toEqual([
    'Stops to Downtown',
    'Stops to McKeesport',
    'Buses (0)'
  ]);
  expect(document.activeElement).toBe(tab('OUTBOUND'));
  expect(
    [...explorer.querySelectorAll('[data-bus-filter] option')].map(
      (option) => option.textContent
    )
  ).toEqual([
    'All directions',
    'To Downtown',
    'To McKeesport',
    'Other or unreported'
  ]);
  chooseRoute('CMU-1');
  expect(tabNames()).toEqual(['Stops', 'Buses (0)']);
});

test('arrow keys, Home and End move through every tab', async () => {
  await open();
  const key = (name: string) =>
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key: name, bubbles: true })
    );
  const selected = () =>
    explorer.querySelector('[role="tab"][aria-selected="true"]');
  const buses = explorer.querySelector('[data-view="buses"]');
  tab('INBOUND').focus();
  key('ArrowRight');
  expect(selected()).toBe(tab('OUTBOUND'));
  key('ArrowRight');
  expect(selected()).toBe(buses);
  key('ArrowRight');
  expect(selected()).toBe(tab('INBOUND'));
  key('End');
  expect(selected()).toBe(buses);
  key('Home');
  expect(document.activeElement).toBe(tab('INBOUND'));
  expect(
    document
      .getElementById(tab('INBOUND').getAttribute('aria-controls')!)!
      .getAttribute('aria-labelledby')
  ).toBe(tab('INBOUND').id);
});

test('searches by stop name and ID while maintaining input focus', async () => {
  await open();
  const input = explorer.querySelector('input')!;
  input.focus();
  input.value = 's2';
  input.dispatchEvent(new Event('input'));
  expect(explorer.querySelectorAll('[data-stops] li')).toHaveLength(1);
  expect(explorer.querySelector('[data-stops] strong')!.textContent).toBe(
    'Zeta'
  );
  state.setActiveVehicles([vehicle()]);
  expect(document.activeElement).toBe(input);
  expect(input.value).toBe('s2');
  input.value = 'nowhere';
  input.dispatchEvent(new Event('input'));
  expect(explorer.querySelector('[data-status]')!.textContent).toBe(
    'No stops match your search.'
  );
});

test('selecting a stop closes the explorer and calls the configured map action', async () => {
  await open();
  explorer
    .querySelector<HTMLButtonElement>('[data-stops] [data-explorer-stop]')!
    .click();
  expect(selectedStop).toHaveBeenCalledWith(stop('s2', 'Zeta'));
  expect(explorer.querySelector('dialog')!.open).toBe(false);
});

test('switches between stops and buses without losing a typed stop or refetching', async () => {
  await open();
  const buses = explorer.querySelector<HTMLButtonElement>(
    '[data-view="buses"]'
  )!;
  const [stopPanel, busPanel] = [tab('INBOUND'), buses].map(
    (item) => document.getElementById(item.getAttribute('aria-controls')!)!
  );
  const input = explorer.querySelector('input')!;
  search('Zeta');
  expect(stopPanel.hidden).toBe(false);
  expect(busPanel.hidden).toBe(true);
  buses.click();
  expect(buses.getAttribute('aria-selected')).toBe('true');
  expect(stopPanel.hidden).toBe(true);
  expect(busPanel.hidden).toBe(false);
  state.setActiveVehicles([vehicle()]);
  expect(buses.textContent).toContain('(1)');
  expect(busPanel.textContent).toContain('Bus 6001 · Inbound');
  direction('INBOUND');
  expect(tab('INBOUND').tabIndex).toBe(0);
  expect(buses.tabIndex).toBe(-1);
  expect(stopPanel.hidden).toBe(false);
  expect(input.value).toBe('Zeta');
  expect(listed()).toEqual(['Zeta']);
  expect(getStops).toHaveBeenCalledTimes(1);
});

test('marks the stop nearest to the rider where it is on the route', async () => {
  await open();
  expect(nearest()!.dataset.stopId).toBe('s2');
  // Standing at the stop, a walking time would only add noise.
  expect(nearest()!.textContent).toContain('Nearest to your start');
  expect(nearest()!.textContent).not.toContain('min walk');
  explorer.configure({
    getOrigin: () => ({ lat: 40.445, lng: -79.94 }),
    getOriginLabel: () => 'you',
    onSelectStop: selectedStop
  });
  expect(explorer.querySelectorAll('[data-nearest]')).toHaveLength(1);
  expect(nearest()!.dataset.stopId).toBe('s1');
  expect(nearest()!.textContent).toContain('Nearest to you · ~7 min walk');
  expect(listed()).toEqual(['Zeta', 'Alpha']);
  nearest()!.querySelector('button')!.click();
  expect(selectedStop).toHaveBeenCalledWith(stop('s1', 'Alpha', 40.441));
  explorer.configure({ getOrigin: () => null, onSelectStop: selectedStop });
  expect(nearest()).toBeNull();
  expect(explorer.querySelector('.route-explorer__nearest')).toBeNull();
});

test('opens where the rider is, with the stops before that a scroll away', async () => {
  const place = (top: number) => ({ top, bottom: top + 60 }) as DOMRect;
  const rects = jest
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLElement) {
      if (this.matches('.route-explorer__body')) return place(100);
      return place(this.hasAttribute('data-nearest') ? 900 : 0);
    });
  try {
    const body = explorer.querySelector<HTMLElement>('.route-explorer__body')!;
    Object.defineProperty(body, 'clientHeight', { value: 300 });
    await open();
    expect(body.scrollTop).toBe(700);
    // A moving rider changes the mark, never what the reader is looking at.
    body.scrollTop = 40;
    state.setActiveVehicles([]);
    expect(body.scrollTop).toBe(40);
    search('Alpha');
    expect(body.scrollTop).toBe(0);
  } finally {
    rects.mockRestore();
  }
});

test('puts each bus on the line, just before the stop it reaches next', async () => {
  getStops.mockResolvedValue([
    stop('a', 'First'),
    stop('b', 'Second'),
    stop('c', 'Third')
  ]);
  await open();
  state.setActiveVehicles([
    busTo('far', 'b', 170),
    busTo('near', 'b', 50),
    busTo('due', 'c', -10),
    busTo('gone', 'c', -90),
    busTo('other-way', 'a', 50, 'OUTBOUND'),
    busTo('elsewhere', 'z', 50),
    vehicle('silent')
  ]);
  expect(listed()).toEqual([
    'First',
    'Bus far',
    'Bus near',
    'Second',
    'Bus due',
    'Third'
  ]);
  const row = (vid: string) =>
    explorer.querySelector<HTMLElement>(`[data-bus="${vid}"]`)!;
  expect(row('near').textContent).toBe('Bus near 1 min from the next stop');
  expect(row('due').textContent).toBe('Bus due now at the next stop');

  // The same bus moves on: its row, and the focus on it, go along.
  const button = row('near').querySelector('button')!;
  button.focus();
  state.setActiveVehicles([busTo('near', 'c', 100)]);
  expect(listed()).toEqual(['First', 'Second', 'Bus near', 'Third']);
  expect(row('near').querySelector('button')).toBe(button);
  expect(document.activeElement).toBe(button);
  // Once it has left the route, the stop it was heading for takes over.
  state.setActiveVehicles([]);
  expect(document.activeElement).toBe(
    explorer.querySelector('[data-explorer-stop="c"]')
  );

  state.setActiveVehicles([busTo('near', 'c', 100)]);
  search('Second');
  expect(listed()).toEqual(['Second']);
  search('');
  const selected = jest.fn();
  explorer.addEventListener('selectBus', selected);
  row('near').querySelector('button')!.click();
  expect(selected.mock.calls[0][0].detail).toEqual({
    vid: 'near',
    routeId: '61C'
  });
  expect(explorer.querySelector('dialog')!.open).toBe(false);
});

test('a bus that appears above does not push the stop being read away', async () => {
  await open();
  const body = explorer.querySelector<HTMLElement>('.route-explorer__body')!;
  body.scrollTop = 80;
  const rects = jest
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLElement) {
      if (this.matches('.route-explorer__body')) return { top: 0 } as DOMRect;
      const rows = [...explorer.querySelectorAll('[data-stops] > li')];
      const top = rows.indexOf(this) * 50 - 60;
      return { top, bottom: top + 50 } as DOMRect;
    });
  try {
    state.setActiveVehicles([busTo('6001', 's2', 90)]);
    expect(listed()).toEqual(['Bus 6001', 'Zeta', 'Alpha']);
    expect(body.scrollTop).toBe(130);
  } finally {
    rects.mockRestore();
  }
});

test('a shuttle loop shows its buses although they report no direction', async () => {
  chooseRoute('CMU-1');
  explorer.open();
  await flush();
  const shuttle = busTo('S-7', 's1', 60, undefined);
  state.setActiveVehicles([
    { ...shuttle, routeId: 'CMU-1', direction: undefined }
  ]);
  expect(listed()).toEqual(['Zeta', 'Bus S-7', 'Alpha']);
});

test('stop direction changes refetch stop sets while bus lists continue to respect map visibility', async () => {
  await open();
  state.setActiveVehicles([
    vehicle('in'),
    vehicle('out', 'OUTBOUND'),
    { ...vehicle('other'), routeId: '61D' }
  ]);
  expect(explorer.querySelector('[data-buses]')!.textContent).toContain(
    'Bus in'
  );
  direction('OUTBOUND');
  await flush();
  expect(getStops).toHaveBeenLastCalledWith(
    '61C',
    'OUTBOUND',
    expect.any(AbortSignal)
  );
  expect(explorer.querySelector('[data-buses]')!.textContent).toContain(
    'Bus out'
  );
  expect(explorer.querySelector('[data-buses]')!.textContent).toContain(
    'Bus in'
  );
  state.updateFilter('selectedDirections', { inbound: false, outbound: true });
  expect(explorer.querySelector('[data-buses]')!.textContent).not.toContain(
    'Bus in'
  );
  expect(explorer.querySelector('[data-buses]')!.textContent).toContain(
    'Bus out'
  );
  expect(explorer.querySelector('[data-buses]')!.textContent).not.toContain(
    'Bus other'
  );
  expect(explorer.textContent).toContain('Buses shown on map');
});

test('single-direction loop routes avoid a meaningless direction switch', async () => {
  chooseRoute('CMU-1');
  explorer.open();
  await flush();
  expect(explorer.querySelectorAll('[data-direction]')).toHaveLength(1);
  expect(getStops).toHaveBeenCalledWith(
    'CMU-1',
    'OUTBOUND',
    expect.any(AbortSignal)
  );
});

test('late route metadata repairs restored loop direction and title without reopening the explorer', async () => {
  state.setAvailableRoutes([]);
  chooseRoute('CMU-1');
  explorer.open();
  await flush();
  expect(explorer.querySelector('h2')!.textContent).toBe('CMU-1');
  expect(tab('INBOUND').getAttribute('aria-selected')).toBe('true');
  state.setAvailableRoutes([
    { ...route('CMU-1', ['OUTBOUND']), system: 'CMU', name: 'West Loop' }
  ]);
  await flush();
  expect(explorer.querySelector('h2')!.textContent).toBe('West Loop');
  expect(tab('INBOUND')).toBeNull();
  expect(tab('OUTBOUND').getAttribute('aria-selected')).toBe('true');
  expect(getStops).toHaveBeenLastCalledWith(
    'CMU-1',
    'OUTBOUND',
    expect.any(AbortSignal)
  );
  const only = tab('OUTBOUND');
  const calls = getStops.mock.calls.length;
  state.setActiveVehicles([]);
  state.setAvailableRoutes([
    {
      ...route('CMU-1', ['OUTBOUND']),
      system: 'CMU',
      name: 'Updated West Loop'
    }
  ]);
  expect(tab('OUTBOUND')).toBe(only);
  expect(explorer.querySelector('h2')!.textContent).toBe('Updated West Loop');
  expect(getStops).toHaveBeenCalledTimes(calls);
});

test('metadata updates retain a valid rider-selected stop direction and input focus', async () => {
  await open();
  direction('OUTBOUND');
  await flush();
  const calls = getStops.mock.calls.length;
  const input = explorer.querySelector('input')!;
  input.value = 'Alpha';
  input.focus();
  state.setAvailableRoutes([route('61C', ['OUTBOUND', 'INBOUND'])]);
  expect(tab('OUTBOUND').getAttribute('aria-selected')).toBe('true');
  expect(document.activeElement).toBe(input);
  expect(input.value).toBe('Alpha');
  expect(getStops).toHaveBeenCalledTimes(calls);
});

test('a slow previous direction cannot overwrite the newly selected stop set', async () => {
  let resolveOld!: (value: IStop[]) => void;
  getStops.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveOld = resolve;
      })
  );
  chooseRoute();
  explorer.open();
  const oldSignal = getStops.mock.calls[0][2] as AbortSignal;
  direction('OUTBOUND');
  expect(oldSignal.aborted).toBe(true);
  await flush();
  resolveOld([stop('stale', 'Stale stop')]);
  await flush();
  expect(explorer.querySelector('[data-stops]')!.textContent).not.toContain(
    'Stale stop'
  );
  expect(explorer.querySelector('[data-stops]')!.textContent).toContain(
    'Alpha'
  );
});

test('failed loads have a retry action and distinguish a valid empty direction', async () => {
  getStops.mockResolvedValueOnce(null).mockResolvedValueOnce([]);
  await open();
  const retry = explorer.querySelector<HTMLButtonElement>('[data-retry]')!;
  expect(retry.hidden).toBe(false);
  expect(explorer.querySelector('[data-status]')!.textContent).toContain(
    'could not be loaded'
  );
  retry.click();
  await flush();
  expect(retry.hidden).toBe(true);
  expect(explorer.querySelector('[data-status]')!.textContent).toBe(
    'No stops available in this direction.'
  );
});

test('a hanging stop request becomes retryable after fifteen seconds', async () => {
  jest.useFakeTimers();
  getStops.mockImplementationOnce(() => new Promise(() => undefined));
  chooseRoute();
  explorer.open();
  jest.advanceTimersByTime(15_000);
  await flush();
  expect(
    explorer.querySelector<HTMLButtonElement>('[data-retry]')!.hidden
  ).toBe(false);
});

test('bus rows use reported timestamps, keep delayed buses, and dispatch the selected vehicle', async () => {
  jest.useFakeTimers().setSystemTime(new Date('2026-10-24T12:05:00Z'));
  await open();
  const event = jest.fn();
  explorer.querySelector<HTMLButtonElement>('[data-view="buses"]')!.click();
  explorer.addEventListener('selectBus', event);
  state.setActiveVehicles([
    vehicle(),
    vehicle(),
    { ...vehicle('unknown', undefined), lastUpdate: '' }
  ]);
  expect(explorer.querySelectorAll('[data-buses] li')).toHaveLength(2);
  expect(explorer.querySelector('[data-buses]')!.textContent).toContain(
    'delayed'
  );
  expect(explorer.querySelector('[data-buses]')!.textContent).toContain(
    'Report time unavailable'
  );
  explorer.querySelector<HTMLButtonElement>('[data-buses] button')!.click();
  expect(event.mock.calls[0][0].detail).toEqual({
    vid: '6001',
    routeId: '61C'
  });
  expect(explorer.querySelector('dialog')!.open).toBe(false);
});

test('names the transfers of each stop and finds a stop by one of them', async () => {
  const ids = ['P1', '71A', '61C', '28X', '61A', '61B', '69'];
  getStops.mockResolvedValue([
    { ...stop('far', 'Alpha', 40.442), routes: ['61C'] },
    { ...stop('near', 'Zulu'), routes: ids }
  ]);
  await open();
  const detail = (id: string) =>
    explorer.querySelector(`[data-explorer-stop="${id}"] span`)!.textContent;
  expect(detail('far')).toBe('Stop far');
  expect(detail('near')).toBe(
    'Stop near · Transfer to 28X, 61A, 61B, 69\u00a0+2'
  );
  search('71a');
  expect(listed()).toEqual(['Zulu']);
  explorer
    .querySelector<HTMLButtonElement>('[data-stops] [data-explorer-stop]')!
    .click();
  expect(selectedStop.mock.calls[0][0].stopId).toBe('near');
});

test('a local bus-direction filter retains the map vehicles and exposes detours and stop status', async () => {
  await open();
  state.setActiveVehicles([
    vehicle('a'),
    {
      ...vehicle('b', 'OUTBOUND'),
      isDetoured: true,
      currentStatus: 'STOPPED_AT'
    }
  ]);
  const filter = explorer.querySelector<HTMLSelectElement>(
    '[data-bus-filter] select'
  )!;
  filter.value = 'OUTBOUND';
  filter.dispatchEvent(new Event('change'));
  expect(explorer.querySelectorAll('[data-buses] li')).toHaveLength(1);
  expect(explorer.querySelector('[data-buses]')?.textContent).toContain(
    'Bus b · Outbound · Detour · Stopped at a stop'
  );
  expect(explorer.querySelector('[data-bus-count]')?.textContent).toBe('(2)');
  expect(state.getState().selectedDirections).toEqual({
    inbound: true,
    outbound: true
  });
});

test('full-route overview emits the selected route and dismisses the panel', async () => {
  await open();
  const listener = jest.fn();
  explorer.addEventListener('routeOverview', listener);
  explorer.querySelector<HTMLButtonElement>('[data-overview]')!.click();
  expect(listener.mock.calls[0][0].detail).toEqual({ routeId: '61C' });
  expect(explorer.querySelector('dialog')!.open).toBe(false);
});

test('the Buses tab can show the full route and dismisses the explorer with the current route', async () => {
  await open();
  const listener = jest.fn();
  explorer.addEventListener('routeOverview', listener);
  explorer.querySelector<HTMLButtonElement>('[data-view="buses"]')!.click();
  explorer.querySelector<HTMLButtonElement>('[data-bus-overview]')!.click();
  expect(listener).toHaveBeenCalledTimes(1);
  expect(listener.mock.calls[0][0].detail).toEqual({ routeId: '61C' });
  expect(explorer.querySelector('dialog')!.open).toBe(false);
});

test('vehicle refresh preserves a focused bus row and uses the current route after reassignment', async () => {
  await open();
  explorer.querySelector<HTMLButtonElement>('[data-view="buses"]')!.click();
  const listener = jest.fn();
  explorer.addEventListener('selectBus', listener);
  state.setActiveVehicles([vehicle()]);
  const busButton = explorer.querySelector<HTMLButtonElement>(
    '[data-buses] button'
  )!;
  busButton.focus();
  state.setActiveVehicles([
    { ...vehicle(), lastUpdate: '2026-10-24T12:01:00Z' }
  ]);
  expect(document.activeElement).toBe(busButton);
  state.updateFilters({
    selectedRouteId: '61D',
    activeVehicles: [{ ...vehicle(), routeId: '61D' }]
  });
  busButton.click();
  expect(listener.mock.calls[0][0].detail).toEqual({
    vid: '6001',
    routeId: '61D'
  });
});

test('regular bus refresh keeps keyboard focus on the nearest stop', async () => {
  await open();
  const button = nearest()!.querySelector('button')!;
  button.focus();
  state.setActiveVehicles([busTo('6001', 's2', 90)]);
  expect(document.activeElement).toBe(button);
});

test('Escape closes and returns focus, while clearing a route dismisses without hidden focus', async () => {
  await open();
  explorer
    .querySelector('dialog')!
    .dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    );
  expect(explorer.querySelector('dialog')!.open).toBe(false);
  expect(document.activeElement).toBe(
    explorer.querySelector('.route-explorer__trigger')
  );
  explorer.open();
  state.updateFilter('selectedRouteId', null);
  expect(explorer.hidden).toBe(true);
  expect(explorer.querySelector('dialog')!.open).toBe(false);
});

test('untrusted stop and vehicle text remains inert DOM text', async () => {
  getStops.mockResolvedValue([stop('unsafe', '<img src=x onerror=alert(1)>')]);
  await open();
  state.setActiveVehicles([vehicle('<script>alert(1)</script>')]);
  expect(explorer.querySelector('img, script')).toBeNull();
  expect(explorer.textContent).toContain('<img src=x onerror=alert(1)>');
});

test('detaching cancels pending renders and disconnects state listeners', async () => {
  let resolveStops!: (value: IStop[]) => void;
  getStops.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveStops = resolve;
      })
  );
  chooseRoute();
  explorer.open();
  explorer.remove();
  resolveStops([stop('late', 'Late stop')]);
  state.updateFilter('selectedRouteId', '61D');
  await flush();
  expect(explorer.querySelector('[data-stops]')!.textContent).toBe('');
  expect(explorer.querySelector('h2')!.textContent).toBe('Route 61C');
});

test('the published route name is shown under the title', async () => {
  state.setAvailableRoutes([{ ...route(), name: 'MCKEESPORT-HOMESTEAD' }]);
  await open();
  expect(explorer.querySelector('[data-route-name]')!.textContent).toBe(
    'MCKEESPORT-HOMESTEAD'
  );
  state.setAvailableRoutes([{ ...route(), name: '' }]);
  expect(explorer.querySelector<HTMLElement>('[data-route-name]')!.hidden).toBe(
    true
  );
});

test('nearest matching stop follows search and Clear restores all stops with search focus', async () => {
  await open();
  const input = explorer.querySelector<HTMLInputElement>(
    '[aria-label="Search route stops"]'
  )!;
  search('Alpha');
  expect(nearest()!.textContent).toContain('Alpha');
  search('No matching platform');
  expect(nearest()).toBeNull();
  expect(
    explorer.querySelector<HTMLElement>('[data-stops] ~ [data-overview]')!
      .hidden
  ).toBe(true);
  explorer.querySelector<HTMLButtonElement>('[data-clear-stops]')!.click();
  expect(input.value).toBe('');
  expect(document.activeElement).toBe(input);
  expect(explorer.querySelectorAll('[data-explorer-stop]')).toHaveLength(2);
  expect(nearest()!.textContent).toContain('Zeta');
});

test('nearest boarding uses the supplied place rather than claiming GPS', async () => {
  explorer.configure({
    getOrigin: () => ({ lat: 40.44, lng: -79.94 }),
    getOriginLabel: () => 'CMU Campus',
    onSelectStop: selectedStop
  });
  await open();
  expect(nearest()!.textContent).toContain('Nearest to CMU Campus');
  expect(nearest()!.textContent).not.toContain('you');
});

test('a healthy empty single-direction route can be refreshed when stops become available', async () => {
  getStops
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([stop('ready', 'Now available')]);
  chooseRoute('CMU-1');
  explorer.open();
  await flush();
  expect(explorer.querySelectorAll('[data-explorer-stop]')).toHaveLength(0);
  const refresh = explorer.querySelector<HTMLButtonElement>(
    '[data-refresh-empty]'
  )!;
  expect(refresh.hidden).toBe(false);
  refresh.click();
  await flush();
  expect(getStops).toHaveBeenCalledTimes(2);
  expect(explorer.querySelector('[data-explorer-stop]')!.textContent).toContain(
    'Now available'
  );
  expect(explorer.querySelector('dialog')!.open).toBe(true);
});

test('platform More actions save and share in place without opening its arrivals or losing the menu', async () => {
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText }
  });
  await open();
  const details = explorer.querySelector<HTMLDetailsElement>(
    '.route-stop-actions'
  )!;
  details.open = true;
  const save = details.querySelector<HTMLButtonElement>(
    '[data-explorer-save]'
  )!;
  save.focus();
  save.click();
  expect(save.getAttribute('aria-pressed')).toBe('true');
  expect(details.open).toBe(true);
  expect(document.activeElement).toBe(save);
  details.querySelector<HTMLButtonElement>('[data-explorer-share]')!.click();
  await flush();
  expect(writeText).toHaveBeenCalledWith('http://localhost/#/map?stop=s2');
  expect(selectedStop).not.toHaveBeenCalled();
  expect(explorer.querySelector('dialog')!.open).toBe(true);
  save.click();
  expect(save.getAttribute('aria-pressed')).toBe('false');
});

test('exploring a connecting route and Back restore the original query, direction and scroll', async () => {
  const platform = {
    ...stop('transfer', 'Alpha junction'),
    routes: ['61C', '61D']
  };
  getStops.mockResolvedValue([platform, stop('other', 'Other platform')]);
  await open();
  direction('OUTBOUND');
  await flush();
  const input = explorer.querySelector<HTMLInputElement>(
    '[aria-label="Search route stops"]'
  )!;
  input.value = 'Alpha';
  input.dispatchEvent(new Event('input'));
  const body = explorer.querySelector<HTMLElement>('.route-explorer__body')!;
  body.scrollTop = 137;
  explorer
    .querySelector<HTMLButtonElement>('[data-explore-transfer="61D"]')!
    .click();
  await flush();
  expect(state.getState().selectedRouteId).toBe('61D');
  expect(input.value).toBe('transfer');
  expect(
    explorer.querySelector('[data-connection-context]')!.textContent
  ).toContain('Alpha junction');
  explorer.querySelector<HTMLButtonElement>('[data-route-back]')!.click();
  await flush();
  expect(state.getState().selectedRouteId).toBe('61C');
  expect(input.value).toBe('Alpha');
  expect(tab('OUTBOUND').getAttribute('aria-selected')).toBe('true');
  expect(body.scrollTop).toBe(137);
  expect(selectedStop).not.toHaveBeenCalled();
  expect(explorer.querySelector('dialog')!.open).toBe(true);
});

test('an unrelated route change clears connection history instead of offering Back to an obsolete journey', async () => {
  getStops.mockResolvedValue([
    { ...stop('transfer', 'Junction'), routes: ['61C', '61D'] }
  ]);
  await open();
  explorer
    .querySelector<HTMLButtonElement>('[data-explore-transfer="61D"]')!
    .click();
  await flush();
  state.updateFilter('selectedRouteId', 'CMU-1');
  await flush();
  expect(explorer.querySelector<HTMLElement>('[data-route-back]')!.hidden).toBe(
    true
  );
  expect(
    explorer.querySelector<HTMLElement>('[data-connection-context]')!.hidden
  ).toBe(true);
});

test('Back while a connection is loading ignores its late stops and restores the original route', async () => {
  const platform = {
    ...stop('transfer', 'Alpha junction'),
    routes: ['61C', '61D']
  };
  let complete!: (value: IStop[]) => void;
  getStops.mockImplementation((id: string) =>
    id === '61D'
      ? new Promise((resolve) => {
          complete = resolve;
        })
      : Promise.resolve([platform])
  );
  await open();
  explorer
    .querySelector<HTMLButtonElement>('[data-explore-transfer="61D"]')!
    .click();
  await flush();
  explorer.querySelector<HTMLButtonElement>('[data-route-back]')!.click();
  await flush();
  complete([stop('wrong', 'Late connecting platform')]);
  await flush();
  expect(state.getState().selectedRouteId).toBe('61C');
  expect(explorer.querySelector('[data-stops]')!.textContent).toContain(
    'Alpha junction'
  );
  expect(explorer.querySelector('[data-stops]')!.textContent).not.toContain(
    'Late connecting platform'
  );
});

test.each(['[data-explorer-share]', '[data-explore-transfer="61D"]'])(
  'a moving origin keeps the open platform menu and focused action %s',
  async (selector) => {
    getStops.mockResolvedValue([
      { ...stop('junction', 'Junction'), routes: ['61C', '61D'] }
    ]);
    let origin = { lat: 40.44, lng: -79.94 };
    explorer.configure({ getOrigin: () => origin, onSelectStop: selectedStop });
    await open();
    explorer.querySelector<HTMLDetailsElement>('.route-stop-actions')!.open =
      true;
    explorer.querySelector<HTMLButtonElement>(selector)!.focus();
    origin = { lat: 40.441, lng: -79.94 };
    state.setActiveVehicles([vehicle()]);
    expect(
      explorer.querySelector<HTMLDetailsElement>('.route-stop-actions')!.open
    ).toBe(true);
    expect(document.activeElement).toBe(explorer.querySelector(selector));
    expect(selectedStop).not.toHaveBeenCalled();
    expect(getStops).toHaveBeenCalledTimes(1);
  }
);

test('late route catalog adds transfer choices and the published name without closing More or losing Share focus', async () => {
  state.setAvailableRoutes([]);
  getStops.mockResolvedValue([
    { ...stop('junction', 'Junction'), routes: ['61C', '61D'] }
  ]);
  await open();
  explorer.querySelector<HTMLDetailsElement>('.route-stop-actions')!.open =
    true;
  explorer.querySelector<HTMLButtonElement>('[data-explorer-share]')!.focus();
  expect(explorer.querySelector('[data-explore-transfer]')).toBeNull();
  state.setAvailableRoutes([{ ...route(), name: 'McKeesport' }, route('61D')]);
  await flush();
  expect(
    explorer.querySelector('[data-explore-transfer="61D"]')
  ).not.toBeNull();
  expect(explorer.querySelector('[data-route-name]')!.textContent).toContain(
    'McKeesport'
  );
  expect(
    explorer.querySelector<HTMLDetailsElement>('.route-stop-actions')!.open
  ).toBe(true);
  expect(document.activeElement).toBe(
    explorer.querySelector('[data-explorer-share]')
  );
  expect(getStops).toHaveBeenCalledTimes(1);
});

test('editing search during a slow Back reload cancels old focus and menu restoration', async () => {
  const platform = {
    ...stop('junction', 'Alpha junction'),
    routes: ['61C', '61D']
  };
  const other = stop('other', 'Beta stop');
  let originalLoads = 0;
  let finishBack!: (value: IStop[]) => void;
  getStops.mockImplementation((id: string) => {
    if (id === '61C' && ++originalLoads === 2)
      return new Promise((resolve) => {
        finishBack = resolve;
      });
    return Promise.resolve([platform, other]);
  });
  await open();
  const input = explorer.querySelector<HTMLInputElement>(
    '[aria-label="Search route stops"]'
  )!;
  input.value = 'Alpha';
  input.dispatchEvent(new Event('input'));
  explorer
    .querySelector<HTMLButtonElement>('[data-explore-transfer="61D"]')!
    .click();
  await flush();
  explorer.querySelector<HTMLButtonElement>('[data-route-back]')!.click();
  await flush();
  input.value = 'Beta';
  input.focus();
  input.dispatchEvent(new Event('input'));
  finishBack([platform, other]);
  await flush();
  expect(input.value).toBe('Beta');
  expect(document.activeElement).toBe(input);
  expect(explorer.querySelectorAll('[data-explorer-stop]')).toHaveLength(1);
  expect(explorer.querySelector('[data-explorer-stop]')!.textContent).toContain(
    'Beta stop'
  );
  expect(explorer.querySelector('.route-stop-actions[open]')).toBeNull();
});

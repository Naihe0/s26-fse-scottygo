/** @jest-environment jsdom */

import type { IStop } from '../../common/transit.interface';
import type { MapStateManager } from '../../client/scripts/state/map-state';
import type { RiderShortcuts } from '../../client/scripts/components/rider-shortcuts';

// Exercise the page's real startup/event wiring, state, GPS controller and shared
// stop lookup. Map rendering and unrelated custom elements are boundary doubles.
jest.mock('../../client/scripts/components/app-header', () => ({}));
jest.mock('../../client/scripts/components/transit-search', () => ({}));
jest.mock('../../client/scripts/components/map-appearance-panel', () => {
  if (!customElements.get('map-appearance-panel')) {
    customElements.define('map-appearance-panel', class extends HTMLElement {
      configure(): void { /* Display preferences are tested in their own suite. */ }
    });
  }
  return {};
});
jest.mock('../../client/scripts/components/map-controls', () => ({}));
jest.mock('../../client/scripts/components/zoom-controls', () => ({}));
jest.mock('../../client/scripts/components/route-bell', () => ({}));
jest.mock('../../client/scripts/components/route-departures', () => ({}));
jest.mock('../../client/scripts/components/explore-menu', () => ({}));
jest.mock('../../client/scripts/components/live-notifications', () => ({}));
jest.mock('../../client/scripts/components/bus-report-form', () => ({}));
jest.mock('../../client/scripts/components/map-key', () => ({}));
jest.mock('../../client/scripts/components/nearby-stops-panel', () => ({}));
jest.mock('../../client/scripts/components/next-bus-chip', () => ({}));
jest.mock('../../client/scripts/components/route-explorer', () => ({}));
jest.mock('../../client/scripts/components/rider-shortcuts', () => ({}));
jest.mock('../../client/scripts/components/location-search', () => ({}));
jest.mock('../../client/scripts/components/toggle-panel', () => ({}));
jest.mock('../../client/scripts/components/route-selector', () => ({}));
jest.mock('../../client/scripts/components/onboarding-tutorial', () => ({}));
jest.mock('../../client/scripts/components/map-selection', () => ({
  dismissMapSelection: jest.fn()
}));
jest.mock('../../client/scripts/state/map-filter-controls', () => ({
  synchronizeMapFilterControls: jest.fn()
}));
jest.mock('../../client/scripts/utils/toast', () => ({ showToast: jest.fn() }));
jest.mock('../../client/scripts/utils/modal', () => ({ showModal: jest.fn() }));
jest.mock('axios', () => ({
  get: jest.fn(async () => ({
    status: 200,
    data: {
      name: 'ConfigFound',
      payload: { apiKey: 'test-map', lat: 40.4433, lon: -79.9436, defaultZoom: 14 }
    }
  }))
}));
jest.mock('../../client/scripts/services/auth.service', () => ({
  authService: {
    checkSession: jest.fn(async () => 'signedIn'),
    getCurrentUserAccount: jest.fn(async () => null),
    syncSubscriptionsFromServer: jest.fn(async () => undefined)
  }
}));

const mockMap = {
  initialize: jest.fn(async () => undefined),
  setCenter: jest.fn(),
  setZoom: jest.fn(),
  getZoom: jest.fn(() => 14),
  getCenter: jest.fn(() => ({ lat: 40.443, lng: -79.944 })),
  panTo: jest.fn(),
  addMarker: jest.fn(() => ({
    setPosition: jest.fn(), setVisible: jest.fn(), remove: jest.fn(), onClick: jest.fn()
  }))
};
let mockSelectedStop = false;
const mockFilter = {
  preload: jest.fn(),
  initialize: jest.fn(async () => undefined),
  setRouteSelectorCallback: jest.fn(),
  setUserLocation: jest.fn(),
  canRefreshLocation: jest.fn(() => !mockSelectedStop),
  showStopDetailsFromSearch: jest.fn(async () => { mockSelectedStop = true; }),
  showRouteInfoPopup: jest.fn(async () => undefined),
  syncRouteChip: jest.fn()
};
const mockNavigation = {
  start: jest.fn(async () => undefined),
  restore: jest.fn<Promise<void>, []>(async () => undefined),
  refresh: jest.fn(async () => undefined),
  cancel: jest.fn(), stop: jest.fn(), resume: jest.fn(),
  commit: jest.fn(), clear: jest.fn()
};
const mockDirections = {
  showWalk: jest.fn(() => false),
  isActive: false,
  initialize: jest.fn(), setToastCallback: jest.fn(),
  setInfoPanelCallback: jest.fn(), setLoadingCallback: jest.fn(),
  setExitCallback: jest.fn(), updateUserLocation: jest.fn(),
  updatePlannedLocation: jest.fn()
};
const mockTracker = {
  initialize: jest.fn(), setSelectionCallback: jest.fn(),
  setAdminProximityBypass: jest.fn(), updateUserLocation: jest.fn(),
  cancelFollow: jest.fn()
};
const mockPredictions = { setSelectionCallback: jest.fn(), setWalkTimeProvider: jest.fn() };
const mockURL = {
  initialize: jest.fn(), onRestore: jest.fn(), setSelectedStop: jest.fn()
};
jest.mock('../../client/scripts/maps/google-map.provider', () => ({
  GoogleMapProvider: jest.fn(() => mockMap)
}));
jest.mock('../../client/scripts/state/map-navigation', () => ({
  MapNavigationCoordinator: jest.fn(() => mockNavigation)
}));
jest.mock('../../client/scripts/state/url-sync', () => ({
  URLSyncManager: { getInstance: () => mockURL }
}));
jest.mock('../../client/scripts/controllers/filter-controller', () => ({
  FilterController: { getInstance: () => mockFilter }
}));
jest.mock('../../client/scripts/controllers/directions-controller', () => ({
  DirectionsController: { getInstance: () => mockDirections }
}));
jest.mock('../../client/scripts/controllers/prediction-controller', () => ({
  PredictionController: { getInstance: () => mockPredictions }
}));
jest.mock('../../client/scripts/renderers/route-renderer', () => ({
  RouteRenderer: { getInstance: () => ({
    initialize: jest.fn(), setRouteClickCallback: jest.fn(), setFocusedRoute: jest.fn()
  }) }
}));
jest.mock('../../client/scripts/trackers/vehicle-tracker', () => ({
  VehicleTracker: { getInstance: () => mockTracker }
}));

const stop: IStop = {
  stopId: '314', stopName: 'Forbes at Morewood', lat: 40.444, lon: -79.941,
  routes: ['61C'], dtradd: [], dtrrem: []
};
const stopCenter = { lat: stop.lat, lng: stop.lon };
const gpsCenter = { lat: 40.45, lng: -79.95 };
const fix = () => ({
  coords: { latitude: gpsCenter.lat, longitude: gpsCenter.lng, accuracy: 12 },
  timestamp: Date.now()
}) as GeolocationPosition;
const attempts: Array<{ success: PositionCallback; error: PositionErrorCallback }> = [];
const geolocation = {
  watchPosition: jest.fn((success: PositionCallback, error: PositionErrorCallback) => {
    attempts.push({ success, error });
    return attempts.length;
  }),
  clearWatch: jest.fn(), getCurrentPosition: jest.fn()
};
const flush = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};
type Ready = (event: Event) => Promise<void>;
type ListenerRegistration = {
  target: EventTarget; type: string;
  listener: EventListenerOrEventListenerObject;
  options?: boolean | AddEventListenerOptions;
};
let state: MapStateManager;
let ready: Ready;
let shortcuts: Parameters<RiderShortcuts['configure']>[0];
const listeners: ListenerRegistration[] = [];

beforeEach(async () => {
  jest.resetModules();
  jest.clearAllMocks();
  mockSelectedStop = false;
  mockDirections.isActive = false;
  mockNavigation.restore.mockReset().mockResolvedValue(undefined);
  attempts.length = 0;
  localStorage.clear();
  localStorage.setItem('token', 'test-session');
  history.replaceState(null, '', '/#/map?stop=314');
  document.body.innerHTML = '<div class="map-container"><div id="map"></div></div><rider-shortcuts></rider-shortcuts>';
  Object.assign(document.querySelector('rider-shortcuts')!, {
    configure: (context: typeof shortcuts) => { shortcuts = context; }
  });
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true, value: geolocation
  });
  Object.defineProperty(globalThis, 'fetch', {
    configurable: true, writable: true,
    value: jest.fn(async () => ({
      ok: true, json: async () => ({ name: 'SearchTransitCompleted', payload: { stops: [stop] } })
    }))
  });
  jest.spyOn(customElements, 'whenDefined').mockResolvedValue(HTMLElement);
  const addDocument = document.addEventListener.bind(document);
  jest.spyOn(document, 'addEventListener').mockImplementation((type, listener, options) => {
    if (type === 'DOMContentLoaded') {
      ready = listener as Ready;
      return;
    }
    listeners.push({ target: document, type, listener, options });
    addDocument(type, listener, options);
  });
  const addWindow = window.addEventListener.bind(window);
  jest.spyOn(window, 'addEventListener').mockImplementation((type, listener, options) => {
    listeners.push({ target: window, type, listener, options });
    addWindow(type, listener, options);
  });
  state = (await import('../../client/scripts/state/map-state')).MapStateManager.getInstance();
  await import('../../client/scripts/map');
});

afterEach(() => {
  window.dispatchEvent(new Event('pagehide'));
  for (const { target, type, listener, options } of listeners.splice(0))
    target.removeEventListener(type, listener, options);
  jest.restoreAllMocks();
});

const start = () => ready(new Event('DOMContentLoaded'));
const choose = (type: string, detail: unknown = null) =>
  document.dispatchEvent(new CustomEvent(type, { detail }));

/** Start the page and hold its transit data, as a slow connection does. */
async function startSlowly(): Promise<() => Promise<void>> {
  let arrive!: () => void;
  mockFilter.initialize.mockImplementationOnce(() => new Promise((resolve) => {
    arrive = () => resolve(undefined);
  }));
  const done = start();
  await flush();
  return () => { arrive(); return done; };
}

test('a stop chosen while the data loads opens over the first view and before the shared one', async () => {
  const chosen = { ...stop, stopId: '7117', stopName: 'Forbes at Wightman' };
  const finish = await startSlowly();
  let drawn!: () => void;
  mockNavigation.start.mockImplementationOnce(() => new Promise((resolve) => {
    drawn = () => resolve(undefined);
  }));
  choose('searchSelectStop', { stopId: chosen.stopId, stop: chosen });
  const done = finish();
  await flush();
  expect(mockNavigation.start).toHaveBeenCalledTimes(1);
  // Drawing the first view closes every card, so this one has to come after.
  expect(mockFilter.showStopDetailsFromSearch).not.toHaveBeenCalled();
  drawn();
  await done;
  expect(mockFilter.showStopDetailsFromSearch.mock.calls).toEqual([[chosen]]);
  expect(mockURL.setSelectedStop).toHaveBeenLastCalledWith(chosen.stopId);
});

test('a saved stop chosen while the data loads is looked up once the map is there', async () => {
  history.replaceState(null, '', '/#/map');
  const finish = await startSlowly();
  choose('searchSelectStop', { stopId: stop.stopId });
  expect(fetch).not.toHaveBeenCalled();
  await finish();
  expect(mockFilter.showStopDetailsFromSearch.mock.calls).toEqual([[stop]]);
});

test('a stop chosen while the data loads does not wait for a drawing that hangs', async () => {
  jest.useFakeTimers();
  try {
    const finish = await startSlowly();
    mockNavigation.start.mockImplementationOnce(() => new Promise(() => undefined));
    choose('searchSelectStop', { stopId: stop.stopId, stop });
    const done = finish();
    await flush();
    jest.advanceTimersByTime(1999);
    await flush();
    expect(mockFilter.showStopDetailsFromSearch).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    await done;
    expect(mockFilter.showStopDetailsFromSearch.mock.calls).toEqual([[stop]]);
  } finally {
    jest.useRealTimers();
  }
});

test('a stop chosen while the first GPS fix redraws the map opens after it and replaces an older lookup', async () => {
  history.replaceState(null, '', '/#/map');
  await start();
  let answer!: () => void;
  jest.mocked(fetch).mockImplementationOnce(() => new Promise((resolve) => {
    answer = () => resolve({
      ok: true, json: async () => ({ name: 'SearchTransitCompleted', payload: { stops: [stop] } })
    } as Response);
  }));
  choose('searchSelectStop', { stopId: stop.stopId });
  let drawn!: () => void;
  mockNavigation.refresh.mockImplementationOnce(() => new Promise((resolve) => {
    drawn = () => resolve(undefined);
  }));
  attempts[0].success(fix());
  const chosen = { ...stop, stopId: '7117', stopName: 'Forbes at Wightman' };
  choose('searchSelectStop', { stopId: chosen.stopId, stop: chosen });
  answer();
  await flush();
  // Opening the card would stop the drawing and leave an empty map.
  expect(mockNavigation.cancel).not.toHaveBeenCalled();
  expect(mockFilter.showStopDetailsFromSearch).not.toHaveBeenCalled();
  drawn();
  await flush();
  expect(mockFilter.showStopDetailsFromSearch.mock.calls).toEqual([[chosen]]);
});

test('a stop chosen in My places before the map is there opens with the first view', async () => {
  history.replaceState(null, '', '/#/map');
  let appear!: () => void;
  mockMap.initialize.mockImplementationOnce(() => new Promise((resolve) => {
    appear = () => resolve(undefined);
  }));
  const configure = jest.fn();
  Object.assign(document.querySelector('rider-shortcuts')!, { configure });
  const done = start();
  await flush();
  configure.mock.calls[0][0].onSelectStop({ ...stop, routes: [] });
  expect(fetch).not.toHaveBeenCalled();
  appear();
  await done;
  expect(mockFilter.showStopDetailsFromSearch.mock.calls).toEqual([[stop]]);
});

test('a route chosen while the data loads is selected at once and opens its card with the first view', async () => {
  const finish = await startSlowly();
  choose('searchSelectRoute', { routeId: 'CMU-A' });
  expect(mockNavigation.commit).toHaveBeenCalledWith({
    selectedRouteId: 'CMU-A', selectedSystems: { prt: true, cmu: true }
  }, false);
  // Its name comes with the data.
  state.setAvailableRoutes([{
    id: 'CMU-A', name: 'A Route', system: 'CMU', color: '#c41230',
    directions: [], activeStatus: true, operatingDays: []
  }]);
  expect(mockFilter.showRouteInfoPopup).not.toHaveBeenCalled();
  await finish();
  expect(mockFilter.showRouteInfoPopup.mock.calls).toEqual([['CMU-A']]);
  expect(mockFilter.showStopDetailsFromSearch).not.toHaveBeenCalled();
  const { getRiderShortcuts } = await import('../../client/scripts/utils/rider-shortcuts');
  expect(getRiderShortcuts().recent).toEqual([
    expect.objectContaining({ routeId: 'CMU-A', label: 'A Route' })
  ]);
  // Drawing the map again does not open the card again.
  attempts[0].success(fix());
  await flush();
  expect(mockNavigation.refresh).toHaveBeenCalledTimes(1);
  // From now on the map opens the card itself.
  choose('searchSelectRoute', { routeId: '61C' });
  expect(mockNavigation.commit).toHaveBeenLastCalledWith(
    expect.objectContaining({ selectedRouteId: '61C' }), true
  );
  expect(mockFilter.showRouteInfoPopup).toHaveBeenCalledTimes(1);
});

test.each([
  ['another choice', () => choose('searchSelectRoute', { routeId: '61C' }), [['61C']]],
  ['Back', () => mockURL.onRestore.mock.calls[0][0](), []]
])('%s replaces a stop chosen while the data loads', async (_name, moveOn, cards) => {
  history.replaceState(null, '', '/#/map');
  const finish = await startSlowly();
  choose('searchSelectStop', { stopId: stop.stopId, stop });
  moveOn();
  await finish();
  expect(mockFilter.showStopDetailsFromSearch).not.toHaveBeenCalled();
  expect(mockFilter.showRouteInfoPopup.mock.calls).toEqual(cards);
});

test('filters and the starting point answer before the map does', async () => {
  const picker = Object.assign(document.createElement('location-search'), {
    open: jest.fn(), close: jest.fn()
  });
  const search = document.createElement('transit-search');
  document.body.append(picker, search);
  mockMap.initialize.mockImplementationOnce(() => new Promise(() => undefined));
  void start();
  await flush();
  choose('systemFilterApplied', { prt: true, cmu: true });
  expect(mockNavigation.commit).toHaveBeenCalledWith({
    selectedSystems: { prt: true, cmu: true }
  });
  choose('chooseStartingPoint');
  expect(picker.open).toHaveBeenCalledTimes(1);
  search.dispatchEvent(new CustomEvent('search', { bubbles: true, detail: { query: '61' } }));
  expect(picker.close).toHaveBeenCalledTimes(1);
});

test('the controls show the address before the map loads and are left alone from then on', async () => {
  history.replaceState(null, '', '/#/map');
  const controls = jest.mocked(
    (await import('../../client/scripts/state/map-filter-controls')).synchronizeMapFilterControls
  );
  await start();
  attempts[0].success(fix());
  expect(mockNavigation.refresh).toHaveBeenCalledTimes(1);
  expect(mockNavigation.restore).not.toHaveBeenCalled();
  expect(controls).toHaveBeenCalledTimes(1);
  expect(controls.mock.invocationCallOrder[0]).toBeLessThan(
    mockMap.initialize.mock.invocationCallOrder[0]
  );
});

test('a shared stop keeps its viewport when the first GPS fix arrives', async () => {
  await start();
  expect(mockFilter.showStopDetailsFromSearch).toHaveBeenCalledWith(stop);
  mockMap.setCenter.mockClear();
  mockMap.setZoom.mockClear();
  attempts[0].success(fix());
  expect(mockMap.setCenter).not.toHaveBeenCalled();
  expect(mockMap.setZoom).not.toHaveBeenCalled();
  expect(state.getState().currentLocation).toEqual(gpsCenter);
  expect(mockTracker.updateUserLocation).toHaveBeenLastCalledWith(gpsCenter);
});

test.each([1, 2, 3])('GPS failure %i leaves the shared stop visible instead of centering campus', async (code) => {
  await start();
  mockMap.setCenter.mockClear();
  attempts[0].error({ code, message: 'Unavailable' } as GeolocationPositionError);
  expect(mockMap.setCenter).not.toHaveBeenCalled();
  expect(state.getState().gpsPermissionGranted).toBe(false);
  const readWalk = mockPredictions.setWalkTimeProvider.mock.calls.at(-1)![0];
  expect(readWalk(stop.lat, stop.lon)).toBeNull();
  expect(document.getElementById('location-feedback')).not.toBeNull();
  expect(mockDirections.updateUserLocation).toHaveBeenLastCalledWith(null);
});

test('retry from shared stop help keeps the stop, URL and viewport when GPS recovers', async () => {
  document.body.insertAdjacentHTML('afterbegin', '<app-header><span class="app-page-context">Map</span></app-header>');
  await start();
  const deny = () => attempts.at(-1)!.error({ code: 1 } as GeolocationPositionError);
  const help = () => document.querySelector<HTMLElement>('#location-feedback')!;
  const retry = () => help().querySelector<HTMLButtonElement>('.location-feedback__retry')!.click();
  mockMap.setCenter.mockClear();
  mockURL.setSelectedStop.mockClear();
  mockTracker.cancelFollow.mockClear();
  deny();
  expect(help().hidden).toBe(true);
  document.querySelector<HTMLButtonElement>('.location-status')!.click();
  retry();
  deny();
  expect(help().hidden).toBe(false);
  help().querySelector<HTMLButtonElement>('.location-feedback__dismiss')!.click();
  window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  deny();
  expect(help().hidden).toBe(true);
  document.querySelector<HTMLButtonElement>('.location-status')!.click();
  retry();
  attempts.at(-1)!.success(fix());
  expect(document.querySelector('.location-status')).toBeNull();
  expect(help()).toBeNull();
  expect(mockURL.setSelectedStop).not.toHaveBeenCalled();
  expect(mockTracker.cancelFollow).not.toHaveBeenCalled();
  expect(mockMap.setCenter).not.toHaveBeenCalled();
  expect(state.getState().currentLocation).toEqual(gpsCenter);
});

test('a new selection keeps a delayed recenter error in the header', async () => {
  document.body.insertAdjacentHTML('afterbegin', '<app-header><span class="app-page-context">Map</span></app-header>');
  await start();
  document.dispatchEvent(new Event('recenter'));
  attempts.at(-1)!.error({ code: 1 } as GeolocationPositionError);
  const help = () => document.querySelector<HTMLElement>('#location-feedback')!;
  expect(help().hidden).toBe(false);
  document.dispatchEvent(new Event('recenter'));
  document.dispatchEvent(new CustomEvent('searchSelectStop', { detail: { stop } }));
  attempts.at(-1)!.error({ code: 1 } as GeolocationPositionError);
  expect(help().hidden).toBe(true);
});

test('a shared stop takes viewport priority over an older persisted planned location', async () => {
  const oldPlace = { lat: 40.46, lng: -79.96 };
  state.setPlannedLocation(oldPlace, 'Saved home');
  await start();
  expect(mockMap.setCenter.mock.calls).toEqual([[stopCenter]]);
  expect(mockMap.setZoom).toHaveBeenLastCalledWith(16);
  expect(mockFilter.setUserLocation).toHaveBeenLastCalledWith(oldPlace);
  expect(state.getState().plannedLocation).toEqual(oldPlace);
  attempts[0].success(fix());
  expect(mockMap.setCenter).toHaveBeenLastCalledWith(stopCenter);
});

test.each(['recenter', 'locationReset'])('%s explicitly leaves a stop and ends following to refocus', async (event) => {
  await start();
  mockTracker.cancelFollow.mockClear();
  mockURL.setSelectedStop.mockClear();
  document.dispatchEvent(new Event(event));
  expect(mockURL.setSelectedStop).toHaveBeenCalledWith(null);
  expect(mockTracker.cancelFollow).toHaveBeenCalledTimes(1);
  attempts.at(-1)!.success(fix());
  expect(mockMap.setCenter).toHaveBeenLastCalledWith(gpsCenter);
});

test('a chosen stop is moved clear of its card until the rider goes elsewhere', async () => {
  await start();
  const choose = mockPredictions.setSelectionCallback.mock.calls.at(-1)![0];
  const cardChanged = () => document.dispatchEvent(new CustomEvent('mapCardChanged'));
  // The rider is looking at another part of town.
  mockMap.getCenter.mockReturnValue({ lat: 40.6, lng: -79.7 });
  choose(stop);
  document.querySelector('.map-container')!.insertAdjacentHTML(
    'beforeend',
    '<div id="map-popup"><section class="stop-arrival-board"></section></div>'
  );
  cardChanged();
  expect(mockMap.panTo).toHaveBeenCalledTimes(1);
  expect(mockMap.panTo).toHaveBeenCalledWith(stopCenter);
  document.dispatchEvent(new Event('recenter'));
  cardChanged();
  expect(mockMap.panTo).toHaveBeenCalledTimes(1);
});

test('explicit recenter obtains a fresh fix and focuses the rider after selecting a stop', async () => {
  await start();
  document.dispatchEvent(new Event('recenter'));
  expect(geolocation.watchPosition).toHaveBeenCalledTimes(2);
  expect(mockURL.setSelectedStop).toHaveBeenLastCalledWith(null);
  attempts.at(-1)!.success(fix());
  expect(mockMap.setCenter).toHaveBeenLastCalledWith(gpsCenter);
  expect(mockMap.setZoom.mock.calls.at(-1)![0]).toBeGreaterThan(15);
});

test('explicit recenter uses the existing GPS fix without starting another watch', async () => {
  await start();
  attempts[0].success(fix());
  document.dispatchEvent(new Event('recenter'));
  expect(geolocation.watchPosition).toHaveBeenCalledTimes(1);
  expect(mockMap.setCenter).toHaveBeenLastCalledWith(gpsCenter);
});

test('on a walk the location button shows the walk and leaves the stop chosen', async () => {
  await start();
  mockMap.setCenter.mockClear();
  mockDirections.showWalk.mockReturnValueOnce(true);
  document.dispatchEvent(new Event('recenter'));
  expect(mockDirections.showWalk).toHaveBeenCalledTimes(1);
  expect(mockMap.setCenter).not.toHaveBeenCalled();
  expect(geolocation.watchPosition).toHaveBeenCalledTimes(1);
});

test('a stop selected while an explicit GPS retry is pending keeps the latest viewport', async () => {
  await start();
  document.dispatchEvent(new Event('recenter'));
  document.dispatchEvent(new CustomEvent('searchSelectStop', { detail: { stop } }));
  mockMap.setCenter.mockClear();
  attempts.at(-1)!.success(fix());
  expect(state.getState().currentLocation).toEqual(gpsCenter);
  expect(mockMap.setCenter).not.toHaveBeenCalled();
});

test('selecting a stop from search before GPS arrives also preserves the selected viewport', async () => {
  history.replaceState(null, '', '/#/map');
  await start();
  document.dispatchEvent(new CustomEvent('searchSelectStop', { detail: { stop } }));
  attempts[0].success(fix());
  expect(mockMap.setCenter.mock.calls).toEqual([[stopCenter]]);
  expect(mockNavigation.cancel).toHaveBeenCalled();
});

test('selecting a saved place centers it again after route restoration finishes', async () => {
  await start();
  const place = { id: 'home', name: 'Home', label: 'Saved address', lat: 40.46, lng: -79.96 };
  let finishRestore!: () => void;
  mockNavigation.restore.mockImplementationOnce(() => new Promise<void>((resolve) => {
    finishRestore = resolve;
  }));
  shortcuts.onSelectPlace(place);
  expect(state.getState().plannedLocation).toEqual({ lat: place.lat, lng: place.lng });
  expect(mockMap.setCenter).toHaveBeenLastCalledWith({ lat: place.lat, lng: place.lng });
  // Route restoration may change the map viewport while it renders geometry.
  mockMap.setCenter({ lat: 40.44, lng: -79.94 });
  finishRestore();
  await flush();
  expect(mockMap.setCenter).toHaveBeenLastCalledWith({ lat: place.lat, lng: place.lng });
  expect(mockMap.setZoom.mock.calls.at(-1)![0]).toBeGreaterThan(15);
});

test('a newer stop selection wins over a still-pending saved-place restoration', async () => {
  await start();
  let finishRestore!: () => void;
  mockNavigation.restore.mockImplementationOnce(() => new Promise<void>((resolve) => {
    finishRestore = resolve;
  }));
  shortcuts.onSelectPlace({ id: 'home', name: 'Home', label: 'Saved address', lat: 40.46, lng: -79.96 });
  document.dispatchEvent(new CustomEvent('searchSelectStop', { detail: { stop } }));
  mockMap.setCenter.mockClear();
  finishRestore();
  await flush();
  expect(mockMap.setCenter).not.toHaveBeenCalled();
  expect(mockURL.setSelectedStop).toHaveBeenLastCalledWith(stop.stopId);
});

test('direct stop and bus selections invalidate in-flight navigation through controller callbacks', async () => {
  await start();
  mockNavigation.cancel.mockClear();
  mockPredictions.setSelectionCallback.mock.calls[0][0](stop);
  expect(mockURL.setSelectedStop).toHaveBeenLastCalledWith(stop.stopId);
  expect(mockNavigation.cancel).toHaveBeenCalledTimes(1);
  mockTracker.setSelectionCallback.mock.calls[0][0]();
  expect(mockURL.setSelectedStop).toHaveBeenLastCalledWith(null);
  expect(mockNavigation.cancel).toHaveBeenCalledTimes(2);
});

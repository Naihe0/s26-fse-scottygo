/** @jest-environment jsdom */
import { FilterController } from '../../client/scripts/controllers/filter-controller';
import { transitApiService } from '../../client/scripts/services/transit-api.service';
import type { IMapState } from '../../client/scripts/state/map-state';
import type { IRoute } from '../../common/transit.interface';
import { dismissPopup } from '../../client/scripts/utils/map-popup';
import '../../client/scripts/components/route-bell';

let mockState: IMapState;
jest.mock('../../client/scripts/state/map-state', () => ({
  MapStateManager: {
    getInstance: () => ({
      getState: () => ({ ...mockState }),
      setAvailableRoutes: jest.fn(),
      reapplyFilters: jest.fn()
    })
  }
}));
jest.mock('../../client/scripts/renderers/route-renderer', () => ({
  RouteRenderer: { getInstance: () => ({}) }
}));
jest.mock('../../client/scripts/trackers/vehicle-tracker', () => ({
  VehicleTracker: { getInstance: () => ({}) }
}));
jest.mock('../../client/scripts/state/url-sync', () => ({
  URLSyncManager: { getInstance: () => ({ updateURL: jest.fn() }) }
}));
jest.mock('../../client/scripts/controllers/directions-controller', () => ({
  DirectionsController: {
    getInstance: () => ({ isActive: false, sessionVersion: 0 })
  }
}));
jest.mock('../../client/scripts/controllers/prediction-controller', () => ({
  PredictionController: {
    getInstance: () => ({
      setRouteColorProvider: jest.fn(),
      setWalkTimeProvider: jest.fn()
    })
  }
}));
jest.mock('../../client/scripts/services/auth.service', () => ({
  AuthService: { getInstance: () => ({ isRouteSubscribed: () => false }) }
}));
jest.mock('../../client/scripts/services/transit-api.service', () => ({
  transitApiService: { getRouteSchedule: jest.fn() }
}));

const route = {
  id: '61C',
  name: 'McKeesport',
  system: 'PRT',
  color: '#1e7a4f'
} as IRoute;
const card = () => document.getElementById('map-popup');
const chip = () =>
  document.querySelector<HTMLButtonElement>(
    '.map-popup-tab[data-type="route"]'
  );
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

let controller: FilterController;
beforeEach(() => {
  document.body.innerHTML = `
    <div class="map-container">
      <div class="live-tracking-status" data-state="live">
        <span class="live-tracking-status__label">1 bus tracked</span>
      </div>
      <div class="map-dock"></div>
    </div>`;
  mockState = {
    selectedRouteId: route.id,
    selectedDate: null,
    selectedTime: null,
    selectedSystems: { prt: true, cmu: false },
    selectedDirections: { inbound: true, outbound: true },
    availableRoutes: [route],
    filteredRoutes: [route],
    activeVehicles: [],
    plannedLocation: null,
    plannedLocationLabel: null,
    currentLocation: null,
    gpsPermissionGranted: false
  } as unknown as IMapState;
  jest.mocked(transitApiService.getRouteSchedule).mockResolvedValue(null);
  controller = FilterController.getInstance();
});
afterEach(() => {
  dismissPopup();
  document.body.innerHTML = '';
  localStorage.clear();
});

test('the route card names the route, its buses and its two actions', async () => {
  await controller.showRouteInfoPopup(route.id);
  const header = card()!.querySelector('.map-popup__header')!;
  expect(header.querySelector('.map-popup__route-badge')!.textContent).toBe(
    '61C'
  );
  expect(header.querySelectorAll('button')).toHaveLength(1);
  expect(card()!.querySelector('[data-tracking-summary]')!.textContent).toBe(
    '1 bus tracked'
  );
  expect(
    [...card()!.querySelectorAll('.route-info__actions button')].map((button) =>
      button.getAttribute('aria-label')
    )
  ).toEqual(['Explore stops and buses', 'Subscribe to route']);
});

test('Close keeps the route as a chip, and the chip brings back a working card', async () => {
  await controller.showRouteInfoPopup(route.id);
  card()!.querySelector<HTMLButtonElement>('.map-popup__close')!.click();
  expect(card()).toBeNull();
  expect(chip()!.getAttribute('aria-label')).toBe('Show 61C McKeesport');
  chip()!.click();
  expect(card()).not.toBeNull();
  localStorage.setItem('token', 'signed-in-rider');
  const subscribe = jest.fn();
  document.addEventListener('bellSubscribe', subscribe, { once: true });
  const bell = card()!.querySelector<HTMLButtonElement>('#bell-btn')!;
  const symbol = bell.querySelector('svg[aria-hidden="true"]');
  expect(symbol).not.toBeNull();
  bell.click();
  expect(bell.getAttribute('aria-pressed')).toBe('true');
  expect(bell.getAttribute('aria-label')).toBe('Subscribe to route');
  expect(bell.querySelector('svg')).toBe(symbol);
  expect(subscribe).toHaveBeenCalledTimes(1);
  expect(
    (subscribe.mock.calls[0] as unknown as [CustomEvent])[0].detail
  ).toEqual({ routeId: '61C' });
});

test('a guest who taps Subscribe is offered sign-in that returns to this route', async () => {
  document.body.insertAdjacentHTML(
    'beforeend',
    '<div id="message-modal" inert><h2 id="modal-title"></h2><p id="modal-message"></p><button id="modal-ok">OK</button></div>'
  );
  window.history.replaceState(null, '', '/#/map?r=61C');
  const assign = jest.fn();
  const location = window.location;
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...location, hash: location.hash, assign }
  });
  try {
    await controller.showRouteInfoPopup(route.id);
    const subscribe = jest.fn();
    document.addEventListener('bellSubscribe', subscribe);
    const bell = card()!.querySelector<HTMLButtonElement>('#bell-btn')!;
    bell.click();
    document.removeEventListener('bellSubscribe', subscribe);
    expect(subscribe).not.toHaveBeenCalled();
    expect(bell.getAttribute('aria-pressed')).toBe('false');
    expect(document.getElementById('modal-title')!.textContent).toBe(
      'Sign in to save this route'
    );
    const buttons = [...document.querySelectorAll('#message-modal button')];
    expect(buttons.map((button) => button.textContent)).toEqual([
      'Sign in',
      'Not now'
    ]);
    (buttons[0] as HTMLButtonElement).click();
    expect(assign).toHaveBeenCalledWith('/auth#/map?r=61C');
    expect(document.getElementById('modal-ok')!.textContent).toBe('OK');
  } finally {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: location
    });
  }
});

test('a selected route without a card waits in the dock until it is cleared', async () => {
  controller.syncRouteChip();
  expect(card()).toBeNull();
  expect(chip()).not.toBeNull();
  chip()!.click();
  await settle();
  expect(card()).not.toBeNull();
  expect(chip()).toBeNull();
  mockState = { ...mockState, selectedRouteId: null };
  controller.syncRouteChip();
  expect(card()).toBeNull();
  expect(chip()).toBeNull();
});

test('switching routes: a card opened before the selection syncs stays open', async () => {
  const other = { ...route, id: '71B', name: 'Highland Park' } as IRoute;
  mockState = { ...mockState, availableRoutes: [route, other] };
  controller.syncRouteChip();
  expect(chip()!.getAttribute('aria-label')).toBe('Show 61C McKeesport');
  mockState = { ...mockState, selectedRouteId: other.id };
  await controller.showRouteInfoPopup(other.id);
  controller.syncRouteChip();
  expect(card()!.querySelector('.map-popup__title')!.textContent).toBe(
    'Highland Park'
  );
  expect(chip()).toBeNull();
});

test('notices and service hours use the names riders see on the buses', async () => {
  mockState = {
    ...mockState,
    availableRoutes: [
      {
        ...route,
        destinations: { INBOUND: 'Downtown', OUTBOUND: 'McKeesport' }
      }
    ]
  };
  jest.mocked(transitApiService.getRouteSchedule).mockResolvedValue({
    routeId: '61C',
    routeName: 'McKeesport',
    system: 'PRT',
    operatingDays: [1, 2, 3, 4, 5],
    directions: [
      {
        direction: 'INBOUND',
        firstTrip: '03:58',
        lastTrip: '01:49',
        headsign: 'Downtown'
      }
    ],
    alerts: [
      {
        id: 'os',
        headerText: '61C OS',
        descriptionText: 'IB:\n9:34p - 9:59p',
        routeIds: ['61C'],
        activePeriods: []
      },
      {
        id: 'markup',
        headerText: '<img src=x>',
        descriptionText: '',
        routeIds: ['61C'],
        activePeriods: []
      }
    ],
    detours: []
  });
  await controller.showRouteInfoPopup(route.id);
  const alerts = [...card()!.querySelectorAll('.route-info__alert')];
  expect(alerts.map((alert) => alert.textContent)).toEqual([
    '1 trip not running To Downtown 9:34 – 9:59 PM',
    '<img src=x>'
  ]);
  expect(card()!.querySelector('img')).toBeNull();
  expect(card()!.querySelector('.route-info__hours')!.textContent).toBe(
    'To Downtown3:58 AM – 1:49 AM'
  );
});

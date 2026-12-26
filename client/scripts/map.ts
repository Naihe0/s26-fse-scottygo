import { mapIcon } from './utils/map-icon';
import { routeBadgeColors } from './utils/route-badge';
// Map page entry point: wires the map provider, filters, live tracking,
// directions, location handling, and page-level panels and popups.

import axios from 'axios';
import type { IResponse } from '../../common/server.responses';
import { authService } from './services/auth.service';
import {
  authHeaders,
  getToken,
  getSessionUserId,
  getUsername,
  isSameSession,
  signOut
} from './services/session';
import type { IConfig, IMapMarker } from '../../common/map.interface';
import type { IStop, IPrediction } from '../../common/transit.interface';
import { MAX_SUBSCRIPTIONS_PER_USER } from '../../common/limits';
import { GoogleMapProvider } from './maps/google-map.provider';

// Import web components
import './components/app-header';
import './components/transit-search';
import './components/map-appearance-panel';
import type { MapAppearancePanel } from './components/map-appearance-panel';
import './components/map-controls';
import './components/zoom-controls';
import './components/route-bell';
import './components/explore-menu';
import './components/live-notifications';
import { WalkingAnnouncements } from './components/departure-announcements';
import './components/bus-report-form';
import type {
  BusReportFormElement,
  IBusReportSubmission
} from './components/bus-report-form';
import { showToast } from './utils/toast';
import { showModal } from './utils/modal';
import type { IRouteBellElement } from './components/route-bell';
import type { ExploreMenu } from './components/explore-menu';
import type { MapControls } from './components/map-controls';
import './components/map-key';
import './components/nearby-stops-panel';
import './components/next-bus-chip';
import './components/route-departures';
import './components/route-explorer';
import './components/rider-shortcuts';
import type { RiderShortcuts } from './components/rider-shortcuts';
import { recordRecentRoute } from './utils/rider-shortcuts';
import { parseStopLink } from './utils/stop-link';
import { SharedStopNavigation } from './utils/stop-link-navigation';
import type { RouteExplorer } from './components/route-explorer';
import type { NearbyStopsPanel } from './components/nearby-stops-panel';
import { dismissMapSelection } from './components/map-selection';
import { openRideAlerts } from './components/ride-alerts';
import { rideStatus } from './utils/ride-channel';
import { createLocationIcon } from './utils/location-icon';
import './components/location-search';
import type { ILocationSearchElement } from './components/location-search';
import './components/toggle-panel';
import './components/route-selector';
import './components/onboarding-tutorial';
import type { IOnboardingTutorialElement } from './components/onboarding-tutorial';
import type {
  ITogglePanelConfig,
  ITogglePanelElement
} from './components/toggle-panel';
import type {
  IRouteSelectorElement,
  IRouteSelection
} from './components/route-selector';

// Import state management and controllers
import { MapStateManager } from './state/map-state';
import { URLSyncManager } from './state/url-sync';
import { MapNavigationCoordinator } from './state/map-navigation';
import { synchronizeMapFilterControls } from './state/map-filter-controls';
import { mapSignInPath } from './utils/map-auth-return';
import {
  rememberTourSeen,
  shouldOfferTour,
  tourSeenOnDevice
} from './utils/tour-state';
import { FilterController } from './controllers/filter-controller';
import { PredictionController } from './controllers/prediction-controller';
import { StopWalkSource } from './utils/stop-walk';
import { fillWalkingDetails } from './components/walking-summary';
import { walkingConnection } from './utils/walking-departures';
import { DirectionsController, type IWalkingSummary } from './controllers/directions-controller';
import { RouteRenderer } from './renderers/route-renderer';
import { VehicleTracker } from './trackers/vehicle-tracker';
import {
  getDestinationLabel,
  getRouteTitle,
  NOT_RUNNING_LABEL,
  shortRouteLabel
} from './utils/route-display';
import { focusNearby } from './utils/map-focus';
import { trackCardSpace } from './utils/map-popup';
import { PlaceInView } from './utils/place-in-view';
import { CAMPUS_CENTER as CMU_CAMPUS_DEFAULT } from './utils/campus';
import { getStartingPoint, startingPlaceName } from './utils/starting-point';
import {
  GeolocationController,
  type LocationFailure
} from './services/geolocation-controller';
import {
  cancelPendingLocationHelp,
  showLocationFeedback,
  showLocationProgress,
  clearLocationFeedback
} from './components/location-feedback';

// Global instances
const mapStateManager = MapStateManager.getInstance();
const stopWalk = new StopWalkSource(() => {
  const state = mapStateManager.getState();
  if (mapStateManager.hasCustomPlannedLocation() && state.plannedLocation)
    return { source: 'planned', position: state.plannedLocation };
  // The map can center on campus even when location was never granted.
  return state.gpsPermissionGranted && state.currentLocation
    ? { source: 'gps', position: state.currentLocation }
    : null;
}, () => requestUserLocation(true));
const urlSyncManager = URLSyncManager.getInstance();
const filterController = FilterController.getInstance();
const directionsController = DirectionsController.getInstance();
const routeRenderer = RouteRenderer.getInstance();
const vehicleTracker = VehicleTracker.getInstance();
const mapNavigation = new MapNavigationCoordinator({
  getState: () => mapStateManager.getState(),
  updateFilters: (filters) => mapStateManager.updateFilters(filters),
  resetFilters: () => mapStateManager.resetFilters(),
  writeURL: (mode) => {
    if (mode === 'push') cancelSharedStop();
    urlSyncManager.updateURL(mapStateManager.getState(), mode);
  },
  synchronizeControls: () => synchronizeFilterControls(),
  invalidateRendering: () => filterController.invalidateView(),
  directionsActive: () => directionsController.isActive,
  directionsSession: () => directionsController.sessionVersion,
  render: (isCurrent) =>
    filterController.restoreView(getEffectiveLocation(), isCurrent),
  showRouteInfo: (route, isCurrent) =>
    filterController.showRouteInfoPopup(route, isCurrent),
  onError: () =>
    showToast('Some map data could not load. Try your selection again.')
});

// ─── Map provider ──────────────────────────────────────────────────────────────

const mapProvider = new GoogleMapProvider();
let sharedStopNavigation: SharedStopNavigation | null = null;
let sharedStopRevision = 0;
let stopInView: PlaceInView | null = null;
/** A choice waits this long for the drawing when a request hangs. */
const DRAWING_WAIT_MS = 2000;
let drawings = 0;
let viewDrawn = false;
/** Opens what the rider chose last while the view was loading or drawn. */
let earlyChoice: (() => Promise<void>) | null = null;
function cancelSharedStop(): void {
  sharedStopRevision++;
  earlyChoice = null;
  sharedStopNavigation?.cancel();
  stopInView?.forget();
  recenterOnNextFix = false;
  cancelPendingLocationHelp();
}

// Store user/initial location for recenter functionality
let userLocation: { lat: number; lng: number } | null = null;

/** Downtown Pittsburgh, shown when the rider is outside the service area. */
const DOWNTOWN_PITTSBURGH = { lat: 40.4406, lng: -80.0112 };

/** Bounding box of the supported service area. */
const SERVICE_AREA = {
  minLat: 40.1,
  maxLat: 40.7,
  minLng: -80.4,
  maxLng: -79.6
};

/**
 * Get the best available location for map operations.
 * Priority: planned location → GPS location → CMU campus default.
 */
function getEffectiveLocation(): { lat: number; lng: number } {
  const state = mapStateManager.getState();
  return state.plannedLocation ?? userLocation ?? CMU_CAMPUS_DEFAULT;
}

let userLocationMarker: IMapMarker | null = null;

// Planned location marker (distinct from GPS blue dot)
let plannedLocationMarker: IMapMarker | null = null;

// Fetch map config (API key, default center, zoom) from server
async function getMapConfig(): Promise<IConfig | null> {
  try {
    const res = await axios.get('/config', {
      headers: authHeaders(),
      validateStatus: () => true
    });
    const response: IResponse = res.data;
    if (res.status === 200 && response.name === 'ConfigFound') {
      return response.payload as IConfig;
    }
    console.error('Failed to fetch map config:', response);
    return null;
  } catch (error) {
    console.error('Error fetching map config:', error);
    return null;
  }
}

// Document-ready event handler
document.addEventListener('DOMContentLoaded', async function (e: Event) {
  e.preventDefault();
  // Alert setup and test notifications need neither Maps nor GPS permission.
  const link = new URL(window.location.href);
  const alertSetup = link.searchParams.get('alerts') === 'lock';
  if (alertSetup) {
    link.searchParams.delete('alerts');
    history.replaceState(history.state, '', link);
    openRideAlerts();
  }
  const syncAlerts = () => {
    if (!document.hidden && !document.querySelector('#ride-sheet'))
      void rideStatus().catch(() => {});
  };
  syncAlerts();
  document.addEventListener('visibilitychange', syncAlerts);
  // On a slow connection every wait counts: start what needs no answer from
  // another request at once.
  const loadingConfig = getMapConfig();
  filterController.preload();
  // Search, filters and Explore answer before the map does. They show the
  // address now, so that loading never replaces what a rider types or chooses.
  await initializeTogglePanels();
  connectAddress();
  connectExplore();
  registerTransitSearchEvents();
  registerFilterPanelToggleEvents();
  registerFilterApplicationEvents();
  registerRouteSelectionEvents();
  const savedName = getToken() ? getUsername() : null;
  // The map is public. An ended session continues as a guest; account
  // actions offer sign-in when a rider reaches them.
  const [session, account] = await Promise.all([
    authService.checkSession(),
    savedName ? authService.getCurrentUserAccount(savedName) : null
  ]);
  const signedIn = session === 'signedIn';
  if (session === 'ended')
    showToast('Your session ended. Sign in again to use saved routes and reports.');

  const userAccount = signedIn ? account : null;
  const pageAccountId = getSessionUserId(getToken());
  window.addEventListener('storage', (event) => {
    if ((event.key === 'token' || event.key === null) &&
        getSessionUserId(getToken()) !== pageAccountId) {
      cancelSharedStop();
      removePlannedLocationMarker();
      window.location.reload();
    }
  });
  const isAdminUser = userAccount?.privilegeLevel === 'Administrator';

  // Initialize map via provider abstraction
  const config = await loadingConfig;
  const container = document.getElementById('map') as HTMLElement;
  if (config) {

    try {
      await mapProvider.initialize(container, config);
    } catch (error) {
      console.error('Failed to initialize Google Maps:', error);
      container.classList.add('map-unavailable');
      showModal(
        'Map Unavailable',
        'Unable to load Google Maps. Please check your internet connection and try again.'
      );
      return;
    }

    const appearance = document.createElement('map-appearance-panel') as MapAppearancePanel;
    document.querySelector('.map-container')?.append(appearance);
    appearance.configure(value => mapProvider.setAppearance(value));

    // Initialize all components
    routeRenderer.initialize(mapProvider);

    // The provider resolves overlapping buses, stops and routes in one chooser.
    routeRenderer.setRouteClickCallback((routeIds) => {
      if (directionsController.isActive || !routeIds[0]) return;
      selectRoute(routeIds[0], true);
    });

    sharedStopNavigation = new SharedStopNavigation({
      openStop,
      onError: (message, retry) => showModal('Stop unavailable', message, {
        label: 'Try again', action: () => void retry()
      })
    });
    document.addEventListener('click', (event) => {
      if (directionsController.isActive) return;
      if (event.target instanceof Element && event.target.closest('[data-explore-route]'))
        document.querySelector<RouteExplorer>('route-explorer')?.open();
    });
    document.addEventListener('selectStop', (event) =>
      void openStop((event as CustomEvent<IStop>).detail)
    );
    document.addEventListener('selectBus', (event) => {
      if (directionsController.isActive) return;
      cancelSharedStop();
      urlSyncManager.setSelectedStop(null);
      const { vid } = (event as CustomEvent<{vid: string}>).detail;
      if (!vehicleTracker.selectVehicle(vid))
        showToast('This bus is no longer visible. Refresh the route to try again.');
    });
    document.addEventListener('routeOverview', (event) => {
      if (directionsController.isActive) return;
      cancelSharedStop();
      urlSyncManager.setSelectedStop(null);
      vehicleTracker.cancelFollow();
      const { routeId } = (event as CustomEvent<{routeId: string}>).detail;
      if (!routeRenderer.fitToVisibleRoute(routeId))
        showToast('Route geometry is still loading. Try again shortly.');
    });

    vehicleTracker.initialize(mapProvider);
    stopInView = new PlaceInView(mapProvider);
    vehicleTracker.setSelectionCallback(() => {
      cancelSharedStop();
      urlSyncManager.setSelectedStop(null);
      mapNavigation.cancel();
    });
    const predictions = PredictionController.getInstance();
    predictions.setWalkTimeProvider((lat, lng) => stopWalk.estimate(lat, lng));
    predictions.setSelectionCallback((stop) => {
      cancelSharedStop();
      stopInView?.keep({ lat: stop.lat, lng: stop.lon });
      urlSyncManager.setSelectedStop(stop.stopId);
      mapNavigation.cancel();
      vehicleTracker.cancelFollow();
    });
    vehicleTracker.setAdminProximityBypass(isAdminUser);
    directionsController.initialize(mapProvider);

    // Set up directions controller callbacks
    directionsController.setToastCallback(showToast);
    directionsController.setInfoPanelCallback(updateDirectionsPanel);
    directionsController.setLoadingCallback((loading) => {
      if (loading) {
          updateDirectionsPanel('loading');
      } else if (
        document.getElementById('directions-panel')?.dataset.loading === 'true'
      ) {
        removeDirectionsPanel();
      }
    });
    directionsController.setExitCallback(async (viewArrivals) => {
      enableFilterControls();
      removeDirectionsPanel();
      const session = directionsController.sessionVersion;
      const revision = sharedStopRevision;
      const token = getToken();
      await mapNavigation.restore();
      if (!directionsController.isActive) filterController.syncRouteChip();
      if (viewArrivals && session === directionsController.sessionVersion &&
          revision === sharedStopRevision && isSameSession(token))
        void sharedStopNavigation?.open(viewArrivals.stopId);
    });

    let cachedStopView: string | null = null;
    window.addEventListener('pagehide', (event) => {
      cachedStopView = event.persisted &&
        (predictions.hasActiveWatch || (parseStopLink() && predictions.hasActiveSelection))
        ? window.location.hash
        : null;
      cancelSharedStop();
      mapNavigation.stop();
    });
    window.addEventListener('pageshow', (event) => {
      if (!event.persisted) return;
      // A cached stop already owns a board that refreshes on visibilitychange.
      // Rendering the default view here would discard it and its selected buses.
      const keepSelection = cachedStopView === window.location.hash &&
        getSessionUserId(getToken()) === pageAccountId &&
        !!document.querySelector('#map-popup .stop-arrival-board, .map-popup-tab[data-watch]');
      cachedStopView = null;
      mapNavigation.resume({ keepSelection });
    });

    // Set up route selector update callback before initializing filter controller
    filterController.setRouteSelectorCallback((routes) => {
      const routeSelector = document.querySelector(
        'route-selector-panel'
      ) as IRouteSelectorElement;
      if (routeSelector && 'setRoutes' in routeSelector) {
        routeSelector.setRoutes(routes);
      }
    });

    await Promise.all([
      filterController.initialize(false),
      // Bells show which routes the rider saved.
      authService.syncSubscriptionsFromServer()
    ]);

    // Setup event listeners for controls that need the map
    setupMapEventListeners();

    // A selected route always has its card open or its chip in the dock.
    mapStateManager.subscribe((state) => {
      routeRenderer.setFocusedRoute(state.selectedRouteId);
      if (!directionsController.isActive) filterController.syncRouteChip();
    });
    filterController.syncRouteChip();

    // A stop in the address opens like an early choice, unless there is one.
    const sharedStopId = parseStopLink();
    if (sharedStopId && !earlyChoice) void openStopById(sharedStopId);
    await drawView(mapNavigation.start());

    // Request user location for centering map
    const alertSheet = document.querySelector('#ride-sheet');
    if (alertSheet) alertSheet.addEventListener('close', () => requestUserLocation(), { once: true });
    else requestUserLocation();

    // Restore persisted planned location marker (if user set one previously)
    restorePlannedLocationMarker();

    // First visit on this device, or an account that has not answered yet.
    const tutorial = document.querySelector(
      'onboarding-tutorial'
    ) as IOnboardingTutorialElement | null;
    const markAccountToured = () =>
      getToken()
        ? axios.patch(
            '/account/onboarding',
            {},
            { headers: authHeaders(), validateStatus: () => true }
          )
        : undefined;
    // An answer in this browser or on the account covers the other, so neither
    // signing in nor signing out offers the tour to the same rider again.
    if (userAccount?.onboardingComplete) rememberTourSeen();
    else if (userAccount && tourSeenOnDevice()) void markAccountToured();
    if (tutorial && !alertSetup && shouldOfferTour(userAccount, signedIn)) {
      tutorial.addEventListener('tutorial-complete', () => {
        rememberTourSeen();
        void markAccountToured();
      });
      tutorial.offer();
    }
  } else {
    console.error('Map could not be initialized: config unavailable');
    container.classList.add('map-unavailable');
    showModal(
      'Map Configuration Error',
      'Map configuration is unavailable. Please check your internet connection and try again.'
    );
  }
});

// Initialize toggle panels with their configurations
async function initializeTogglePanels(): Promise<void> {
  // Wait for the custom element to be defined
  await customElements.whenDefined('toggle-panel');

  const directionPanel = document.getElementById('direction-panel');
  if (directionPanel && 'configure' in directionPanel) {
    const directionConfig: ITogglePanelConfig = {
      title: 'Direction',
      emptyMessage: 'Both directions hidden · Loop shuttles stay visible',
      options: [
        { id: 'inbound', label: 'Show Inbound', defaultChecked: true },
        { id: 'outbound', label: 'Show Outbound', defaultChecked: true }
      ],
      eventName: 'directionFilterApplied'
    };
    (directionPanel as ITogglePanelElement).configure(directionConfig);
  }

  // PRT is on and CMU off by default.
  const systemPanel = document.getElementById('system-panel');
  if (systemPanel && 'configure' in systemPanel) {
    const systemConfig: ITogglePanelConfig = {
      title: 'Transit systems',
      emptyMessage: 'Routes and buses will be hidden',
      options: [
        {
          id: 'prt',
          label: 'Pittsburgh Regional Transit Routes',
          defaultChecked: true
        },
        { id: 'cmu', label: 'CMU Shuttle Routes', defaultChecked: false }
      ],
      eventName: 'systemFilterApplied'
    };
    (systemPanel as ITogglePanelElement).configure(systemConfig);
  }
}

// Helper function to get panel references
function getPanels(): {
  direction: HTMLElement | null;
  system: HTMLElement | null;
  route: HTMLElement | null;
} {
  return {
    direction: document.getElementById('direction-panel'),
    system: document.getElementById('system-panel'),
    route: document.querySelector('route-selector-panel')
  };
}

// Helper function to close all panels
function closeAllPanels(): void {
  const panels = getPanels();
  hidePanelIfOpen(panels.direction);
  hidePanelIfOpen(panels.system);
  hidePanelIfOpen(panels.route);
}

function synchronizeFilterControls(): void {
  dismissMapSelection();
  synchronizeMapFilterControls(mapStateManager.getState());
}

/** Keep the filters and the open stop in step with the address and Back. */
function connectAddress(): void {
  urlSyncManager.initialize();
  urlSyncManager.onRestore(() => {
    const stopId = parseStopLink();
    cancelSharedStop();
    const revision = sharedStopRevision;
    void mapNavigation.restore().then(() => {
      if (revision === sharedStopRevision && stopId) void openStopById(stopId);
    });
  });
  synchronizeFilterControls();
}

/** Connect the lists that Explore opens. */
function connectExplore(): void {
  document.querySelector<NearbyStopsPanel>('nearby-stops-panel')?.configure({
    // Until the map is there, its area is where it will open.
    getCenter: () =>
      mapProvider.getNativeMap()
        ? mapProvider.getCenter()
        : getEffectiveLocation(),
    getOrigin: getStartingPoint,
    onSelectStop: openStop
  });
  document.querySelector<RouteExplorer>('route-explorer')?.configure({
    getOrigin: () => getStartingPoint().position,
    getOriginLabel: () => startingPlaceName(getStartingPoint()),
    onSelectStop: openStop,
    onSelectRoute: (id) => selectRoute(id, true)
  });
  document.querySelector<RiderShortcuts>('rider-shortcuts')?.configure({
    getOrigin: () => {
      const { position, label, source } = getStartingPoint();
      // This label can become a saved place's name.
      return { ...position, label: source === 'campus' ? 'CMU Campus' : label };
    },
    getFilters: () => {
      const state = mapStateManager.getState();
      return {
        selectedRouteId: state.selectedRouteId,
        selectedSystems: { ...state.selectedSystems },
        selectedDirections: { ...state.selectedDirections }
      };
    },
    onSelectStop: (stop) => void openStopById(stop.stopId),
    onSelectRoute: (routeId) => selectRoute(routeId, true),
    onSelectPlace: (place) => {
      if (directionsController.isActive) return;
      mapStateManager.setPlannedLocation({ lat: place.lat, lng: place.lng }, place.name);
      document.dispatchEvent(new CustomEvent('locationSelected', {
        detail: { lat: place.lat, lng: place.lng, label: place.name }
      }));
    },
    onFindNearby: (origin) => {
      if (directionsController.isActive) return;
      if (origin) {
        const label = origin.label || 'Saved place';
        mapStateManager.setPlannedLocation(origin, label);
        document.dispatchEvent(new CustomEvent('locationSelected', {
          detail: { ...origin, label }
        }));
      }
      document.querySelector<NearbyStopsPanel>('nearby-stops-panel')?.open();
    },
    onUseStopAsOrigin: (stop) => {
      if (directionsController.isActive) return;
      const origin = { lat: stop.lat, lng: stop.lon };
      mapStateManager.setPlannedLocation(origin, stop.stopName);
      document.dispatchEvent(new CustomEvent('locationSelected', {
        detail: { ...origin, label: stop.stopName }
      }));
    },
    onChoosePlace: (onChosen) => {
      const picker = document.querySelector<ILocationSearchElement>('location-search');
      // Let the launch click finish before the picker's outside-click handler runs.
      const timer = window.setTimeout(() => {
        if (picker) picker.pick(onChosen);
        else onChosen(null);
      }, 0);
      return () => { window.clearTimeout(timer); picker?.close(); };
    },
    onApplyFilters: (filters) => {
      if (directionsController.isActive) return;
      vehicleTracker.cancelFollow();
      if (filters.selectedRouteId)
        recordRecentRoute(filters.selectedRouteId, getRouteToastLabel(filters.selectedRouteId));
      void mapNavigation.commit(filters, Boolean(filters.selectedRouteId));
    }
  });
}

/**
 * The first drawing, and the one for the first GPS fix, clear the map and close
 * every card. What a rider chooses meanwhile opens after them.
 */
async function drawView(drawing: Promise<void>): Promise<void> {
  const current = ++drawings;
  viewDrawn = false;
  await Promise.race([
    drawing,
    new Promise((resolve) => setTimeout(resolve, DRAWING_WAIT_MS))
  ]);
  if (current !== drawings) return;
  viewDrawn = true;
  const open = earlyChoice;
  earlyChoice = null;
  await open?.();
}

/** Whether `open` has to wait for the drawing; a later choice replaces it. */
function waitForDrawing(open: () => Promise<void>): boolean {
  if (viewDrawn) return false;
  cancelSharedStop();
  earlyChoice = open;
  return true;
}

function selectRoute(routeId: string | null, showInfo = false): void {
  if (directionsController.isActive) return;
  const systems = { ...mapStateManager.getState().selectedSystems };
  if (routeId) systems[routeId.startsWith('CMU-') ? 'cmu' : 'prt'] = true;
  if (routeId) recordRecentRoute(routeId, getRouteToastLabel(routeId));
  // A route chosen early is drawn first; only its card has to wait.
  void mapNavigation.commit(
    { selectedRouteId: routeId, selectedSystems: systems },
    showInfo && viewDrawn
  );
  if (routeId && showInfo)
    waitForDrawing(async () => {
      // Its name was not known yet when it was chosen.
      recordRecentRoute(routeId, getRouteToastLabel(routeId));
      void filterController.showRouteInfoPopup(routeId);
    });
}

/** Saved, recent and linked stops are looked up in the current transit data. */
async function openStopById(stopId: string): Promise<void> {
  if (directionsController.isActive) return;
  if (waitForDrawing(() => openStopById(stopId))) return;
  await sharedStopNavigation?.open(stopId);
}

async function openStop(stop: IStop): Promise<void> {
  if (directionsController.isActive) return;
  if (waitForDrawing(() => openStop(stop))) return;
  cancelSharedStop();
  vehicleTracker.cancelFollow();
  mapNavigation.cancel();
  urlSyncManager.setSelectedStop(stop.stopId);
  mapProvider.setCenter({ lat: stop.lat, lng: stop.lon });
  mapProvider.setZoom(Math.max(16, mapProvider.getZoom()));
  await filterController.showStopDetailsFromSearch(stop);
}

function refreshNearbyLocationView(): void {
  if (
    !mapStateManager.getState().selectedRouteId &&
    filterController.canRefreshLocation()
  ) {
    // A chooser lists what is about to be drawn again.
    dismissMapSelection();
    void drawView(mapNavigation.refresh());
  }
}

type PanelCollection = ReturnType<typeof getPanels>;
type PanelName = keyof PanelCollection;
type ToggleablePanel = {
  isOpen: () => boolean;
  hide: () => void;
  toggle: () => void;
};

const panelOrder: PanelName[] = ['direction', 'system', 'route'];

const isToggleablePanel = (panel: unknown): panel is ToggleablePanel =>
  !!panel &&
  typeof panel === 'object' &&
  'isOpen' in panel &&
  'hide' in panel &&
  'toggle' in panel &&
  typeof (panel as ToggleablePanel).isOpen === 'function' &&
  typeof (panel as ToggleablePanel).hide === 'function' &&
  typeof (panel as ToggleablePanel).toggle === 'function';

const hidePanelIfOpen = (panel: unknown): void => {
  if (isToggleablePanel(panel) && panel.isOpen()) {
    panel.hide();
  }
};

const togglePanelIfSupported = (panel: unknown): void => {
  if (isToggleablePanel(panel)) {
    panel.toggle();
  }
};

const closePanelsExcept = (
  panels: PanelCollection,
  keepPanel: PanelName
): void => {
  panelOrder.forEach((panelName) => {
    if (panelName !== keepPanel) {
      hidePanelIfOpen(panels[panelName]);
    }
  });
};

const handlePanelToggle = (panelName: PanelName): void => {
  // Block filter interactions while in directions mode
  if (directionsController.isActive) return;
  const panels = getPanels();
  closePanelsExcept(panels, panelName);
  togglePanelIfSupported(panels[panelName]);
};

const registerTransitSearchEvents = (): void => {
  const locationSearch =
    document.querySelector<ILocationSearchElement>('location-search');

  document.addEventListener('search', (e: Event) => {
    // WebKit/Chromium also emit a native "search" for type=search inputs in
    // other sheets. Only the transit search component owns route clearing.
    if (!(e instanceof CustomEvent) || typeof e.detail?.query !== 'string' ||
        !(e.target instanceof HTMLElement) || !e.target.closest('transit-search')) return;
    // Typing replaces the starting point picker, which opens in the same place.
    if (e.detail.query.trim()) locationSearch?.close();
    else selectRoute(null);
  });

  // The first suggestion of an empty search changes the starting point
  document.addEventListener('chooseStartingPoint', () => {
    locationSearch?.open();
  });

  document.addEventListener('searchSelectRoute', (e: Event) => {
    const { routeId } = (e as CustomEvent).detail;
    selectRoute(routeId, true);
  });

  document.addEventListener('searchSelectStop', (e: Event) => {
    const { stopId, stop } = (
      e as CustomEvent<{ stopId: string; stop?: IStop }>
    ).detail;
    void (stop ? openStop(stop) : openStopById(stopId));
  });
};

const registerFilterPanelToggleEvents = (): void => {
  document.addEventListener('filterRoute', () => handlePanelToggle('route'));
  document.addEventListener('filterSystem', () => handlePanelToggle('system'));
  document.addEventListener('filterDirection', () =>
    handlePanelToggle('direction')
  );

  document.addEventListener('clearFilters', () => {
    if (!directionsController.isActive) void mapNavigation.clear();
  });
};

const registerZoomAndMapEvents = (): void => {
  document.addEventListener('zoomIn', () => {
    mapProvider.setZoom(mapProvider.getZoom() + 1);
  });

  document.addEventListener('zoomOut', () => {
    mapProvider.setZoom(mapProvider.getZoom() - 1);
  });

  document.addEventListener('recenter', () => {
    if (directionsController.showWalk()) return;
    cancelSharedStop();
    urlSyncManager.setSelectedStop(null);
    vehicleTracker.cancelFollow();
    const state = mapStateManager.getState();
    if (
      !mapStateManager.hasCustomPlannedLocation() &&
      (!state.gpsPermissionGranted || !state.currentLocation)
    ) {
      retryUserLocation();
      return;
    }
    focusNearby(mapProvider, getEffectiveLocation());
  });
};

const registerFilterApplicationEvents = (): void => {
  document.addEventListener('systemFilterApplied', (e: Event) => {
    if (directionsController.isActive) return;
    const { prt, cmu } = (e as CustomEvent).detail;
    void mapNavigation.commit({ selectedSystems: { prt, cmu } });
  });

  document.addEventListener('directionFilterApplied', (e: Event) => {
    if (directionsController.isActive) return;
    const { inbound, outbound } = (e as CustomEvent).detail;
    void mapNavigation.commit({ selectedDirections: { inbound, outbound } });
  });
};

function updateBellState(routeId: string, subscribed: boolean): void {
  const bell = document.querySelector('route-bell') as IRouteBellElement | null;
  // The card may have moved to another route while the request was running.
  if (bell?.routeId === routeId) bell.showBell(routeId, subscribed);
}

function getRouteToastLabel(routeId: string): string {
  return getRouteTitle(routeId, mapStateManager.getState().availableRoutes);
}

export const registerSubscriptionEvents = (): void => {
  document.addEventListener('bellSubscribe', async (e: Event) => {
    const { routeId } = (e as CustomEvent<{ routeId: string }>).detail;
    const token = getToken();
    try {
      const res = await axios.post(
        '/notifications/subscriptions',
        { routeId },
        { headers: authHeaders(), validateStatus: () => true }
      );
      if (!isSameSession(token)) return;
      if (res.status === 401) {
        signOut(mapSignInPath());
        return;
      }
      if (res.status === 201 && res.data.name === 'RouteSubscribed') {
        authService.addSubscription(routeId);
        document.dispatchEvent(
          new CustomEvent('notifRouteJoin', { detail: { routeId } })
        );
        showToast(`Subscribed to ${getRouteToastLabel(routeId)}.`);
      } else if (
        res.status === 409 &&
        res.data.name === 'SubscriptionLimitReached'
      ) {
        showToast(
          `Subscription limit reached (${MAX_SUBSCRIPTIONS_PER_USER}). Please remove a subscription first.`
        );
        updateBellState(routeId, false);
      } else if (
        res.status === 409 &&
        res.data.name === 'DuplicateSubscription'
      ) {
        authService.addSubscription(routeId);
        document.dispatchEvent(
          new CustomEvent('notifRouteJoin', { detail: { routeId } })
        );
      } else {
        showToast('Failed to subscribe. Please try again.');
        updateBellState(routeId, false);
      }
    } catch {
      if (!isSameSession(token)) return;
      showToast('Failed to subscribe. Please try again.');
      updateBellState(routeId, false);
    }
  });

  document.addEventListener('bellUnsubscribe', async (e: Event) => {
    const { routeId } = (e as CustomEvent<{ routeId: string }>).detail;
    const token = getToken();
    try {
      const res = await axios.delete(
        `/notifications/subscriptions/${encodeURIComponent(routeId)}`,
        { headers: authHeaders(), validateStatus: () => true }
      );
      if (!isSameSession(token)) return;
      if (res.status === 401) {
        signOut(mapSignInPath());
        return;
      }
      if (res.status === 200 || res.status === 404) {
        authService.removeSubscription(routeId);
        document.dispatchEvent(
          new CustomEvent('notifRouteLeave', { detail: { routeId } })
        );
        showToast(`Unsubscribed from ${getRouteToastLabel(routeId)}.`);
      } else {
        showToast('Failed to unsubscribe. Please try again.');
        updateBellState(routeId, true);
      }
    } catch {
      if (!isSameSession(token)) return;
      showToast('Failed to unsubscribe. Please try again.');
      updateBellState(routeId, true);
    }
  });
};

const registerBusReportEvents = (): void => {
  document.addEventListener('busReport', (e: Event) => {
    // Gate bus report on GPS permission
    const state = mapStateManager.getState();
    if (!state.gpsPermissionGranted) {
      showModal(
        'GPS Required',
        'Bus report submission needs your current location. Tap the location button on the map to try again. If permission is blocked, allow location in your browser and device settings first.'
      );
      return;
    }

    const { vid, routeId, routeLabel, lat, lon } = (
      e as CustomEvent<{
        vid: string;
        routeId: string;
        routeLabel?: string;
        lat: number;
        lon: number;
      }>
    ).detail;
    const form = document.querySelector(
      'bus-report-form'
    ) as BusReportFormElement | null;
    if (form && typeof form.open === 'function') {
      form.open(vid, routeId, lat, lon, routeLabel);
    }
  });

  document.addEventListener('busReportSubmitted', async (e: Event) => {
    const submission = (e as CustomEvent<IBusReportSubmission>).detail;
    const unconfirmed = () =>
      submission.onError(
        'We couldn’t confirm delivery. Retry here to avoid a duplicate report.',
        true
      );
    try {
      const res = await axios.post(
        '/notifications/reports',
        submission.report,
        {
          headers: authHeaders(),
          validateStatus: () => true,
          timeout: 15000
        }
      );
      if (res.status === 201) {
        submission.onSuccess();
        showToast(res.data.message ?? 'Report submitted. Thank you!');
      } else if (res.status >= 500 || res.status === 408) {
        unconfirmed();
      } else if (res.status === 401) {
        submission.onError('Your session ended. Sign in again to send this report.');
      } else {
        const serverMsg: string | undefined = res.data?.message;
        submission.onError(
          serverMsg ?? 'Failed to submit report. Please try again.'
        );
      }
    } catch {
      unconfirmed();
    }
  });
};

const registerRouteSelectionEvents = (): void => {
  document.addEventListener('routeSelected', (e: Event) => {
    const customEvent = e as CustomEvent<IRouteSelection>;
    const route = customEvent.detail.route;
    selectRoute(route, true);
  });
};

// Setup event listeners for web components
function setupMapEventListeners(): void {
  registerZoomAndMapEvents();
  registerSubscriptionEvents();
  registerBusReportEvents();
  registerLocationSearchEvents();
}

// ─── Location Search Events ──────────────────────────────────────────
const registerLocationSearchEvents = (): void => {
  const locationSearch = document.querySelector(
    'location-search'
  ) as ILocationSearchElement | null;

  // Pass the native Google map to the location-search component for Places API
  if (locationSearch && 'setMap' in locationSearch) {
    locationSearch.setMap(mapProvider.getNativeMap());
  }

  // User selected a custom planned location
  document.addEventListener('locationSelected', (e: Event) => {
    cancelSharedStop();
    urlSyncManager.setSelectedStop(null);
    vehicleTracker.cancelFollow();
    const { lat, lng, label } = (
      e as CustomEvent<{ lat: number; lng: number; label: string }>
    ).detail;
    const plannedLoc = { lat, lng };
    // Hide GPS blue dot, show planned marker
    hideUserLocationMarker();
    addPlannedLocationMarker(lat, lng, label);
    filterController.setUserLocation(plannedLoc);
    const revision = sharedStopRevision;
    void mapNavigation.restore().then(() => {
      if (revision === sharedStopRevision && !directionsController.isActive)
        focusNearby(mapProvider, plannedLoc);
    });
    directionsController.updatePlannedLocation(plannedLoc);
    mapProvider.setCenter(plannedLoc);
    showToast(`Location set: ${label}`);
  });

  // User reset to current GPS location
  document.addEventListener('locationReset', () => void useCurrentLocation());
};

// One owned watch can recover after settings changes, timeouts, and page restore.
let locationController: GeolocationController | null = null;
let initialLocationSet = false;
let recenterOnNextFix = false;
let locationRetryNeeded = false;

export function requestUserLocation(retry = false): void {
  if (!locationController) {
    locationController = new GeolocationController({
      onPosition: handleUserPosition,
      onError: handleLocationFailure
    });
    window.addEventListener('pagehide', () => {
      stopWalk.suspend();
      locationController?.stop();
    });
    window.addEventListener('pageshow', (event) => {
      if (event.persisted) requestUserLocation(true);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stopWalk.suspend();
      if (document.visibilityState === 'visible' && locationRetryNeeded) {
        requestUserLocation(true);
      }
    });
  }
  if (retry) locationController.retry();
  else locationController.start();
}

function retryUserLocation(recenter = true): void {
  // Only the recenter and reset controls explicitly leave the current stop.
  // Retrying from location help should restore GPS without moving the map.
  showLocationProgress();
  recenterOnNextFix = recenter;
  requestUserLocation(true);
}

function handleUserPosition(position: GeolocationPosition): void {
  const location = {
    lat: position.coords.latitude,
    lng: position.coords.longitude
  };
  locationRetryNeeded = false;
  clearLocationFeedback();
  stopWalk.recordFix(position.timestamp);
  mapStateManager.setCurrentLocation(location);
  userLocation = location;
  const customLocation = mapStateManager.hasCustomPlannedLocation();

  if (!initialLocationSet || recenterOnNextFix) {
    const mayRecenter = recenterOnNextFix || filterController.canRefreshLocation();
    initialLocationSet = true;
    recenterOnNextFix = false;
    if (!customLocation) {
      removePlannedLocationMarker();
      directionsController.updatePlannedLocation(null);
      if (isInPittsburghArea(location.lat, location.lng)) {
        if (mayRecenter) focusNearby(mapProvider, location);
        addUserLocationMarker(location.lat, location.lng);
        filterController.setUserLocation(location);
        refreshNearbyLocationView();
      } else {
        showModal(
          'Location Out of Bounds',
          'This transit app only supports the Pittsburgh bus system.'
        );
        if (mayRecenter) {
          mapProvider.setCenter(DOWNTOWN_PITTSBURGH);
          mapProvider.setZoom(14);
        }
      }
    }
  } else if (!customLocation) {
    addUserLocationMarker(location.lat, location.lng);
    filterController.setUserLocation(location);
  }
  directionsController.updateUserLocation(location);
  vehicleTracker.updateUserLocation(location);
}

function handleLocationFailure(kind: LocationFailure): void {
  locationRetryNeeded = kind !== 'unsupported';
  const hadLocation = Boolean(mapStateManager.getState().currentLocation);
  const permissionLost = kind === 'denied' || kind === 'unsupported';
  if (!hadLocation || permissionLost) {
    mapStateManager.setGpsUnavailable();
    userLocation = null;
    initialLocationSet = false;
    hideUserLocationMarker();
    directionsController.updateUserLocation(null);
    vehicleTracker.updateUserLocation(null);
    const origin = getEffectiveLocation();
    filterController.setUserLocation(origin);
    directionsController.updatePlannedLocation(origin);
    if (permissionLost && directionsController.isActive) {
      directionsController.exitDirections();
    }
    if (
      !hadLocation &&
      !mapStateManager.hasCustomPlannedLocation() &&
      !directionsController.isActive &&
      filterController.canRefreshLocation()
    ) {
      centerOnCmuCampus();
    }
  }
  showLocationFeedback(
    kind,
    () => retryUserLocation(false),
    hadLocation && !permissionLost
  );
}

async function useCurrentLocation(): Promise<void> {
  cancelSharedStop();
  urlSyncManager.setSelectedStop(null);
  vehicleTracker.cancelFollow();
  removePlannedLocationMarker();
  directionsController.updatePlannedLocation(null);
  const state = mapStateManager.getState();
  if (!state.gpsPermissionGranted || !state.currentLocation) {
    retryUserLocation();
    return;
  }
  addUserLocationMarker(state.currentLocation.lat, state.currentLocation.lng);
  filterController.setUserLocation(state.currentLocation);
  await mapNavigation.restore();
  const latest = mapStateManager.getState();
  if (
    mapStateManager.hasCustomPlannedLocation() ||
    !latest.gpsPermissionGranted ||
    !latest.currentLocation
  )
    return;
  focusNearby(mapProvider, latest.currentLocation);
  showToast('Using current location');
}

function centerOnCmuCampus(): void {
  mapProvider.setCenter(CMU_CAMPUS_DEFAULT);
  mapProvider.setZoom(15);
  addPlannedLocationMarker(
    CMU_CAMPUS_DEFAULT.lat,
    CMU_CAMPUS_DEFAULT.lng,
    'CMU Campus'
  );
  filterController.setUserLocation(CMU_CAMPUS_DEFAULT);
  refreshNearbyLocationView();
  directionsController.updatePlannedLocation(CMU_CAMPUS_DEFAULT);
}

// Keep one geographically anchored marker above transit overlays.
function addUserLocationMarker(lat: number, lng: number): void {
  if (userLocationMarker) {
    userLocationMarker.setPosition({ lat, lng });
    userLocationMarker.setVisible(true);
    return;
  }
  const icon = createLocationIcon('gps');
  userLocationMarker = mapProvider.addMarker({
    position: { lat, lng },
    title: 'Your Location',
    icon: icon.url,
    iconSize: icon.size,
    iconAnchor: icon.anchor,
    zIndex: 2000,
    clickable: false
  });
}

// ── Planned Location Marker ──────────────────────────────────────────
function addPlannedLocationMarker(
  lat: number,
  lng: number,
  label: string
): void {
  removePlannedLocationMarker();

  const icon = createLocationIcon('planned');
  plannedLocationMarker = mapProvider.addMarker({
    position: { lat, lng },
    title: label,
    icon: icon.url,
    iconSize: icon.size,
    iconAnchor: icon.anchor,
    zIndex: 1900
  });

  // Click on planned marker → show remove popup
  plannedLocationMarker.onClick(() => {
    showPlannedLocationPopup(label);
  });
}

function removePlannedLocationMarker(): void {
  if (plannedLocationMarker) {
    plannedLocationMarker.remove();
    plannedLocationMarker = null;
  }
  dismissPlannedLocationPopup();
}

function hideUserLocationMarker(): void {
  if (userLocationMarker) {
    userLocationMarker.setVisible(false);
  }
}

/**
 * Restore persisted planned location marker on page load.
 * If the user previously set a custom planned location, re-show the red pin,
 * hide the GPS blue dot, and center the map on the planned location.
 */
function restorePlannedLocationMarker(): void {
  if (!mapStateManager.hasCustomPlannedLocation()) return;
  const state = mapStateManager.getState();
  if (!state.plannedLocation || !state.plannedLocationLabel) return;

  const { lat, lng } = state.plannedLocation;
  const label = state.plannedLocationLabel;

  addPlannedLocationMarker(lat, lng, label);
  hideUserLocationMarker();

  // Use planned location for nearby stops, map center, and directions
  filterController.setUserLocation({ lat, lng });
  refreshNearbyLocationView();
  directionsController.updatePlannedLocation({ lat, lng });
  if (filterController.canRefreshLocation()) {
    mapProvider.setCenter({ lat, lng });
    mapProvider.setZoom(15);
  }
}

// ── Planned Location Popup ───────────────────────────────────────────
function dismissPlannedLocationPopup(): void {
  const el = document.getElementById('planned-location-popup');
  if (el) el.remove();
}

function showPlannedLocationPopup(label: string): void {
  dismissPlannedLocationPopup();

  const mapContainer = document.querySelector('.map-container');
  if (!mapContainer) return;

  const popup = document.createElement('div');
  popup.id = 'planned-location-popup';
  popup.className = 'planned-location-popup';
  popup.innerHTML = `
    <div class="planned-location-popup__header">
      ${mapIcon('place', 'planned-location-popup__icon')}
      <strong class="planned-location-popup__label"></strong>
    </div>
    <p class="planned-location-popup__desc">Planned location</p>
    <button class="planned-location-popup__remove" id="planned-location-remove">
      ${mapIcon('close')}
      Remove &amp; use current location
    </button>
  `;
  // Place names come from Google Places or browser storage: render as text.
  popup.querySelector('.planned-location-popup__label')!.textContent = label;

  mapContainer.appendChild(popup);

  // Remove button
  document
    .getElementById('planned-location-remove')
    ?.addEventListener('click', () => {
      dismissPlannedLocationPopup();
      mapStateManager.resetPlannedLocationToCurrent();
      void useCurrentLocation();
    });

  // Close on outside click
  const onOutsideClick = (e: Event) => {
    if (!popup.contains(e.target as Node)) {
      dismissPlannedLocationPopup();
      document.removeEventListener('click', onOutsideClick, true);
    }
  };
  setTimeout(() => document.addEventListener('click', onOutsideClick, true), 0);
}

// ── Directions Info Panel ────────────────────────────────────────────
let directionsBusTickerInterval: number | null = null;

function stopDirectionsBusTicker(): void {
  if (directionsBusTickerInterval !== null) {
    clearInterval(directionsBusTickerInterval);
    directionsBusTickerInterval = null;
  }
}

const walkAnnouncements = new WalkingAnnouncements();

function startDirectionsBusTicker(): void {
  stopDirectionsBusTicker();
  directionsBusTickerInterval = window.setInterval(() => {
    if (document.hidden) return;
    directionsController.checkArrivalFreshness();
    const panel = document.getElementById('directions-panel');
    if (!panel) {
      stopDirectionsBusTicker();
      return;
    }
    panel
      .querySelectorAll<HTMLElement>('.directions-panel__bus')
      .forEach((li) => {
        if (li.dataset.current === 'false') return;
        const arrival = Number(li.dataset.arrival);
        if (!arrival) return;
        const timeEl = li.querySelector('.directions-panel__bus-time');
        if (timeEl) timeEl.textContent = formatArrivalCountdown(arrival - Number(panel.dataset.clockOffset ?? 0));
      });
  }, 1000);
}

function formatArrivalCountdown(predictedArrivalTime: number): string {
  const secsLeft = Math.round((predictedArrivalTime - Date.now()) / 1000);
  if (secsLeft < -60) return 'Estimate passed';
  if (secsLeft <= 0) return 'NOW';
  if (secsLeft < 60) return `${secsLeft}s`;
  return `${Math.ceil(secsLeft / 60)} min`;
}

function getRouteBadgeColor(routeId: string): string {
  const routes = mapStateManager.getState().availableRoutes;
  const color = routes.find((r) => r.id === routeId)?.color ?? '';
  return /^#[\da-f]{3}(?:[\da-f]{3})?$/i.test(color) ? color : '#c41230';
}

/** Feed-supplied route and vehicle IDs are rendered as text, never markup. */
function createArrivalItem(prediction: IPrediction, walkArrival: number, available: boolean, buffer:0|2|5=0, missing=false, walkCurrent=true, offset=0): HTMLLIElement {
  // Neither a countdown nor a margin helps with a bus that does not come.
  const cancelled = Boolean(prediction.notRunning);
  const current = available && !cancelled;
  const item = document.createElement('li');
  item.className = 'directions-panel__bus';
  item.classList.toggle('is-cancelled', cancelled);
  item.dataset.arrival = String(prediction.predictedArrivalTime);
  item.dataset.current = String(current);

  const badge = document.createElement('span');
  badge.className = 'directions-panel__bus-badge';
  Object.assign(badge.style, routeBadgeColors(getRouteBadgeColor(prediction.routeId)));
  const routes = mapStateManager.getState().availableRoutes;
  badge.textContent = shortRouteLabel(prediction.routeId, routes);

  const destination = document.createElement('strong');
  destination.className = 'directions-panel__bus-destination';
  destination.textContent = getDestinationLabel(prediction, routes);

  const time = document.createElement('span');
  time.className = 'directions-panel__bus-time';
  time.textContent = current ? formatArrivalCountdown(prediction.predictedArrivalTime - offset)
    : new Intl.DateTimeFormat('en-US', {hour:'numeric', minute:'2-digit', timeZone:'America/New_York'}).format(prediction.predictedArrivalTime) + (cancelled ? ' ET' : ' ET · last known');

  item.append(badge, destination, time);
  if (prediction.vid && prediction.vid !== 'Scheduled') {
    const vehicle = document.createElement('span');
    vehicle.className = 'directions-panel__bus-vid';
    vehicle.textContent = `Bus ${prediction.vid}`;
    item.append(vehicle);
  }
  const margin = walkingConnection(prediction.predictedArrivalTime, walkArrival + offset, buffer, current && walkCurrent);
  if (margin) {
    const connection = document.createElement('small');
    connection.className = 'directions-panel__connection';
    connection.textContent = margin.label;
    connection.dataset.tight = String(margin.tight);
    item.append(connection);
  }
  if (cancelled || missing || prediction.vid === 'Scheduled') {
    const note = document.createElement('small');
    note.textContent = cancelled ? NOT_RUNNING_LABEL
      : missing ? 'No longer in current arrivals' : 'Scheduled departure';
    item.append(note);
  }
  return item;
}

function updateDirectionsPanel(
  info: IWalkingSummary | 'loading' | null
): void {
  const previous = document.querySelector<HTMLElement>('#directions-panel');
  const sameWalk = previous?.dataset.session === String(directionsController.sessionVersion);
  const collapsed = sameWalk && previous?.dataset.compact === 'true';
  const readingSteps = sameWalk && previous?.querySelector<HTMLDetailsElement>('[data-walk-steps]')?.open;
  const readingState = sameWalk ? {
    stepIndex:Number(previous?.dataset.walkStepIndex ?? 0),
    focusedSteps:previous?.dataset.focusedSteps === 'true',
    stepsSignature:previous?.dataset.stepsSignature,
    optionsOpen:Boolean(previous?.querySelector<HTMLDetailsElement>('[data-walk-options]')?.open)
  } : undefined;
  const focusedAction = sameWalk && previous?.contains(document.activeElement)
    ? (document.activeElement as HTMLElement)?.dataset.walkAction
    : undefined;
  const scroll = sameWalk ? previous?.scrollTop ?? 0 : 0;
  removeDirectionsPanel();

  if (!info) {
    walkAnnouncements.clear();
    enableFilterControls();
    return;
  }

  // Disable side filters while viewing walking directions
  disableFilterControls();

  const panel = document.createElement('section');
  panel.id = 'directions-panel';
  panel.className = 'directions-panel';
  panel.dataset.loading = String(info === 'loading');
  panel.dataset.session = String(directionsController.sessionVersion);
  // Updates replace the card in place; only a new walk slides in.
  panel.dataset.update = String(sameWalk);
  panel.setAttribute('aria-label','Walking directions');

  const stopName = directionsController.targetStop?.stopName ?? 'Selected Stop';

  panel.innerHTML = `
    <div class="directions-panel__header">
      <svg class="directions-panel__icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="14" cy="4" r="2"/><path d="m5 13 3-5 4-1 3 5 4 1M12 8l-2 7 4 3 1 4M10 15l-4 7"/></svg>
      <strong class="directions-panel__title"></strong>
      <button type="button" class="directions-panel__close" data-walk-action="exit" aria-label="Exit directions">&times;</button>
    </div>
    <div class="directions-panel__info">
      ${
        info === 'loading'
          ? '<span role="status">Finding a walking route…</span>'
          : `<span class="directions-panel__duration">${info.durationMin} min walk</span>
           <span class="directions-panel__distance"></span>`
      }
    </div>
  `;

  const title = panel.querySelector<HTMLElement>('.directions-panel__title')!;
  title.tabIndex = -1;
  title.dataset.walkAction = 'heading';
  title.textContent = `Walking to ${stopName}`;
  title.title = title.textContent;
  if (info !== 'loading') {
    panel.dataset.clockOffset = String(info.clockOffsetMs ?? 0);
    walkAnnouncements.update(info.confirmedVisits ?? [], info.alternative?.choice, info.checkedAt ?? null, info.switched);
    fillWalkingDetails(
      panel, info, directionsController.targetStop?.stopId ?? '',
      info.predictions.map((p,index) => {
        const missing = info.missingPredictionKeys?.includes(info.predictionKeys?.[index] ?? '') ?? false;
        return createArrivalItem(p, info.arrivalTime, info.predictionsAvailable && !missing, info.boardingBufferMin, missing, info.walkCurrent !== false, info.clockOffsetMs);
      }),
      Boolean(collapsed), Boolean(readingSteps),
      {refreshArrivals:() => {void directionsController.refreshArrivals();},
        viewArrivals:() => directionsController.viewArrivals(),
        chooseReplacement:key => directionsController.chooseReplacement(key),
        setBoardingBuffer:value => directionsController.setBoardingBuffer(value)},
      readingState
    );
  }

  const container = document.querySelector('.map-container');
  if (container) container.appendChild(panel);
  trackCardSpace();

  // Start countdown ticker for bus arrival times
  if (info !== 'loading' && info.predictions.length > 0) startDirectionsBusTicker();
  panel.scrollTop = info !== 'loading' && info.switched ? 0 : scroll;
  // A deliberate switch has a single focus target. Refreshes keep the
  // current action, falling back to the heading when that action is gone.
  const confirmation = panel.querySelector<HTMLElement>('.walk-confirmation');
  const focusTarget = confirmation ?? (focusedAction
    ? panel.querySelector<HTMLElement>(`[data-walk-action="${focusedAction}"]`) ?? title
    : null);
  focusTarget?.focus({preventScroll:true});

  // Close button: exit directions mode (A4)
  const closeBtn = panel.querySelector('.directions-panel__close');
  if (closeBtn) {
    closeBtn.addEventListener('click', () => {
      directionsController.exitDirections();
    });
  }
}

function removeDirectionsPanel(): void {
  stopDirectionsBusTicker();
  const existing = document.getElementById('directions-panel');
  if (!existing) return;
  existing.remove();
  trackCardSpace();
}

/** Disable all side filter controls while in directions mode. */
function disableFilterControls(): void {
  closeAllPanels();
  document.querySelector<NearbyStopsPanel>('nearby-stops-panel')?.close(false);
  document.querySelector<RouteExplorer>('route-explorer')?.close(false);
  document.querySelector<RiderShortcuts>('rider-shortcuts')?.close();
  document.querySelector<ExploreMenu>('explore-menu')?.close();
  document.querySelector<MapControls>('map-controls')?.closeMenu();
  cancelSharedStop();
  document.querySelector('.rider-tools')?.setAttribute('inert', '');
  vehicleTracker.cancelFollow();
  const controls = document.querySelector('map-controls');
  if (controls) controls.classList.add('directions-active');
  // Also disable toggle/filter panels from opening
  const panels = getPanels();
  for (const key of panelOrder) {
    const el = panels[key] as HTMLElement | null;
    if (el) el.classList.add('directions-active');
  }
}

/** Re-enable side filter controls after exiting directions mode. */
function enableFilterControls(): void {
  document.querySelector('.rider-tools')?.removeAttribute('inert');
  const controls = document.querySelector('map-controls');
  if (controls) controls.classList.remove('directions-active');
  const panels = getPanels();
  for (const key of panelOrder) {
    const el = panels[key] as HTMLElement | null;
    if (el) el.classList.remove('directions-active');
  }
}

function isInPittsburghArea(lat: number, lng: number): boolean {
  return (
    lat >= SERVICE_AREA.minLat &&
    lat <= SERVICE_AREA.maxLat &&
    lng >= SERVICE_AREA.minLng &&
    lng <= SERVICE_AREA.maxLng
  );
}

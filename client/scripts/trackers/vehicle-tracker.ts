import { mapIcon } from '../utils/map-icon';
/**
 * Vehicle Tracker
 * Polls cached backend feeds, keeps one marker per bus, and owns the shared
 * display-animation loop for estimated movement between GPS reports.
 */

import type {
  IMapProvider,
  IMapMarker,
  ILatLng
} from '../../../common/map.interface';
import type {
  IVehicle,
  IPattern,
  IStop
} from '../../../common/transit.interface';
import { MapStateManager } from '../state/map-state';
import { createBusIcon, type BusPositionStatus } from '../utils/bus-icon';
import { centerVisible, focusNearby, revealPoint } from '../utils/map-focus';
import { VehicleMotionEstimator } from '../services/vehicle-motion';
import {
  transitApiService,
  type IServiceHealth,
  type IVehicleResult
} from '../services/transit-api.service';
import { LiveTrackingStatus } from '../components/live-tracking-status';
import {
  MAP_POPUP_ID,
  createMapPopup,
  dismissPopup,
  minimizePopup,
  prepareForNewPopup,
  registerActivePopup
} from '../utils/map-popup';
import { getRouteTitle } from '../utils/route-display';
import { showToast } from '../utils/toast';
import { requireAccount } from '../utils/account-gate';
import { getToken } from '../services/session';
import { haversineMeters, METERS_PER_MILE } from '../../../common/geo';
import { publicStopPath } from '../utils/public-stop-path';
import { stopNumberLabel } from '../utils/stop-label';
import { routeMapUrl } from '../utils/alert-content';

// Read the shared server cache frequently; this does not poll the agency per rider.
const POLL_MS = 5_000;
const MIN_POLL_GAP_MS = 1_000;
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_POSITION_AGE_MS = 90_000;
const MAX_RETAINED_AGE_MS = 15 * 60_000;
const MAX_CLOCK_SKEW_MS = 30_000;
/** Riders must be this close to a bus to report on it (checked again server-side). */
const REPORT_PROXIMITY_MILES = 0.5;
const gpsClock = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
  timeZoneName: 'short'
});

export class VehicleTracker {
  private static instance: VehicleTracker;
  private mapProvider: IMapProvider | null = null;
  private stateManager: MapStateManager;
  private isAdminProximityBypass = false;
  private userLocation: { lat: number; lng: number } | null = null;
  private readonly routeStops = new Map<string, IStop[]>();
  private speedUnit: 'mph' | 'km/h' = 'mph';

  private pollingInterval: number | null = null;
  private pollingGeneration = 0;
  private request: AbortController | null = null;
  private requestDeadline: number | null = null;
  private expiryTimer: number | null = null;
  private pageSuspended = false;
  private displaySuspended = false;
  private sessionToken: string | null = null;
  private readonly trackingStatus = new LiveTrackingStatus();
  private partialTracking = false;
  private delayedTracking = false;
  private readonly unavailableRoutes = new Set<string>();
  private readonly firstObserved = new Map<string, number>();
  private readonly sourceTimes = new Map<
    string,
    { value: string; time: number | null }
  >();
  private readonly vehicleOwners = new Map<string, string>();
  private readonly motion = new VehicleMotionEstimator();
  private readonly displayedPositions = new Map<string, ILatLng>();
  private readonly displayedHeadings = new Map<string, number | undefined>();
  private readonly headingUpdatedAt = new Map<string, number>();
  private readonly displayedStatuses = new Map<string, BusPositionStatus>();
  private readonly displayedMotionStates = new Map<
    string,
    'correcting' | 'waiting' | null
  >();
  private readonly iconKeys = new Map<string, string>();
  private animationFrame: number | null = null;
  private animationGeneration = 0;
  private displayMotionActive = false;
  private lastFrameTime = 0;
  private motionPreference: MediaQueryList | null = null;
  private currentRouteId: string | null = null;
  private currentRouteColor = '#4285F4';
  private routeColorMap = new Map<string, string>();
  private multiRouteIds: string[] = [];
  private vehicleMarkers = new Map<string, IMapMarker>(); // vehicleId → marker
  private vehicleData = new Map<string, IVehicle>(); // vehicleId → vehicle data for icon rebuilds
  private currentZoom = 14;
  private openPopupVehicleId: string | null = null;
  private popupUpdatedInterval: number | null = null;
  private followedVehicleId: string | null = null;
  private followPaused = false;
  private followedRouteContext: string | null = null;
  private lastFollowTime = 0;
  private lastFollowPosition: ILatLng | null = null;
  private followedPopup: HTMLElement | null = null;
  private followObserver: MutationObserver | null = null;
  private readonly panProviders = new WeakSet<IMapProvider>();
  private onSelection: (vid: string) => void = () => undefined;

  private constructor() {
    this.stateManager = MapStateManager.getInstance();
    this.stateManager.subscribe?.((state) => {
      if (
        this.followedVehicleId &&
        state.selectedRouteId !== this.followedRouteContext
      )
        this.stopFollowing();
    });
    document.addEventListener('visibilitychange', () => this.resumeOrPause());
    window.addEventListener('pagehide', () => {
      this.pageSuspended = true;
      this.resumeOrPause();
    });
    window.addEventListener('pageshow', () => {
      this.pageSuspended = false;
      this.resumeOrPause();
    });
    if (typeof window.matchMedia === 'function') {
      this.motionPreference = window.matchMedia(
        '(prefers-reduced-motion: reduce)'
      );
      this.motionPreference.addEventListener?.('change', () => {
        this.stopAnimation();
        this.updateDisplayedVehicles();
        this.startAnimation();
      });
    }
  }

  static getInstance(): VehicleTracker {
    if (!VehicleTracker.instance) {
      VehicleTracker.instance = new VehicleTracker();
    }
    return VehicleTracker.instance;
  }

  /**
   * Initialize with map provider
   */
  initialize(mapProvider: IMapProvider): void {
    this.stopAnimation();
    this.stopFollowing();
    this.mapProvider = mapProvider;
    this.currentZoom = mapProvider.getZoom();

    // Listen for zoom changes and resize bus icons accordingly
    mapProvider.onZoomChanged((zoom: number) => {
      if (this.mapProvider !== mapProvider) return;
      this.currentZoom = zoom;
      this.updateAllIcons();
    });
    if (!this.panProviders.has(mapProvider)) {
      this.panProviders.add(mapProvider);
      mapProvider.onUserPan?.(() => {
        if (this.mapProvider !== mapProvider || !this.followedVehicleId) return;
        this.followPaused = true;
        this.refreshFollowButton();
      });
    }
  }

  /** Use the same selection path for a marker and the route's bus list. */
  selectVehicle(vid: string): boolean {
    const vehicle = this.vehicleData.get(vid);
    if (
      !this.mapProvider ||
      !vehicle ||
      !this.vehicleMarkers.has(vid) ||
      !this.isVehicleVisible(
        vehicle,
        this.stateManager.getState().selectedDirections
      ) ||
      !this.canRetain(vehicle)
    )
      return false;
    this.onSelection(vid);
    this.showVehiclePopup(vid);
    const position = this.displayedPositions.get(vid) ?? {
      lat: vehicle.lat,
      lng: vehicle.lon
    };
    focusNearby(this.mapProvider, position);
    return true;
  }

  /** Notify map navigation only after an explicitly selected bus is available. */
  setSelectionCallback(callback: (vid: string) => void): void {
    this.onSelection = callback;
  }

  /** An explicit map destination takes over from automatic bus centering. */
  cancelFollow(): void {
    this.stopFollowing();
  }

  /** Shared cached geometry constrains estimates to the selected transit route. */
  setRouteGeometry(
    routeId: string,
    patterns: IPattern[],
    stops: IStop[]
  ): void {
    this.routeStops.set(routeId, stops);
    this.motion.setRouteGeometry(routeId, patterns, stops);
  }

  /**
   * Enable proximity-check bypass for administrators.
   */
  setAdminProximityBypass(enabled: boolean): void {
    this.isAdminProximityBypass = enabled;
  }

  /**
   * Update the cached user location (called from map.ts watchPosition).
   */
  updateUserLocation(position: { lat: number; lng: number } | null): void {
    this.userLocation = position;
  }

  /**
   * Start polling for vehicle positions on a specific route.
   * @param routeColor Hex color of the route used to tint the bus icon.
   */
  startPolling(routeId: string, routeColor = '#4285F4'): void {
    if (!this.mapProvider) return;
    const continuing =
      this.currentRouteId === routeId && this.sessionToken === getToken();
    if (!continuing) this.stopPolling();
    this.currentRouteId = routeId;
    this.currentRouteColor = routeColor;
    this.routeColorMap.set(routeId, routeColor);
    this.updateAllIcons();
    this.sessionToken = getToken();
    this.resumeOrPause();
  }

  /** Stop the session, including requests, expiry checks and hidden-page resume. */
  stopPolling(): void {
    this.cancelPendingWork();
    this.currentRouteId = null;
    this.multiRouteIds = [];
    this.displaySuspended = false;
    this.clearVehicles();
    this.trackingStatus.hide();
  }

  /** Track selected buses during directions using one shared polling cycle. */
  startMultiRoutePolling(
    routeIds: string[],
    routeColors?: Map<string, string>
  ): void {
    if (!this.mapProvider) return;
    const uniqueRoutes = [...new Set(routeIds)];
    const continuing =
      !this.currentRouteId &&
      this.sessionToken === getToken() &&
      uniqueRoutes.length === this.multiRouteIds.length &&
      uniqueRoutes.every((routeId) => this.multiRouteIds.includes(routeId));
    if (!continuing) this.stopPolling();
    this.multiRouteIds = uniqueRoutes;
    routeColors?.forEach((color, id) => this.routeColorMap.set(id, color));
    this.updateAllIcons();
    this.sessionToken = getToken();
    this.resumeOrPause();
  }

  private trackedRoutes(): string[] {
    return this.currentRouteId ? [this.currentRouteId] : this.multiRouteIds;
  }

  private cancelPendingWork(): void {
    this.stopAnimation();
    this.stopPopupUpdatedTicker();
    this.pollingGeneration++;
    this.request?.abort();
    this.request = null;
    if (this.pollingInterval !== null)
      window.clearTimeout(this.pollingInterval);
    if (this.requestDeadline !== null)
      window.clearTimeout(this.requestDeadline);
    if (this.expiryTimer !== null) window.clearTimeout(this.expiryTimer);
    this.pollingInterval = this.requestDeadline = this.expiryTimer = null;
  }

  private resumeOrPause(): void {
    if (!this.trackedRoutes().length) return;
    this.cancelPendingWork();
    if (this.sessionToken !== getToken()) {
      this.stopPolling();
      return;
    }
    if (document.hidden || this.pageSuspended) {
      // Keep the last painted point. Resetting to GPS here used to make the bus
      // jump backwards when switching apps or returning from the browser cache.
      this.displaySuspended = true;
      this.trackingStatus.show(
        'paused',
        'Live tracking paused while this tab is hidden.'
      );
      return;
    }
    this.pruneExpiredVehicles();
    if (this.displaySuspended) {
      this.displaySuspended = false;
      this.displayedPositions.forEach((position, vid) => {
        this.motion.rebaseDisplay(
          vid,
          position,
          this.displayedHeadings.get(vid)
        );
      });
    }
    this.updateDisplayedVehicles();
    this.startAnimation();
    this.trackingStatus.show('loading', 'Checking live bus locations...');
    void this.pollVehicles();
  }

  private isCurrent(generation: number): boolean {
    return (
      generation === this.pollingGeneration &&
      this.sessionToken === getToken() &&
      !document.hidden &&
      !this.pageSuspended &&
      !!this.trackedRoutes().length
    );
  }

  /** One bounded cycle; a new one is scheduled only after this one finishes. */
  private async pollVehicles(): Promise<void> {
    const generation = this.pollingGeneration;
    const startedAt = Date.now();
    if (!this.isCurrent(generation)) {
      if (generation === this.pollingGeneration) this.stopPolling();
      return;
    }
    const routeIds = [...this.trackedRoutes()];
    const request = new AbortController();
    this.request = request;
    const aborted = new Promise<null>((resolve) => {
      request.signal.addEventListener('abort', () => resolve(null), {
        once: true
      });
    });
    this.requestDeadline = window.setTimeout(
      () => request.abort(),
      REQUEST_TIMEOUT_MS
    );
    try {
      const results = await Promise.race([
        this.fetchVehicleResults(routeIds, request.signal),
        aborted
      ]);
      if (!this.isCurrent(generation)) return;
      if (!results) {
        this.showUnavailable();
      } else {
        this.applyResults(routeIds, results[0], results[1]);
      }
    } catch {
      if (this.isCurrent(generation)) this.showUnavailable();
    } finally {
      // An old cycle must never clear a newer session's timers or request.
      if (this.request === request) {
        if (this.requestDeadline !== null)
          window.clearTimeout(this.requestDeadline);
        this.requestDeadline = null;
        this.request = null;
      }
      request.abort();
      if (this.isCurrent(generation)) {
        this.pollingInterval = window.setTimeout(
          () => {
            this.pollingInterval = null;
            void this.pollVehicles();
          },
          Math.max(MIN_POLL_GAP_MS, POLL_MS - (Date.now() - startedAt))
        );
      } else if (
        generation === this.pollingGeneration &&
        this.sessionToken !== getToken()
      ) {
        this.stopPolling();
      }
    }
  }

  /** Modern vehicle replies carry their own feed state, avoiding a health-request waterfall. */
  private async fetchVehicleResults(
    routeIds: string[],
    signal: AbortSignal
  ): Promise<[IServiceHealth | null, (IVehicleResult | null)[]]> {
    const results = await Promise.all(
      routeIds.map((routeId) => transitApiService.getVehicles(routeId, signal))
    );
    const needsLegacyHealth = results.some((result) => result && !result.feed);
    const health =
      needsLegacyHealth && !signal.aborted
        ? await transitApiService.getHealth(signal)
        : null;
    return [health, results];
  }

  private showUnavailable(): void {
    this.stopAnimation();
    this.trackedRoutes().forEach((id) => this.unavailableRoutes.add(id));
    this.vehicleData.forEach((vehicle, vid) => {
      this.motion.pause(
        vid,
        this.displayedPositions.get(vid) ?? {
          lat: vehicle.lat,
          lng: vehicle.lon
        }
      );
    });
    this.partialTracking = true;
    this.pruneExpiredVehicles();
    this.updateDisplayedVehicles();
    this.updateTrackingStatus(this.vehicleData.size);
    this.scheduleExpiry();
  }

  private sourceTime(vehicle: IVehicle): number | null {
    const accepted = this.sourceTimes.get(vehicle.vid);
    if (accepted?.value === vehicle.lastUpdate) return accepted.time;
    const time = Date.parse(vehicle.lastUpdate);
    return Number.isFinite(time) && time <= Date.now() + MAX_CLOCK_SKEW_MS
      ? time
      : null;
  }

  private hasValidCoordinates(vehicle: IVehicle): boolean {
    return (
      vehicle.source === 'live' &&
      Number.isFinite(vehicle.lat) &&
      Math.abs(vehicle.lat) <= 90 &&
      Number.isFinite(vehicle.lon) &&
      Math.abs(vehicle.lon) <= 180
    );
  }

  private canRetain(vehicle: IVehicle): boolean {
    if (!this.hasValidCoordinates(vehicle)) return false;
    const since =
      this.sourceTime(vehicle) ?? this.firstObserved.get(vehicle.vid);
    return since !== undefined && Date.now() - since < MAX_RETAINED_AGE_MS;
  }

  private isFresh(vehicle: IVehicle): boolean {
    const time = this.sourceTime(vehicle);
    return (
      this.hasValidCoordinates(vehicle) &&
      time !== null &&
      Date.now() - time < MAX_POSITION_AGE_MS &&
      !this.unavailableRoutes.has(
        this.vehicleOwners.get(vehicle.vid) ?? vehicle.routeId
      )
    );
  }

  private applyResults(
    routeIds: string[],
    health: IServiceHealth | null,
    results: (IVehicleResult | null)[]
  ): void {
    const vehicles = new Map<string, IVehicle>();
    let unavailable = 0;
    this.unavailableRoutes.clear();
    routeIds.forEach((routeId, index) => {
      const result = results[index];
      const provider =
        result?.feed ??
        (routeId.startsWith('CMU-')
          ? health?.tripshotLiveStatus
          : health?.vehiclePositions);
      const authoritative = !!provider?.healthy && !!result;
      if (!authoritative) {
        unavailable++;
        this.unavailableRoutes.add(routeId);
        this.vehicleData.forEach((vehicle, vid) => {
          if (
            this.vehicleOwners.get(vid) === routeId &&
            this.canRetain(vehicle)
          )
            vehicles.set(vid, vehicle);
        });
      }
      const returnedIds = new Set<string>();
      if (result) {
        result.vehicles.forEach((incoming) => {
          returnedIds.add(incoming.vid);
          if (!this.firstObserved.has(incoming.vid))
            this.firstObserved.set(incoming.vid, Date.now());
          this.vehicleOwners.set(incoming.vid, routeId);
          const previous = this.vehicleData.get(incoming.vid);
          const previousTime = previous ? this.sourceTime(previous) : null;
          const incomingTime = this.sourceTime(incoming);
          const sameJourney =
            previous?.routeId === incoming.routeId &&
            previous.tripId === incoming.tripId &&
            previous.shapeId === incoming.shapeId &&
            previous.direction === incoming.direction;
          // Cached or out-of-order payloads cannot move a known bus backward.
          let vehicle = incoming;
          if (
            previous &&
            previousTime !== null &&
            this.canRetain(previous) &&
            (incomingTime === null || incomingTime < previousTime)
          )
            vehicle = previous;
          else if (
            previous &&
            previousTime !== null &&
            incomingTime === previousTime &&
            sameJourney
          ) {
            // Safety metadata can change without a newer measurement; its coordinates cannot.
            vehicle = {
              ...incoming,
              lat: previous.lat,
              lon: previous.lon,
              heading: previous.heading
            };
          }
          if (!this.canRetain(vehicle)) return;
          if (this.motion.ingest(vehicle) === false) {
            // An isolated GPS spike must not leak into the card or regain
            // freshness after the motion estimator has rejected its position.
            if (!previous || !this.canRetain(previous)) return;
            vehicle = previous;
          }
          this.sourceTimes.set(vehicle.vid, {
            value: vehicle.lastUpdate,
            time: this.sourceTime(vehicle)
          });
          vehicles.set(vehicle.vid, vehicle);
        });
      }
      if (authoritative) {
        this.vehicleOwners.forEach((owner, vid) => {
          if (owner === routeId && !returnedIds.has(vid)) {
            this.vehicleOwners.delete(vid);
            this.firstObserved.delete(vid);
            this.sourceTimes.delete(vid);
          }
        });
      }
    });
    this.partialTracking = unavailable > 0;
    const retained = [...vehicles.values()];
    retained.forEach((vehicle) => {
      if (
        this.unavailableRoutes.has(
          this.vehicleOwners.get(vehicle.vid) ?? vehicle.routeId
        )
      ) {
        this.motion.pause(
          vehicle.vid,
          this.displayedPositions.get(vehicle.vid) ?? {
            lat: vehicle.lat,
            lng: vehicle.lon
          }
        );
      }
    });
    this.delayedTracking =
      retained.some((vehicle) => !this.isFresh(vehicle)) ||
      results.some((result) => !!result?.vehicles.length && !retained.length);
    this.stateManager.setActiveVehicles(retained);
    this.renderVehicles(retained);
    this.updateTrackingStatus(retained.length);
    this.scheduleExpiry();
  }

  private updateTrackingStatus(count: number): void {
    if (this.partialTracking) {
      this.trackingStatus.show(
        this.unavailableRoutes.size === this.trackedRoutes().length
          ? 'unavailable'
          : 'partial',
        count
          ? 'Updates interrupted. Clock-marked buses show their last reported positions.'
          : 'Live tracking unavailable. Retrying automatically.'
      );
    } else if (this.delayedTracking) {
      this.trackingStatus.show(
        'delayed',
        count
          ? 'GPS updates are delayed. Route estimates may still move; tap a bus for its GPS age.'
          : 'Bus locations are delayed. Waiting for fresh updates.'
      );
    } else if (count === 0) {
      this.trackingStatus.show(
        'empty',
        'No active buses reported for this selection.'
      );
    } else {
      this.trackingStatus.show(
        'live',
        `${count} ${count === 1 ? 'bus' : 'buses'} tracked · movement between reports may be estimated`
      );
    }
  }

  /** One shared freshness/retention timer; never a timer per vehicle. */
  private scheduleExpiry(): void {
    if (this.expiryTimer !== null) window.clearTimeout(this.expiryTimer);
    this.expiryTimer = null;
    if (!this.vehicleData.size) return;
    const generation = this.pollingGeneration;
    this.expiryTimer = window.setTimeout(() => {
      this.expiryTimer = null;
      if (!this.isCurrent(generation)) return;
      this.pruneExpiredVehicles();
      this.updateDisplayedVehicles();
      this.startAnimation();
      if (this.vehicleData.size)
        this.delayedTracking = [...this.vehicleData.values()].some(
          (v) => !this.isFresh(v)
        );
      this.updateTrackingStatus(this.vehicleData.size);
      this.refreshOpenPopupUpdatedTime();
      this.vehicleData.forEach((_vehicle, vid) => this.refreshMarkerTitle(vid));
      this.scheduleExpiry();
    }, 1000);
  }

  private pruneExpiredVehicles(): void {
    const vehicles = [...this.vehicleData.values()].filter((vehicle) =>
      this.canRetain(vehicle)
    );
    if (vehicles.length === this.vehicleData.size) return;
    this.delayedTracking = true;
    this.stateManager.setActiveVehicles(vehicles);
    this.removeStaleVehicles(new Set(vehicles.map((vehicle) => vehicle.vid)));
  }

  /**
   * Return true when a vehicle should be visible given the current direction
   * toggle state.  Vehicles without a direction (CMU loops, or unknown) are
   * always shown.
   */
  private isVehicleVisible(
    vehicle: IVehicle,
    selectedDirections: { inbound: boolean; outbound: boolean }
  ): boolean {
    if (!vehicle.direction) return true;
    if (vehicle.direction === 'INBOUND') return selectedDirections.inbound;
    if (vehicle.direction === 'OUTBOUND') return selectedDirections.outbound;
    return true;
  }

  /**
   * Re-apply direction visibility to all currently-tracked vehicle markers.
   * Called when the inbound/outbound toggle changes so buses show/hide
   * immediately without waiting for the next polling tick.
   */
  refreshDirectionVisibility(): void {
    const { selectedDirections } = this.stateManager.getState();
    this.vehicleMarkers.forEach((marker, vid) => {
      const vehicle = this.vehicleData.get(vid);
      if (!vehicle) return;
      marker.setVisible(this.isVehicleVisible(vehicle, selectedDirections));
    });
    this.updateDisplayedVehicles();
    this.startAnimation();
  }

  /**
   * Render vehicle markers on map
   */
  private renderVehicles(vehicles: IVehicle[]): void {
    if (!this.mapProvider) return;

    const { selectedDirections } = this.stateManager.getState();
    const currentVehicleIds = new Set<string>();

    vehicles.forEach((vehicle) => {
      currentVehicleIds.add(vehicle.vid);

      // Always update the stored data so popup shows fresh info
      this.vehicleData.set(vehicle.vid, vehicle);

      const visible = this.isVehicleVisible(vehicle, selectedDirections);

      if (!this.vehicleMarkers.has(vehicle.vid)) {
        // Create new marker
        const busIcon = createBusIcon(
          vehicle,
          this.currentZoom,
          this.routeColorMap.get(vehicle.routeId) || this.currentRouteColor,
          this.isFresh(vehicle) ? 'reported' : 'delayed'
        );
        const marker = this.mapProvider!.addMarker({
          position: { lat: vehicle.lat, lng: vehicle.lon },
          title: `Bus ${vehicle.vid}${vehicle.isDetoured ? ' (Detoured)' : ''}`,
          zIndex: 60,
          selection: {
            id: `bus:${vehicle.vid}`,
            kind: 'bus',
            label: `Bus ${vehicle.vid}`,
            detail: `${vehicle.routeId} · ${vehicle.direction || 'Shuttle'}`
          },
          icon: busIcon.url,
          iconAnchor: busIcon.anchor,
          iconSize: busIcon.size
        });

        marker.setVisible(visible);

        // Attach click handler for info popup
        marker.onClick(() => {
          this.selectVehicle(vehicle.vid);
        });

        this.vehicleMarkers.set(vehicle.vid, marker);
      }
      this.vehicleMarkers.get(vehicle.vid)!.setVisible(visible);
    });

    // Remove markers for vehicles no longer in response
    this.removeStaleVehicles(currentVehicleIds);
    this.updateDisplayedVehicles();
    this.startAnimation();
  }

  private updateDisplayedVehicles(forceRaw = false): void {
    const now = Date.now();
    const { selectedDirections } = this.stateManager.getState();
    this.displayMotionActive = false;
    this.vehicleData.forEach((vehicle, vid) => {
      const marker = this.vehicleMarkers.get(vid);
      if (!marker) return;
      const fresh = this.isFresh(vehicle);
      const allowEstimate =
        this.sourceTime(vehicle) !== null &&
        !forceRaw &&
        !this.motionPreference?.matches &&
        !document.hidden &&
        !this.pageSuspended;
      const estimate = allowEstimate ? this.motion.estimate(vid, now) : null;
      if (
        estimate?.moving &&
        this.isVehicleVisible(vehicle, selectedDirections)
      )
        this.displayMotionActive = true;
      const estimated = !!estimate?.estimated;
      const position = estimate?.position ?? {
        lat: vehicle.lat,
        lng: vehicle.lon
      };
      const previous = this.displayedPositions.get(vid);
      const reportedMoving =
        vehicle.currentStatus !== 'STOPPED_AT' &&
        vehicle.speed !== 0 &&
        ((typeof vehicle.speed === 'number' && vehicle.speed > 0) ||
          (!!previous && haversineMeters(previous, position) >= 1));
      const heading = this.smoothHeading(
        vid,
        estimate ? estimate.heading : vehicle.heading,
        this.motionPreference?.matches ? reportedMoving : !!estimate?.moving,
        now
      );
      // Feed age governs reporting permissions; the motion model separately
      // decides whether a delayed but recently received fix supports motion.
      const status: BusPositionStatus =
        estimated && (estimate?.moving || fresh)
          ? 'estimated'
          : fresh
            ? 'reported'
            : 'delayed';
      if (
        !previous ||
        previous.lat !== position.lat ||
        previous.lng !== position.lng
      ) {
        marker.setPosition(position);
        this.displayedPositions.set(vid, position);
      }
      const statusChanged = this.displayedStatuses.get(vid) !== status;
      this.displayedHeadings.set(vid, heading);
      this.displayedStatuses.set(vid, status);
      this.displayedMotionStates.set(
        vid,
        estimate?.correcting
          ? 'correcting'
          : estimate?.estimated &&
              !estimate.moving &&
              vehicle.currentStatus !== 'STOPPED_AT' &&
              vehicle.speed !== 0 &&
              !this.unavailableRoutes.has(
                this.vehicleOwners.get(vid) ?? vehicle.routeId
              )
            ? 'waiting'
            : null
      );
      if (statusChanged) this.refreshMarkerTitle(vid);
      this.updateMarkerIcon(vid);
    });
    this.updateFollowing();
  }

  /** Turn by the shortest angle; stationary GPS bearings do not spin the arrow. */
  private smoothHeading(
    vid: string,
    heading: number | undefined,
    moving: boolean,
    now: number
  ): number | undefined {
    const previous = this.displayedHeadings.get(vid);
    const previousTime = this.headingUpdatedAt.get(vid) ?? now;
    this.headingUpdatedAt.set(vid, now);
    if (heading === undefined || !Number.isFinite(heading)) return previous;
    const target = ((heading % 360) + 360) % 360;
    if (previous === undefined) return target;
    if (!moving) return previous;
    if (this.motionPreference?.matches) return target;
    const delta = ((target - previous + 540) % 360) - 180;
    const limit = 120 * Math.min(0.25, Math.max(0, now - previousTime) / 1000);
    return (previous + Math.max(-limit, Math.min(limit, delta)) + 360) % 360;
  }

  private startAnimation(): void {
    if (!this.displayMotionActive || !this.motion.hasActiveMotion()) {
      this.stopAnimation();
      return;
    }
    if (
      this.animationFrame !== null ||
      !this.vehicleData.size ||
      document.hidden ||
      this.pageSuspended ||
      this.motionPreference?.matches ||
      this.unavailableRoutes.size === this.trackedRoutes().length ||
      typeof window.requestAnimationFrame !== 'function'
    )
      return;
    const generation = this.animationGeneration;
    const frame = (timestamp: number) => {
      if (generation !== this.animationGeneration) return;
      this.animationFrame = null;
      if (this.sessionToken !== getToken()) {
        this.stopPolling();
        return;
      }
      if (
        document.hidden ||
        this.pageSuspended ||
        this.motionPreference?.matches ||
        !this.vehicleData.size ||
        this.unavailableRoutes.size === this.trackedRoutes().length
      )
        return;
      if (timestamp - this.lastFrameTime >= 1000 / 30) {
        this.lastFrameTime = timestamp;
        this.updateDisplayedVehicles();
      }
      if (!this.displayMotionActive || !this.motion.hasActiveMotion()) return;
      this.animationFrame = window.requestAnimationFrame(frame);
    };
    this.animationFrame = window.requestAnimationFrame(frame);
  }

  private stopAnimation(): void {
    this.animationGeneration++;
    if (this.animationFrame !== null)
      window.cancelAnimationFrame(this.animationFrame);
    this.animationFrame = null;
    this.lastFrameTime = 0;
  }

  private updateMarkerIcon(vid: string): void {
    const vehicle = this.vehicleData.get(vid);
    const marker = this.vehicleMarkers.get(vid);
    if (!vehicle || !marker) return;
    const heading = this.displayedHeadings.get(vid) ?? vehicle.heading;
    // Quantize sub-degree changes; SVG allocation must not run for every frame.
    const roundedHeading =
      typeof heading === 'number' && Number.isFinite(heading)
        ? Math.round(heading / 3) * 3
        : undefined;
    const color =
      this.routeColorMap.get(vehicle.routeId) || this.currentRouteColor;
    const status = this.displayedStatuses.get(vid) ?? 'reported';
    const key = `${this.currentZoom}:${color}:${roundedHeading}:${vehicle.isDetoured}:${status}`;
    if (this.iconKeys.get(vid) === key) return;
    this.iconKeys.set(vid, key);
    marker.setIcon(
      createBusIcon(
        { ...vehicle, heading: roundedHeading },
        this.currentZoom,
        color,
        status
      )
    );
  }

  private refreshMarkerTitle(vid: string): void {
    const vehicle = this.vehicleData.get(vid);
    if (!vehicle) return;
    const status = this.displayedStatuses.get(vid);
    const description =
      status === 'delayed'
        ? 'Delayed position'
        : status === 'estimated'
          ? 'Estimated position'
          : 'Reported position';
    this.vehicleMarkers
      .get(vid)
      ?.setTitle?.(
        `Bus ${vid} — ${description}; ${this.formatElapsedTime(vehicle)}${vehicle.isDetoured ? '; detoured' : ''}`
      );
  }

  /**
   * Remove vehicle markers that are no longer active
   */
  private removeStaleVehicles(currentVehicleIds: Set<string>): void {
    const markersToRemove: string[] = [];

    this.vehicleMarkers.forEach((marker, vid) => {
      if (!currentVehicleIds.has(vid)) {
        if (this.openPopupVehicleId === vid) {
          this.closeVehiclePopup();
        }
        marker.remove();
        markersToRemove.push(vid);
      }
    });

    markersToRemove.forEach((vid) => {
      this.vehicleMarkers.delete(vid);
      this.vehicleData.delete(vid);
      this.motion.remove(vid);
      this.displayedPositions.delete(vid);
      this.displayedHeadings.delete(vid);
      this.headingUpdatedAt.delete(vid);
      this.displayedStatuses.delete(vid);
      this.displayedMotionStates.delete(vid);
      this.iconKeys.delete(vid);
    });
    if (!this.vehicleData.size) this.stopAnimation();
  }

  /**
   * Clear all vehicle markers from map
   */
  clearVehicles(): void {
    this.stopAnimation();
    if (this.expiryTimer !== null) window.clearTimeout(this.expiryTimer);
    this.expiryTimer = null;
    this.stateManager.setActiveVehicles([]);
    this.vehicleMarkers.forEach((marker) => marker.remove());
    this.vehicleMarkers.clear();
    this.vehicleData.clear();
    this.motion.clear();
    this.firstObserved.clear();
    this.sourceTimes.clear();
    this.vehicleOwners.clear();
    this.unavailableRoutes.clear();
    this.displayedPositions.clear();
    this.displayedHeadings.clear();
    this.headingUpdatedAt.clear();
    this.displayedStatuses.clear();
    this.displayedMotionStates.clear();
    this.iconKeys.clear();
    this.closeVehiclePopup();
  }

  /**
   * Get current vehicle positions (for zoom-to-bus)
   */
  getVehiclePositions(): Array<{ lat: number; lng: number }> {
    const positions: Array<{ lat: number; lng: number }> = [];
    this.displayedPositions.forEach((position) =>
      positions.push({ ...position })
    );
    return positions;
  }

  /**
   * Update all existing bus marker icons (called on zoom change)
   */
  private updateAllIcons(): void {
    this.vehicleMarkers.forEach((_marker, vid) => this.updateMarkerIcon(vid));
  }

  /** Build user-facing route text for popup subheader. */
  private getRouteSubheaderText(routeId: string): string {
    return getRouteTitle(routeId, this.stateManager.getState().availableRoutes);
  }

  /**
   * Show info popup for a clicked bus marker.
   * Reads the latest stored data for the vehicle.
   */
  private showVehiclePopup(vid: string): void {
    const vehicle = this.vehicleData.get(vid);
    if (!vehicle) return;

    this.stopFollowing();
    prepareForNewPopup('bus');
    this.openPopupVehicleId = vid;

    const { popup, subheader } = createMapPopup(
      'bus',
      'directions_bus',
      `Bus ${vehicle.vid}`
    );
    subheader.textContent = this.getRouteSubheaderText(vehicle.routeId);
    const routeName = document.createElement('p');
    routeName.className = 'bus-popup__route-name';

    // Keep the default card short; native disclosure retains keyboard access.
    const content = document.createElement('div');
    content.className = 'bus-popup__content';
    const positionState = document.createElement('p');
    positionState.className = 'bus-position-state';
    const nextStop = document.createElement('a');
    nextStop.className = 'bus-popup__next-stop';
    nextStop.hidden = true;
    const overview = document.createElement('div');
    overview.className = 'bus-popup__overview';
    overview.append(routeName, positionState);
    content.append(overview, nextStop);

    const more = document.createElement('details');
    more.className = 'bus-popup__more';
    const summary = document.createElement('summary');
    summary.textContent = 'Details';
    const explanation = document.createElement('p');
    explanation.className = 'bus-position-explanation';
    const details = document.createElement('div');
    details.className = 'map-popup__details';

    this.addDetailRow(details, 'Status', '', 'bus-reported-status');
    this.addDetailRow(details, 'Speed', '', 'bus-reported-speed');
    this.addDetailRow(details, 'Stop', '', 'bus-reported-stop');
    this.addDetailRow(details, 'GPS time', '', 'bus-gps-clock');
    this.addDetailRow(details, 'Distance', '', 'bus-relative-distance');
    const units = document.createElement('label');
    units.className = 'bus-popup__units';
    units.textContent = 'Speed unit ';
    const unit = document.createElement('select');
    unit.setAttribute('aria-label', 'Bus speed unit');
    unit.innerHTML =
      '<option value="mph">mph</option><option value="km/h">km/h</option>';
    unit.value = this.speedUnit;
    units.append(unit);
    details.append(units);
    this.addDetailRow(
      details,
      'Source',
      vehicle.source === 'live'
        ? `${vehicle.routeId.startsWith('CMU-') ? 'CMU' : 'PRT'} live GPS`
        : 'Schedule'
    );

    // Last update
    const timeText = this.formatElapsedTime(vehicle);

    if (vehicle.source === 'live') {
      this.addUpdatedRowWithDot(details, timeText);
    } else {
      this.addDetailRow(
        details,
        'Updated',
        timeText,
        'map-popup__updated-time'
      );
    }

    more.append(summary, explanation, details);
    const routeLink = document.createElement('a');
    routeLink.className = 'bus-popup__route-link';
    routeLink.textContent = 'View this route and its stops';
    routeLink.href = routeMapUrl(vehicle.routeId);
    more.append(routeLink);
    content.append(more);
    popup.append(content);

    // Action buttons — Report only available for live buses (server validates against GTFS-RT)
    const actions = document.createElement('div');
    actions.className = 'map-popup__actions';
    const reportBtnHtml = this.isFresh(vehicle)
      ? `<button class="map-popup__action-btn map-popup__action-btn--report">
           ${mapIcon('report')}
           <strong>Report</strong>
         </button>`
      : `<button class="map-popup__action-btn map-popup__action-btn--report" disabled title="Wait for a fresh vehicle report before submitting a report">
           ${mapIcon('report')}
           <strong>Report</strong>
         </button>`;
    actions.innerHTML = `
      ${reportBtnHtml}
      <button class="map-popup__action-btn map-popup__action-btn--check">
        ${mapIcon('notifications_none')}
        <strong>Alerts</strong>
      </button>
      <button class="map-popup__action-btn map-popup__action-btn--follow" aria-label="Follow bus" aria-pressed="false" title="Keep this bus centered; drag the map to pause">
        ${mapIcon('gps_fixed')}
        <strong>Follow</strong>
      </button>
    `;
    popup.appendChild(actions);

    // Append to map container
    const container = document.querySelector('.map-container');
    if (container) {
      container.appendChild(popup);
    }

    this.bindVehiclePopupActionButtons(popup, vid, vehicle);
    registerActivePopup(
      'bus',
      `Bus ${vehicle.vid}`,
      () => this.rebindVehiclePopupEvents(vid),
      undefined,
      this.getSelectedRouteColor()
    );

    this.startPopupUpdatedTicker();
    this.refreshOpenPopupUpdatedTime();
  }

  /**
   * Add the "Updated" row with a green live dot before the time text.
   */
  private addUpdatedRowWithDot(container: HTMLElement, timeText: string): void {
    const row = document.createElement('div');
    row.className = 'map-popup__row';

    const lbl = document.createElement('span');
    lbl.className = 'map-popup__label';
    lbl.textContent = 'Updated';

    const val = document.createElement('span');
    val.className = 'map-popup__value map-popup__value--live';
    val.innerHTML = `<span class="map-popup__live-dot"></span><span class="map-popup__updated-time">${timeText}</span>`;

    row.appendChild(lbl);
    row.appendChild(val);
    container.appendChild(row);
  }

  /**
   * Add a key-value detail row to the popup.
   */
  private addDetailRow(
    container: HTMLElement,
    label: string,
    value: string,
    valueClass?: string
  ): void {
    const row = document.createElement('div');
    row.className = 'map-popup__row';

    const lbl = document.createElement('span');
    lbl.className = 'map-popup__label';
    lbl.textContent = label;

    const val = document.createElement('span');
    val.className = 'map-popup__value';
    if (valueClass) {
      val.classList.add(valueClass);
    }
    val.textContent = value;

    row.appendChild(lbl);
    row.appendChild(val);
    container.appendChild(row);
  }

  /**
   * Format GTFS-RT VehicleStopStatus to human-readable text.
   */
  private formatStatus(status: string): string {
    switch (status) {
      case 'INCOMING_AT':
        return 'Arriving at stop';
      case 'STOPPED_AT':
        return 'Stopped at stop';
      case 'IN_TRANSIT_TO':
        return 'In transit to next stop';
      default:
        return status;
    }
  }

  private formatElapsedTime(vehicle: IVehicle): string {
    const updatedAt = this.sourceTime(vehicle);
    if (updatedAt === null) return 'Update time unavailable';
    const secsAgo = Math.max(0, Math.floor((Date.now() - updatedAt) / 1000));
    return secsAgo < 60
      ? `${secsAgo}s ago`
      : `${Math.floor(secsAgo / 60)}m ago`;
  }

  private getSelectedRouteColor(): string | undefined {
    const selectedId = this.stateManager.getState().selectedRouteId;
    return selectedId ? this.routeColorMap.get(selectedId) : undefined;
  }

  private handlePopupMinimize(vid: string, vehicle: IVehicle): void {
    this.stopFollowing();
    this.stopPopupUpdatedTicker();
    const label = `Bus ${vehicle.vid}`;
    const routeColor = this.getSelectedRouteColor();
    minimizePopup(
      'bus',
      label,
      () => this.rebindVehiclePopupEvents(vid),
      undefined,
      routeColor
    );
  }

  private handlePopupReport(vid: string): void {
    // Reports belong to an account; ask before checking location or freshness.
    if (!requireAccount('report')) return;
    const latestVehicle = this.vehicleData.get(vid);
    if (!latestVehicle || !this.isFresh(latestVehicle)) {
      showToast('Wait for a fresh bus location before submitting a report.');
      return;
    }
    if (!this.userLocation) {
      showToast(
        'Location access is required to submit a bus report. Please enable location services.'
      );
      return;
    }

    const userLat = this.userLocation.lat;
    const userLon = this.userLocation.lng;

    if (!this.isAdminProximityBypass) {
      const distanceMiles =
        haversineMeters(
          { lat: userLat, lng: userLon },
          { lat: latestVehicle.lat, lng: latestVehicle.lon }
        ) / METERS_PER_MILE;
      if (distanceMiles > REPORT_PROXIMITY_MILES) {
        showToast('You need to be near this bus to submit a report.');
        return;
      }
    }

    document.dispatchEvent(
      new CustomEvent('busReport', {
        detail: {
          vid: latestVehicle.vid,
          routeId: latestVehicle.routeId,
          routeLabel: this.getRouteSubheaderText(latestVehicle.routeId),
          lat: userLat,
          lon: userLon
        }
      })
    );
  }

  private handlePopupCheck(vehicle: IVehicle): void {
    window.location.href = `/notifications?bus=${encodeURIComponent(vehicle.vid)}`;
  }

  private bindVehiclePopupActionButtons(
    popup: HTMLElement,
    vid: string,
    vehicle: IVehicle
  ): void {
    const units = popup.querySelector<HTMLSelectElement>('.bus-popup__units select');
    if (units) units.value = this.speedUnit;
    units?.addEventListener('change', (event) => {
        this.speedUnit =
          (event.target as HTMLSelectElement).value === 'km/h' ? 'km/h' : 'mph';
        this.refreshOpenPopupUpdatedTime();
    });
    const more = popup.querySelector<HTMLDetailsElement>('.bus-popup__more');
    more?.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !more.open) return;
      event.preventDefault();
      more.open = false;
      more.querySelector('summary')?.focus();
    });
    const minimizeBtn = popup.querySelector('.map-popup__minimize');
    if (minimizeBtn) {
      minimizeBtn.addEventListener('click', () => {
        this.handlePopupMinimize(vid, vehicle);
      });
    }

    const closeBtn = popup.querySelector('.map-popup__close');
    if (closeBtn) {
      closeBtn.addEventListener('click', () => {
        this.closeVehiclePopup();
      });
    }

    const reportBtn = popup.querySelector(
      '.map-popup__action-btn--report'
    ) as HTMLButtonElement | null;
    if (reportBtn) {
      reportBtn.addEventListener('click', () => {
        this.handlePopupReport(vid);
      });
    }

    const checkBtn = popup.querySelector('.map-popup__action-btn--check');
    if (checkBtn) {
      checkBtn.addEventListener('click', () => {
        this.handlePopupCheck(vehicle);
      });
    }
    popup
      .querySelector('.map-popup__action-btn--follow')
      ?.addEventListener('click', () => {
        if (this.followedVehicleId === vid && !this.followPaused)
          this.stopFollowing();
        else this.startFollowing(vid, popup);
      });
    this.refreshFollowButton();
  }

  private startFollowing(vid: string, popup: HTMLElement): void {
    const vehicle = this.vehicleData.get(vid);
    if (
      !vehicle ||
      !this.vehicleMarkers.has(vid) ||
      !popup.isConnected ||
      !this.isVehicleVisible(
        vehicle,
        this.stateManager.getState().selectedDirections
      )
    )
      return;
    this.stopFollowing();
    this.followedVehicleId = vid;
    this.followPaused = false;
    this.followedRouteContext = this.stateManager.getState().selectedRouteId;
    this.followedPopup = popup;
    this.followObserver = new MutationObserver(() => {
      if (
        !this.followedPopup?.isConnected ||
        document.getElementById(MAP_POPUP_ID) !== this.followedPopup
      )
        this.stopFollowing();
    });
    if (popup.parentElement)
      this.followObserver.observe(popup.parentElement, { childList: true });
    this.refreshFollowButton();
    this.updateFollowing(true);
  }

  /** Dragging pauses until explicit resume; clearing/replacing the card cancels. */
  private stopFollowing(): void {
    this.followedVehicleId = null;
    this.followPaused = false;
    this.followedRouteContext = null;
    this.lastFollowTime = 0;
    this.lastFollowPosition = null;
    this.followObserver?.disconnect();
    this.followObserver = null;
    this.followedPopup = null;
    this.refreshFollowButton();
  }

  private refreshFollowButton(): void {
    const button = document.querySelector<HTMLButtonElement>(
      `#${MAP_POPUP_ID} .map-popup__action-btn--follow`
    );
    if (!button) return;
    const following =
      !!this.followedVehicleId &&
      this.followedVehicleId === this.openPopupVehicleId;
    button.setAttribute(
      'aria-pressed',
      String(following && !this.followPaused)
    );
    button.setAttribute(
      'aria-label',
      following
        ? this.followPaused
          ? 'Resume following bus'
          : 'Stop following bus'
        : 'Follow bus'
    );
    button.querySelector('strong')!.textContent = following
      ? this.followPaused
        ? 'Resume'
        : 'Following'
      : 'Follow';
    button.title = following
      ? this.followPaused
        ? 'Following paused after moving the map'
        : 'Following bus; drag the map to pause'
      : 'Keep this bus centered; drag the map to pause';
  }

  private updateFollowing(force = false): void {
    if (!this.followedVehicleId) return;
    const vehicle = this.vehicleData.get(this.followedVehicleId);
    if (
      !vehicle ||
      !this.vehicleMarkers.has(this.followedVehicleId) ||
      !this.followedPopup?.isConnected ||
      document.getElementById(MAP_POPUP_ID) !== this.followedPopup ||
      !this.isVehicleVisible(
        vehicle,
        this.stateManager.getState().selectedDirections
      )
    ) {
      this.stopFollowing();
      return;
    }
    if (
      this.followPaused ||
      document.hidden ||
      this.pageSuspended ||
      !this.mapProvider
    )
      return;
    const now = Date.now();
    if (!force && now - this.lastFollowTime < 1000) return;
    const position = this.displayedPositions.get(this.followedVehicleId);
    if (
      !position ||
      (this.lastFollowPosition?.lat === position.lat &&
        this.lastFollowPosition.lng === position.lng)
    )
      return;
    this.lastFollowTime = now;
    this.lastFollowPosition = { ...position };
    centerVisible(this.mapProvider, position);
  }

  private startPopupUpdatedTicker(): void {
    this.stopPopupUpdatedTicker();
    this.popupUpdatedInterval = window.setInterval(() => {
      this.refreshOpenPopupUpdatedTime();
    }, 1000);
  }

  private stopPopupUpdatedTicker(): void {
    if (this.popupUpdatedInterval !== null) {
      clearInterval(this.popupUpdatedInterval);
      this.popupUpdatedInterval = null;
    }
  }

  private refreshOpenPopupUpdatedTime(): void {
    if (!this.openPopupVehicleId) return;

    const popup = document.getElementById(MAP_POPUP_ID);
    if (!popup?.querySelector('.bus-popup__content')) {
      this.stopFollowing();
      this.openPopupVehicleId = null;
      this.stopPopupUpdatedTicker();
      return;
    }

    const vehicle = this.vehicleData.get(this.openPopupVehicleId);
    if (!vehicle) return;

    const fresh = this.isFresh(vehicle);
    const route = this.stateManager
      .getState()
      .availableRoutes?.find((item) => item.id === vehicle.routeId);
    const direction = (
      { INBOUND: 'Inbound', OUTBOUND: 'Outbound' } as Record<string, string>
    )[vehicle.direction ?? ''];
    const subheader = popup.querySelector('.map-popup__subheader');
    if (subheader)
      subheader.textContent = [
        this.getRouteSubheaderText(vehicle.routeId),
        direction
      ]
        .filter(Boolean)
        .join(' · ');
    const routeName = popup.querySelector<HTMLElement>(
      '.bus-popup__route-name'
    );
    if (routeName) {
      const name = route?.name;
      routeName.hidden =
        !name ||
        name === vehicle.routeId ||
        name === this.getRouteSubheaderText(vehicle.routeId);
      routeName.textContent = name ?? '';
    }
    const reportedStop = this.routeStops
      .get(vehicle.routeId)
      ?.find((stop) => stop.stopId === vehicle.currentStopId);
    const routeLink = popup.querySelector<HTMLAnchorElement>(
      '.bus-popup__route-link'
    );
    if (routeLink) routeLink.href = routeMapUrl(vehicle.routeId);
    const estimated = this.displayedStatuses.get(vehicle.vid) === 'estimated';
    const motionState = this.displayedMotionStates.get(vehicle.vid);
    const positionKind = estimated
      ? 'estimated'
      : fresh
        ? 'reported'
        : 'delayed';
    const status = popup.querySelector<HTMLElement>('.bus-position-state');
    if (status) {
      status.dataset.state = positionKind;
      const label =
        motionState === 'correcting'
          ? 'Updating position'
          : motionState === 'waiting'
            ? 'Waiting for GPS'
            : {
                estimated: 'Estimated',
                reported: 'Reported',
                delayed: 'Delayed'
              }[positionKind];
      const age =
        this.sourceTime(vehicle) === null
          ? 'GPS age unknown'
          : `GPS ${this.formatElapsedTime(vehicle)}`;
      status.textContent = `${label} · ${age}`;
    }
    const explanation = popup.querySelector('.bus-position-explanation');
    if (explanation) {
      explanation.textContent =
        motionState === 'correcting'
          ? 'Aligning with a newer GPS report.'
          : motionState === 'waiting'
            ? 'The estimate has reached its limit. The marker will continue when a newer GPS report arrives.'
            : estimated
              ? 'Movement is estimated along the route between GPS reports. Older reports mean less certainty. Details below come from the last report.'
              : !fresh
                ? 'Position updates are paused; this bus may have moved. Reporting becomes available when fresh GPS returns.'
                : 'Showing the latest GPS report. Speed and stop details are from that report.';
      if (estimated && !fresh)
        explanation.textContent += ' Reporting needs a fresher GPS update.';
    }
    const stopLabel =
      vehicle.currentStopId &&
      (reportedStop?.stopName || stopNumberLabel(vehicle.currentStopId));
    const nextStop = popup.querySelector<HTMLAnchorElement>(
      '.bus-popup__next-stop'
    );
    if (nextStop) {
      nextStop.hidden = !vehicle.currentStopId;
      const prefix =
        vehicle.currentStatus === 'STOPPED_AT'
          ? 'At stop'
          : vehicle.currentStatus === 'INCOMING_AT'
            ? 'Approaching stop'
            : vehicle.currentStatus === 'IN_TRANSIT_TO'
              ? 'Next stop'
              : 'Reported stop';
      nextStop.textContent = stopLabel ? `${prefix} · ${stopLabel}` : '';
      const link = publicStopPath(vehicle.currentStopId ?? '');
      if (link) nextStop.href = link;
      else nextStop.removeAttribute('href');
      nextStop.title = 'Open the reported platform on the map';
    }
    const report = popup.querySelector<HTMLButtonElement>(
      '.map-popup__action-btn--report'
    );
    if (report) {
      report.disabled = !fresh;
      report.title = fresh
        ? ''
        : 'Wait for a fresh vehicle report before submitting a report';
    }
    const dot = popup.querySelector<HTMLElement>('.map-popup__live-dot');
    if (dot) dot.hidden = !fresh;
    const statusRow = popup.querySelector('.map-popup__value--live');
    statusRow?.classList.toggle('bus-position-delayed', !fresh);
    const distance = this.userLocation
      ? haversineMeters(this.userLocation, {
          lat: vehicle.lat,
          lng: vehicle.lon
        })
      : null;
    const distanceLabel =
      distance === null
        ? ''
        : distance < 1000
          ? `${Math.round(distance / 10) * 10} m`
          : `${(distance / 1000).toFixed(1)} km`;
    const sourceTime = this.sourceTime(vehicle);
    const reportedValues: Record<string, string> = {
      '.bus-reported-status': vehicle.currentStatus
        ? this.formatStatus(vehicle.currentStatus)
        : 'Not reported',
      '.bus-reported-speed':
        typeof vehicle.speed === 'number' &&
        Number.isFinite(vehicle.speed) &&
        vehicle.speed >= 0
          ? `${(vehicle.speed * (this.speedUnit === 'mph' ? 2.23694 : 3.6)).toFixed(1)} ${this.speedUnit}`
          : 'Not reported',
      '.bus-reported-stop': stopLabel || 'Not reported',
      '.bus-gps-clock':
        sourceTime === null ? 'Not reported' : gpsClock.format(sourceTime),
      '.bus-relative-distance':
        distance !== null
          ? `${distanceLabel} · straight line to ${fresh ? 'reported position' : 'last reported position'}`
          : 'Enable location to compare'
    };
    for (const [selector, value] of Object.entries(reportedValues)) {
      const node = popup.querySelector(selector);
      if (node) node.textContent = value;
    }

    const updatedNode = popup.querySelector<HTMLElement>(
      '.map-popup__updated-time'
    );
    if (updatedNode) {
      updatedNode.textContent = this.formatElapsedTime(vehicle);
    }
  }

  /**
   * Re-bind event listeners on the bus popup after restoring from a docked tab.
   */
  private rebindVehiclePopupEvents(vid: string): void {
    const popup = document.getElementById(MAP_POPUP_ID);
    if (!popup) return;

    const vehicle = this.vehicleData.get(vid);
    if (!vehicle) return;

    this.onSelection(vid);
    this.stopFollowing();
    this.openPopupVehicleId = vid;

    this.bindVehiclePopupActionButtons(popup, vid, vehicle);

    // Restart updated ticker
    this.startPopupUpdatedTicker();
    this.refreshOpenPopupUpdatedTime();
    // The bus may have left the view, or driven under the card, meanwhile.
    const position = this.displayedPositions.get(vid);
    if (this.mapProvider && position) revealPoint(this.mapProvider, position);
  }

  private closeVehiclePopup(): void {
    this.stopFollowing();
    this.openPopupVehicleId = null;
    this.stopPopupUpdatedTicker();
    dismissPopup('bus');
  }
}

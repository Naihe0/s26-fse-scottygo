// Transit data shared by the server and browser (PRT and CMU).

export interface IRoute {
  id: string; // e.g., "P1", "61C"
  name: string; // Short description
  system: 'PRT' | 'CMU';
  color: string; // Hex code for map rendering
  directions: string[]; // e.g., ["INBOUND", "OUTBOUND"]
  /** Where most of its trips go, by direction (PRT only). */
  destinations?: Record<string, string>; // e.g., { INBOUND: "Downtown" }
  activeStatus: boolean; // Currently operational?
  operatingDays: number[]; // 0-6 (Sunday-Saturday)
}

/** The stop a running bus reaches next, by the agency's own estimate. */
export interface INextStop {
  stopId: string;
  stopName?: string;
  arrivalTime: number; // Unix milliseconds
}

export interface IVehicle {
  vid: string; // Vehicle ID
  lat: number; // Latitude
  lon: number; // Longitude
  routeId: string;
  heading?: number; // Compass degrees; absent when the live feed has no valid bearing.
  speed?: number; // Speed in m/s from GTFS-RT (may be absent)
  source: 'live' | 'static'; // "live" from PRT API, "static" from local cache
  lastUpdate: string; // ISO measurement timestamp; empty when unavailable.
  isDetoured: boolean;
  delay?: number;
  tripId?: string; // GTFS trip_id (from GTFS-RT)
  shapeId?: string; // Exact scheduled path for this trip, when available.
  direction?: string; // 'INBOUND' | 'OUTBOUND' — populated for PRT, absent for CMU loops
  destination?: string; // Where its trip is going, e.g. "McKeesport" (PRT only)
  nextStop?: INextStop;
  currentStatus?: 'INCOMING_AT' | 'STOPPED_AT' | 'IN_TRANSIT_TO'; // Vehicle stop status
  currentStopSequence?: number; // Stop sequence number
  currentStopId?: string; // Stop ID the status refers to
}

export interface IStop {
  stopId: string;
  stopName: string; // Stop Name
  lat: number;
  lon: number;
  routes?: string[];
  /** Up to three places its buses go on to, most frequent first (PRT only). */
  destinations?: string[];
  dtradd: string[];
  dtrrem: string[];
}

export interface IPrediction {
  stopId: string;
  routeId: string;
  /** Provider trip and stop visit; stays the same when that visit's ETA changes. */
  occurrenceId?: string;
  /** Where this bus is going; absent when its trip is not in the schedule. */
  destination?: string;
  /** INBOUND or OUTBOUND, known for the same trips. */
  direction?: string;
  vid?: string;
  /** The agency's notices cancel this trip today, and no bus is on it (PRT). */
  notRunning?: boolean;
  predictedArrivalTime: number;
  isDelayed: boolean;
  minutes: number;
}

/** Extra context for one explicitly watched PRT stop visit. Times are ET
 * timetable departures expressed as Unix milliseconds, never live estimates. */
export interface IWatchedVisit {
  occurrenceId: string;
  state: 'listed' | 'missing' | 'cancelled' | 'unavailable';
  /** The ETA is usable, but a previous cancellation cannot be cleared yet. */
  pendingConfirmation?: true;
  scheduled?: number[];
}

export interface IDetour {
  id: string;
  description: string;
  startdt: string; // Start date and time (ISO string)
  enddt: string; // End date and time (ISO string)
  /** Route IDs impacted by this detour, e.g. ["61C", "71A"] */
  routeIds?: string[];
  /** Optional geometry details for rendering detour overlays on the map */
  geometry?: IDetourGeometry[];
}

export interface IDetourGeometry {
  detourId: string;
  direction: string;
  /** Active detour path currently in effect */
  detourPath: { lat: number; lng: number }[];
  /** Original path replaced by this detour (when provided by upstream) */
  originalPath?: { lat: number; lng: number }[];
}

export interface IPattern {
  shapeId?: string; // Distinguishes overlapping variants of the same route.
  direction: string; // e.g. "INBOUND" or "OUTBOUND"
  path: { lat: number; lng: number }[]; // Ordered sequence of points forming the route geometry
}

// ── Search Result Types ────────────────────────────────────────────────

/** Combined result for the stop and route search (GET /search). */
export interface ITransitSearchResult {
  routes: IRoute[];
  stops: IStop[];
}

// ── Bulk Transit Data ──────────────────────────────────────────────────
// Single-payload response containing all static transit data so the client
// can do every bit of filtering on the frontend without extra API calls.

export interface IBulkTransitData {
  routes: IRoute[];
  /** Patterns keyed by routeId, e.g. { "61C": [{ direction, path }] } */
  patterns: Record<string, IPattern[]>;
  /**
   * Stops in travel order, keyed by "routeId:DIRECTION",
   * e.g. { "61C:INBOUND": [stop, …] }
   */
  stops: Record<string, IStop[]>;
}

export type ICompactStop = Omit<IStop, 'routes' | 'dtradd' | 'dtrrem'>;

/** The same data in the form the map downloads; see compact-transit.ts. */
export interface ICompactTransitData {
  routes: IRoute[];
  /** Keyed by routeId; `line` is the path as an encoded polyline. */
  patterns: Record<string, (Omit<IPattern, 'path'> & { line: string })[]>;
  /** Every stop once. */
  stops: ICompactStop[];
  /** Stop IDs in travel order, keyed by "routeId:DIRECTION". */
  routeStops: Record<string, string[]>;
}

// ── Nearby Stops ───────────────────────────────────────────────────────

export interface INearbyStopsFilters {
  routeId?: string;
  system?: string;
  direction?: string;
  date?: string;
  time?: string;
  includeRoutes?: boolean;
}

export interface INearbyStop {
  stop: IStop;
  distanceMeters: number;
  walkMinutesEstimate: number;
  routesServingStop: string[];
}

export interface INearbyStopsPayload {
  center: { lat: number; lon: number };
  radiusMeters: number;
  expandedRadiusApplied: boolean;
  stops: INearbyStop[];
}

// ── Live Notifications ─────────────────────────────────────────────────

export const CROWDEDNESS_LEVELS = [
  'Empty',
  'Few Seats Taken',
  'Standing Room',
  'Packed'
] as const;
export const PRIORITY_SEATING_STATES = ['Available', 'Occupied'] as const;
export const BUS_CONDITIONS = ['Clean', 'Dirty', 'Average'] as const;

export type ICrowdedness = (typeof CROWDEDNESS_LEVELS)[number];
export type IPrioritySeating = (typeof PRIORITY_SEATING_STATES)[number];
export type IBusCondition = (typeof BUS_CONDITIONS)[number];

export interface ISubscription {
  _id?: string;
  userId: string;
  routeId: string;
  createdAt: string;
}

export interface IBusReport {
  _id?: string;
  userId: string;
  vid: string;
  routeId: string;
  crowdedness?: ICrowdedness;
  prioritySeating?: IPrioritySeating;
  condition?: IBusCondition;
  comment?: string;
  lat: number;
  lon: number;
  createdAt: string;
}

export interface INotification {
  _id?: string;
  routeId: string;
  vid: string;
  message: string;
  changedFields: string[];
  reportId: string;
  createdAt: string;
}

export interface IServiceAlert {
  id: string;
  headerText: string;
  descriptionText: string;
  routeIds: string[];
  /** Platforms explicitly listed by the agency as affected entities. */
  stopIds?: string[];
  activePeriods: { start: string; end: string }[];
  /** Agency-supplied metadata; absent/unknown values are not inferred. */
  url?: string;
  effect?: string;
  cause?: string;
  severityLevel?: 'INFO' | 'WARNING' | 'SEVERE';
}

export interface ILastKnownBusStatus {
  crowdedness?: ICrowdedness;
  prioritySeating?: IPrioritySeating;
  condition?: IBusCondition;
}

// ── Route Schedule (for Route Info popup) ──────────────────────────────

export interface IDirectionSchedule {
  direction: string; // "INBOUND" | "OUTBOUND"
  firstTrip: string; // "HH:MM" format
  lastTrip: string; // "HH:MM" format
  headsign?: string; // representative trip headsign (destination text)
}

export interface IRouteSchedule {
  routeId: string;
  routeName: string;
  system: 'PRT' | 'CMU';
  operatingDays: number[]; // 0-6 (Sunday-Saturday)
  directions: IDirectionSchedule[];
  alerts: IServiceAlert[];
  detours: IDetour[];
}

// ── Transit Cache ──────────────────────────────────────────────────────
// MongoDB cache entries for upstream transit data (currently detours).

export type ITransitCacheType = 'routes' | 'stops' | 'patterns' | 'detours';

export interface ITransitCache {
  cacheKey: string; // e.g. "detours:all"
  dataType: ITransitCacheType;
  data: IRoute[] | IStop[] | IPattern[] | IDetour[];
  lastUpdated: Date;
  expiresAt: Date;
}

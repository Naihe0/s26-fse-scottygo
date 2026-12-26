/**
 * Typed client for the /transit API. Callers receive payloads, not response
 * envelopes. Most queries return null (or an empty list where that is
 * unambiguous) when a request fails, so callers can tell "no service" from
 * "could not load".
 */

import axios, { type AxiosRequestConfig, type AxiosResponse } from 'axios';
import type {
  IRoute,
  IStop,
  IPattern,
  IBulkTransitData,
  ICompactTransitData,
  IDetour,
  IPrediction,
  IWatchedVisit,
  INearbyStopsPayload,
  IRouteSchedule,
  IVehicle
} from '../../../common/transit.interface';
import { unpackTransitData } from '../../../common/compact-transit';
import { authHeaders } from './session';

/** Shape of the GET /transit/health response. */
export interface IServiceHealth {
  gtfs?: { ready: boolean };
  memory: unknown;
  vehiclePositions: IFeedHealth;
  tripUpdates: IFeedHealth;
  trueTimeColors: { available: boolean };
  tripshotLiveStatus: IFeedHealth;
  overall: boolean;
}

interface IFeedHealth {
  healthy: boolean;
  consecutiveFailures: number;
  error: string | null;
}

export interface IVehicleResult {
  vehicles: IVehicle[];
  /** Feed state from the same response as the positions; absent on older servers. */
  feed?: {
    healthy: boolean;
    lastFetched: string | null;
    consecutiveFailures: number;
  };
}

export interface IArrivalSnapshot {
  rows: IPrediction[];
  watch?: IWatchedVisit;
  watches?: IWatchedVisit[];
  /** Last successful provider retrieval, independent of the browser request. */
  fetchedAt?: number;
  /** Offset from local time when the device clock differs materially. */
  clockOffsetMs?: number;
  state: 'ready' | 'warming' | 'unavailable';
}

export interface INearbyStopsOptions {
  radiusMeters?: number;
  routeId?: string;
  direction?: string;
  signal?: AbortSignal;
}

const REQUEST_TIMEOUT_MS = 15_000;
const BULK_TIMEOUT_MS = 30_000;

const path = (value: string) => encodeURIComponent(value);

/** Payload of a 200 response named `expectedName`, else undefined. */
function payloadOf<T>(res: AxiosResponse, expectedName: string): T | undefined {
  return res.status === 200 && res.data?.name === expectedName
    ? (res.data.payload as T)
    : undefined;
}

export class TransitApiService {
  private static instance: TransitApiService;

  private constructor() {}

  static getInstance(): TransitApiService {
    if (!TransitApiService.instance) {
      TransitApiService.instance = new TransitApiService();
    }
    return TransitApiService.instance;
  }

  /**
   * GET `url` and return its payload when the response has `expectedName`;
   * otherwise log the failure (unless `quietStatus` matches) and return null.
   */
  private async getPayload<T>(
    url: string,
    expectedName: string,
    config: AxiosRequestConfig = {},
    quietStatus?: number
  ): Promise<T | null> {
    try {
      const res = await axios.get(url, {
        ...config,
        headers: authHeaders(),
        validateStatus: () => true
      });
      const payload = payloadOf<T>(res, expectedName);
      if (payload !== undefined) return payload;
      if (res.status !== quietStatus) {
        console.error(`[TransitApiService] GET ${url} failed:`, res.data);
      }
      return null;
    } catch (err) {
      if (config.signal?.aborted) return null;
      console.error(`[TransitApiService] GET ${url} error:`, err);
      return null;
    }
  }

  async getRoutes(signal?: AbortSignal): Promise<IRoute[]> {
    return (
      (await this.getPayload<IRoute[]>('/transit/routes', 'RoutesRetrieved', {
        signal,
        timeout: REQUEST_TIMEOUT_MS
      })) ?? []
    );
  }

  /** All routes, patterns, and stops in one request. */
  async getBulkData(signal?: AbortSignal): Promise<IBulkTransitData | null> {
    const data = await this.getPayload<ICompactTransitData>(
      '/transit/bulk?format=compact',
      'BulkDataRetrieved',
      { signal, timeout: BULK_TIMEOUT_MS }
    );
    return data && unpackTransitData(data);
  }

  /** Route geometry; null when the route has none (404) or loading failed. */
  async getPatterns(routeId: string): Promise<IPattern[] | null> {
    return this.getPayload(
      `/transit/routes/${path(routeId)}`,
      'PathGenerated',
      {},
      404
    );
  }

  /** Routes with scheduled service at a date ("YYYY-MM-DD") and time ("HH:MM"). */
  async filterRoutesByDateTime(
    date: string,
    time: string
  ): Promise<IRoute[] | null> {
    try {
      const res = await axios.post(
        '/transit/routes/available',
        { date, time },
        { headers: authHeaders(), validateStatus: () => true }
      );
      const routes = payloadOf<IRoute[]>(res, 'RoutesRetrieved');
      if (routes !== undefined) return routes;
      console.error(
        '[TransitApiService] filterRoutesByDateTime failed:',
        res.data
      );
      return null;
    } catch (err) {
      console.error('[TransitApiService] filterRoutesByDateTime error:', err);
      return null;
    }
  }

  /** Schedule, alerts, and detours for the Route Info popup. */
  async getRouteSchedule(routeId: string): Promise<IRouteSchedule | null> {
    return this.getPayload(
      `/transit/routes/${path(routeId)}/schedule`,
      'RouteScheduleRetrieved'
    );
  }

  async getStops(
    routeId: string,
    direction: string,
    signal?: AbortSignal
  ): Promise<IStop[] | null> {
    return this.getPayload(
      `/transit/stops/${path(routeId)}?dir=${path(direction)}`,
      'StopsRetrieved',
      { signal, timeout: REQUEST_TIMEOUT_MS }
    );
  }

  async getPredictions(
    stopId: string,
    routeId?: string
  ): Promise<IPrediction[]> {
    return (await this.getPredictionsResult(stopId, routeId)) ?? [];
  }

  async getNearbyStops(
    lat: number,
    lon: number,
    system?: string,
    options: INearbyStopsOptions = {}
  ): Promise<INearbyStopsPayload | null> {
    const { signal, ...filters } = options;
    return this.getPayload(
      '/transit/stops/nearbystops',
      'NearbyStopsRetrieved',
      {
        params: { lat, lon, ...(system ? { system } : {}), ...filters },
        signal,
        timeout: REQUEST_TIMEOUT_MS
      }
    );
  }

  /** Arrival comparisons need to distinguish a valid empty list from failure. */
  async getPredictionsResult(
    stopId: string,
    routeId?: string,
    signal?: AbortSignal
  ): Promise<IPrediction[] | null> {
    const snapshot = await this.getArrivalSnapshot(stopId, routeId, signal);
    return snapshot?.state === 'ready' ? snapshot.rows : null;
  }

  async getArrivalSnapshot(
    stopId: string, routeId?: string, signal?: AbortSignal, watched?: IPrediction | IPrediction[]
  ): Promise<IArrivalSnapshot | null> {
    try {
      const visits = (Array.isArray(watched) ? watched : watched ? [watched] : [])
        .filter(row => row.stopId === stopId && row.occurrenceId?.startsWith('["prt",'));
      if (visits.length > 8) {
        const results = await Promise.all(Array.from({ length: Math.ceil(visits.length / 8) }, (_, i) =>
          this.getArrivalSnapshot(stopId, routeId, signal, visits.slice(i * 8, i * 8 + 8))));
        const first = results[0];
        if (!first || signal?.aborted) return null;
        return { ...first, watches: results.flatMap(snapshot =>
          snapshot?.state === 'ready' && snapshot.fetchedAt === first.fetchedAt
            ? snapshot.watches ?? (snapshot.watch ? [snapshot.watch] : []) : []) };
      }
      const single = visits.length === 1 ? visits[0] : undefined;
      const visit = single ? {
        watchId: single.occurrenceId, watchRoute: single.routeId, watchAt: single.predictedArrivalTime
      } : visits.length ? {
        watchBatch: JSON.stringify(visits.map(row => [row.occurrenceId, row.routeId, row.predictedArrivalTime]))
      } : undefined;
      const start = Date.now();
      const res = await axios.get(`/transit/stops/${path(stopId)}/predictions`, {
        params: visit || routeId ? { ...(routeId ? { routeId } : {}), ...visit } : undefined,
        signal, timeout: REQUEST_TIMEOUT_MS,
        headers: authHeaders(), validateStatus: () => true
      });
      const rows = payloadOf<IPrediction[]>(res, 'PredictionsRetrieved');
      if (!Array.isArray(rows)) return null;
      const state = res.data.metadata?.state;
      const timestamp = res.data.metadata?.lastFetched;
      const watch: IWatchedVisit | undefined = res.data.metadata?.watch;
      const batch: IWatchedVisit[] | undefined = res.data.metadata?.watches;
      const fetchedAt = typeof timestamp === 'string' ? Date.parse(timestamp) : NaN;
      // Use the middle of the request for clock drift. Keep absolute ET
      // timestamps intact for identity, sharing and clock displays.
      const serverTime = res.data.metadata?.serverTime;
      const offset = Number.isSafeInteger(serverTime) ? serverTime - Math.floor((start + Date.now()) / 2) : 0;
      return {
        rows,
        ...(Math.abs(offset) > 5_000 ? { clockOffsetMs: offset } : {}),
        ...(single && watch && watch.occurrenceId === single.occurrenceId ? { watch } : {}),
        ...(visits.length > 1 && Array.isArray(batch) ? { watches: batch.filter(item =>
          visits.some(row => row.occurrenceId === item?.occurrenceId)) } : {}),
        state: state === 'warming' || state === 'unavailable' ? state : 'ready',
        ...(Number.isFinite(fetchedAt) ? { fetchedAt } : {})
      };
    } catch (error) {
      if (!signal?.aborted) console.error('[TransitApiService] getArrivalSnapshot error:', error);
      return null;
    }
  }

  /** Detours that have geometry for a route; empty on failure. */
  async getDetourGeometry(routeId: string): Promise<IDetour[]> {
    return (
      (await this.getPayload<IDetour[]>(
        `/transit/detours/${path(routeId)}/geometry`,
        'DetoursRetrieved'
      )) ?? []
    );
  }

  /** Measured vehicle positions; null when the request or payload failed. */
  async getVehicles(
    routeId: string,
    signal?: AbortSignal
  ): Promise<IVehicleResult | null> {
    try {
      const res = await axios.get(`/transit/vehicles/${path(routeId)}`, {
        signal,
        timeout: REQUEST_TIMEOUT_MS,
        headers: authHeaders(),
        validateStatus: () => true
      });
      const vehicles = payloadOf<IVehicle[]>(res, 'VehiclesLocated');
      if (!Array.isArray(vehicles)) return null;
      const feed = res.data?.feed;
      return {
        vehicles,
        ...(feed && typeof feed.healthy === 'boolean'
          ? {
              feed: {
                healthy: feed.healthy,
                lastFetched:
                  typeof feed.lastFetched === 'string'
                    ? feed.lastFetched
                    : null,
                consecutiveFailures: Number.isFinite(feed.consecutiveFailures)
                  ? feed.consecutiveFailures
                  : 0
              }
            }
          : {})
      };
    } catch (err) {
      if (!signal?.aborted)
        console.error('[TransitApiService] getVehicles error:', err);
      return null;
    }
  }

  async getHealth(signal?: AbortSignal): Promise<IServiceHealth | null> {
    try {
      const res = await axios.get('/transit/health', {
        signal,
        timeout: REQUEST_TIMEOUT_MS,
        headers: authHeaders(),
        validateStatus: () => true
      });
      return res.status === 200 ? (res.data as IServiceHealth) : null;
    } catch (err) {
      console.error('[TransitApiService] getHealth error:', err);
      return null;
    }
  }
}

export const transitApiService = TransitApiService.getInstance();

import type { IVehicle } from '../../common/transit.interface';
import type { ISuccess } from '../../common/server.responses';
import gtfsService from '../services/gtfs.service';
import tripUpdatesService from '../services/trip-updates.service';

type EtagFn = (body: Buffer) => string;

interface FeedState {
  healthy: boolean;
  fetchedAt: number | null;
  consecutiveFailures: number;
}

interface VehicleResponse extends FeedState {
  routeId: string;
  tripRevision: number | null;
  etagFn?: EtagFn;
  etag?: string;
  bytes: Buffer;
}

// Both feeds replace their per-route arrays on publication. Weak keys let old
// generations go as soon as the feed and any in-flight readers release them.
const responses = new WeakMap<IVehicle[], VehicleResponse>();

function withTrip(vehicle: IVehicle): IVehicle {
  const { tripId, routeId } = vehicle;
  if (!tripId) return vehicle;
  const nextStop = tripUpdatesService.getNextStop(tripId);
  return {
    ...vehicle,
    direction: gtfsService.getTripDirection(tripId, routeId),
    shapeId: gtfsService.getTripShapeId(tripId, routeId),
    destination: gtfsService.getTripDestination(tripId, routeId),
    nextStop: nextStop && {
      ...nextStop,
      stopName: gtfsService.getStopName(nextStop.stopId)
    }
  };
}

/** Only the public, route-specific representation is shared across riders. */
export function vehicleResponse(
  routeId: string,
  source: IVehicle[],
  state: FeedState,
  etagFn?: EtagFn
): VehicleResponse {
  const cmu = routeId.startsWith('CMU-');
  const tripRevision = cmu ? 0 : gtfsService.tripRevision;
  // Empty lookups can come from arbitrary route IDs. Never retain these or
  // cache trip information while the static feed is being parsed.
  const reusable = source.length > 0 && tripRevision !== null;
  const cached = reusable && responses.get(source);
  if (
    cached &&
    cached.routeId === routeId &&
    cached.tripRevision === tripRevision &&
    cached.healthy === state.healthy &&
    cached.fetchedAt === state.fetchedAt &&
    cached.consecutiveFailures === state.consecutiveFailures &&
    cached.etagFn === etagFn
  ) {
    return cached;
  }

  const envelope: ISuccess & { feed: Record<string, unknown> } = {
    name: 'VehiclesLocated',
    payload: cmu ? source : source.map(withTrip),
    message: `Found ${source.length} vehicles on route ${routeId}`,
    feed: {
      healthy: state.healthy,
      lastFetched:
        state.fetchedAt === null
          ? null
          : new Date(state.fetchedAt).toISOString(),
      consecutiveFailures: state.consecutiveFailures
    }
  };
  const bytes = Buffer.from(JSON.stringify(envelope));
  const response = {
    ...state,
    routeId,
    tripRevision,
    bytes,
    etagFn,
    etag: etagFn?.(bytes)
  };
  if (reusable) responses.set(source, response);
  return response;
}

/**
 * GTFS-RT Trip Updates Service
 *
 * Polls the PRT GTFS-RT trip updates protobuf feed every 30 seconds and keeps
 * arrival predictions in memory, indexed by stop ID and sorted soonest first.
 */

import { transit_realtime } from 'gtfs-realtime-bindings';
import { INextStop, IPrediction } from '../../common/transit.interface';
import cancelledTripsService from './cancelled-trips.service';
import gtfsService from './gtfs.service';
import { PollingFeed } from './polling-feed';
import vehiclePositionsService from './vehicle-positions.service';
import { isRecentObservation, VEHICLE_MAX_AGE_MS } from './vehicle-snapshot';

const GTFSRT_TRIPS_URL = 'https://truetime.portauthority.org/gtfsrt-bus/trips';

/** The trip stays internal; riders get its destination instead. */
type TripPrediction = IPrediction & {
  tripId?: string;
  /** Measurement of the vehicle assignment, independent of feed receipt. */
  vehicleUpdatedAt?: number;
};

interface Withdrawn {
  routeId: string;
  date: string;
  start: string;
  kind: 'cancelled' | 'omitted';
  measuredAt?: number;
  firstSeenAt?: number;
  sequence?: number;
  stopId?: string;
}

interface TripSnapshot {
  byStop: Map<string, TripPrediction[]>;
  withdrawn: Map<string, Withdrawn[]>;
  sourceTime?: number;
}

type ProtobufTime = number | { toNumber(): number } | null | undefined;
// GTFS-RT TripDescriptor.DELETED was added after our protobuf bindings.
const DELETED_TRIP = 7;

function toSeconds(time: ProtobufTime): number | null {
  if (time == null) return null;
  return typeof time === 'number' ? time : time.toNumber();
}

/** Arrival time in seconds, falling back to departure time. */
function arrivalSeconds(
  update: transit_realtime.TripUpdate.IStopTimeUpdate
): number | null {
  return toSeconds(update.arrival?.time) ?? toSeconds(update.departure?.time);
}

function decodePredictions(
  feed: transit_realtime.IFeedMessage,
  nowSec: number
): TripSnapshot {
  const byStop = new Map<string, TripPrediction[]>();
  const withdrawn = new Map<string, Withdrawn[]>();
  for (const entity of feed.entity ?? []) {
    const tripUpdate = entity.tripUpdate;
    if (!tripUpdate?.trip || entity.isDeleted) continue;
    const routeId = tripUpdate.trip.routeId ?? '';
    const vid = tripUpdate.vehicle?.id || undefined;
    const tripId = tripUpdate.trip.tripId || undefined;
    const observed = vid && toSeconds(tripUpdate.timestamp);
    const relationship = tripUpdate.trip.scheduleRelationship;
    const omit = (kind: Withdrawn['kind'], stopId?: string, sequence?: number) => {
      if (!tripId) return;
      const list = withdrawn.get(tripId) ?? [];
      const time = toSeconds(tripUpdate.timestamp);
      list.push({ routeId, kind, stopId, sequence,
        ...(time && time > 0 && time <= nowSec + 5 ? { measuredAt: time * 1000 } : {}),
        date: tripUpdate.trip.startDate || '', start: tripUpdate.trip.startTime || '' });
      withdrawn.set(tripId, list);
    };
    // A CANCELED update can have no stop times. DELETED and skipped stops
    // are omitted without generating cancellation alerts.
    if (relationship === transit_realtime.TripDescriptor.ScheduleRelationship.CANCELED ||
        Number(relationship) === DELETED_TRIP) {
      omit(Number(relationship) === DELETED_TRIP ? 'omitted' : 'cancelled');
      continue;
    }

    for (const update of tripUpdate.stopTimeUpdate ?? []) {
      if (update.scheduleRelationship === transit_realtime.TripUpdate.StopTimeUpdate.ScheduleRelationship.SKIPPED) {
        omit('omitted', update.stopId || undefined, update.stopSequence || undefined);
        continue;
      }
      const arrivalSec = arrivalSeconds(update);
      if (!update.stopId || !arrivalSec || arrivalSec < nowSec) continue;
      const prediction: TripPrediction = {
        stopId: update.stopId,
        routeId,
        tripId,
        vid,
        ...(observed ? { vehicleUpdatedAt: observed * 1000 } : {}),
        ...(tripId &&
        Object.prototype.hasOwnProperty.call(update, 'stopSequence') &&
        Number.isInteger(update.stopSequence)
          ? {
              occurrenceId: JSON.stringify([
                'prt',
                tripId,
                tripUpdate.trip.startDate || '',
                tripUpdate.trip.startTime || '',
                update.stopSequence
              ])
            }
          : {}),
        predictedArrivalTime: arrivalSec * 1000,
        isDelayed: false, // GTFS-RT has no simple delay flag.
        minutes: Math.round((arrivalSec - nowSec) / 60)
      };
      const list = byStop.get(update.stopId);
      if (list) list.push(prediction);
      else byStop.set(update.stopId, [prediction]);
    }
  }
  for (const predictions of byStop.values()) {
    predictions.sort((a, b) => a.predictedArrivalTime - b.predictedArrivalTime);
  }
  const time = toSeconds(feed.header?.timestamp);
  return { byStop, withdrawn, sourceTime: time && time > 0 ? time * 1000 : undefined };
}

/** The same predictions by trip. */
function indexByTrip(
  byStop: Map<string, TripPrediction[]>
): Map<string, TripPrediction[]> {
  const byTrip = new Map<string, TripPrediction[]>();
  for (const prediction of [...byStop.values()].flat()) {
    if (!prediction.tripId) continue;
    const list = byTrip.get(prediction.tripId);
    if (list) list.push(prediction);
    else byTrip.set(prediction.tripId, [prediction]);
  }
  return byTrip;
}

export class TripUpdatesService extends PollingFeed<TripSnapshot> {
  private predictionsByStop = new Map<string, TripPrediction[]>();
  private predictionsByTrip = new Map<string, TripPrediction[]>();
  private withdrawn = new Map<string, Withdrawn[]>();
  private sourceTime?: number;

  /** Re-fetching an unchanged GTFS-RT snapshot is only one observation. */
  observationTime(): number | undefined {
    return this.sourceTime ?? this.getLastFetched()?.getTime();
  }

  constructor() {
    super({
      name: 'TripUpdates',
      intervalMs: 30_000,
      timeoutMs: 15_000,
      maxAgeMs: VEHICLE_MAX_AGE_MS
    });
  }

  /** A stop disappearing is not sufficient evidence of a cancellation. */
  withdrawal(tripId: string, routeId: string, date: string, start: string,
    stopId: string, sequence: number, singleCall = false): Withdrawn | undefined {
    const matches = this.withdrawn.get(tripId)?.filter((item) =>
      (!item.routeId || item.routeId === routeId) &&
      (!item.date || item.date === date) && (!item.start || !start || item.start === start) &&
      (!item.stopId || item.stopId === stopId) &&
      (item.sequence === undefined || item.sequence === sequence ||
        (singleCall && item.stopId === stopId))
    );
    return matches?.find(item => item.kind === 'cancelled') ?? matches?.[0];
  }

  hasRecentService(tripId: string, routeId: string, now: number, since = 0): boolean {
    return Boolean(
      (this.isHealthy() && this.predictionsByTrip.get(tripId)?.some((item) =>
        item.routeId === routeId && item.vehicleUpdatedAt !== undefined &&
        item.vehicleUpdatedAt >= since && isRecentObservation(item.vehicleUpdatedAt, now))) ||
      vehiclePositionsService.hasRecentPosition(routeId, tripId, now, since)
    );
  }

  /**
   * Upcoming arrivals at a stop, with minutes recomputed for the current time.
   * Where a trip goes and whether it runs are read here: the schedule can load
   * after this feed, and notices come and go on their own.
   */
  getPredictions(stopId: string): IPrediction[] {
    const now = Date.now();
    const current = this.isHealthy();
    return (this.predictionsByStop.get(stopId) ?? [])
      .filter((prediction) => prediction.predictedArrivalTime >= now)
      .map((trip) => {
        const { tripId = '', vehicleUpdatedAt, vid, ...prediction } = trip;
        const { routeId, predictedArrivalTime } = prediction;
        const assigned =
          current &&
          vehicleUpdatedAt !== undefined &&
          isRecentObservation(vehicleUpdatedAt, now);
        const cancelled =
          !!tripId &&
          !assigned &&
          cancelledTripsService.isCancelled(
            tripId,
            routeId,
            predictedArrivalTime
          ) &&
          !vehiclePositionsService.hasRecentPosition(routeId, tripId, now);
        const destination = gtfsService.getTripDestination(tripId, routeId);
        const direction = gtfsService.getTripDirection(tripId, routeId);
        return {
          ...prediction,
          ...(destination ? { destination } : {}),
          ...(direction ? { direction } : {}),
          ...(cancelled ? { notRunning: true } : { vid }),
          minutes: Math.round((prediction.predictedArrivalTime - now) / 60_000)
        };
      });
  }

  /**
   * Where a trip stops next. The vehicle feed does not say, and its positions
   * are often older than these estimates.
   */
  getNextStop(tripId: string): INextStop | undefined {
    if (!this.isHealthy()) return undefined;
    const now = Date.now();
    let next: TripPrediction | undefined;
    for (const prediction of this.predictionsByTrip.get(tripId) ?? []) {
      const time = prediction.predictedArrivalTime;
      if (time >= now && !(next && next.predictedArrivalTime <= time))
        next = prediction;
    }
    return (
      next && { stopId: next.stopId, arrivalTime: next.predictedArrivalTime }
    );
  }

  protected async fetchSnapshot(
    signal: AbortSignal
  ): Promise<TripSnapshot> {
    const response = await this.fetchOk(GTFSRT_TRIPS_URL, signal, {
      headers: { Accept: 'application/x-protobuf' }
    });
    const feed = transit_realtime.FeedMessage.decode(
      new Uint8Array(await response.arrayBuffer())
    );
    return decodePredictions(feed, Math.floor(Date.now() / 1000));
  }

  protected applySnapshot({ byStop: predictionsByStop, withdrawn, sourceTime }: TripSnapshot): void {
    this.sourceTime = sourceTime;
    // An undated explicit cancellation gets a stable first-receipt bound.
    // Replaying it must not keep moving that bound past newer vehicle fixes.
    const received = Date.now();
    for (const [tripId, changes] of withdrawn) {
      for (const change of changes) {
        if (change.kind !== 'cancelled') continue;
        const previous = this.withdrawn.get(tripId)?.find(item =>
          item.kind === 'cancelled' && item.routeId === change.routeId &&
          item.date === change.date && item.start === change.start);
        change.firstSeenAt = previous?.firstSeenAt ?? received;
      }
    }
    this.withdrawn = withdrawn;
    this.predictionsByStop = predictionsByStop;
    this.predictionsByTrip = indexByTrip(predictionsByStop);
    let total = 0;
    for (const list of predictionsByStop.values()) total += list.length;
    this.log.info(
      `Updated: ${total} predictions across ${predictionsByStop.size} stops`
    );
  }
}

const tripUpdatesService = new TripUpdatesService();
export default tripUpdatesService;

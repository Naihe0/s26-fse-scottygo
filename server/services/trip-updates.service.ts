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

type ProtobufTime = number | { toNumber(): number } | null | undefined;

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
): Map<string, TripPrediction[]> {
  const byStop = new Map<string, TripPrediction[]>();
  for (const entity of feed.entity ?? []) {
    const tripUpdate = entity.tripUpdate;
    if (!tripUpdate?.trip || !tripUpdate.stopTimeUpdate) continue;
    const routeId = tripUpdate.trip.routeId ?? '';
    const vid = tripUpdate.vehicle?.id || undefined;
    const tripId = tripUpdate.trip.tripId || undefined;
    const observed = vid && toSeconds(tripUpdate.timestamp);

    for (const update of tripUpdate.stopTimeUpdate) {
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
  return byStop;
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

export class TripUpdatesService extends PollingFeed<
  Map<string, TripPrediction[]>
> {
  private predictionsByStop = new Map<string, TripPrediction[]>();
  private predictionsByTrip = new Map<string, TripPrediction[]>();

  constructor() {
    super({
      name: 'TripUpdates',
      intervalMs: 30_000,
      timeoutMs: 15_000,
      maxAgeMs: VEHICLE_MAX_AGE_MS
    });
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
  ): Promise<Map<string, TripPrediction[]>> {
    const response = await this.fetchOk(GTFSRT_TRIPS_URL, signal, {
      headers: { Accept: 'application/x-protobuf' }
    });
    const feed = transit_realtime.FeedMessage.decode(
      new Uint8Array(await response.arrayBuffer())
    );
    return decodePredictions(feed, Math.floor(Date.now() / 1000));
  }

  protected applySnapshot(
    predictionsByStop: Map<string, TripPrediction[]>
  ): void {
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

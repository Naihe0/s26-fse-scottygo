// The departures worth naming at a stop the rider would walk to first.

import type { IPrediction } from '../../../common/transit.interface';
import { NOT_RUNNING_LABEL } from './route-display';
import { missedWalkLabel } from './walk-margin';

const MINUTE = 60_000;
/** A bus may still be boarding shortly after its predicted time. */
const BOARDING_MS = 30_000;
const clock = new Intl.DateTimeFormat('en-US', {
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'America/New_York'
});

export interface NearbyDeparture {
  row: IPrediction;
  /** Why not to count on it; empty when the walk leaves enough time. */
  warning: string;
}

/** Departures still to come, soonest first, compared with the walk there. */
export function upcomingDepartures(
  rows: IPrediction[],
  walkMinutes: number,
  now = Date.now()
): NearbyDeparture[] {
  const walkEnds = now + walkMinutes * MINUTE;
  return rows
    .filter(
      (row) =>
        typeof row?.routeId === 'string' &&
        Number.isFinite(row.predictedArrivalTime) &&
        row.predictedArrivalTime >= now - BOARDING_MS
    )
    .sort((a, b) => a.predictedArrivalTime - b.predictedArrivalTime)
    .map((row) => {
      const margin = row.predictedArrivalTime - walkEnds;
      const missed =
        walkMinutes > 0 && margin < 0 ? missedWalkLabel(margin) : '';
      return { row, warning: row.notRunning ? NOT_RUNNING_LABEL : missed };
    });
}

/** The first few, always with the first one the rider can still catch. */
export function previewDepartures(
  departures: NearbyDeparture[],
  limit: number
): NearbyDeparture[] {
  const shown = departures.slice(0, limit);
  const catchable = departures.find(({ warning }) => !warning);
  if (catchable && !shown.includes(catchable))
    shown[shown.length - 1] = catchable;
  return shown;
}

/** "Due" or "4 min", rounded up as on the stop card. */
export function minutesLabel(time: number, now = Date.now()): string {
  const minutes = Math.max(0, Math.ceil((time - now) / MINUTE));
  return minutes ? `${minutes} min` : 'Due';
}

/** Nothing counts down to a bus that does not come; it only had a time. */
export function departureTime(row: IPrediction): string {
  return row.notRunning
    ? clock.format(row.predictedArrivalTime)
    : minutesLabel(row.predictedArrivalTime);
}

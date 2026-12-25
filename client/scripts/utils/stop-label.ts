// One wording for a stop's number, direction and distance in every list.

import { walkMinutes } from '../../../common/geo';
import { isShuttleStopId } from '../../../common/transit-names';

/** Past this, how far away a stop is says more than the walk. */
export const LONGEST_WALK_MINUTES = 45;

/** The number posted at a PRT stop. Shuttle stops have none. */
export function stopNumberLabel(stopId: string): string {
  return isShuttleStopId(stopId) ? 'CMU Shuttle stop' : `Stop ${stopId}`;
}

/** "Downtown, Oakland and more": where the buses at a stop mostly go. */
export function destinationList(destinations: string[] = []): string {
  const more = destinations.length > 2 ? ' and more' : '';
  return destinations.slice(0, 2).join(', ') + more;
}

/** Which way its buses go: this tells apart the stops on one corner. */
export function stopDirectionLabel(destinations?: string[]): string {
  const list = destinationList(destinations);
  return list && `To ${list}`;
}

/** Straight-line estimate from GPS or from a starting point the rider chose. */
export function walkLabel(minutes: number, planned = false): string {
  return `~${minutes} min walk${planned ? ' from chosen start' : ''}`;
}

export function stopDistanceLabel(meters: number, planned = false): string {
  const minutes = walkMinutes(meters);
  if (minutes < 1) return planned ? 'At chosen start' : 'Where you are';
  return minutes <= LONGEST_WALK_MINUTES
    ? walkLabel(minutes, planned)
    : `${(meters / 1000).toFixed(1)} km away`;
}

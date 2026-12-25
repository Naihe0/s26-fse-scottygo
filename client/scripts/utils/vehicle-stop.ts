// Where a bus is along its route, and which way it is going.

import type { IRoute, IVehicle } from '../../../common/transit.interface';
import { getDirectionLabel } from './route-display';

export interface VehicleStop {
  stopId: string;
  stopName?: string;
  /** How the bus relates to the stop, e.g. "Next stop". */
  relation: string;
  /** Present when this comes from arrival estimates, not from the bus. */
  arrivalTime?: number;
}

const RELATIONS = {
  STOPPED_AT: 'At stop',
  INCOMING_AT: 'Approaching stop',
  IN_TRANSIT_TO: 'Next stop'
};

/** Longer past than this, the bus has left the stop it was estimated at. */
const PASSED_MS = 60_000;

/** The stop a bus reports, or else the one it is estimated to reach next. */
export function getVehicleStop(
  { currentStopId, currentStatus, nextStop }: IVehicle,
  now = Date.now()
): VehicleStop | null {
  if (currentStopId)
    return {
      stopId: currentStopId,
      relation: currentStatus ? RELATIONS[currentStatus] : 'Reported stop'
    };
  if (!nextStop || !(nextStop.arrivalTime > now - PASSED_MS)) return null;
  return { ...nextStop, relation: 'Next stop' };
}

/** "To McKeesport", "Outbound", or nothing for a shuttle on its loop. */
export function getVehicleDirection(
  { destination, direction }: IVehicle,
  route?: IRoute
): string {
  if (destination) return `To ${destination}`;
  return direction ? getDirectionLabel(direction, route) : '';
}

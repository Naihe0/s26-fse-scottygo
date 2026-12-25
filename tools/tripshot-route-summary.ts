// TripShot routeSummary API shapes and helpers used by the offline CMU static
// data export (tools/export-cmu-static-from-tripshot.ts). The running server
// reads the exported CSVs instead of calling this API.

import type { TripshotLocation } from '../server/services/tripshot-api';

export const TRIPSHOT_BASE_URL = 'https://cmu.tripshot.com/v2/p';

export interface TripshotStop {
  stopId: string;
  name: string;
  location: TripshotLocation;
  terminal?: boolean;
  onDemand?: boolean;
  gtfsId?: string;
}

export interface TripshotViaStop {
  ViaStop: {
    stop: TripshotStop;
  };
}

export interface TripshotStep {
  polyline: string; // Google encoded polyline
  distanceMeters: number;
  durationSec: number;
}

export interface TripshotLeg {
  startPoint: { NavViaStop: { stopId: string } };
  endPoint: { NavViaStop: { stopId: string } };
  steps: TripshotStep[];
}

export interface TripshotRide {
  /** Mix of ViaStop and ViaWaypoint objects — always guard with isTsViaStop(). */
  vias: unknown[];
}

export interface TripshotRouteResponse {
  rides: TripshotRide[];
  services: { legs: TripshotLeg[] }[];
}

/** True when `via` is a ViaStop; waypoints lack the ViaStop key. */
export function isTsViaStop(via: unknown): via is TripshotViaStop {
  return (
    typeof via === 'object' &&
    via !== null &&
    'ViaStop' in via &&
    typeof (via as TripshotViaStop).ViaStop?.stop?.stopId === 'string'
  );
}

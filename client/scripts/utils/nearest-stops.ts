// The stops around the rider, found without sending exactly where that is.

import { haversineMeters } from '../../../common/geo';
import type { ILatLng } from '../../../common/map.interface';
import type { IStop } from '../../../common/transit.interface';
import { transitApiService } from '../services/transit-api.service';

/** Rounding to three decimals moves a position by up to 70 m here. */
const ROUNDING_METERS = 75;

/** Close enough to look stops up; walks are measured in the browser. */
export function approximate({ lat, lng }: ILatLng): ILatLng {
  return { lat: Number(lat.toFixed(3)), lng: Number(lng.toFixed(3)) };
}

/** Stops within the range, nearest first; null when the lookup failed. */
export async function findNearestStops(
  position: ILatLng,
  rangeMeters: number,
  system: string | undefined,
  signal: AbortSignal
): Promise<IStop[] | null> {
  const { lat, lng } = approximate(position);
  const found = await transitApiService.getNearbyStops(lat, lng, system, {
    radiusMeters: rangeMeters + ROUNDING_METERS,
    signal
  });
  if (!Array.isArray(found?.stops)) return null;
  return found.stops
    .map(({ stop }) => ({
      stop,
      meters: haversineMeters(position, { lat: stop.lat, lng: stop.lon })
    }))
    .filter(({ meters }) => meters <= rangeMeters)
    .sort((a, b) => a.meters - b.meters)
    .map(({ stop }) => stop);
}

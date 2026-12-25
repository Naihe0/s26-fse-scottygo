// What a direction of a route looks like once its many trips are combined:
// the line it draws and the order of its stops.

import type { ILatLng } from '../../common/map.interface';

const METERS_PER_DEGREE = 111_320;

/**
 * Drop points that lie within `tolerance` meters of the line without them
 * (Douglas–Peucker). The feed has a point every few meters, also on straight
 * streets, which no screen can show.
 */
export function simplifyPath(path: ILatLng[], tolerance: number): ILatLng[] {
  if (path.length < 3) return path;
  const lngMeters = METERS_PER_DEGREE * Math.cos((path[0].lat * Math.PI) / 180);
  const x = path.map(({ lng }) => lng * lngMeters);
  const y = path.map(({ lat }) => lat * METERS_PER_DEGREE);
  const distance = (at: number, from: number, to: number): number => {
    const dx = x[to] - x[from];
    const dy = y[to] - y[from];
    const length = dx * dx + dy * dy;
    const along = (x[at] - x[from]) * dx + (y[at] - y[from]) * dy;
    const t = length ? Math.max(0, Math.min(1, along / length)) : 0;
    return Math.hypot(x[at] - x[from] - t * dx, y[at] - y[from] - t * dy);
  };

  const kept = new Set([0, path.length - 1]);
  const pending = [[0, path.length - 1]];
  while (pending.length) {
    const [from, to] = pending.pop()!;
    let farthest = 0;
    let split = -1;
    for (let at = from + 1; at < to; at++) {
      const meters = distance(at, from, to);
      if (meters > farthest) {
        farthest = meters;
        split = at;
      }
    }
    if (farthest <= tolerance) continue;
    kept.add(split);
    pending.push([from, split], [split, to]);
  }
  return path.filter((_point, index) => kept.has(index));
}

/**
 * One list of stops in travel order from the lists of a direction's trips,
 * most frequent first. Shorter trips and branches share most stops: those only
 * another trip serves follow the stop that comes before them on that trip.
 */
export function mergeStopOrders(trips: string[][]): string[] {
  const order: string[] = [];
  for (const trip of trips) {
    // A loop ends where it began; keep the first visit.
    const stops = [...new Set(trip)];
    // A trip that joins the others along the way starts before that stop.
    const joins = stops.find((stop) => order.includes(stop));
    let next = joins === undefined ? order.length : order.indexOf(joins);
    for (const stop of stops) {
      const listed = order.indexOf(stop);
      if (listed < 0) order.splice(next, 0, stop);
      else next = listed;
      next++;
    }
  }
  return order;
}

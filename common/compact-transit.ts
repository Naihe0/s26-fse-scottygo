// The map's first download: every route, path and stop. Packing makes it less
// than half the size once compressed, and a quarter before that.

import { decodePolyline, encodePolyline } from './polyline';
import type {
  IBulkTransitData,
  ICompactStop,
  ICompactTransitData,
  IPattern,
  IStop
} from './transit.interface';

/** Paths as encoded polylines, and each stop once however many routes use it. */
export function packTransitData(data: IBulkTransitData): ICompactTransitData {
  const stops = new Map<string, ICompactStop>();
  const routeStops: ICompactTransitData['routeStops'] = {};
  for (const [key, list] of Object.entries(data.stops)) {
    routeStops[key] = list.map((stop) => stop.stopId);
    for (const { stopId, stopName, lat, lon, destinations } of list)
      stops.set(stopId, {
        stopId,
        stopName,
        lat,
        lon,
        ...(destinations ? { destinations } : {})
      });
  }
  const patterns: ICompactTransitData['patterns'] = {};
  for (const [routeId, list] of Object.entries(data.patterns))
    patterns[routeId] = list.map(({ path, ...pattern }) => ({
      ...pattern,
      line: encodePolyline(path)
    }));
  return {
    routes: data.routes,
    patterns,
    stops: [...stops.values()],
    routeStops
  };
}

export function unpackTransitData(data: ICompactTransitData): IBulkTransitData {
  const stopsById = new Map(
    data.stops.map((stop): [string, IStop] => [
      stop.stopId,
      { ...stop, dtradd: [], dtrrem: [] }
    ])
  );
  const stops: IBulkTransitData['stops'] = {};
  for (const [key, ids] of Object.entries(data.routeStops))
    stops[key] = ids.flatMap((id) => stopsById.get(id) ?? []);
  const patterns: IBulkTransitData['patterns'] = {};
  for (const [routeId, list] of Object.entries(data.patterns))
    patterns[routeId] = list.map(
      ({ line, ...pattern }): IPattern => ({
        ...pattern,
        path: decodePolyline(line)
      })
    );
  return { routes: data.routes, patterns, stops };
}

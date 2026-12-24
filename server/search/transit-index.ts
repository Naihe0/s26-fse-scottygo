import { haversineMeters } from '../../common/geo';
import type { ILatLng } from '../../common/map.interface';
import type {
  IBulkTransitData,
  IRoute,
  IStop,
  ITransitSearchResult
} from '../../common/transit.interface';
import { isShuttleStopId } from '../../common/transit-names';
import { TransitModel } from '../models/transit.model';
import gtfsService from '../services/gtfs.service';
import tripshotService from '../services/tripshot.service';
import { toSearchTokens } from './search.utils';

type Entry<T> = { item: T; text: string };

/** Query tokens have no spaces, so matches cannot cross token boundaries. */
function matching<T>(
  entries: Entry<T>[],
  tokens: string[],
  limit: number,
  initial: T[] = []
): T[] {
  const results = initial.slice(0, limit);
  if (!tokens.length || results.length === limit) return results;
  for (const { item, text } of entries) {
    if (
      !initial.includes(item) &&
      tokens.every((token) => text.includes(token))
    ) {
      results.push(item);
      if (results.length === limit) break;
    }
  }
  return results;
}

function nearestFirst(stops: IStop[], near: ILatLng): IStop[] {
  return stops
    .map((stop) => ({
      stop,
      meters: haversineMeters(near, { lat: stop.lat, lng: stop.lon })
    }))
    .sort((a, b) => a.meters - b.meters)
    .map(({ stop }) => stop);
}

/** Preserve feed order and first occurrence of shared IDs across PRT and CMU. */
export class TransitSearchIndex {
  private readonly routes: Entry<IRoute>[];
  private readonly stops: Entry<IStop>[] = [];
  private readonly exact = new Map<string, IStop[]>();
  private readonly trigrams = new Map<string, Entry<IStop>[]>();

  constructor(routes: IRoute[], stops: IStop[]) {
    this.routes = routes.map((item) => ({
      item,
      text: toSearchTokens(`${item.id} ${item.name}`).join(' ')
    }));
    const seen = new Set<string>();
    for (const item of stops) {
      if (seen.has(item.stopId)) continue;
      seen.add(item.stopId);
      const id = item.stopId.toLowerCase();
      const exact = this.exact.get(id);
      if (exact) exact.push(item);
      else this.exact.set(id, [item]);

      // Riders never see a shuttle stop's UUID, and "61C" can occur inside one.
      const tokens = toSearchTokens(
        isShuttleStopId(item.stopId)
          ? item.stopName
          : `${item.stopName} ${item.stopId}`
      );
      const entry = { item, text: tokens.join(' ') };
      this.stops.push(entry);
      for (const token of tokens) {
        for (let i = 0; i + 3 <= token.length; i++) {
          const key = token.slice(i, i + 3);
          const list = this.trigrams.get(key);
          if (!list) this.trigrams.set(key, [entry]);
          else if (list[list.length - 1] !== entry) list.push(entry);
        }
      }
    }
  }

  search(
    exactId: string,
    tokens: string[],
    limit: number,
    near?: ILatLng
  ): ITransitSearchResult {
    const routes = matching(this.routes, tokens, limit);
    const exact = this.exact.get(exactId) ?? [];
    // Any match must contain every three-character fragment. Start with the
    // shortest ordered list, then verify the complete tokens. Short queries
    // scan pre-normalized labels and stop as soon as the result page is full.
    let candidates = this.stops;
    for (const token of tokens) {
      for (let i = 0; i + 3 <= token.length; i++) {
        const list = this.trigrams.get(token.slice(i, i + 3));
        if (!list) return { routes, stops: exact.slice(0, limit) };
        if (list.length < candidates.length) candidates = list;
      }
    }
    if (!near)
      return { routes, stops: matching(candidates, tokens, limit, exact) };
    // Many stops share a street name, and the rider means one they can walk to.
    const others = matching(candidates, tokens, Infinity).filter(
      (stop) => !exact.includes(stop)
    );
    return {
      routes,
      stops: [...exact, ...nearestFirst(others, near)].slice(0, limit)
    };
  }
}

async function buildIndex(prtRoutes: IRoute[]): Promise<TransitSearchIndex> {
  const prtStops = gtfsService.getAllStops();
  const cmuRoutes = await tripshotService.getRoutes();
  const cmuStops = await Promise.all(
    cmuRoutes.map((route) => tripshotService.getStops(route.id))
  );
  return new TransitSearchIndex(
    [...prtRoutes, ...cmuRoutes],
    [...prtStops, ...cmuStops.flat()]
  );
}

const indexes = new WeakMap<IBulkTransitData, Promise<TransitSearchIndex>>();

/** Share construction across HTTP and Socket.IO, never cache a warming feed. */
export async function getTransitSearchIndex(): Promise<TransitSearchIndex> {
  const routes = await TransitModel.getRoutes();
  const snapshot = TransitModel.currentSnapshot;
  if (!snapshot || snapshot.routes !== routes) return buildIndex(routes);
  let index = indexes.get(snapshot);
  if (!index) {
    index = buildIndex(routes).catch((error) => {
      indexes.delete(snapshot);
      throw error;
    });
    indexes.set(snapshot, index);
  }
  return index;
}

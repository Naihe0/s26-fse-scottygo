export interface Boarding {
  tripId: string;
  sequence: number;
  seconds: number;
  repeated?: true;
}

interface Visit {
  stopId: string;
  sequence: number;
  time: string;
  pickup: boolean;
}

/** Retain only three integers per call, grouped by route and trip. Looking
 * up a watch never parses a ZIP or scans the schedules of unrelated routes. */
export class BoardingIndex {
  private stops = new Map<string, number>();
  private routes = new Map<string, Map<string, Uint32Array>>();
  private repeats = new Map<string, Set<string>>();

  /** Input is one trip in travel order. Its last stop is for alighting. */
  add(tripId: string, routeId: string, visits: Visit[]): void {
    const calls: number[] = [];
    // Count non-boarding calls too. A loop ending at its first stop is
    // still a loop even when its last call is drop-off only.
    const seen = new Set<string>();
    for (const {stopId} of visits) {
      if (seen.has(stopId)) {
        let repeated = this.repeats.get(tripId);
        if (!repeated) this.repeats.set(tripId, (repeated = new Set()));
        repeated.add(stopId);
      }
      seen.add(stopId);
    }
    for (let i = 0; i < visits.length - 1; i++) {
      const { stopId, pickup, time, sequence } = visits[i];
      if (!pickup || !Number.isInteger(sequence) || sequence < 0 ||
          !/^(?:[0-3]?\d|4[0-7]):[0-5]\d:[0-5]\d$/.test(time)) continue;
      const [hours, minutes, seconds] = time.split(':').map(Number);
      if (!this.stops.has(stopId)) this.stops.set(stopId, this.stops.size);
      calls.push(this.stops.get(stopId)!, sequence, hours * 3600 + minutes * 60 + seconds);
    }
    if (!calls.length) return;
    let route = this.routes.get(routeId);
    if (!route) this.routes.set(routeId, (route = new Map()));
    route.set(tripId, Uint32Array.from(calls));
  }

  get(routeId: string, stopId: string, active: (trip: string) => boolean): Boarding[] {
    const route = this.routes.get(routeId);
    const stop = this.stops.get(stopId);
    if (!route || stop === undefined) return [];
    const matches: Boarding[] = [];
    for (const [tripId, calls] of route) {
      if (!active(tripId)) continue;
      for (let i = 0; i < calls.length; i += 3) {
        if (calls[i] === stop)
          matches.push({ tripId, sequence: calls[i + 1], seconds: calls[i + 2],
            ...(this.repeats.get(tripId)?.has(stopId) ? { repeated: true } : {}) });
      }
    }
    return matches;
  }
}

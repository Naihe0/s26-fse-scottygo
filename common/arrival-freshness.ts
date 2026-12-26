export type StopWalk = { minutes: number; source: 'gps' | 'planned' };

// Match the freshness window used by the foreground departure watch.
const FEED_FRESH_MS = 90_000;

export function freshArrivals(fetchedAt: number | undefined, now: number): boolean {
  return fetchedAt !== undefined && Number.isFinite(fetchedAt) &&
    fetchedAt <= now + 5_000 && now - fetchedAt <= FEED_FRESH_MS;
}
